from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_ws_hub
from app.api.v1.preferences import profile_payload, resolve_avatar_url
from app.db.models import SyncChangelog, User
from app.db.session import get_session
from app.schemas.sync import SyncPullResponse, SyncPushResponse, SyncSnapshotResponse
from app.services.sync_engine import (
    ENTITY_MODELS,
    apply_sync_batch,
    get_sync_compaction_floor,
    serialize_change,
    serialize_entity,
)
from app.ws.hub import WebSocketHub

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


@router.post("/push", response_model=SyncPushResponse, response_model_exclude_unset=True)
async def push_changes(
    body: PushRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    try:
        batch_result = await apply_sync_batch(
            session,
            user.id,
            [mutation.model_dump(mode="json") for mutation in body.mutations],
        )
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    if batch_result.broadcast_payload is not None:
        await ws_hub.broadcast(user.id, "sync_available", batch_result.broadcast_payload)
    if batch_result.focus_entity is not None:
        await ws_hub.broadcast(user.id, "focus_state_changed", batch_result.focus_entity)
    return {"results": batch_result.results}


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
