from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.api.v1.auth_login import router as auth_login_router
from app.api.v1.auth_otp import router as auth_otp_router
from app.api.v1.auth_pats import router as auth_pats_router
from app.api.v1.auth_sessions import router as auth_sessions_router
from app.api.v1.preferences import ThemeResponse, ThemeUpdate, get_theme, put_theme
from app.db.models import User
from app.db.session import get_session
from app.services.auth_service import (
    consume_invite as _consume_invite,
    create_login_session as _new_login_session,
    needs_setup as _needs_setup,
    request_ip as _request_ip,
)

router = APIRouter(prefix="/auth", tags=["auth"])
router.include_router(auth_login_router)
router.include_router(auth_otp_router)
router.include_router(auth_sessions_router)
router.include_router(auth_pats_router)


@router.get("/theme")
async def get_auth_theme(user: User = Depends(get_current_user)) -> ThemeResponse:
    return await get_theme(user)


@router.put("/theme")
async def put_auth_theme(
    payload: ThemeUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ThemeResponse:
    return await put_theme(payload, user, session)


__all__ = [
    "router",
    "_consume_invite",
    "_needs_setup",
    "_new_login_session",
    "_request_ip",
]
