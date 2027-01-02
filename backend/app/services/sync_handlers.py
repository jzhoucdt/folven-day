import logging
from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time
from typing import Any, Literal, cast, get_args
from uuid import UUID, uuid5
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import insert, select
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstanceState

from app.db import models
from app.services.lunar_holiday import next_occurrence
from app.services.reminders import default_reminder_offsets, reminder_anchor

logger = logging.getLogger(__name__)

ENTITY_MODELS: dict[str, type[models.SyncEntity]] = {
    "project": models.Project,
    "projects": models.Project,
    "tag": models.Tag,
    "tags": models.Tag,
    "task": models.Task,
    "tasks": models.Task,
    "subtask": models.Subtask,
    "subtasks": models.Subtask,
    "task_comment": models.TaskComment,
    "task_comments": models.TaskComment,
    "attachment": models.Attachment,
    "attachments": models.Attachment,
    "smart_filter": models.SmartFilter,
    "smart_filters": models.SmartFilter,
    "focus_session": models.FocusSession,
    "focus_sessions": models.FocusSession,
    "habit": models.Habit,
    "habits": models.Habit,
    "habit_checkin": models.HabitCheckin,
    "habit_checkins": models.HabitCheckin,
}
ACTIVE_FOCUS_STATUSES = ("running", "paused")
TaskStatus = Literal["todo", "completed", "abandoned"]
TASK_STATUSES = get_args(TaskStatus)
SYNC_MANAGED_FIELDS = {"id", "user_id", "version", "created_at", "updated_at", "deleted_at", "caldav_resource_name"}
ATTACHMENT_BLOB_FIELDS = {"size_bytes", "sha256", "storage_path", "mime_type"}

_ENTITY_DEFAULTS: dict[type[models.SyncEntity], tuple[tuple[str, Callable[[], Any]], ...]] = {
    models.Project: (
        ("sort_order", lambda: 0),
        ("is_folder", lambda: False),
    ),
    models.Tag: (
        ("opacity", lambda: 0.85),
        ("sort_order", lambda: 0),
    ),
    models.Task: (
        ("priority", lambda: 0),
        ("status", lambda: "todo"),
        ("is_all_day", lambda: False),
        ("is_pinned", lambda: False),
        ("tag_ids_json", list),
        ("reminder_offsets_json", list),
        ("sort_order", lambda: 0),
    ),
    models.Subtask: (
        ("is_completed", lambda: False),
        ("sort_order", lambda: 0),
    ),
    models.TaskComment: (
        ("kind", lambda: "comment"),
    ),
    models.SmartFilter: (
        ("sort_order", lambda: 0),
    ),
    models.FocusSession: (
        ("status", lambda: "running"),
        ("actual_seconds", lambda: 0),
    ),
    models.Habit: (
        ("target_count", lambda: 1),
        ("sort_order", lambda: 0),
    ),
    models.HabitCheckin: (
        ("count", lambda: 1),
    ),
}

_SYNC_CHANGELOG_INSERT_CHUNK_SIZE = 500


def _db_now(session: AsyncSession) -> datetime:
    now = datetime.now(UTC)
    if session.get_bind().dialect.name == "sqlite":
        return now.replace(tzinfo=None)
    return now


def _parse_value(column: Any, value: Any) -> Any:
    if value is None:
        return None
    python_type = column.type.python_type
    if python_type is UUID and not isinstance(value, UUID):
        return UUID(str(value))
    if python_type is datetime and isinstance(value, str):
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    if python_type is date and isinstance(value, str):
        return date.fromisoformat(value)
    if python_type is time and isinstance(value, str):
        return time.fromisoformat(value)
    return value


def is_valid_required_text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def serialize_entity(entity: models.SyncEntity) -> dict[str, Any]:
    result: dict[str, Any] = {}
    loaded_values = cast(InstanceState[models.SyncEntity], sa_inspect(entity)).dict
    for column in cast(Any, entity).__table__.columns:
        value = loaded_values.get(column.name)
        if isinstance(value, UUID):
            value = str(value)
        elif isinstance(value, (datetime, date, time)):
            if isinstance(value, datetime) and value.tzinfo is None and loaded_values.get("ical_uid"):
                # Imported timestamps are UTC, including naive values read back from SQLite.
                value = value.replace(tzinfo=UTC)
            value = value.isoformat()
        result[column.name] = value
    return result


def record_change(
    session: AsyncSession,
    entity_type: str,
    entity: models.SyncEntity,
    op: str = "upsert",
    *,
    add_to_session: bool = True,
) -> models.SyncChangelog:
    change = models.SyncChangelog(
        user_id=entity.user_id,
        entity_type=entity_type,
        entity_id=entity.id,
        op=op,
        version=entity.version,
        payload_json=serialize_entity(entity),
        created_at=_db_now(session),
    )
    if add_to_session:
        session.add(change)
    return change


@dataclass
class _StagedAppliedMutation:
    change: models.SyncChangelog
    processed: models.ProcessedMutation
    result: dict[str, Any]


@dataclass
class SyncBatchContext:
    processed_mutations: dict[UUID, models.ProcessedMutation] = field(default_factory=dict)
    entities: dict[type[models.SyncEntity], dict[UUID, models.SyncEntity]] = field(default_factory=dict)
    prefetched_models: set[type[models.SyncEntity]] = field(default_factory=set)
    tag_id_remap: dict[UUID, UUID] = field(default_factory=dict)
    active_tag_ids: set[UUID] = field(default_factory=set)
    prefetched_tag_ids: bool = False
    active_habit_ids: set[UUID] = field(default_factory=set)
    prefetched_habit_ids: bool = False
    occupied_habit_checkin_ids: set[UUID] = field(default_factory=set)
    prefetched_occupied_habit_checkins: bool = False
    batch_created_ids: defaultdict[type[models.SyncEntity], set[UUID]] = field(
        default_factory=lambda: defaultdict(set)
    )
    staged_applied: list[_StagedAppliedMutation] = field(default_factory=list)
    staged_changes: list[models.SyncChangelog] = field(default_factory=list)
    staged_processed: list[models.ProcessedMutation] = field(default_factory=list)
    all_changes: list[models.SyncChangelog] = field(default_factory=list)
    has_dirty_entities: bool = False


async def flush_batch(session: AsyncSession, batch_ctx: SyncBatchContext) -> None:
    has_unflushed_session_changes = any(
        change.seq is None and change in session for change in batch_ctx.all_changes
    )
    if batch_ctx.has_dirty_entities or has_unflushed_session_changes:
        await session.flush()
        batch_ctx.has_dirty_entities = False
    if batch_ctx.staged_changes:
        staged = batch_ctx.staged_changes
        batch_ctx.staged_changes = []
        for offset in range(0, len(staged), _SYNC_CHANGELOG_INSERT_CHUNK_SIZE):
            chunk = staged[offset : offset + _SYNC_CHANGELOG_INSERT_CHUNK_SIZE]
            rows = [
                {
                    "user_id": change.user_id,
                    "entity_type": change.entity_type,
                    "entity_id": change.entity_id,
                    "op": change.op,
                    "version": change.version,
                    "payload_json": change.payload_json,
                    "created_at": change.created_at,
                }
                for change in chunk
            ]
            seqs = list(
                (
                    await session.scalars(
                        insert(models.SyncChangelog)
                        .values(rows)
                        .returning(models.SyncChangelog.seq)
                    )
                ).all()
            )
            for change, seq in zip(chunk, seqs, strict=True):
                change.seq = seq
    if batch_ctx.staged_applied:
        for item in batch_ctx.staged_applied:
            seq = item.change.seq
            item.result["seq"] = seq
            item.processed.seq = seq
            item.processed.result_json = item.result
        batch_ctx.staged_applied.clear()
    if batch_ctx.staged_processed:
        session.add_all(batch_ctx.staged_processed)
        batch_ctx.staged_processed.clear()
        await session.flush()


async def find_active_focus(
    session: AsyncSession, user_id: UUID, *, exclude_id: UUID | None = None,
) -> UUID | None:
    query = select(models.FocusSession.id).where(
        models.FocusSession.user_id == user_id,
        models.FocusSession.deleted_at.is_(None),
        models.FocusSession.status.in_(ACTIVE_FOCUS_STATUSES),
    )
    if exclude_id is not None:
        query = query.where(models.FocusSession.id != exclude_id)
    return await session.scalar(query.limit(1))


async def find_habit_checkin(
    session: AsyncSession, user_id: UUID, habit_id: UUID, checkin_date: date,
) -> models.HabitCheckin | None:
    return await session.scalar(select(models.HabitCheckin).where(
        models.HabitCheckin.user_id == user_id,
        models.HabitCheckin.habit_id == habit_id,
        models.HabitCheckin.checkin_date == checkin_date,
        models.HabitCheckin.deleted_at.is_(None),
    ))


def normalize_task_completion(task: models.Task, *, newly_completed: bool) -> None:
    if task.status != "completed":
        task.completed_at = None
    elif newly_completed and task.completed_at is None:
        task.completed_at = datetime.now(UTC)


async def record_task_recurrence(
    session: AsyncSession, task: models.Task, *, batch_ctx: SyncBatchContext | None = None,
) -> list[models.SyncChangelog]:
    raw_rule = task.rrule_json
    if task.status != "completed" or raw_rule is None or raw_rule == {}:
        return []
    try:
        zone = ZoneInfo(task.timezone) if task.timezone else UTC
    except (ZoneInfoNotFoundError, ValueError):
        zone = UTC

    def local_time(value: datetime) -> datetime:
        return value.replace(tzinfo=value.tzinfo or UTC).astimezone(zone)

    anchor = reminder_anchor(task.start_at, task.due_at)
    reference = local_time(anchor or task.completed_at or datetime.now(UTC))
    try:
        if not isinstance(raw_rule, dict):
            raise ValueError("recurrence rule must be an object")
        rule = raw_rule.copy()
        if "count" in rule:
            count = int(rule["count"])
            if count <= 1:
                return []
            rule["count"] = count - 1
        next_at = next_occurrence(rule, reference)
        if next_at is None:
            return []
        # A reopened task may already have a successor created with the old due-based ID.
        legacy_reference = local_time(task.due_at) if task.due_at else reference
        legacy_next_at = next_occurrence(rule, legacy_reference) if legacy_reference != reference else None
    except (TypeError, ValueError, OverflowError) as exc:
        logger.warning("Invalid task recurrence task_id=%s rrule=%r: %s", task.id, raw_rule, exc)
        return []
    if str(rule.get("freq", "")).lower() == "ebbinghaus":
        rule["ebbinghaus_step"] = rule.get("ebbinghaus_step", 0) + 1
    next_id = uuid5(task.id, next_at.isoformat())
    legacy_id = uuid5(task.id, legacy_next_at.isoformat()) if legacy_next_at is not None else None
    # Completions of an undated task on different devices can have different timestamps.
    if anchor is None:
        legacy_id = next_id
        next_id = uuid5(task.id, "dailyos:undated-recurrence")
    if await session.get(models.Task, next_id) is not None:
        return []
    if legacy_id is not None and await session.get(models.Task, legacy_id) is not None:
        return []

    offset = next_at - reference

    def shift_to_utc(value: datetime | None) -> datetime | None:
        return (local_time(value) + offset).astimezone(UTC) if value else None

    next_task = models.Task(
        id=next_id, user_id=task.user_id, project_id=task.project_id,
        title=task.title, content=task.content, priority=task.priority,
        start_at=shift_to_utc(task.start_at),
        end_at=shift_to_utc(task.end_at),
        due_at=shift_to_utc(task.due_at) if task.due_at or task.start_at else next_at.astimezone(UTC),
        is_all_day=task.is_all_day, is_pinned=task.is_pinned, timezone=task.timezone, rrule_json=rule,
        tag_ids_json=task.tag_ids_json, reminder_offsets_json=task.reminder_offsets_json,
        sort_order=task.sort_order,
    )
    session.add(next_task)
    await session.flush()
    changes = [record_change(session, "task", next_task)]
    subtasks = await session.scalars(select(models.Subtask).where(
        models.Subtask.user_id == task.user_id,
        models.Subtask.task_id == task.id,
        models.Subtask.deleted_at.is_(None),
    ))
    children = [
        models.Subtask(
            id=uuid5(next_id, str(child.id)), user_id=task.user_id, task_id=next_id,
            title=child.title, sort_order=child.sort_order,
        )
        for child in subtasks.all()
    ]
    session.add_all(children)
    await session.flush()
    changes.extend(record_change(session, "subtask", child) for child in children)
    if batch_ctx is not None:
        # A later mutation can carry this same occurrence from an offline client.
        created_entities: list[models.SyncEntity] = [next_task, *children]
        for entity in created_entities:
            entity_model = type(entity)
            batch_ctx.entities.setdefault(entity_model, {})[entity.id] = entity
            batch_ctx.batch_created_ids[entity_model].add(entity.id)
    return changes


@dataclass
class HandlerOutcome:
    """Short-circuit outcome returned by a SyncEntityHandler hook."""

    result: dict[str, Any]
    record_processed: bool = True
    seq: int = 0
    already_staged: bool = False


class SyncEntityHandler:
    """Base and default handler for synced models.

    Simple models (Project, TaskComment, SmartFilter) use this class directly
    for standard defaults and required-field validation.
    """

    prefetch_order: int = 50

    def __init__(self, model: type[models.SyncEntity]) -> None:
        self.model = model

    @property
    def defaults(self) -> tuple[tuple[str, Callable[[], Any]], ...]:
        return _ENTITY_DEFAULTS.get(self.model, ())

    async def prefetch(
        self,
        session: AsyncSession,
        user_id: UUID,
        unprocessed: Sequence[dict[str, Any]],
        batch_ctx: SyncBatchContext,
    ) -> None:
        return None

    def validate_and_normalize_upsert(
        self,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> tuple[dict[str, Any], HandlerOutcome | None]:
        return payload, None

    def invalid_required_field(self, payload: dict[str, Any], *, is_new: bool) -> str | None:
        for column in cast(Any, self.model).__table__.columns:
            name = column.name
            if column.nullable or name in SYNC_MANAGED_FIELDS:
                continue
            if name == "storage_path" or name not in payload:
                if is_new and column.default is None and column.server_default is None:
                    return name
                continue
            value = payload[name]
            if value is None or (name in {"name", "title"} and not is_valid_required_text(value)):
                return name
        return None

    async def resolve_upsert_remap(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> HandlerOutcome | None:
        return None

    def check_new_entity_allowed(
        self,
        entity_id: UUID,
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> HandlerOutcome | None:
        return None

    async def check_conflicts(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        op: str,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
    ) -> str | None:
        return None

    async def before_write(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        op: str,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
    ) -> None:
        return None

    def capture_pre_state(self, entity: models.SyncEntity | None) -> Any:
        return None

    def should_apply_field(
        self,
        entity: models.SyncEntity,
        key: str,
        payload: dict[str, Any],
    ) -> bool:
        return True

    def after_apply(
        self,
        entity: models.SyncEntity,
        op: str,
        payload: dict[str, Any],
        *,
        is_new: bool,
        pre_state: Any,
        batch_ctx: SyncBatchContext,
    ) -> None:
        return None

    async def after_stage(
        self,
        session: AsyncSession,
        entity: models.SyncEntity,
        op: str,
        payload: dict[str, Any],
        *,
        pre_state: Any,
        batch_ctx: SyncBatchContext,
    ) -> None:
        return None


def _reject_outcome(mutation_id: UUID, error: str) -> HandlerOutcome:
    return HandlerOutcome(
        result={"client_mutation_id": str(mutation_id), "status": "rejected", "error": error},
        record_processed=True,
    )


class TagSyncHandler(SyncEntityHandler):
    prefetch_order: int = 10

    def __init__(self) -> None:
        super().__init__(models.Tag)

    async def prefetch(
        self,
        session: AsyncSession,
        user_id: UUID,
        unprocessed: Sequence[dict[str, Any]],
        batch_ctx: SyncBatchContext,
    ) -> None:
        prefetched_tags = batch_ctx.entities.get(models.Tag, {})
        for tag in prefetched_tags.values():
            if tag.deleted_at is None:
                batch_ctx.active_tag_ids.add(tag.id)

        tag_upsert_candidates: list[tuple[UUID, str]] = []
        for mutation in unprocessed:
            if ENTITY_MODELS.get(str(mutation["entity_type"]).lower()) is not models.Tag or mutation["op"] != "upsert":
                continue
            payload = mutation.get("payload") or {}
            name = payload.get("name")
            if not isinstance(name, str) or not is_valid_required_text(name):
                continue
            entity_id = UUID(str(mutation["entity_id"]))
            if entity_id not in prefetched_tags:
                tag_upsert_candidates.append((entity_id, name))

        if tag_upsert_candidates:
            missing_tag_names = {name for _, name in tag_upsert_candidates}
            canonical_tags = (
                await session.scalars(
                    select(models.Tag).where(
                        models.Tag.user_id == user_id,
                        models.Tag.deleted_at.is_(None),
                        models.Tag.name.in_(missing_tag_names),
                    )
                )
            ).all()
            canonical_by_name = {tag.name: tag for tag in canonical_tags}
            tag_map = batch_ctx.entities.setdefault(models.Tag, {})
            for incoming_id, name in tag_upsert_candidates:
                canonical = canonical_by_name.get(name)
                if canonical is not None:
                    batch_ctx.tag_id_remap[incoming_id] = canonical.id
                    tag_map[canonical.id] = canonical
                    batch_ctx.active_tag_ids.add(canonical.id)

    def invalid_required_field(self, payload: dict[str, Any], *, is_new: bool) -> str | None:
        if not is_valid_required_text(payload.get("name")):
            return "name"
        return super().invalid_required_field(payload, is_new=is_new)

    async def resolve_upsert_remap(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> HandlerOutcome | None:
        if entity is not None or entity_id not in batch_ctx.tag_id_remap:
            return None
        canonical_id = batch_ctx.tag_id_remap[entity_id]
        canonical: models.Tag | None = None
        if models.Tag in batch_ctx.entities:
            candidate = batch_ctx.entities[models.Tag].get(canonical_id)
            if isinstance(candidate, models.Tag) and candidate.deleted_at is None:
                canonical = candidate
        if canonical is None:
            canonical = await session.scalar(
                select(models.Tag).where(
                    models.Tag.id == canonical_id,
                    models.Tag.user_id == user_id,
                    models.Tag.deleted_at.is_(None),
                )
            )
        if canonical is None:
            return None
        change = record_change(session, "tag", canonical, add_to_session=False)
        result = {
            "client_mutation_id": str(mutation_id),
            "status": "applied",
            "seq": 0,
            "version": canonical.version,
            "entity": change.payload_json,
            "canonical_entity_id": str(canonical.id),
        }
        processed = models.ProcessedMutation(
            user_id=user_id,
            client_mutation_id=mutation_id,
            seq=0,
            result_json=result,
            created_at=_db_now(session),
        )
        batch_ctx.processed_mutations[mutation_id] = processed
        batch_ctx.staged_changes.append(change)
        batch_ctx.staged_applied.append(_StagedAppliedMutation(change=change, processed=processed, result=result))
        batch_ctx.staged_processed.append(processed)
        batch_ctx.all_changes.append(change)
        return HandlerOutcome(result=result, already_staged=True)

    def after_apply(
        self,
        entity: models.SyncEntity,
        op: str,
        payload: dict[str, Any],
        *,
        is_new: bool,
        pre_state: Any,
        batch_ctx: SyncBatchContext,
    ) -> None:
        if entity.deleted_at is None:
            batch_ctx.active_tag_ids.add(entity.id)
        else:
            batch_ctx.active_tag_ids.discard(entity.id)


class HabitSyncHandler(SyncEntityHandler):
    prefetch_order: int = 20

    def __init__(self) -> None:
        super().__init__(models.Habit)

    async def prefetch(
        self,
        session: AsyncSession,
        user_id: UUID,
        unprocessed: Sequence[dict[str, Any]],
        batch_ctx: SyncBatchContext,
    ) -> None:
        prefetched_habits = batch_ctx.entities.get(models.Habit, {})
        for habit in prefetched_habits.values():
            if habit.deleted_at is None:
                batch_ctx.active_habit_ids.add(habit.id)

    def after_apply(
        self,
        entity: models.SyncEntity,
        op: str,
        payload: dict[str, Any],
        *,
        is_new: bool,
        pre_state: Any,
        batch_ctx: SyncBatchContext,
    ) -> None:
        if entity.deleted_at is None:
            batch_ctx.active_habit_ids.add(entity.id)
        else:
            batch_ctx.active_habit_ids.discard(entity.id)


class TaskSyncHandler(SyncEntityHandler):
    prefetch_order: int = 30

    def __init__(self) -> None:
        super().__init__(models.Task)

    async def prefetch(
        self,
        session: AsyncSession,
        user_id: UUID,
        unprocessed: Sequence[dict[str, Any]],
        batch_ctx: SyncBatchContext,
    ) -> None:
        referenced_tag_ids: set[UUID] = set()
        for mutation in unprocessed:
            if mutation["op"] != "upsert" or ENTITY_MODELS.get(str(mutation["entity_type"]).lower()) is not models.Task:
                continue
            payload = mutation.get("payload") or {}
            raw_tag_ids = payload.get("tag_ids_json")
            if not isinstance(raw_tag_ids, list):
                continue
            for raw_tag_id in raw_tag_ids:
                try:
                    tag_id = UUID(str(raw_tag_id))
                except ValueError:
                    continue
                tag_id = batch_ctx.tag_id_remap.get(tag_id, tag_id)
                referenced_tag_ids.add(tag_id)

        known_tag_ids = set(batch_ctx.entities.get(models.Tag, ()))
        tag_ids_to_query = referenced_tag_ids - known_tag_ids
        if tag_ids_to_query:
            active_tag_ids = (
                await session.scalars(
                    select(models.Tag.id).where(
                        models.Tag.user_id == user_id,
                        models.Tag.deleted_at.is_(None),
                        models.Tag.id.in_(tag_ids_to_query),
                    )
                )
            ).all()
            batch_ctx.active_tag_ids.update(active_tag_ids)
        batch_ctx.prefetched_tag_ids = True

    def validate_and_normalize_upsert(
        self,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> tuple[dict[str, Any], HandlerOutcome | None]:
        if "is_pinned" in payload and type(payload["is_pinned"]) is not bool:
            return payload, _reject_outcome(mutation_id, "is_pinned must be a boolean")

        if "tag_ids_json" in payload:
            raw_tag_ids = payload["tag_ids_json"]
            if not isinstance(raw_tag_ids, list):
                logger.warning("Invalid tag_ids_json for task_id=%s: expected a list", entity_id)
                return payload, _reject_outcome(mutation_id, "tag_ids_json must be a list")
            canonical_tag_ids: list[UUID] = []
            seen_tag_ids: set[UUID] = set()
            for raw_tag_id in raw_tag_ids:
                try:
                    tag_id = UUID(str(raw_tag_id))
                except ValueError:
                    logger.warning("Invalid tag_id=%r for task_id=%s", raw_tag_id, entity_id)
                    return payload, _reject_outcome(mutation_id, "Task has an invalid tag_id")
                tag_id = batch_ctx.tag_id_remap.get(tag_id, tag_id)
                if tag_id not in seen_tag_ids:
                    canonical_tag_ids.append(tag_id)
                    seen_tag_ids.add(tag_id)
            if canonical_tag_ids:
                active_tag_ids = seen_tag_ids & batch_ctx.active_tag_ids
                if inactive_tag_ids := seen_tag_ids - active_tag_ids:
                    logger.warning("Inactive tag_ids=%s for task_id=%s", sorted(inactive_tag_ids), entity_id)
                canonical_tag_ids = [tag_id for tag_id in canonical_tag_ids if tag_id in active_tag_ids]
            payload = {**payload, "tag_ids_json": [str(tag_id) for tag_id in canonical_tag_ids]}

        if "status" in payload and payload["status"] not in TASK_STATUSES:
            return payload, HandlerOutcome(
                result={
                    "client_mutation_id": str(mutation_id),
                    "status": "invalid_payload",
                    "reason": "invalid_task_status",
                },
                record_processed=False,
            )
        return payload, None

    def capture_pre_state(self, entity: models.SyncEntity | None) -> Any:
        return entity.status if isinstance(entity, models.Task) else None

    def should_apply_field(
        self,
        entity: models.SyncEntity,
        key: str,
        payload: dict[str, Any],
    ) -> bool:
        if key == "completed_at" and isinstance(entity, models.Task) and payload.get("status", entity.status) != "completed":
            return False
        return True

    def after_apply(
        self,
        entity: models.SyncEntity,
        op: str,
        payload: dict[str, Any],
        *,
        is_new: bool,
        pre_state: Any,
        batch_ctx: SyncBatchContext,
    ) -> None:
        if not isinstance(entity, models.Task):
            return
        if is_new and "reminder_offsets_json" not in payload:
            # 客户端新建任务且未显式提供提醒偏移：有时间锚点落默认 [0, 5]，无锚点保持空。
            # 仅作用于本次插入；已有任务的提醒不被改写，批量导入（import_ticktick）也不走本路径。
            entity.reminder_offsets_json = default_reminder_offsets(entity.start_at, entity.due_at)
        if op == "upsert":
            completed_task = entity.status == "completed" and pre_state != "completed"
            normalize_task_completion(entity, newly_completed=completed_task)

    async def after_stage(
        self,
        session: AsyncSession,
        entity: models.SyncEntity,
        op: str,
        payload: dict[str, Any],
        *,
        pre_state: Any,
        batch_ctx: SyncBatchContext,
    ) -> None:
        if op != "upsert" or not isinstance(entity, models.Task):
            return
        completed_task = entity.status == "completed" and pre_state != "completed"
        # Offline clients set this after writing the successor and completion atomically.
        generate_recurrence = completed_task and payload.get("recurrence_handled") is not True
        if generate_recurrence and entity.rrule_json:
            await flush_batch(session, batch_ctx)
            recurrence_changes = await record_task_recurrence(session, entity, batch_ctx=batch_ctx)
            batch_ctx.all_changes.extend(recurrence_changes)


class HabitCheckinSyncHandler(SyncEntityHandler):
    prefetch_order: int = 40

    def __init__(self) -> None:
        super().__init__(models.HabitCheckin)

    async def prefetch(
        self,
        session: AsyncSession,
        user_id: UUID,
        unprocessed: Sequence[dict[str, Any]],
        batch_ctx: SyncBatchContext,
    ) -> None:
        referenced_habit_ids: set[UUID] = set()
        new_checkin_ids: set[UUID] = set()
        prefetched_checkins = batch_ctx.entities.get(models.HabitCheckin, {})
        for mutation in unprocessed:
            if mutation["op"] != "upsert" or ENTITY_MODELS.get(str(mutation["entity_type"]).lower()) is not models.HabitCheckin:
                continue
            entity_id = UUID(str(mutation["entity_id"]))
            existing_checkin = prefetched_checkins.get(entity_id)
            if existing_checkin is None:
                new_checkin_ids.add(entity_id)
            existing_habit_id = existing_checkin.habit_id if isinstance(existing_checkin, models.HabitCheckin) else None
            payload = mutation.get("payload") or {}
            raw_habit_id = payload.get("habit_id", existing_habit_id)
            if raw_habit_id is not None:
                try:
                    referenced_habit_ids.add(UUID(str(raw_habit_id)))
                except ValueError:
                    pass

        known_habit_ids = set(batch_ctx.entities.get(models.Habit, ()))
        habit_ids_to_query = referenced_habit_ids - known_habit_ids
        if habit_ids_to_query:
            active_habit_ids = (
                await session.scalars(
                    select(models.Habit.id).where(
                        models.Habit.user_id == user_id,
                        models.Habit.deleted_at.is_(None),
                        models.Habit.id.in_(habit_ids_to_query),
                    )
                )
            ).all()
            batch_ctx.active_habit_ids.update(active_habit_ids)
        batch_ctx.prefetched_habit_ids = True

        if new_checkin_ids:
            occupied_ids = (
                await session.scalars(
                    select(models.HabitCheckin.id).where(models.HabitCheckin.id.in_(new_checkin_ids))
                )
            ).all()
            batch_ctx.occupied_habit_checkin_ids.update(occupied_ids)
        batch_ctx.prefetched_occupied_habit_checkins = True

    async def resolve_upsert_remap(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> HandlerOutcome | None:
        existing_habit_id = entity.habit_id if isinstance(entity, models.HabitCheckin) else None
        try:
            habit_id = UUID(str(payload.get("habit_id", existing_habit_id)))
        except ValueError:
            return _reject_outcome(mutation_id, "Habit checkin has an invalid habit_id")
        if habit_id not in batch_ctx.active_habit_ids:
            return _reject_outcome(mutation_id, "Habit checkin requires an active habit")
        return None

    def check_new_entity_allowed(
        self,
        entity_id: UUID,
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> HandlerOutcome | None:
        if entity_id in batch_ctx.occupied_habit_checkin_ids:
            return _reject_outcome(mutation_id, "Entity ID is already in use")
        return None

    async def check_conflicts(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        op: str,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
    ) -> str | None:
        if op != "upsert":
            return None
        existing_habit_id = entity.habit_id if isinstance(entity, models.HabitCheckin) else None
        habit_id = UUID(str(payload.get("habit_id", existing_habit_id)))
        existing_date = entity.checkin_date if isinstance(entity, models.HabitCheckin) else None
        day = payload.get("checkin_date", existing_date)
        if day is not None:
            if batch_ctx.has_dirty_entities:
                await flush_batch(session, batch_ctx)
            checkin = await find_habit_checkin(
                session,
                user_id,
                habit_id,
                _parse_value(models.HabitCheckin.__table__.c.checkin_date, day),
            )
            if checkin is not None and checkin.id != entity_id:
                return "habit_already_checked_in"
        return None

    def after_apply(
        self,
        entity: models.SyncEntity,
        op: str,
        payload: dict[str, Any],
        *,
        is_new: bool,
        pre_state: Any,
        batch_ctx: SyncBatchContext,
    ) -> None:
        batch_ctx.occupied_habit_checkin_ids.add(entity.id)


class FocusSessionSyncHandler(SyncEntityHandler):
    def __init__(self) -> None:
        super().__init__(models.FocusSession)

    async def check_conflicts(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        op: str,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
    ) -> str | None:
        if op != "upsert":
            return None
        existing_status = entity.status if isinstance(entity, models.FocusSession) else "running"
        status = payload.get("status", existing_status)
        if status in ACTIVE_FOCUS_STATUSES:
            if batch_ctx.has_dirty_entities:
                await flush_batch(session, batch_ctx)
            if await find_active_focus(session, user_id, exclude_id=entity_id):
                return "focus_already_active"
        return None


class AttachmentSyncHandler(SyncEntityHandler):
    def __init__(self) -> None:
        super().__init__(models.Attachment)

    def validate_and_normalize_upsert(
        self,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
        mutation_id: UUID,
    ) -> tuple[dict[str, Any], HandlerOutcome | None]:
        if "size_bytes" in payload and (type(payload["size_bytes"]) is not int or payload["size_bytes"] < 0):
            return payload, _reject_outcome(mutation_id, "Attachment size_bytes must be a non-negative integer")
        if entity is None:
            return payload, _reject_outcome(mutation_id, "Attachment must be uploaded before syncing changes")
        sanitized = {key: value for key, value in payload.items() if key not in ATTACHMENT_BLOB_FIELDS}
        return sanitized, None


class SubtaskSyncHandler(SyncEntityHandler):
    def __init__(self) -> None:
        super().__init__(models.Subtask)

    async def before_write(
        self,
        session: AsyncSession,
        user_id: UUID,
        entity_id: UUID,
        entity: models.SyncEntity | None,
        op: str,
        payload: dict[str, Any],
        batch_ctx: SyncBatchContext,
    ) -> None:
        if op == "upsert" and "task_id" in payload:
            parent_id = _parse_value(models.Subtask.__table__.c.task_id, payload["task_id"])
            parent = batch_ctx.entities.get(models.Task, {}).get(parent_id)
            if parent is not None and parent in session.new:
                # SQLAlchemy has no ORM relationship to order a task and subtask inserted together.
                await flush_batch(session, batch_ctx)


ENTITY_HANDLERS: dict[type[models.SyncEntity], SyncEntityHandler] = {
    models.Project: SyncEntityHandler(models.Project),
    models.Tag: TagSyncHandler(),
    models.Task: TaskSyncHandler(),
    models.Subtask: SubtaskSyncHandler(),
    models.TaskComment: SyncEntityHandler(models.TaskComment),
    models.Attachment: AttachmentSyncHandler(),
    models.SmartFilter: SyncEntityHandler(models.SmartFilter),
    models.FocusSession: FocusSessionSyncHandler(),
    models.Habit: HabitSyncHandler(),
    models.HabitCheckin: HabitCheckinSyncHandler(),
}


def get_entity_handler(model: type[models.SyncEntity]) -> SyncEntityHandler:
    return ENTITY_HANDLERS[model]


def ordered_prefetch_handlers() -> tuple[SyncEntityHandler, ...]:
    return tuple(
        sorted(ENTITY_HANDLERS.values(), key=lambda handler: (handler.prefetch_order, handler.model.__name__))
    )
