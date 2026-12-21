from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import User
from app.db.session import get_session
from app.services.auth_service import (
    kick_user_session,
    list_active_sessions,
    request_ip,
    revoke_other_user_sessions,
    rotate_refresh_token,
)

router = APIRouter()


class RefreshRequest(BaseModel):
    refresh_token: str


@router.post("/refresh")
async def refresh(
    payload: RefreshRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await rotate_refresh_token(
        request,
        session,
        payload.refresh_token,
        ip=request_ip(request),
    )


@router.get("/sessions")
async def list_sessions(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[dict]:
    return await list_active_sessions(session, user.id)


@router.post("/sessions/revoke-others")
async def revoke_other_sessions(
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, int]:
    revoked_count = await revoke_other_user_sessions(session, user.id, request.state.current_session_id)
    return {"revoked_count": revoked_count}


@router.delete("/sessions/{session_id}", status_code=204)
async def kick_session(
    session_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await kick_user_session(session, user.id, session_id)
    return Response(status_code=204)
