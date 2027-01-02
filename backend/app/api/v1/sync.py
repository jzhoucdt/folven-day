from collections import defaultdict
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.api.v1.preferences import profile_payload, resolve_avatar_url
from app.db.models import Habit, HabitCheckin, ProcessedMutation, SyncChangelog, SyncEntity, Tag, Task, User
from app.db.session import get_session
from app.schemas.sync import SyncPullResponse, SyncPushResponse, SyncSnapshotResponse
from app.services.sync_engine import (
    ENTITY_MODELS,
    SyncBatchContext,
    acquire_user_sync_lock,
    apply_mutation,
    flush_batch,
    get_sync_compaction_floor,
    is_valid_required_text,
    serialize_change,
    serialize_entity,
)
from app.ws.hub import hub

router = APIRouter(prefix="/sync", tags=["sync"])


class Mutation(BaseModel):
    client_mutation_id: UUID
    entity_type: str
    entity_id: UUID
    op: str
    base_version: int | None = None
    payload: dict = Field(default_factory=dict)


class PushRequest(BaseModel):
    mutations: list[Mutation] = Field(default_factory=list)


async def _prefetch_sync_batch(
    session: AsyncSession,
    user_id: UUID,
    mutations: list[Mutation],
) -> SyncBatchContext:
    batch_ctx = SyncBatchContext()
    if not mutations:
        return batch_ctx

    mutation_ids = {mutation.client_mutation_id for mutation in mutations}
    processed_rows = (
        await session.scalars(
            select(ProcessedMutation).where(
                ProcessedMutation.user_id == user_id,
                ProcessedMutation.client_mutation_id.in_(mutation_ids),
            )
        )
    ).all()
    batch_ctx.processed_mutations = {row.client_mutation_id: row for row in processed_rows}

    unprocessed = [
        mutation for mutation in mutations
        if mutation.client_mutation_id not in batch_ctx.processed_mutations
    ]
    if not unprocessed:
        return batch_ctx

    # Prefetch target entities grouped by model using SELECT ... FOR UPDATE.
    entity_ids_by_model: defaultdict[type[SyncEntity], set[UUID]] = defaultdict(set)
    for mutation in unprocessed:
        if mutation.op not in {"upsert", "delete"}:
            continue
        entity_model = ENTITY_MODELS.get(mutation.entity_type.lower())
        if entity_model is not None:
            entity_ids_by_model[entity_model].add(mutation.entity_id)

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

    # Seed active tag / habit sets from already-prefetched entities.
    prefetched_tags = batch_ctx.entities.get(Tag, {})
    for tag in prefetched_tags.values():
        if tag.deleted_at is None:
            batch_ctx.active_tag_ids.add(tag.id)
    prefetched_habits = batch_ctx.entities.get(Habit, {})
    for habit in prefetched_habits.values():
        if habit.deleted_at is None:
            batch_ctx.active_habit_ids.add(habit.id)

    # Bulk tag remap lookup for incoming tag upserts whose IDs do not exist yet.
    tag_upsert_candidates: list[tuple[UUID, str]] = []
    for mutation in unprocessed:
        if mutation.entity_type.lower() not in {"tag", "tags"} or mutation.op != "upsert":
            continue
        name = mutation.payload.get("name")
        if not isinstance(name, str) or not is_valid_required_text(name):
            continue
        if mutation.entity_id not in prefetched_tags:
            tag_upsert_candidates.append((mutation.entity_id, name))

    if tag_upsert_candidates:
        missing_tag_names = {name for _, name in tag_upsert_candidates}
        canonical_tags = (
            await session.scalars(
                select(Tag).where(
                    Tag.user_id == user_id,
                    Tag.deleted_at.is_(None),
                    Tag.name.in_(missing_tag_names),
                )
            )
        ).all()
        canonical_by_name = {tag.name: tag for tag in canonical_tags}
        tag_map = batch_ctx.entities.setdefault(Tag, {})
        for incoming_id, name in tag_upsert_candidates:
            canonical = canonical_by_name.get(name)
            if canonical is not None:
                batch_ctx.tag_id_remap[incoming_id] = canonical.id
                tag_map[canonical.id] = canonical
                batch_ctx.active_tag_ids.add(canonical.id)

    # Bulk prefetch referenced active Tag IDs for task upserts.
    referenced_tag_ids: set[UUID] = set()
    for mutation in unprocessed:
        if mutation.op != "upsert" or ENTITY_MODELS.get(mutation.entity_type.lower()) is not Task:
            continue
        raw_tag_ids = mutation.payload.get("tag_ids_json")
        if not isinstance(raw_tag_ids, list):
            continue
        for raw_tag_id in raw_tag_ids:
            try:
                tag_id = UUID(str(raw_tag_id))
            except ValueError:
                continue
            tag_id = batch_ctx.tag_id_remap.get(tag_id, tag_id)
            referenced_tag_ids.add(tag_id)

    known_tag_ids = set(batch_ctx.entities.get(Tag, ()))
    tag_ids_to_query = referenced_tag_ids - known_tag_ids
    if tag_ids_to_query:
        active_tag_ids = (
            await session.scalars(
                select(Tag.id).where(
                    Tag.user_id == user_id,
                    Tag.deleted_at.is_(None),
                    Tag.id.in_(tag_ids_to_query),
                )
            )
        ).all()
        batch_ctx.active_tag_ids.update(active_tag_ids)
    batch_ctx.prefetched_tag_ids = True

    # Bulk prefetch referenced active Habit IDs and occupied HabitCheckin IDs.
    referenced_habit_ids: set[UUID] = set()
    new_checkin_ids: set[UUID] = set()
    prefetched_checkins = batch_ctx.entities.get(HabitCheckin, {})
    for mutation in unprocessed:
        if mutation.op != "upsert" or ENTITY_MODELS.get(mutation.entity_type.lower()) is not HabitCheckin:
            continue
        existing_checkin = prefetched_checkins.get(mutation.entity_id)
        if existing_checkin is None:
            new_checkin_ids.add(mutation.entity_id)
        existing_habit_id = existing_checkin.habit_id if isinstance(existing_checkin, HabitCheckin) else None
        raw_habit_id = mutation.payload.get("habit_id", existing_habit_id)
        if raw_habit_id is not None:
            try:
                referenced_habit_ids.add(UUID(str(raw_habit_id)))
            except ValueError:
                pass

    known_habit_ids = set(batch_ctx.entities.get(Habit, ()))
    habit_ids_to_query = referenced_habit_ids - known_habit_ids
    if habit_ids_to_query:
        active_habit_ids = (
            await session.scalars(
                select(Habit.id).where(
                    Habit.user_id == user_id,
                    Habit.deleted_at.is_(None),
                    Habit.id.in_(habit_ids_to_query),
                )
            )
        ).all()
        batch_ctx.active_habit_ids.update(active_habit_ids)
    batch_ctx.prefetched_habit_ids = True

    if new_checkin_ids:
        occupied_ids = (
            await session.scalars(
                select(HabitCheckin.id).where(HabitCheckin.id.in_(new_checkin_ids))
            )
        ).all()
        batch_ctx.occupied_habit_checkin_ids.update(occupied_ids)
    batch_ctx.prefetched_occupied_habit_checkins = True

    return batch_ctx


@router.post("/push", response_model=SyncPushResponse, response_model_exclude_unset=True)
async def push_changes(
    body: PushRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    results = []
    broadcast_payload = None
    try:
        await acquire_user_sync_lock(session, user.id)
        batch_ctx = await _prefetch_sync_batch(session, user.id, body.mutations)
        for mutation in body.mutations:
            result = await apply_mutation(
                session,
                user.id,
                mutation.model_dump(mode="json"),
                batch_ctx=batch_ctx,
            )
            if mutation.op == "delete" and result.get("status") == "applied":
                entity = result.get("entity")
                if isinstance(entity, dict) and isinstance(entity.get("deleted_at"), str):
                    result["deleted_at"] = entity["deleted_at"]
            results.append(result)
        await flush_batch(session, batch_ctx)
        if batch_ctx.all_changes:
            changes = sorted(batch_ctx.all_changes, key=lambda change: change.seq)
            broadcast_payload = {
                "latest_seq": changes[-1].seq,
                "changes": [serialize_change(change) for change in changes],
            }
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    if broadcast_payload is not None:
        await hub.broadcast(user.id, "sync_available", broadcast_payload)
    focus = next((
        result["entity"]
        for mutation, result in reversed(list(zip(body.mutations, results)))
        if mutation.entity_type.lower() in {"focus_session", "focus_sessions"} and result.get("status") == "applied"
    ), None)
    if focus:
        await hub.broadcast(user.id, "focus_state_changed", focus)
    return {"results": results}


async def _sync_compaction_floor(request: Request, session: AsyncSession) -> int:
    configured_floor = int(getattr(request.app.state, "sync_compaction_floor", 0))
    return max(configured_floor, await get_sync_compaction_floor(session))


@router.get("/pull", response_model=SyncPullResponse, response_model_exclude_unset=True)
async def pull_changes(
    request: Request,
    since_seq: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=1000),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    changes = list(
        (
            await session.scalars(
                select(SyncChangelog)
                .where(SyncChangelog.user_id == user.id, SyncChangelog.seq > since_seq)
                .order_by(SyncChangelog.seq)
                .limit(limit + 1)
            )
        ).all()
    )
    # Check after reading the batch so a concurrent prune cannot hide missing changes.
    floor = await _sync_compaction_floor(request, session)
    if since_seq < floor:
        return JSONResponse(status_code=410, content={"detail": "resync_required", "compaction_floor": floor})
    has_more = len(changes) > limit
    changes = changes[:limit]
    latest_seq = changes[-1].seq if changes else since_seq
    return {
        "changes": [
            serialize_change(change) for change in changes
        ],
        "latest_seq": latest_seq,
        "has_more": has_more,
    }


@router.get("/snapshot", response_model=SyncSnapshotResponse)
async def get_snapshot(
    request: Request,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    latest_seq = await session.scalar(
        select(func.max(SyncChangelog.seq)).where(SyncChangelog.user_id == user.id)
    )
    floor = await _sync_compaction_floor(request, session)
    avatar_url = await resolve_avatar_url(session, user, getattr(request.app.state, "settings", None))
    entities = {"user_profile": [profile_payload(user, avatar_url)]}
    for name, model in ENTITY_MODELS.items():
        if name.endswith("s"):
            continue
        rows = await session.scalars(
            select(model).where(model.user_id == user.id, model.deleted_at.is_(None))
        )
        entities[name] = [serialize_entity(row) for row in rows.all()]
    return {"entities": entities, "latest_seq": max(latest_seq or 0, floor)}
