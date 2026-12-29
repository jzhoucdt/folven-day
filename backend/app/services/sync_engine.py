import logging
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time
from hashlib import sha256
from typing import Any, Literal, get_args
from uuid import UUID, uuid4, uuid5
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import case, delete, insert, select, text
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import models
from app.services.lunar_holiday import next_occurrence
from app.services.reminders import default_reminder_offsets, reminder_anchor
from app.ws.hub import hub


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


def _db_now(session: AsyncSession) -> datetime:
    now = datetime.now(UTC)
    if session.get_bind().dialect.name == "sqlite":
        return now.replace(tzinfo=None)
    return now


def _apply_entity_defaults(
    entity: models.SyncEntity, now: datetime, *, is_new: bool
) -> None:
    if is_new:
        entity.version = 1
        entity.created_at = now
        entity.updated_at = now
        entity.deleted_at = None
        for col_name, factory in _ENTITY_DEFAULTS.get(type(entity), ()):
            setattr(entity, col_name, factory())
    else:
        entity.version += 1
        entity.updated_at = now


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


_SYNC_CHANGELOG_INSERT_CHUNK_SIZE = 500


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


def is_valid_required_text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _invalid_required_field(
    entity_model: type[models.SyncEntity], payload: dict[str, Any], *, is_new: bool,
) -> str | None:
    if entity_model is models.Tag and not is_valid_required_text(payload.get("name")):
        return "name"

    for column in entity_model.__table__.columns:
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


def habit_checkin_id(habit_id: UUID, checkin_date: date) -> UUID:
    # Matches the deterministic ID the offline client assigns to a habit and local date.
    digest = bytearray(sha256(f"dailyos:habit-checkin:{habit_id}:{checkin_date}".encode()).digest()[:16])
    digest[6] = (digest[6] & 0x0F) | 0x80
    digest[8] = (digest[8] & 0x3F) | 0x80
    return UUID(bytes=bytes(digest))


async def find_or_prepare_habit_checkin(
    session: AsyncSession, user_id: UUID, habit_id: UUID, checkin_date: date,
) -> models.HabitCheckin:
    checkin_id = habit_checkin_id(habit_id, checkin_date)
    row = await session.scalar(
        select(models.HabitCheckin).where(
            models.HabitCheckin.id == checkin_id,
            models.HabitCheckin.user_id == user_id,
            models.HabitCheckin.habit_id == habit_id,
            models.HabitCheckin.checkin_date == checkin_date,
        )
    )
    if row is not None:
        row.deleted_at = None
        row.version = (row.version or 0) + 1
        return row
    occupied = await session.scalar(
        select(models.HabitCheckin.id).where(models.HabitCheckin.id == checkin_id)
    )
    row = models.HabitCheckin(
        id=uuid4() if occupied is not None else checkin_id,
        user_id=user_id,
        habit_id=habit_id,
        checkin_date=checkin_date,
    )
    session.add(row)
    return row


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


def serialize_entity(entity: models.SyncEntity) -> dict[str, Any]:
    result: dict[str, Any] = {}
    loaded_values = sa_inspect(entity).dict
    for column in entity.__table__.columns:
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


def serialize_change(change: models.SyncChangelog) -> dict[str, Any]:
    payload = change.payload_json
    if change.entity_type == "user_profile" and isinstance(payload, dict) and "password_hash" in payload:
        payload = {key: value for key, value in payload.items() if key != "password_hash"}
    data = {
        "seq": change.seq,
        "entity_type": change.entity_type,
        "entity_id": str(change.entity_id),
        "op": change.op,
        "version": change.version,
        "payload": payload,
        "created_at": change.created_at.isoformat(),
    }
    if change.op == "delete":
        deleted_at = payload.get("deleted_at") if isinstance(payload, dict) else None
        data["deleted_at"] = deleted_at or data["created_at"]
    return data


async def acquire_user_sync_lock(session: AsyncSession, user_id: UUID) -> None:
    dialect = session.get_bind().dialect.name
    if dialect == "postgresql":
        transaction = session.sync_session.get_transaction() if session.in_transaction() else None
        locked = session.info.get("pg_advisory_lock_state")
        if (
            transaction is not None
            and locked is not None
            and locked[0] is transaction
            and user_id in locked[1]
        ):
            return
        await session.execute(
            text("SELECT pg_advisory_xact_lock(hashtext(CAST(:user_id AS text)))"),
            {"user_id": str(user_id)},
        )
        current_tx = session.sync_session.get_transaction()
        if locked is not None and locked[0] is current_tx:
            locked[1].add(user_id)
        else:
            session.info["pg_advisory_lock_state"] = (current_tx, {user_id})
    elif dialect == "sqlite" and (
        not session.in_transaction()
        or session.info.get("write_transaction") is not session.sync_session.get_transaction()
    ):
        # A deferred SQLite transaction does not reserve its writer until the first write.
        await session.execute(text("UPDATE users SET id = id WHERE 0"))
        session.info["write_transaction"] = session.sync_session.get_transaction()


async def commit_changes(
    session: AsyncSession, changes: list[models.SyncChangelog], *, include_inline_changes: bool = False,
) -> None:
    await session.commit()
    if changes:
        payload: dict[str, Any] = {"latest_seq": max(change.seq for change in changes)}
        if include_inline_changes:
            payload["changes"] = [serialize_change(change) for change in sorted(changes, key=lambda change: change.seq)]
        await hub.broadcast(changes[0].user_id, "sync_available", payload)


def normalize_task_completion(task: models.Task, *, newly_completed: bool) -> None:
    if task.status != "completed":
        task.completed_at = None
    elif newly_completed and task.completed_at is None:
        task.completed_at = datetime.now(UTC)


async def commit_entity(
    session: AsyncSession, entity: models.SyncEntity, op: str = "upsert", *, repeat_task: bool = False,
    include_inline_changes: bool = False,
) -> None:
    if op == "upsert" and isinstance(entity, models.Task):
        normalize_task_completion(entity, newly_completed=repeat_task)
    await session.flush()
    await session.refresh(entity)
    entity_type = next(name for name, model in ENTITY_MODELS.items() if isinstance(entity, model))
    changes = [record_change(session, entity_type, entity, op)]
    if repeat_task and isinstance(entity, models.Task):
        changes.extend(await record_task_recurrence(session, entity))
    await commit_changes(session, changes, include_inline_changes=include_inline_changes)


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
        for entity in [next_task, *children]:
            entity_model = type(entity)
            batch_ctx.entities.setdefault(entity_model, {})[entity.id] = entity
            batch_ctx.batch_created_ids[entity_model].add(entity.id)
    return changes


async def apply_mutation(
    session: AsyncSession,
    user_id: UUID,
    mutation: dict[str, Any],
    *,
    tag_id_remap: dict[UUID, UUID] | None = None,
    batch_created_ids: set[UUID] | None = None,
    batch_ctx: SyncBatchContext | None = None,
) -> dict[str, Any]:
    mutation_id = UUID(str(mutation["client_mutation_id"]))
    await acquire_user_sync_lock(session, user_id)

    if batch_ctx is not None:
        previous = batch_ctx.processed_mutations.get(mutation_id)
    else:
        previous = await session.get(models.ProcessedMutation, (user_id, mutation_id))
    if previous is not None:
        return previous.result_json

    effective_tag_remap = batch_ctx.tag_id_remap if (tag_id_remap is None and batch_ctx is not None) else (tag_id_remap or {})

    async def record_processed(result: dict[str, Any], seq: int = 0) -> dict[str, Any]:
        processed = models.ProcessedMutation(
            user_id=user_id,
            client_mutation_id=mutation_id,
            seq=seq,
            result_json=result,
            created_at=_db_now(session),
        )
        if batch_ctx is not None:
            batch_ctx.processed_mutations[mutation_id] = processed
            batch_ctx.staged_processed.append(processed)
        else:
            session.add(processed)
            await session.flush()
        return result

    async def reject(error: str) -> dict[str, Any]:
        result = {"client_mutation_id": str(mutation_id), "status": "rejected", "error": error}
        return await record_processed(result)

    entity_type = str(mutation["entity_type"]).lower()
    entity_model = ENTITY_MODELS.get(entity_type)
    if entity_model is None:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_entity"}
    entity_id = UUID(str(mutation["entity_id"]))
    op = str(mutation["op"])
    if op not in {"upsert", "delete"}:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_op"}

    effective_batch_created_ids = (
        batch_ctx.batch_created_ids[entity_model]
        if (batch_created_ids is None and batch_ctx is not None)
        else batch_created_ids
    )

    if batch_ctx is not None and entity_model in batch_ctx.prefetched_models:
        entity = batch_ctx.entities.setdefault(entity_model, {}).get(entity_id)
    else:
        entity = await session.scalar(
            select(entity_model)
            .where(entity_model.id == entity_id, entity_model.user_id == user_id)
            .with_for_update()
        )
    payload = mutation.get("payload") or {}
    if op == "upsert" and entity_model is models.Task and "is_pinned" in payload:
        if type(payload["is_pinned"]) is not bool:
            return await reject("is_pinned must be a boolean")
    if op == "upsert" and entity_model is models.Attachment:
        if "size_bytes" in payload and (type(payload["size_bytes"]) is not int or payload["size_bytes"] < 0):
            return await reject("Attachment size_bytes must be a non-negative integer")
        if entity is None:
            return await reject("Attachment must be uploaded before syncing changes")
        payload = {key: value for key, value in payload.items() if key not in ATTACHMENT_BLOB_FIELDS}
    if op == "upsert" and entity_model is models.Task and "tag_ids_json" in payload:
        raw_tag_ids = payload["tag_ids_json"]
        if not isinstance(raw_tag_ids, list):
            logger.warning("Invalid tag_ids_json for task_id=%s: expected a list", entity_id)
            return await reject("tag_ids_json must be a list")
        canonical_tag_ids = []
        seen_tag_ids = set()
        for raw_tag_id in raw_tag_ids:
            try:
                tag_id = UUID(str(raw_tag_id))
            except ValueError:
                logger.warning("Invalid tag_id=%r for task_id=%s", raw_tag_id, entity_id)
                return await reject("Task has an invalid tag_id")
            tag_id = effective_tag_remap.get(tag_id, tag_id)
            if tag_id not in seen_tag_ids:
                canonical_tag_ids.append(tag_id)
                seen_tag_ids.add(tag_id)
        if canonical_tag_ids:
            if batch_ctx is not None and batch_ctx.prefetched_tag_ids:
                active_tag_ids = seen_tag_ids & batch_ctx.active_tag_ids
            else:
                active_tag_ids = set((await session.scalars(
                    select(models.Tag.id).where(
                        models.Tag.user_id == user_id,
                        models.Tag.deleted_at.is_(None),
                        models.Tag.id.in_(canonical_tag_ids),
                    )
                )).all())
            if inactive_tag_ids := seen_tag_ids - active_tag_ids:
                logger.warning("Inactive tag_ids=%s for task_id=%s", sorted(inactive_tag_ids), entity_id)
            canonical_tag_ids = [tag_id for tag_id in canonical_tag_ids if tag_id in active_tag_ids]
        payload = {**payload, "tag_ids_json": [str(tag_id) for tag_id in canonical_tag_ids]}
    if op == "upsert" and entity_model is models.Task and "status" in payload and payload["status"] not in TASK_STATUSES:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_payload", "reason": "invalid_task_status"}
    if op == "upsert":
        invalid_field = _invalid_required_field(entity_model, payload, is_new=entity is None)
        if invalid_field is not None:
            entity_label = entity_type.removesuffix("s").replace("_", " ").capitalize()
            return await reject(f"{entity_label} {invalid_field.replace('_', ' ')} is required")
    if op == "upsert" and entity is None and entity_model is models.Tag and entity_id in effective_tag_remap:
        canonical_id = effective_tag_remap[entity_id]
        canonical = None
        if batch_ctx is not None and models.Tag in batch_ctx.entities:
            candidate = batch_ctx.entities[models.Tag].get(canonical_id)
            if candidate is not None and candidate.deleted_at is None:
                canonical = candidate
        if canonical is None:
            canonical = await session.scalar(
                select(models.Tag).where(
                    models.Tag.id == canonical_id,
                    models.Tag.user_id == user_id,
                    models.Tag.deleted_at.is_(None),
                )
            )
        if canonical is not None:
            change = record_change(session, "tag", canonical, add_to_session=batch_ctx is None)
            result = {
                "client_mutation_id": str(mutation_id),
                "status": "applied",
                "seq": 0,
                "version": canonical.version,
                "entity": change.payload_json,
                "canonical_entity_id": str(canonical.id),
            }
            if batch_ctx is not None:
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
                return result
            await session.flush()
            result["seq"] = change.seq
            return await record_processed(result, seq=change.seq)

    habit_id = None
    if op == "upsert" and entity_model is models.HabitCheckin:
        try:
            habit_id = UUID(str(payload.get("habit_id", entity.habit_id if entity else None)))
        except ValueError:
            return await reject("Habit checkin has an invalid habit_id")
        if batch_ctx is not None and batch_ctx.prefetched_habit_ids:
            parent_exists = habit_id in batch_ctx.active_habit_ids
        else:
            parent_exists = (await session.scalar(select(models.Habit.id).where(
                models.Habit.id == habit_id,
                models.Habit.user_id == user_id,
                models.Habit.deleted_at.is_(None),
            ))) is not None
        if not parent_exists:
            return await reject("Habit checkin requires an active habit")

    base_version = mutation.get("base_version")
    previous_status = entity.status if isinstance(entity, models.Task) else None
    if entity is None and op == "delete":
        if batch_ctx is not None:
            await flush_batch(session, batch_ctx)
        result = {"client_mutation_id": str(mutation_id), "status": "not_found"}
        aliases = [name for name, model in ENTITY_MODELS.items() if model is entity_model]
        latest = await session.scalar(
            select(models.SyncChangelog)
            .where(
                models.SyncChangelog.user_id == user_id,
                models.SyncChangelog.entity_type.in_(aliases),
                models.SyncChangelog.entity_id == entity_id,
            )
            .order_by(models.SyncChangelog.seq.desc()).limit(1)
        )
        seq = 0
        if latest and latest.op == "upsert" and latest.payload_json.get("deleted_at") is None:
            deleted_at = datetime.now(UTC).isoformat()
            version = latest.version + 1
            tombstone_payload = {**latest.payload_json, "version": version, "deleted_at": deleted_at, "updated_at": deleted_at}
            change = models.SyncChangelog(
                user_id=user_id, entity_type=latest.entity_type, entity_id=entity_id,
                op="delete", version=version, payload_json=tombstone_payload,
                created_at=_db_now(session),
            )
            session.add(change)
            await session.flush()
            seq = change.seq
            result.update(status="applied", seq=seq, version=version, entity=tombstone_payload)
            if batch_ctx is not None:
                batch_ctx.all_changes.append(change)
        return await record_processed(result, seq=seq)
    if entity is not None:
        if entity.deleted_at is not None and not (
            op == "upsert" and payload.get("restore") is True
        ):
            result = {
                "client_mutation_id": str(mutation_id),
                "status": "conflict",
                "reason": "deleted",
                "version": entity.version,
                "entity": serialize_entity(entity),
            }
            return await record_processed(result)
        if base_version in (None, 0) and effective_batch_created_ids is not None and entity_id in effective_batch_created_ids:
            base_version = entity.version
        if base_version != entity.version:
            result = {
                "client_mutation_id": str(mutation_id),
                "status": "conflict",
                "reason": "version_mismatch",
                "version": entity.version,
                "entity": serialize_entity(entity),
            }
            return await record_processed(result)
    elif base_version not in (None, 0):
        result = {"client_mutation_id": str(mutation_id), "status": "conflict", "reason": "missing"}
        return await record_processed(result)
    else:
        if entity_model is models.HabitCheckin:
            if batch_ctx is not None and batch_ctx.prefetched_occupied_habit_checkins:
                is_occupied = entity_id in batch_ctx.occupied_habit_checkin_ids
            else:
                occupied_id = await session.scalar(
                    select(models.HabitCheckin.id).where(models.HabitCheckin.id == entity_id)
                )
                is_occupied = occupied_id is not None
            if is_occupied:
                return await reject("Entity ID is already in use")

    conflict_reason = None
    if op == "upsert" and entity_model is models.FocusSession:
        status = payload.get("status", entity.status if entity else "running")
        if status in ACTIVE_FOCUS_STATUSES:
            if batch_ctx is not None and batch_ctx.has_dirty_entities:
                await flush_batch(session, batch_ctx)
            if await find_active_focus(session, user_id, exclude_id=entity_id):
                conflict_reason = "focus_already_active"
    if habit_id is not None:
        day = payload.get("checkin_date", entity.checkin_date if entity else None)
        if day is not None:
            if batch_ctx is not None and batch_ctx.has_dirty_entities:
                await flush_batch(session, batch_ctx)
            checkin = await find_habit_checkin(
                session, user_id, habit_id,
                _parse_value(models.HabitCheckin.__table__.c.checkin_date, day),
            )
            if checkin is not None and checkin.id != entity_id:
                conflict_reason = "habit_already_checked_in"
    if conflict_reason:
        result = {"client_mutation_id": str(mutation_id), "status": "conflict", "reason": conflict_reason}
        return await record_processed(result)

    if batch_ctx is not None and op == "upsert" and entity_model is models.Subtask and "task_id" in payload:
        parent_id = _parse_value(models.Subtask.__table__.c.task_id, payload["task_id"])
        parent = batch_ctx.entities.get(models.Task, {}).get(parent_id)
        if parent is not None and parent in session.new:
            # SQLAlchemy has no ORM relationship to order a task and subtask inserted together.
            await flush_batch(session, batch_ctx)

    now = _db_now(session)
    is_new_entity = entity is None
    if entity is None:
        entity = entity_model(id=entity_id, user_id=user_id)
        _apply_entity_defaults(entity, now, is_new=True)
        session.add(entity)
        if effective_batch_created_ids is not None:
            effective_batch_created_ids.add(entity_id)
        if batch_ctx is not None:
            batch_ctx.entities.setdefault(entity_model, {})[entity_id] = entity
    else:
        _apply_entity_defaults(entity, now, is_new=False)

    if op == "delete":
        entity.deleted_at = now
    else:
        entity.deleted_at = None if payload.get("restore") is True else entity.deleted_at
        allowed = {column.name for column in entity_model.__table__.columns}
        for key, value in payload.items():
            if key in allowed and key not in SYNC_MANAGED_FIELDS and key != "storage_path":
                if key == "completed_at" and isinstance(entity, models.Task) and payload.get("status", entity.status) != "completed":
                    continue
                setattr(entity, key, _parse_value(entity_model.__table__.columns[key], value))
    if (
        is_new_entity and isinstance(entity, models.Task)
        and "reminder_offsets_json" not in payload
    ):
        # 客户端新建任务且未显式提供提醒偏移：有时间锚点落默认 [0, 5]，无锚点保持空。
        # 仅作用于本次插入；已有任务的提醒不被改写，批量导入（import_ticktick）也不走本路径。
        entity.reminder_offsets_json = default_reminder_offsets(entity.start_at, entity.due_at)
    completed_task = False
    if op == "upsert" and isinstance(entity, models.Task):
        completed_task = entity.status == "completed" and previous_status != "completed"
        normalize_task_completion(entity, newly_completed=completed_task)
    # Offline clients set this after writing the successor and completion atomically.
    generate_recurrence = completed_task and payload.get("recurrence_handled") is not True

    if batch_ctx is not None:
        batch_ctx.has_dirty_entities = True
        if entity_model is models.Tag:
            if entity.deleted_at is None:
                batch_ctx.active_tag_ids.add(entity_id)
            else:
                batch_ctx.active_tag_ids.discard(entity_id)
        elif entity_model is models.Habit:
            if entity.deleted_at is None:
                batch_ctx.active_habit_ids.add(entity_id)
            else:
                batch_ctx.active_habit_ids.discard(entity_id)
        elif entity_model is models.HabitCheckin:
            batch_ctx.occupied_habit_checkin_ids.add(entity_id)

    change = record_change(session, entity_type, entity, op, add_to_session=batch_ctx is None)
    result = {
        "client_mutation_id": str(mutation_id),
        "status": "applied",
        "seq": 0,
        "version": entity.version,
        "entity": change.payload_json,
    }
    if batch_ctx is not None:
        processed = models.ProcessedMutation(
            user_id=user_id,
            client_mutation_id=mutation_id,
            seq=0,
            result_json=result,
            created_at=now,
        )
        batch_ctx.processed_mutations[mutation_id] = processed
        batch_ctx.staged_changes.append(change)
        batch_ctx.staged_applied.append(_StagedAppliedMutation(change=change, processed=processed, result=result))
        batch_ctx.staged_processed.append(processed)
        batch_ctx.all_changes.append(change)
        if generate_recurrence and isinstance(entity, models.Task) and entity.rrule_json:
            await flush_batch(session, batch_ctx)
            recurrence_changes = await record_task_recurrence(session, entity, batch_ctx=batch_ctx)
            batch_ctx.all_changes.extend(recurrence_changes)
        return result

    await session.flush()
    if generate_recurrence:
        await record_task_recurrence(session, entity)
    result["seq"] = change.seq
    return await record_processed(result, seq=change.seq)


_COMPACTION_STATE_ID = 1


async def get_sync_compaction_floor(session: AsyncSession) -> int:
    floor = await session.scalar(
        select(models.SyncCompactionState.compaction_floor).where(
            models.SyncCompactionState.id == _COMPACTION_STATE_ID
        )
    )
    return int(floor or 0)


async def set_sync_compaction_floor(session: AsyncSession, floor: int) -> int:
    if floor < 0:
        raise ValueError("sync_compaction_floor must be non-negative")
    state = models.SyncCompactionState
    now = _db_now(session)
    dialect_insert = sqlite_insert if session.get_bind().dialect.name == "sqlite" else postgresql_insert
    statement = dialect_insert(state).values(
        id=_COMPACTION_STATE_ID, compaction_floor=floor, updated_at=now
    )
    upsert = statement.on_conflict_do_update(
        index_elements=[state.id],
        set_={
            "compaction_floor": case((state.compaction_floor < floor, floor), else_=state.compaction_floor),
            "updated_at": now,
        },
    ).returning(state.compaction_floor)
    return (await session.execute(upsert)).scalar_one()


async def compact_sync_changelog(session: AsyncSession, floor: int) -> tuple[int, int]:
    """Persist the compaction floor and prune SyncChangelog rows at or below it.

    Rows strictly newer than the persisted floor (seq > persisted_floor) are never pruned.
    """
    persisted_floor = await set_sync_compaction_floor(session, floor)
    if persisted_floor == 0:
        return 0, 0
    result = await session.execute(
        delete(models.SyncChangelog).where(models.SyncChangelog.seq <= persisted_floor)
    )
    deleted_count = int(getattr(result, "rowcount", 0) or 0)
    return persisted_floor, deleted_count
