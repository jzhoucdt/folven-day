from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, BeforeValidator, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model, raise_http_for_domain_error
from app.api.deps import get_current_user
from app.db.session import get_session
from app.services import focus as focus_service
from app.services.domain_common import DomainError
from app.services.focus import MAX_ACTUAL_SECONDS

router = APIRouter(prefix="/focus", tags=["focus"])
FocusDuration = Annotated[int, Field(strict=True, ge=0, le=MAX_ACTUAL_SECONDS)]


def _parse_focus_datetime(value: object) -> datetime:
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if not isinstance(value, datetime):
        raise ValueError("Expected an ISO 8601 datetime")
    try:
        return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC)
    except OverflowError as exc:
        raise ValueError("Datetime is out of range in UTC") from exc


FocusDatetime = Annotated[datetime, BeforeValidator(_parse_focus_datetime)]


class FocusStart(BaseModel):
    mode: Literal["stopwatch", "pomodoro"] = "stopwatch"
    planned_minutes: Annotated[int, Field(strict=True, ge=1, le=180)] | None = None
    actual_seconds: FocusDuration = 0
    task_id: UUID | None = None
    note: str | None = None
    started_at: FocusDatetime = Field(default_factory=lambda: datetime.now(UTC))
    ended_at: FocusDatetime | None = None


class FocusStop(BaseModel):
    note: str | None = None
    ended_at: FocusDatetime | None = None


class FocusLog(BaseModel):
    note: str | None = None
    actual_seconds: FocusDuration = 0


async def _broadcast(request: Request, user_id: UUID, session):
    hub = getattr(request.app.state, "ws_hub", None)
    if hub is None:
        from app.ws.hub import hub as hub_instance
        hub = hub_instance
    await hub.broadcast(user_id, "focus_state_changed", dump_model(session))


@router.post("/start", status_code=201)
async def start_focus(data: FocusStart, request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        session = await focus_service.start_focus(db, user.id, **data.model_dump())
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/pause")
async def pause_focus(session_id: UUID, request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        session = await focus_service.pause_focus(db, user.id, session_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/resume")
async def resume_focus(session_id: UUID, request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        session = await focus_service.resume_focus(db, user.id, session_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/stop")
async def stop_focus(session_id: UUID, request: Request, data: FocusStop | None = None, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        session, changed = await focus_service.stop_focus(
            db,
            user.id,
            session_id,
            ended_at=data.ended_at if data else None,
            note=data.note if data else None,
        )
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    if changed:
        await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/log", status_code=201)
async def log_focus(session_id: UUID, data: FocusLog, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        session = await focus_service.update_focus_log(db, user.id, session_id, data.model_dump(exclude_unset=True))
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(session)


@router.get("/stats")
async def focus_stats(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    sessions_count, total_seconds = await focus_service.get_focus_totals(db, user.id)
    return {"sessions": sessions_count, "actual_seconds": total_seconds}
