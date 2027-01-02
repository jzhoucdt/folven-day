from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from hashlib import sha256
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import case, delete, select, text
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import models
from app.services.sync_handlers import (
    ACTIVE_FOCUS_STATUSES,
    ATTACHMENT_BLOB_FIELDS,
    ENTITY_HANDLERS,
    ENTITY_MODELS,
    SYNC_MANAGED_FIELDS,
    TASK_STATUSES,
    HandlerOutcome,
    SyncBatchContext,
    SyncEntityHandler,
    TaskStatus,
    _db_now,
    _parse_value,
    _StagedAppliedMutation,
    find_active_focus,
    find_habit_checkin,
    flush_batch,
    get_entity_handler,
    is_valid_required_text,
    normalize_task_completion,
    ordered_prefetch_handlers,
    record_change,
    record_task_recurrence,
    serialize_entity,
)
from app.ws.hub import WebSocketHub

__all__ = [
    "ACTIVE_FOCUS_STATUSES",
    "ATTACHMENT_BLOB_FIELDS",
    "ENTITY_HANDLERS",
    "ENTITY_MODELS",
    "SYNC_MANAGED_FIELDS",
    "TASK_STATUSES",
    "HandlerOutcome",
    "SyncBatchContext",
    "SyncBatchResult",
    "SyncEntityHandler",
    "TaskStatus",
    "acquire_user_sync_lock",
    "apply_mutation",
    "apply_sync_batch",
    "commit_changes",
    "commit_entity",
    "compact_sync_changelog",
    "find_active_focus",
    "find_habit_checkin",
    "find_or_prepare_habit_checkin",
    "flush_batch",
    "get_entity_handler",
    "get_sync_compaction_floor",
    "habit_checkin_id",
    "is_valid_required_text",
    "normalize_task_completion",
    "prefetch_sync_batch",
    "record_change",
    "record_task_recurrence",
    "serialize_change",
    "serialize_entity",
    "set_sync_compaction_floor",
]


def _apply_entity_defaults(
    entity: models.SyncEntity,
    handler: SyncEntityHandler,
    now: datetime,
    *,
    is_new: bool,
) -> None:
    if is_new:
        entity.version = 1
        entity.created_at = now
        entity.updated_at = now
        entity.deleted_at = None
        for col_name, factory in handler.defaults:
            setattr(entity, col_name, factory())
    else:
        entity.version += 1
        entity.updated_at = now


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
    session: AsyncSession,
    changes: list[models.SyncChangelog],
    *,
    include_inline_changes: bool = False,
    ws_hub: WebSocketHub | None = None,
) -> None:
    await session.commit()
    if changes and ws_hub is not None:
        payload: dict[str, Any] = {"latest_seq": max(change.seq for change in changes)}
        if include_inline_changes:
            payload["changes"] = [serialize_change(change) for change in sorted(changes, key=lambda change: change.seq)]
        await ws_hub.broadcast(changes[0].user_id, "sync_available", payload)


async def commit_entity(
    session: AsyncSession,
    entity: models.SyncEntity,
    op: str = "upsert",
    *,
    repeat_task: bool = False,
    include_inline_changes: bool = False,
    ws_hub: WebSocketHub | None = None,
) -> None:
    if op == "upsert" and isinstance(entity, models.Task):
        normalize_task_completion(entity, newly_completed=repeat_task)
    await session.flush()
    await session.refresh(entity)
    entity_type = next(name for name, model in ENTITY_MODELS.items() if isinstance(entity, model))
    changes = [record_change(session, entity_type, entity, op)]
    if repeat_task and isinstance(entity, models.Task):
        changes.extend(await record_task_recurrence(session, entity))
    await commit_changes(
        session,
        changes,
        include_inline_changes=include_inline_changes,
        ws_hub=ws_hub,
    )


async def prefetch_sync_batch(
    session: AsyncSession,
    user_id: UUID,
    mutations: Sequence[dict[str, Any]],
    *,
    initial_tag_id_remap: dict[UUID, UUID] | None = None,
) -> SyncBatchContext:
    batch_ctx = SyncBatchContext()
    if initial_tag_id_remap:
        batch_ctx.tag_id_remap.update(initial_tag_id_remap)
    if not mutations:
        return batch_ctx

    mutation_ids = {UUID(str(mutation["client_mutation_id"])) for mutation in mutations}
    processed_rows = (
        await session.scalars(
            select(models.ProcessedMutation).where(
                models.ProcessedMutation.user_id == user_id,
                models.ProcessedMutation.client_mutation_id.in_(mutation_ids),
            )
        )
    ).all()
    batch_ctx.processed_mutations = {row.client_mutation_id: row for row in processed_rows}

    unprocessed = [
        mutation
        for mutation in mutations
        if UUID(str(mutation["client_mutation_id"])) not in batch_ctx.processed_mutations
    ]
    if not unprocessed:
        return batch_ctx

    # Prefetch target entities grouped by model using SELECT ... FOR UPDATE.
    entity_ids_by_model: defaultdict[type[models.SyncEntity], set[UUID]] = defaultdict(set)
    for mutation in unprocessed:
        if mutation.get("op") not in {"upsert", "delete"}:
            continue
        entity_model = ENTITY_MODELS.get(str(mutation.get("entity_type", "")).lower())
        if entity_model is not None:
            entity_ids_by_model[entity_model].add(UUID(str(mutation["entity_id"])))

    for entity_model, ids in entity_ids_by_model.items():
        rows = (
            await session.scalars(
                select(entity_model)
                .where(entity_model.user_id == user_id, entity_model.id.in_(ids))
                .with_for_update()
            )
        ).all()
        batch_ctx.entities[entity_model] = {row.id: row for row in rows}
        batch_ctx.prefetched_models.add(entity_model)

    for handler in ordered_prefetch_handlers():
        await handler.prefetch(session, user_id, unprocessed, batch_ctx)

    return batch_ctx


async def _apply_mutation_in_batch(
    session: AsyncSession,
    user_id: UUID,
    mutation: dict[str, Any],
    batch_ctx: SyncBatchContext,
) -> dict[str, Any]:
    mutation_id = UUID(str(mutation["client_mutation_id"]))
    previous = batch_ctx.processed_mutations.get(mutation_id)
    if previous is not None:
        return previous.result_json

    def stage_processed(result: dict[str, Any], seq: int = 0) -> dict[str, Any]:
        processed = models.ProcessedMutation(
            user_id=user_id,
            client_mutation_id=mutation_id,
            seq=seq,
            result_json=result,
            created_at=_db_now(session),
        )
        batch_ctx.processed_mutations[mutation_id] = processed
        batch_ctx.staged_processed.append(processed)
        return result

    def handle_outcome(outcome: HandlerOutcome) -> dict[str, Any]:
        if outcome.already_staged or not outcome.record_processed:
            return outcome.result
        return stage_processed(outcome.result, seq=outcome.seq)

    entity_type = str(mutation["entity_type"]).lower()
    entity_model = ENTITY_MODELS.get(entity_type)
    if entity_model is None:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_entity"}
    entity_id = UUID(str(mutation["entity_id"]))
    op = str(mutation["op"])
    if op not in {"upsert", "delete"}:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_op"}

    handler = get_entity_handler(entity_model)
    entity = batch_ctx.entities.setdefault(entity_model, {}).get(entity_id)
    payload = mutation.get("payload") or {}

    if op == "upsert":
        payload, outcome = handler.validate_and_normalize_upsert(
            entity_id, entity, payload, batch_ctx, mutation_id,
        )
        if outcome is not None:
            return handle_outcome(outcome)

        invalid_field = handler.invalid_required_field(payload, is_new=entity is None)
        if invalid_field is not None:
            entity_label = entity_type.removesuffix("s").replace("_", " ").capitalize()
            return stage_processed({
                "client_mutation_id": str(mutation_id),
                "status": "rejected",
                "error": f"{entity_label} {invalid_field.replace('_', ' ')} is required",
            })

        outcome = await handler.resolve_upsert_remap(
            session, user_id, entity_id, entity, payload, batch_ctx, mutation_id,
        )
        if outcome is not None:
            return handle_outcome(outcome)

    base_version = mutation.get("base_version")
    pre_state = handler.capture_pre_state(entity)

    if entity is None and op == "delete":
        await flush_batch(session, batch_ctx)
        result: dict[str, Any] = {"client_mutation_id": str(mutation_id), "status": "not_found"}
        aliases = [name for name, model in ENTITY_MODELS.items() if model is entity_model]
        latest = await session.scalar(
            select(models.SyncChangelog)
            .where(
                models.SyncChangelog.user_id == user_id,
                models.SyncChangelog.entity_type.in_(aliases),
                models.SyncChangelog.entity_id == entity_id,
            )
            .order_by(models.SyncChangelog.seq.desc())
            .limit(1)
        )
        seq = 0
        if latest and latest.op == "upsert" and latest.payload_json.get("deleted_at") is None:
            deleted_at = datetime.now(UTC).isoformat()
            version = latest.version + 1
            tombstone_payload = {
                **latest.payload_json,
                "version": version,
                "deleted_at": deleted_at,
                "updated_at": deleted_at,
            }
            change = models.SyncChangelog(
                user_id=user_id,
                entity_type=latest.entity_type,
                entity_id=entity_id,
                op="delete",
                version=version,
                payload_json=tombstone_payload,
                created_at=_db_now(session),
            )
            session.add(change)
            await session.flush()
            seq = change.seq
            result.update(status="applied", seq=seq, version=version, entity=tombstone_payload)
            batch_ctx.all_changes.append(change)
        return stage_processed(result, seq=seq)

    batch_created_for_model = batch_ctx.batch_created_ids[entity_model]
    if entity is not None:
        if entity.deleted_at is not None and not (op == "upsert" and payload.get("restore") is True):
            return stage_processed({
                "client_mutation_id": str(mutation_id),
                "status": "conflict",
                "reason": "deleted",
                "version": entity.version,
                "entity": serialize_entity(entity),
            })
        if base_version in (None, 0) and entity_id in batch_created_for_model:
            base_version = entity.version
        if base_version != entity.version:
            return stage_processed({
                "client_mutation_id": str(mutation_id),
                "status": "conflict",
                "reason": "version_mismatch",
                "version": entity.version,
                "entity": serialize_entity(entity),
            })
    elif base_version not in (None, 0):
        return stage_processed({
            "client_mutation_id": str(mutation_id),
            "status": "conflict",
            "reason": "missing",
        })
    else:
        outcome = handler.check_new_entity_allowed(entity_id, batch_ctx, mutation_id)
        if outcome is not None:
            return handle_outcome(outcome)

    conflict_reason = await handler.check_conflicts(
        session, user_id, entity_id, entity, op, payload, batch_ctx,
    )
    if conflict_reason:
        return stage_processed({
            "client_mutation_id": str(mutation_id),
            "status": "conflict",
            "reason": conflict_reason,
        })

    await handler.before_write(session, user_id, entity_id, entity, op, payload, batch_ctx)

    now = _db_now(session)
    is_new_entity = entity is None
    if entity is None:
        entity = entity_model(id=entity_id, user_id=user_id)
        _apply_entity_defaults(entity, handler, now, is_new=True)
        session.add(entity)
        batch_created_for_model.add(entity_id)
        batch_ctx.entities.setdefault(entity_model, {})[entity_id] = entity
    else:
        _apply_entity_defaults(entity, handler, now, is_new=False)

    if op == "delete":
        entity.deleted_at = now
    else:
        entity.deleted_at = None if payload.get("restore") is True else entity.deleted_at
        allowed = {column.name for column in entity_model.__table__.columns}
        for key, value in payload.items():
            if key in allowed and key not in SYNC_MANAGED_FIELDS and key != "storage_path":
                if not handler.should_apply_field(entity, key, payload):
                    continue
                setattr(entity, key, _parse_value(entity_model.__table__.columns[key], value))

    handler.after_apply(entity, op, payload, is_new=is_new_entity, pre_state=pre_state, batch_ctx=batch_ctx)
    batch_ctx.has_dirty_entities = True

    change = record_change(session, entity_type, entity, op, add_to_session=False)
    result = {
        "client_mutation_id": str(mutation_id),
        "status": "applied",
        "seq": 0,
        "version": entity.version,
        "entity": change.payload_json,
    }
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

    await handler.after_stage(session, entity, op, payload, pre_state=pre_state, batch_ctx=batch_ctx)
    return result


@dataclass
class SyncBatchResult:
    results: list[dict[str, Any]]
    broadcast_payload: dict[str, Any] | None = None
    focus_entity: dict[str, Any] | None = None


async def apply_sync_batch(
    session: AsyncSession,
    user_id: UUID,
    mutations: Sequence[dict[str, Any]],
) -> SyncBatchResult:
    await acquire_user_sync_lock(session, user_id)
    batch_ctx = await prefetch_sync_batch(session, user_id, mutations)
    results: list[dict[str, Any]] = []
    for mutation in mutations:
        result = await _apply_mutation_in_batch(session, user_id, mutation, batch_ctx)
        if mutation.get("op") == "delete" and result.get("status") == "applied":
            entity = result.get("entity")
            if isinstance(entity, dict) and isinstance(entity.get("deleted_at"), str):
                result["deleted_at"] = entity["deleted_at"]
        results.append(result)
    await flush_batch(session, batch_ctx)

    broadcast_payload = None
    if batch_ctx.all_changes:
        changes = sorted(batch_ctx.all_changes, key=lambda change: change.seq)
        broadcast_payload = {
            "latest_seq": changes[-1].seq,
            "changes": [serialize_change(change) for change in changes],
        }
    focus_entity = next(
        (
            result["entity"]
            for mutation, result in reversed(list(zip(mutations, results, strict=True)))
            if str(mutation.get("entity_type", "")).lower() in {"focus_session", "focus_sessions"}
            and result.get("status") == "applied"
        ),
        None,
    )
    return SyncBatchResult(
        results=results,
        broadcast_payload=broadcast_payload,
        focus_entity=focus_entity,
    )


async def apply_mutation(
    session: AsyncSession,
    user_id: UUID,
    mutation: dict[str, Any],
    *,
    tag_id_remap: dict[UUID, UUID] | None = None,
    batch_created_ids: set[UUID] | None = None,
    batch_ctx: SyncBatchContext | None = None,
) -> dict[str, Any]:
    await acquire_user_sync_lock(session, user_id)
    standalone = batch_ctx is None
    if standalone:
        batch_ctx = await prefetch_sync_batch(
            session,
            user_id,
            [mutation],
            initial_tag_id_remap=tag_id_remap,
        )
    elif tag_id_remap:
        batch_ctx.tag_id_remap.update(tag_id_remap)

    assert batch_ctx is not None
    entity_model = ENTITY_MODELS.get(str(mutation.get("entity_type", "")).lower())
    if batch_created_ids is not None and entity_model is not None:
        batch_ctx.batch_created_ids[entity_model].update(batch_created_ids)

    result = await _apply_mutation_in_batch(session, user_id, mutation, batch_ctx)

    if batch_created_ids is not None and entity_model is not None:
        batch_created_ids.update(batch_ctx.batch_created_ids[entity_model])
    if standalone:
        await flush_batch(session, batch_ctx)
    return result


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
