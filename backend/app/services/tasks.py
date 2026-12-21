"""Shared domain service for tasks, subtasks, comments, calendar views, and schedule analytics."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from datetime import date, datetime, time, timedelta
from itertools import combinations
from typing import Any, NamedTuple
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import FocusSession, Project, Subtask, SyncChangelog, Tag, Task, TaskComment, UserPreference
from app.services.domain_common import (
    ValidationError,
    active_query,
    analytics_dates,
    bump_version,
    create_entity,
    get_active,
    in_date_window,
    require_active,
    resolve_active_hours,
    resolve_timezone,
    soft_delete_entity,
    update_entity,
    utc_datetime,
)
from app.services.focus import get_focus_totals
from app.services.lunar_holiday import date_metadata
from app.services.reminders import default_reminder_offsets
from app.services.sync_engine import (
    TaskStatus,
    acquire_user_sync_lock,
    commit_changes,
    commit_entity,
    normalize_task_completion,
    record_change,
    record_task_recurrence,
)


class _ScheduleInterval(NamedTuple):
    task_id: str
    title: str
    start: datetime
    end: datetime


def normalize_reminder_offsets(reminder_offsets: list[int]) -> list[int]:
    for value in reminder_offsets:
        if not isinstance(value, int) or isinstance(value, bool):
            raise ValidationError("reminder_offsets values must be integers")
        if not 0 <= value <= 10080:
            raise ValidationError("reminder_offsets values must be between 0 and 10080 minutes")
    return sorted(set(reminder_offsets))


async def validate_task_links(
    session: AsyncSession, user_id: UUID, project_id: UUID | None, tag_ids: list[UUID] | None,
) -> None:
    if project_id is not None:
        project = await get_active(session, Project, user_id, project_id)
        if project is None:
            raise ValidationError("project_id does not identify an active project")
    if tag_ids:
        tags = await session.scalars(active_query(Tag, user_id).where(Tag.id.in_(tag_ids)))
        if {tag.id for tag in tags} != set(tag_ids):
            raise ValidationError("tag_ids must identify active tags owned by the user")


async def _prepare_task(session: AsyncSession, user_id: UUID, data: dict[str, Any]) -> Task:
    project_id = data.get("project_id") or None
    tag_ids = data.get("tag_ids")
    await validate_task_links(session, user_id, project_id, tag_ids)
    due_at = data.get("due_at")
    start_at = data.get("start_at")
    end_at = data.get("end_at")
    task = Task(
        user_id=user_id,
        title=data["title"],
        content=data.get("content"),
        project_id=project_id,
        priority=data.get("priority", 0),
        due_at=utc_datetime(due_at) if due_at else None,
        start_at=utc_datetime(start_at) if start_at else None,
        end_at=utc_datetime(end_at) if end_at else None,
        tag_ids_json=[str(tag_id) for tag_id in tag_ids or []],
        status="todo",
    )
    if data.get("is_all_day") is not None:
        task.is_all_day = data["is_all_day"]
    if data.get("rrule_json") is not None:
        task.rrule_json = data["rrule_json"]
    if data.get("timezone") is not None:
        task.timezone = data["timezone"]
    reminder_offsets = data.get("reminder_offsets")
    if reminder_offsets is not None:
        task.reminder_offsets_json = normalize_reminder_offsets(reminder_offsets)
    else:
        task.reminder_offsets_json = default_reminder_offsets(task.start_at, task.due_at)
    return task


async def _insert_task(
    session: AsyncSession, task: Task, subtasks: list[str] | None, changes: list[SyncChangelog],
) -> tuple[Task, list[Subtask]]:
    session.add(task)
    await session.flush()
    changes.append(record_change(session, "task", task))
    children = [
        Subtask(user_id=task.user_id, task_id=task.id, title=title, sort_order=index)
        for index, title in enumerate(subtasks or [])
    ]
    if children:
        session.add_all(children)
        await session.flush()
        changes.extend(record_change(session, "subtask", child) for child in children)
    return task, children


async def _apply_task_update(session: AsyncSession, task: Task, data: dict[str, Any]) -> bool:
    project_id = data.get("project_id")
    tag_ids = data.get("tag_ids")
    await validate_task_links(session, task.user_id, project_id or None, tag_ids)
    updates: dict[str, Any] = {}
    for key in ("title", "content", "priority", "status", "is_all_day", "rrule_json", "timezone"):
        value = data.get(key)
        if value is not None:
            updates[key] = value
    if project_id is not None:
        updates["project_id"] = project_id or None
    if tag_ids is not None:
        updates["tag_ids_json"] = [str(tag_id) for tag_id in tag_ids]
    reminder_offsets = data.get("reminder_offsets")
    if reminder_offsets is not None:
        updates["reminder_offsets_json"] = normalize_reminder_offsets(reminder_offsets)
    for key in ("due_at", "start_at", "end_at"):
        value = data.get(key)
        if value is not None:
            updates[key] = utc_datetime(value) if value else None

    repeat_task = data.get("status") == "completed" and task.status != "completed"
    for key, value in updates.items():
        setattr(task, key, value)
    bump_version(task)
    return repeat_task


async def list_tasks(
    session: AsyncSession,
    user_id: UUID,
    *,
    status: TaskStatus | None = None,
    project_id: UUID | None = None,
    include_completed: bool = False,
    query: str | None = None,
    tag_ids: list[UUID] | None = None,
    priority: int | None = None,
    due_from: datetime | None = None,
    due_to: datetime | None = None,
    unscheduled_only: bool = False,
    offset: int = 0,
    limit: int | None = None,
    require_active_project: bool = False,
) -> list[Task]:
    due_start = utc_datetime(due_from) if due_from else None
    due_end = utc_datetime(due_to) if due_to else None
    if due_start is not None and due_end is not None and due_start > due_end:
        raise ValidationError("due_from must be on or before due_to")

    stmt = active_query(Task, user_id)
    if status is not None:
        stmt = stmt.where(Task.status == status)
    elif not include_completed:
        stmt = stmt.where(Task.status != "abandoned")
    if project_id:
        if require_active_project:
            stmt = stmt.where(Task.project_id == project_id, Project.deleted_at.is_(None)).join(
                Project, (Project.id == Task.project_id) & (Project.user_id == Task.user_id)
            )
        else:
            stmt = stmt.where(Task.project_id == project_id)
    if term := (query or "").strip():
        stmt = stmt.where(or_(
            Task.title.icontains(term, autoescape=True),
            Task.content.icontains(term, autoescape=True),
        ))
    if priority is not None:
        stmt = stmt.where(Task.priority == priority)
    if due_start is not None:
        stmt = stmt.where(Task.due_at >= due_start)
    if due_end is not None:
        stmt = stmt.where(Task.due_at <= due_end)
    if tag_ids:
        required_tags = sorted({str(tag_id) for tag_id in tag_ids})
        if session.get_bind().dialect.name == "sqlite":
            task_tags = func.json_each(Task.tag_ids_json).table_valued("value")
            matching_tags = select(func.count(task_tags.c.value.distinct())).where(
                task_tags.c.value.in_(required_tags)
            ).scalar_subquery()
            stmt = stmt.where(matching_tags == len(required_tags))
        else:
            stmt = stmt.where(Task.tag_ids_json.contains(required_tags))
    if unscheduled_only:
        stmt = stmt.where(Task.start_at.is_(None), Task.due_at.is_(None))

    if limit is not None:
        stmt = stmt.order_by(Task.sort_order, Task.created_at, Task.id).offset(offset).limit(limit)
    else:
        stmt = stmt.order_by(Task.sort_order, Task.created_at)
    return list((await session.scalars(stmt)).all())


async def get_task_with_relations(
    session: AsyncSession,
    user_id: UUID,
    task_id: UUID,
    *,
    include_comments: bool = True,
    missing_ok: bool = False,
) -> tuple[Task, list[Subtask], list[TaskComment]] | None:
    if missing_ok:
        task = await get_active(session, Task, user_id, task_id)
        if task is None:
            return None
    else:
        task = await require_active(session, Task, user_id, task_id)
    subtasks = list((await session.scalars(
        active_query(Subtask, user_id)
        .where(Subtask.task_id == task.id)
        .order_by(Subtask.sort_order)
    )).all())
    comments: list[TaskComment] = []
    if include_comments:
        comments = list((await session.scalars(
            active_query(TaskComment, user_id)
            .where(TaskComment.task_id == task.id)
            .order_by(TaskComment.created_at)
        )).all())
    return task, subtasks, comments


async def create_task_from_dict(
    session: AsyncSession, user_id: UUID, values: dict[str, Any],
) -> Task:
    payload = dict(values)
    if not payload.get("title"):
        raise ValidationError("title is required")
    if "reminder_offsets_json" not in payload:
        payload["reminder_offsets_json"] = default_reminder_offsets(payload.get("start_at"), payload.get("due_at"))
    return await create_entity(session, Task, user_id, payload)


async def create_task_with_subtasks(
    session: AsyncSession, user_id: UUID, data: dict[str, Any],
) -> tuple[Task, list[Subtask]]:
    await acquire_user_sync_lock(session, user_id)
    task = await _prepare_task(session, user_id, data)
    changes: list[SyncChangelog] = []
    result = await _insert_task(session, task, data.get("subtasks"), changes)
    await commit_changes(session, changes)
    return result


async def batch_create_tasks(
    session: AsyncSession, user_id: UUID, items: list[dict[str, Any]],
) -> tuple[list[tuple[Task, list[Subtask]]], list[dict[str, Any]]]:
    await acquire_user_sync_lock(session, user_id)
    prepared: list[tuple[Task, list[str] | None]] = []
    failures: list[dict[str, Any]] = []
    for index, item in enumerate(items):
        try:
            task = await _prepare_task(session, user_id, item)
        except ValueError as exc:
            failures.append({"index": index, "error": str(exc)})
        else:
            prepared.append((task, item.get("subtasks")))
    if failures:
        return [], failures

    changes: list[SyncChangelog] = []
    created = [await _insert_task(session, task, subtasks, changes) for task, subtasks in prepared]
    await commit_changes(session, changes)
    return created, []


async def update_task_from_dict(
    session: AsyncSession, user_id: UUID, task_id: UUID, data: dict[str, Any],
) -> Task:
    row = await require_active(session, Task, user_id, task_id, for_write=True)
    was_completed = row.status == "completed"
    update_entity(row, data)
    await commit_entity(session, row, repeat_task=row.status == "completed" and not was_completed)
    return row


async def update_task_fields(
    session: AsyncSession, user_id: UUID, task_id: UUID, data: dict[str, Any],
) -> Task | None:
    await acquire_user_sync_lock(session, user_id)
    task = await get_active(session, Task, user_id, task_id)
    if task is None:
        return None
    repeat_task = await _apply_task_update(session, task, data)
    await commit_entity(session, task, repeat_task=repeat_task)
    return task


async def batch_update_tasks(
    session: AsyncSession, user_id: UUID, items: list[dict[str, Any]],
) -> tuple[list[Task], list[str], list[dict[str, Any]]]:
    await acquire_user_sync_lock(session, user_id)
    changes: list[SyncChangelog] = []
    updated: list[Task] = []
    not_found: list[str] = []
    failures: list[dict[str, Any]] = []
    for index, item in enumerate(items):
        task_id = item["task_id"]
        task = await get_active(session, Task, user_id, task_id)
        if task is None:
            not_found.append(str(task_id))
            continue
        try:
            repeat_task = await _apply_task_update(session, task, item)
        except ValueError as exc:
            failures.append({"index": index, "task_id": str(task_id), "error": str(exc)})
            continue

        # Use commit_entity's completion and recurrence steps before the batch commit.
        normalize_task_completion(task, newly_completed=repeat_task)
        await session.flush()
        await session.refresh(task)
        changes.append(record_change(session, "task", task))
        if repeat_task:
            changes.extend(await record_task_recurrence(session, task))
        updated.append(task)

    if changes:
        await commit_changes(session, changes)
    return updated, not_found, failures


async def abandon_task(session: AsyncSession, user_id: UUID, task_id: UUID) -> Task:
    row = await require_active(session, Task, user_id, task_id, for_write=True)
    update_entity(row, {"status": "abandoned"})
    await commit_entity(session, row)
    return row


async def set_task_status(
    session: AsyncSession, user_id: UUID, task_id: UUID, status: TaskStatus,
) -> Task | None:
    await acquire_user_sync_lock(session, user_id)
    task = await get_active(session, Task, user_id, task_id)
    if task is None:
        return None
    if task.status == status and (status == "completed" or task.completed_at is None):
        return task
    task.status = status
    bump_version(task)
    await commit_entity(session, task, repeat_task=status == "completed")
    return task


async def delete_task(
    session: AsyncSession, user_id: UUID, task_id: UUID, *, missing_ok: bool = False,
) -> bool:
    if missing_ok:
        await acquire_user_sync_lock(session, user_id)
        row = await get_active(session, Task, user_id, task_id)
        if row is None:
            return False
    else:
        row = await require_active(session, Task, user_id, task_id, for_write=True)
    await soft_delete_entity(session, row)
    return True


async def _get_active_subtask_on_active_task(
    session: AsyncSession, user_id: UUID, subtask_id: UUID,
) -> Subtask | None:
    return await session.scalar(
        active_query(Subtask, user_id)
        .join(Task, Task.id == Subtask.task_id)
        .where(Subtask.id == subtask_id, Task.user_id == user_id, Task.deleted_at.is_(None))
    )


async def get_subtask(session: AsyncSession, user_id: UUID, subtask_id: UUID) -> Subtask:
    return await require_active(session, Subtask, user_id, subtask_id)


async def create_subtask_from_dict(
    session: AsyncSession, user_id: UUID, task_id: UUID, data: dict[str, Any],
) -> Subtask:
    await require_active(session, Task, user_id, task_id)
    payload = {**data, "task_id": task_id}
    return await create_entity(session, Subtask, user_id, payload)


async def create_subtask(
    session: AsyncSession, user_id: UUID, task_id: UUID, *, title: str, sort_order: int = 0,
) -> Subtask:
    await acquire_user_sync_lock(session, user_id)
    task = await get_active(session, Task, user_id, task_id)
    if task is None:
        raise ValidationError("task_id does not identify an active task")
    subtask = Subtask(user_id=user_id, task_id=task_id, title=title, sort_order=sort_order)
    session.add(subtask)
    await commit_entity(session, subtask)
    return subtask


async def update_subtask_from_dict(
    session: AsyncSession, user_id: UUID, subtask_id: UUID, data: dict[str, Any],
) -> Subtask:
    row = await require_active(session, Subtask, user_id, subtask_id, for_write=True)
    update_entity(row, data)
    await commit_entity(session, row)
    return row


async def update_active_subtask(
    session: AsyncSession,
    user_id: UUID,
    subtask_id: UUID,
    *,
    title: str | None = None,
    is_completed: bool | None = None,
    sort_order: int | None = None,
) -> Subtask:
    await acquire_user_sync_lock(session, user_id)
    subtask = await _get_active_subtask_on_active_task(session, user_id, subtask_id)
    if subtask is None:
        raise ValidationError("subtask_id does not identify an active subtask on an active task")
    if title is not None:
        subtask.title = title
    if is_completed is not None:
        subtask.is_completed = is_completed
    if sort_order is not None:
        subtask.sort_order = sort_order
    bump_version(subtask)
    await commit_entity(session, subtask)
    return subtask


async def toggle_active_subtask(
    session: AsyncSession,
    user_id: UUID,
    subtask_id: UUID,
    *,
    is_completed: bool | None = None,
) -> Subtask | None:
    await acquire_user_sync_lock(session, user_id)
    subtask = await _get_active_subtask_on_active_task(session, user_id, subtask_id)
    if subtask is None:
        return None
    subtask.is_completed = not subtask.is_completed if is_completed is None else is_completed
    bump_version(subtask)
    await commit_entity(session, subtask)
    return subtask


async def delete_subtask(
    session: AsyncSession,
    user_id: UUID,
    subtask_id: UUID,
    *,
    require_active_task: bool = False,
    include_inline_changes: bool = False,
) -> Subtask:
    if require_active_task:
        await acquire_user_sync_lock(session, user_id)
        row = await _get_active_subtask_on_active_task(session, user_id, subtask_id)
        if row is None:
            raise ValidationError("subtask_id does not identify an active subtask on an active task")
    else:
        row = await require_active(session, Subtask, user_id, subtask_id, for_write=True)
    await soft_delete_entity(session, row, include_inline_changes=include_inline_changes)
    return row


async def get_comment(session: AsyncSession, user_id: UUID, comment_id: UUID) -> TaskComment:
    return await require_active(session, TaskComment, user_id, comment_id)


async def create_comment_from_dict(
    session: AsyncSession, user_id: UUID, task_id: UUID, data: dict[str, Any], *, kind: str,
) -> TaskComment:
    await require_active(session, Task, user_id, task_id)
    payload = {**data, "task_id": task_id, "kind": kind}
    return await create_entity(session, TaskComment, user_id, payload)


async def add_comment(
    session: AsyncSession, user_id: UUID, task_id: UUID, *, content: str, kind: str = "comment",
) -> TaskComment | None:
    await acquire_user_sync_lock(session, user_id)
    task = await get_active(session, Task, user_id, task_id)
    if task is None:
        return None
    comment = TaskComment(user_id=user_id, task_id=task.id, content=content, kind=kind)
    session.add(comment)
    await session.flush()
    await commit_changes(session, [record_change(session, "task_comment", comment)])
    return comment


async def update_comment(
    session: AsyncSession, user_id: UUID, comment_id: UUID, data: dict[str, Any],
) -> TaskComment:
    row = await require_active(session, TaskComment, user_id, comment_id, for_write=True)
    update_entity(row, data)
    await commit_entity(session, row)
    return row


async def delete_comment(session: AsyncSession, user_id: UUID, comment_id: UUID) -> None:
    row = await require_active(session, TaskComment, user_id, comment_id, for_write=True)
    await soft_delete_entity(session, row)


async def list_comments(
    session: AsyncSession, user_id: UUID, task_id: UUID,
) -> list[TaskComment]:
    statement = (
        active_query(TaskComment, user_id)
        .join(Task, Task.id == TaskComment.task_id)
        .where(TaskComment.task_id == task_id, Task.user_id == user_id, Task.deleted_at.is_(None))
        .order_by(TaskComment.created_at)
    )
    return list((await session.scalars(statement)).all())


async def get_calendar_week_view(
    session: AsyncSession, user_id: UUID, start: date,
) -> dict[str, Any]:
    start_day = start - timedelta(days=start.weekday())
    end_day = start_day + timedelta(days=7)
    start_dt = datetime.combine(start_day, time.min)
    end_dt = datetime.combine(end_day, time.min)
    tasks = list((await session.scalars(
        active_query(Task, user_id)
        .where(
            Task.status != "abandoned",
            or_(
                and_(Task.start_at >= start_dt, Task.start_at < end_dt),
                and_(Task.due_at >= start_dt, Task.due_at < end_dt),
                and_(Task.start_at.is_(None), Task.due_at.is_(None)),
            ),
        )
        .order_by(Task.start_at, Task.sort_order)
    )).all())
    mode = "tag"
    preference = await session.get(UserPreference, user_id)
    if preference:
        mode = preference.prefs_json.get("weekColorMode", "tag")
    projects = {
        row.id: row
        for row in (await session.scalars(active_query(Project, user_id))).all()
    }
    tags = {
        str(row.id): row
        for row in (await session.scalars(active_query(Tag, user_id))).all()
    }
    sessions = list((await session.scalars(
        active_query(FocusSession, user_id).where(
            FocusSession.started_at >= start_dt, FocusSession.started_at < end_dt,
        )
    )).all())
    return {
        "start_day": start_day,
        "end_day": end_day,
        "color_mode": mode,
        "tasks": tasks,
        "projects": projects,
        "tags": tags,
        "sessions": sessions,
        "days": [date_metadata(start_day + timedelta(days=i)) for i in range(7)],
    }


def _open_todo_query(user_id: UUID):
    return active_query(Task, user_id).where(Task.status == "todo")


async def get_today_tasks(
    session: AsyncSession, user_id: UUID, *, day: date | None = None, timezone: str | None = None,
) -> tuple[date, ZoneInfo, list[Task], int]:
    zone = await resolve_timezone(session, user_id, timezone)
    today = day or datetime.now(zone).date()
    start = utc_datetime(datetime.combine(today, time.min, zone))
    end = utc_datetime(datetime.combine(today + timedelta(days=1), time.min, zone))
    open_tasks = _open_todo_query(user_id)
    tasks = list((await session.scalars(
        open_tasks.where(Task.due_at >= start, Task.due_at < end).order_by(Task.due_at).limit(500)
    )).all())
    overdue_count = await session.scalar(
        open_tasks.where(Task.due_at < start).with_only_columns(func.count(Task.id))
    )
    return today, zone, tasks, int(overdue_count or 0)


async def get_mcp_week_view(
    session: AsyncSession, user_id: UUID, *, week_start: date | None = None, timezone: str | None = None,
) -> tuple[date, ZoneInfo, list[Task], dict[str, Tag], list[dict[str, Any]]]:
    zone = await resolve_timezone(session, user_id, timezone)
    today = datetime.now(zone).date()
    start_day = week_start or today - timedelta(days=today.weekday())
    start = utc_datetime(datetime.combine(start_day, time.min, zone))
    end = utc_datetime(datetime.combine(start_day + timedelta(days=7), time.min, zone))
    tasks = list((await session.scalars(
        _open_todo_query(user_id).where(Task.due_at >= start, Task.due_at < end).order_by(Task.due_at)
    )).all())
    tags = list((await session.scalars(active_query(Tag, user_id))).all())
    tag_map = {str(tag.id): tag for tag in tags}
    days = [date_metadata(start_day + timedelta(days=offset)) for offset in range(7)]
    for day in days:
        day["holiday_name"], day["holiday"] = day["holiday"], bool(day["holiday"])
    return start_day, zone, tasks, tag_map, days


async def get_overdue_tasks(
    session: AsyncSession, user_id: UUID, *, timezone: str | None = None,
) -> tuple[ZoneInfo, list[Task]]:
    zone = await resolve_timezone(session, user_id, timezone)
    today = utc_datetime(datetime.combine(datetime.now(zone).date(), time.min, zone))
    tasks = list((await session.scalars(
        _open_todo_query(user_id).where(Task.due_at < today).order_by(Task.due_at).limit(500)
    )).all())
    return zone, tasks


def _schedule_conflicts(intervals: list[_ScheduleInterval], zone: ZoneInfo) -> list[dict[str, Any]]:
    overlaps = []
    for first, second in combinations(sorted(intervals, key=lambda interval: interval.task_id), 2):
        start = max(first.start, second.start)
        end = min(first.end, second.end)
        if start < end:
            overlaps.append((start, first, second, end))
    overlaps.sort(key=lambda overlap: (overlap[0], overlap[1].task_id))
    return [
        {
            "tasks": [first.task_id, second.task_id],
            "titles": [first.title, second.title],
            "overlap_seconds": int((end - start).total_seconds()),
            "overlap_start": start.astimezone(zone).isoformat(),
            "overlap_end": end.astimezone(zone).isoformat(),
        }
        for start, first, second, end in overlaps
    ]


def _schedule_free_windows(
    intervals: list[_ScheduleInterval], days: Iterable[date], zone: ZoneInfo, hours: tuple[time, time],
) -> list[dict[str, Any]]:
    intervals_by_start = sorted(intervals, key=lambda interval: interval.start)
    result = []
    for day in days:
        core_start = utc_datetime(datetime.combine(day, hours[0], zone))
        core_end = utc_datetime(datetime.combine(day, hours[1], zone))
        cursor = core_start
        gaps = []
        for interval in intervals_by_start:
            if interval.start >= core_end:
                break
            if interval.end <= cursor:
                continue
            if cursor < interval.start:
                gaps.append((cursor, interval.start))
            cursor = min(interval.end, core_end)
            if cursor >= core_end:
                break
        if cursor < core_end:
            gaps.append((cursor, core_end))

        windows = [
            {
                "start": start.astimezone(zone).isoformat(),
                "end": end.astimezone(zone).isoformat(),
                "minutes": (end - start).total_seconds() / 60,
            }
            for start, end in gaps
        ]
        result.append({"date": day.isoformat(), "windows": windows})
    return result


async def analyze_schedule(
    session: AsyncSession,
    user_id: UUID,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    timezone: str | None = None,
    active_hours_start: str | None = None,
    active_hours_end: str | None = None,
) -> dict[str, Any]:
    by_status = dict.fromkeys(("todo", "completed", "abandoned"), 0)
    by_priority = dict.fromkeys(("0", "1", "2", "3"), 0)
    by_project: dict[str, int] = {}
    scheduled = unscheduled = overdue_count = total = 0
    intervals: list[_ScheduleInterval] = []
    planned_total = timedelta()
    planned_by_project: defaultdict[str, timedelta] = defaultdict(timedelta)
    planned_by_tag: defaultdict[str, timedelta] = defaultdict(timedelta)
    statement = active_query(Task, user_id).with_only_columns(
        Task.id, Task.title, Task.status, Task.priority, Task.start_at, Task.end_at,
        Task.due_at, Task.is_all_day, Task.project_id, Task.tag_ids_json,
    )

    zone = await resolve_timezone(session, user_id, timezone)
    hours = await resolve_active_hours(session, user_id, active_hours_start, active_hours_end)
    today = datetime.now(zone).date()
    start_date, end_date = analytics_dates(start_date, end_date, today, 7)
    due_by_day = {
        date.fromordinal(day): 0 for day in range(start_date.toordinal(), end_date.toordinal() + 1)
    }
    for task in await session.execute(statement):
        total += 1
        by_status[task.status] += 1
        by_priority[str(task.priority)] += 1
        project = str(task.project_id) if task.project_id is not None else "inbox"
        by_project[project] = by_project.get(project, 0) + 1
        start = utc_datetime(task.start_at) if task.start_at is not None else None
        due_at = task.due_at
        due_day = utc_datetime(due_at).astimezone(zone).date() if due_at is not None else None
        start_day = start.astimezone(zone).date() if start is not None else None
        if due_day in due_by_day:
            due_by_day[due_day] += 1
        if due_day in due_by_day or start_day in due_by_day:
            scheduled += 1
        if due_at is None and start is None:
            unscheduled += 1
        if task.status == "todo" and due_day is not None and due_day < start_date:
            overdue_count += 1

        if task.is_all_day or task.status == "abandoned" or start is None or task.end_at is None:
            continue
        end = utc_datetime(task.end_at)
        if end <= start:
            continue
        intervals.append(_ScheduleInterval(str(task.id), task.title, start, end))
        duration = end - start
        planned_total += duration
        planned_by_project[project] += duration
        for tag_id in dict.fromkeys(task.tag_ids_json or []):
            planned_by_tag[tag_id] += duration

    _, focus_seconds = await get_focus_totals(
        session, user_id, start_date=start_date, end_date=end_date, zone=zone,
    )
    tag_names = {}
    if planned_by_tag:
        tags = await session.execute(active_query(Tag, user_id).with_only_columns(Tag.id, Tag.name))
        tag_names = {str(tag_id): name for tag_id, name in tags}

    return {
        "total": total,
        "by_status": by_status,
        "by_priority": by_priority,
        "by_project": by_project,
        "scheduled": scheduled,
        "unscheduled": unscheduled,
        "per_day": [{"date": day.isoformat(), "due": count} for day, count in due_by_day.items()],
        "overdue_count": overdue_count,
        "focus_seconds": focus_seconds,
        "conflicts": _schedule_conflicts(intervals, zone),
        "free_windows": _schedule_free_windows(intervals, due_by_day, zone, hours),
        "planned_seconds": {
            "total": planned_total.total_seconds(),
            "by_project": {project: duration.total_seconds() for project, duration in planned_by_project.items()},
            "by_tag": {
                tag_id: {
                    "name": tag_names.get(tag_id),
                    "seconds": duration.total_seconds(),
                    "share": round(duration / planned_total, 4) if planned_total else None,
                }
                for tag_id, duration in planned_by_tag.items()
            },
        },
    }


async def get_execution_summary(
    session: AsyncSession,
    user_id: UUID,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    timezone: str | None = None,
) -> tuple[ZoneInfo, list[Task], int, int, int, dict[str, int]]:
    # Abandonment and legacy completions may only have the task's last update timestamp.
    status_at = func.coalesce(Task.completed_at, Task.updated_at)
    zone = await resolve_timezone(session, user_id, timezone)
    today = datetime.now(zone).date()
    start_date, end_date = analytics_dates(start_date, end_date, today, 30)
    today_start = utc_datetime(datetime.combine(today, time.min, zone))
    tasks_in_range = in_date_window(active_query(Task, user_id), status_at, start_date, end_date, zone)
    completed = list((await session.scalars(
        tasks_in_range.where(Task.status == "completed").order_by(status_at.desc(), Task.id),
    )).all())
    abandoned_count = int(await session.scalar(
        tasks_in_range.where(Task.status == "abandoned").with_only_columns(func.count(Task.id)),
    ) or 0)
    open_todo_count, overdue_count = (await session.execute(_open_todo_query(user_id).with_only_columns(
        func.count(Task.id), func.count(Task.id).filter(Task.due_at < today_start),
    ))).one()
    focus_sessions, focus_seconds = await get_focus_totals(
        session, user_id, start_date=start_date, end_date=end_date, zone=zone,
    )
    focus = {"sessions": focus_sessions, "total_seconds": focus_seconds}
    return zone, completed, abandoned_count, int(open_todo_count), int(overdue_count), focus
