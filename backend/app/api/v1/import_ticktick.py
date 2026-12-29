import csv
import io
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import batched
from uuid import UUID, uuid5

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from icalendar.prop import vDuration, vRecur
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_ws_hub
from app.db.models import Project, Subtask, SyncEntity, Tag, Task, TaskComment, User
from app.db.session import get_session
from app.services.ical_service import normalize_ical_rule
from app.services.sync_engine import acquire_user_sync_lock, commit_changes, record_change
from app.ws.hub import WebSocketHub

router = APIRouter(prefix="/import", tags=["import"])
MAX_TICKTICK_CSV_BYTES = 10 * 1024 * 1024
MAX_TICKTICK_CSV_ROWS = 10_000
PREFETCH_CHUNK_SIZE = 500
WRITE_BATCH_SIZE = 200
END_REMINDER = 9_999_002
CHECKBOX = re.compile(r"^(?:[-*]\s+)?(▪|▫|☑|☐|\[[xX ]\])\s*(.+)$")


@dataclass(slots=True)
class _ParsedParentRow:
    position: int
    title: str
    task_id: UUID | None
    folder_name: str
    list_name: str
    due_at: datetime | None
    tag_names: tuple[str, ...]
    status: str
    completed_at: datetime | None
    start_at: datetime | None
    end_at: datetime | None
    raw_content: str
    is_checklist: str
    kind: str
    priority: int
    reminder_offsets: list[int]
    rrule: dict | None
    is_all_day: bool
    timezone: str | None
    note: str


@dataclass(slots=True)
class _ParsedChildRow:
    position: int
    title: str
    child_id: UUID
    parent_task_id: UUID
    is_completed: bool


def _header_key(value: str) -> str:
    return " ".join(value.strip().lstrip("\ufeff").lower().split())


def _pick(row: dict[str, str], *names: str) -> str:
    normalized = {_header_key(key): value.strip() for key, value in row.items() if key and value is not None}
    for name in names:
        key = _header_key(name)
        if normalized.get(key):
            return normalized[key]
    return ""


def _pick_normalized(row: dict[str, str], *keys: str) -> str:
    for key in keys:
        value = row.get(key)
        if value:
            return value
    return ""


def _normalize_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _parse_datetime(value: str) -> datetime | None:
    if not value:
        return None
    for pattern in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d", "%m/%d/%Y %H:%M"):
        try:
            return datetime.strptime(value, pattern).replace(tzinfo=UTC)
        except ValueError:
            pass
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.astimezone(UTC) if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    except (ValueError, OverflowError):
        return None


def _read_rows(raw: bytes | bytearray) -> list[dict[str, str]]:
    encodings = ("utf-16",) if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else ("utf-8-sig", "gb18030")
    for encoding in encodings:
        try:
            text = raw.decode(encoding)
        except UnicodeError:
            continue
        break
    else:
        raise HTTPException(400, "CSV file encoding is unsupported")

    try:
        reader = csv.reader(io.StringIO(text, newline=""), strict=True)
        for columns in reader:
            header_keys = {column: _header_key(column) for column in columns}
            if set(header_keys.values()) & {"task name", "title", "task", "任务名称", "标题"}:
                rows: list[dict[str, str]] = []
                for values in reader:
                    if not any(values):
                        continue
                    if len(rows) >= MAX_TICKTICK_CSV_ROWS:
                        raise HTTPException(413, "CSV row limit exceeded")
                    rows.append(
                        {
                            header_keys[column]: value.strip()
                            for column, value in dict(zip(columns, values)).items()
                            if header_keys[column]
                        }
                    )
                return rows
    except csv.Error:
        raise HTTPException(400, "Invalid CSV data") from None
    raise HTTPException(400, "CSV task header not found")


def _status_from_values(status_raw: str, completed_raw: str) -> str:
    status = status_raw.lower()
    if status in {"-1", "abandoned", "已放弃"}:
        return "abandoned"
    if status in {"2", "1", "completed", "done", "已完成"} or completed_raw:
        return "completed"
    return "todo"


def _status(row: dict[str, str]) -> str:
    return _status_from_values(
        _pick(row, "Status", "状态"),
        _pick(row, "Completed Time", "Completed Date", "完成时间"),
    )


def _reminder_offsets(value: str) -> list[int]:
    offsets = set()
    for part in re.split(r"[,\r\n]", value.upper()):
        trigger = part.strip().removeprefix("TRIGGER").strip()
        if trigger == ";RELATED=END:PT0S":
            offsets.add(END_REMINDER)
            continue
        duration = trigger.removeprefix(":").strip()
        if not duration or duration.endswith(("P", "T")):
            continue
        try:
            seconds = -vDuration.from_ical(duration).total_seconds()
        except (ValueError, OverflowError):
            continue
        if 0 <= seconds <= 10080 * 60 and seconds % 60 == 0:
            offsets.add(int(seconds // 60))
    return sorted(offsets)


def _repeat(value: str) -> dict | None:
    text = value.upper().removeprefix("RRULE:").strip()
    if not text.startswith("FREQ="):
        return None
    try:
        rule = vRecur.from_ical(text)
        if len(rule) != len(text.split(";")) or any(len(values) != 1 for key, values in rule.items() if key != "BYDAY"):
            return None
        freq = rule["FREQ"][0]
        if freq not in {"DAILY", "WEEKLY", "MONTHLY", "YEARLY"}:
            return None
        allowed = {"FREQ", "INTERVAL", "UNTIL", "COUNT"}
        if freq == "WEEKLY":
            allowed.add("BYDAY")
        if freq == "MONTHLY":
            allowed.add("BYMONTHDAY")
        if set(rule) - allowed or ("UNTIL" in rule and "COUNT" in rule):
            return None
        result = normalize_ical_rule(rule)
        if not result or result.setdefault("interval", 1) < 1 or result.get("count", 1) < 1:
            return None
        if not 1 <= result.get("bymonthday", 1) <= 31:
            return None
        if len(result.get("byday", [])) != len(result.get("byweekday", [])):
            return None
        return result
    except (IndexError, KeyError, TypeError, ValueError, OverflowError):
        return None


def _content_from_values(
    raw_content: str, is_checklist: str, kind: str
) -> tuple[str | None, list[tuple[str, bool]]]:
    text = raw_content.replace("\r\n", "\n").replace("\r", "\n")
    if is_checklist.lower() not in {"y", "true", "1"} and kind.upper() != "CHECKLIST":
        return text or None, []
    prose = []
    items = []
    for line in text.split("\n"):
        match = CHECKBOX.fullmatch(line.strip())
        if match:
            items.append((match[2], match[1] in {"▪", "☑", "[x]", "[X]"}))
        else:
            prose.append(line)
    return "\n".join(prose).strip() or None, items


def _content(row: dict[str, str]) -> tuple[str | None, list[tuple[str, bool]]]:
    return _content_from_values(
        _pick(row, "Content", "Description", "内容"),
        _pick(row, "Is Check list"),
        _pick(row, "Kind"),
    )


def _parse_rows(
    rows: list[dict[str, str]], user_id: UUID
) -> tuple[list[_ParsedParentRow], list[_ParsedChildRow], int]:
    parents: list[_ParsedParentRow] = []
    children: list[_ParsedChildRow] = []
    skipped = 0

    for row in rows:
        title = _pick_normalized(row, "task name", "title", "task", "任务名称", "标题")
        if not title:
            skipped += 1
            continue
        source_id = _pick_normalized(row, "task id", "taskid", "id")
        parent_source_id = _pick_normalized(row, "parent id", "parentid")
        completed_raw = _pick_normalized(row, "completed time", "completed date", "完成时间")
        status = _status_from_values(_pick_normalized(row, "status", "状态"), completed_raw)

        if parent_source_id and parent_source_id != "0":
            position = len(children)
            children.append(
                _ParsedChildRow(
                    position=position,
                    title=title,
                    child_id=uuid5(
                        user_id,
                        f"ticktick:subtask:{source_id or f'{parent_source_id}:{position}:{title}'}",
                    ),
                    parent_task_id=uuid5(user_id, f"ticktick:task:{parent_source_id}"),
                    is_completed=status == "completed",
                )
            )
            continue

        due_at = _parse_datetime(_pick_normalized(row, "due date", "due", "截止日期"))
        start_at = _parse_datetime(_pick_normalized(row, "start date", "start"))
        completed_at = _parse_datetime(completed_raw)
        try:
            priority = int(_pick_normalized(row, "priority") or 0)
        except ValueError:
            priority = 0
        # TickTick exports commonly use 0/1/3/5, map those values onto DailyOS 0-3.
        priority = {0: 0, 1: 1, 3: 2, 5: 3}.get(priority, min(3, max(0, priority)))
        tag_names = tuple(
            filter(
                None,
                (
                    part.strip()
                    for part in _pick_normalized(row, "tags", "标签").replace(";", ",").split(",")
                ),
            )
        )
        parents.append(
            _ParsedParentRow(
                position=len(parents),
                title=title,
                task_id=uuid5(user_id, f"ticktick:task:{source_id}") if source_id else None,
                folder_name=_pick_normalized(row, "folder name", "文件夹"),
                list_name=_pick_normalized(row, "list name", "list", "folder", "清单名称", "清单"),
                due_at=due_at,
                tag_names=tag_names,
                status=status,
                completed_at=completed_at if status == "completed" else None,
                start_at=start_at,
                end_at=due_at if start_at and due_at and due_at > start_at else None,
                raw_content=_pick_normalized(row, "content", "description", "内容"),
                is_checklist=_pick_normalized(row, "is check list"),
                kind=_pick_normalized(row, "kind"),
                priority=priority,
                reminder_offsets=_reminder_offsets(_pick_normalized(row, "reminder")),
                rrule=_repeat(_pick_normalized(row, "repeat")),
                is_all_day=_pick_normalized(row, "is all day").lower() in {"true", "yes", "1"},
                timezone=_pick_normalized(row, "time zone", "timezone") or None,
                note=_pick_normalized(row, "notes", "note", "memo", "备注"),
            )
        )

    return parents, children, skipped


@router.post("/ticktick-csv")
async def import_ticktick_csv(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    if file.size is not None and file.size > MAX_TICKTICK_CSV_BYTES:
        raise HTTPException(413, "Payload Too Large")
    raw = bytearray()
    while chunk := await file.read(64 * 1024):
        if len(raw) + len(chunk) > MAX_TICKTICK_CSV_BYTES:
            raise HTTPException(413, "Payload Too Large")
        raw.extend(chunk)
    rows = _read_rows(raw)
    del raw
    parent_rows, child_rows, skipped = _parse_rows(rows, user.id)
    del rows

    if not parent_rows and not child_rows:
        return {"imported": 0, "skipped": skipped}

    await acquire_user_sync_lock(session, user.id)
    projects: dict[tuple[str, bool, UUID | None], Project] = {}
    tags: dict[str, Tag] = {}
    seen_task_ids: set[UUID] = set()
    active_task_ids: set[UUID] = set()
    checklist_sizes: dict[UUID, int] = {}
    checklist_count = 0
    # Keep sync changes in CSV order while flushing each entity type in batches.
    parent_changes: list[list[tuple[str, SyncEntity]]] = [[] for _ in parent_rows]

    # Phase 1: Batch-prefetch active projects and create missing folders, then lists.
    project_names = list(
        dict.fromkeys(
            name
            for row in parent_rows
            for name in (row.folder_name, row.list_name)
            if name
        )
    )
    for name_chunk in batched(project_names, PREFETCH_CHUNK_SIZE):
        existing_projects = await session.scalars(
            select(Project)
            .where(
                Project.user_id == user.id,
                Project.name.in_(name_chunk),
                Project.deleted_at.is_(None),
            )
            .order_by(Project.sort_order, Project.created_at)
        )
        for project in existing_projects:
            projects.setdefault((project.name, project.is_folder, project.parent_id), project)

    new_folders: list[Project] = []
    for row in parent_rows:
        if row.folder_name and (row.folder_name, True, None) not in projects:
            folder = Project(user_id=user.id, name=row.folder_name, is_folder=True, parent_id=None)
            projects[(row.folder_name, True, None)] = folder
            new_folders.append(folder)
            parent_changes[row.position].append(("project", folder))
    if new_folders:
        session.add_all(new_folders)
        await session.flush()

    new_lists: list[Project] = []
    for row in parent_rows:
        if not row.list_name:
            continue
        parent_id = projects[(row.folder_name, True, None)].id if row.folder_name else None
        key = (row.list_name, False, parent_id)
        if key not in projects:
            project = Project(user_id=user.id, name=row.list_name, is_folder=False, parent_id=parent_id)
            projects[key] = project
            new_lists.append(project)
            parent_changes[row.position].append(("project", project))
    if new_lists:
        session.add_all(new_lists)
        await session.flush()

    # Phase 2: Batch-prefetch existing tasks (by ID for parent/child rows, and by title for source-less rows).
    lookup_task_ids = list(
        dict.fromkeys(
            [
                *(row.task_id for row in parent_rows if row.task_id is not None),
                *(child.parent_task_id for child in child_rows),
            ]
        )
    )
    for id_chunk in batched(lookup_task_ids, PREFETCH_CHUNK_SIZE):
        for task_id, owner_id, deleted_at in await session.execute(
            select(Task.id, Task.user_id, Task.deleted_at).where(Task.id.in_(id_chunk))
        ):
            seen_task_ids.add(task_id)
            if owner_id == user.id and deleted_at is None:
                active_task_ids.add(task_id)

    existing_sourceless_keys: set[tuple[UUID | None, str, datetime | None]] = set()
    sourceless_titles = list(
        dict.fromkeys(row.title for row in parent_rows if row.task_id is None)
    )
    for title_chunk in batched(sourceless_titles, PREFETCH_CHUNK_SIZE):
        for project_id, title, due_at in await session.execute(
            select(Task.project_id, Task.title, Task.due_at).where(
                Task.user_id == user.id,
                Task.title.in_(title_chunk),
                Task.deleted_at.is_(None),
            )
        ):
            existing_sourceless_keys.add((project_id, title, _normalize_utc(due_at)))

    # Filter parent rows, deduplicating against existing DB rows and earlier rows in this CSV.
    pending_parents: list[tuple[_ParsedParentRow, UUID | None, str | None, list[tuple[str, bool]]]] = []
    for row in parent_rows:
        folder_id = projects[(row.folder_name, True, None)].id if row.folder_name else None
        project_id = projects[(row.list_name, False, folder_id)].id if row.list_name else None
        sourceless_key = (project_id, row.title, _normalize_utc(row.due_at))
        if row.task_id is None:
            duplicate = sourceless_key in existing_sourceless_keys
        else:
            duplicate = row.task_id in seen_task_ids
            seen_task_ids.add(row.task_id)
        if duplicate:
            skipped += 1
            continue
        existing_sourceless_keys.add(sourceless_key)

        content, checklist = _content_from_values(row.raw_content, row.is_checklist, row.kind)
        checklist_count += len(checklist)
        if checklist_count > MAX_TICKTICK_CSV_ROWS:
            raise HTTPException(413, "CSV checklist item limit exceeded")
        pending_parents.append((row, project_id, content, checklist))

    # Phase 3: Batch-prefetch active tags and create missing tags for accepted parent rows.
    tag_first_row: dict[str, int] = {}
    for row, _, _, _ in pending_parents:
        for tag_name in row.tag_names:
            tag_first_row.setdefault(tag_name, row.position)
    for tag_chunk in batched(tag_first_row, PREFETCH_CHUNK_SIZE):
        for tag in await session.scalars(
            select(Tag).where(
                Tag.user_id == user.id,
                Tag.name.in_(tag_chunk),
                Tag.deleted_at.is_(None),
            )
        ):
            tags[tag.name] = tag

    new_tags: list[Tag] = []
    for tag_name, position in tag_first_row.items():
        if tag_name not in tags:
            tag = Tag(user_id=user.id, name=tag_name)
            tags[tag_name] = tag
            new_tags.append(tag)
            parent_changes[position].append(("tag", tag))
    if new_tags:
        session.add_all(new_tags)
        await session.flush()

    # Phase 4: Stage and flush parent tasks, checklist subtasks, and notes in bounded batches.
    for parent_batch in batched(pending_parents, WRITE_BATCH_SIZE):
        batch_tasks: list[tuple[_ParsedParentRow, Task, list[tuple[str, bool]]]] = []
        for row, project_id, content, checklist in parent_batch:
            tag_ids = [str(tags[tag_name].id) for tag_name in row.tag_names]
            task = Task(
                user_id=user.id,
                id=row.task_id,
                project_id=project_id,
                title=row.title,
                content=content,
                priority=row.priority,
                status=row.status,
                completed_at=row.completed_at,
                due_at=row.due_at,
                start_at=row.start_at,
                end_at=row.end_at,
                reminder_offsets_json=row.reminder_offsets,
                rrule_json=row.rrule,
                is_all_day=row.is_all_day,
                timezone=row.timezone,
                tag_ids_json=tag_ids,
            )
            batch_tasks.append((row, task, checklist))

        session.add_all([task for _, task, _ in batch_tasks])
        await session.flush()

        batch_subtasks: list[Subtask] = []
        batch_comments: list[TaskComment] = []
        for row, task, checklist in batch_tasks:
            row_changes = parent_changes[row.position]
            row_changes.append(("task", task))
            active_task_ids.add(task.id)
            if checklist:
                checklist_sizes[task.id] = len(checklist)
                subtasks = [
                    Subtask(
                        user_id=user.id,
                        task_id=task.id,
                        title=item,
                        is_completed=checked,
                        sort_order=index,
                    )
                    for index, (item, checked) in enumerate(checklist)
                ]
                batch_subtasks.extend(subtasks)
                row_changes.extend(("subtask", subtask) for subtask in subtasks)
            if row.note:
                comment = TaskComment(user_id=user.id, task_id=task.id, content=row.note)
                batch_comments.append(comment)
                row_changes.append(("task_comment", comment))

        if batch_subtasks or batch_comments:
            session.add_all(batch_subtasks)
            session.add_all(batch_comments)
            await session.flush()

    # Phase 5: Batch-prefetch existing child subtasks and flush new child subtasks in bounded batches.
    pending_children: list[Subtask] = []
    if child_rows:
        existing_subtask_ids: set[UUID] = set()
        for child_id_chunk in batched(
            dict.fromkeys(child.child_id for child in child_rows), PREFETCH_CHUNK_SIZE
        ):
            existing_subtask_ids.update(
                await session.scalars(
                    select(Subtask.id).where(Subtask.id.in_(child_id_chunk))
                )
            )

        for child in child_rows:
            if child.parent_task_id not in active_task_ids or child.child_id in existing_subtask_ids:
                skipped += 1
                continue
            existing_subtask_ids.add(child.child_id)
            pending_children.append(
                Subtask(
                    id=child.child_id,
                    user_id=user.id,
                    task_id=child.parent_task_id,
                    title=child.title,
                    is_completed=child.is_completed,
                    sort_order=checklist_sizes.get(child.parent_task_id, 0) + child.position,
                )
            )

        for child_batch in batched(pending_children, WRITE_BATCH_SIZE):
            session.add_all(child_batch)
            await session.flush()

    changes = [
        record_change(session, entity_type, entity)
        for row_changes in parent_changes
        for entity_type, entity in row_changes
    ]
    changes.extend(record_change(session, "subtask", child) for child in pending_children)
    await commit_changes(session, changes, ws_hub=ws_hub)
    return {"imported": len(pending_parents) + len(pending_children), "skipped": skipped}
