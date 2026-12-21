from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app import API_VERSION, APP_VERSION
from app.api.deps import get_current_user
from app.api.v1.announcements import AnnouncementResponse, get_active_announcements
from app.api.v1.auth_otp import captcha_config, verify_captcha
from app.core.config import SignupMode
from app.db.models import User
from app.db.session import get_session
from app.services.accounts import authenticate_password
from app.services.auth_service import (
    change_user_password,
    complete_initial_setup,
    create_login_session,
    needs_setup,
    request_ip,
    require_initial_setup,
    signup_password_account,
)
from app.services.password_login import verify_login_password

router = APIRouter()


class PasswordLoginRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=1024)
    device_name: str = "DailyOS"
    platform: str = "unknown"
    client_id: str | None = Field(default=None, max_length=128)


class SetupRequest(BaseModel):
    username: str | None = None
    email: str | None = None
    password: str = Field(min_length=8, max_length=1024)
    device_name: str = "DailyOS"
    platform: str = "unknown"
    client_id: str | None = Field(default=None, max_length=128)


class SignupRequest(SetupRequest):
    captcha_verify_param: str | None = None
    invite_code: str | None = None


class AuthUserResponse(BaseModel):
    id: UUID
    phone: str | None
    nickname: str | None
    username: str | None
    email: str | None
    is_admin: bool
    is_active: bool
    has_password: bool = False

    @classmethod
    def from_user(cls, user: User) -> AuthUserResponse:
        return cls(
            id=user.id,
            phone=user.phone_e164,
            nickname=user.nickname,
            username=user.username,
            email=user.email,
            is_admin=user.is_admin,
            is_active=user.is_active,
            has_password=bool(user.password_hash),
        )


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=1024)
    new_password: str = Field(min_length=8, max_length=1024)
    revoke_other_sessions: bool = False


class AuthConfigResponse(BaseModel):
    auth_mode: Literal["password", "sms"]
    allow_signup: bool
    provider: Literal["none", "aliyun", "turnstile"]
    enabled: bool
    prefix: str
    scene_id: str
    region: str
    site_key: str
    version: str
    server_version: str = APP_VERSION
    api_version: str = API_VERSION
    signup_mode: SignupMode
    announcements: list[AnnouncementResponse]
    needs_setup: bool


async def _require_initial_setup(session: AsyncSession = Depends(get_session)) -> None:
    await require_initial_setup(session)


@router.get("/config")
async def auth_config(request: Request, session: AsyncSession = Depends(get_session)) -> AuthConfigResponse:
    return AuthConfigResponse(
        **await captcha_config(request),
        version=APP_VERSION,
        server_version=APP_VERSION,
        api_version=API_VERSION,
        signup_mode=request.app.state.settings.signup_mode,
        announcements=await get_active_announcements(session),
        needs_setup=await needs_setup(session),
    )


@router.get("/me")
async def auth_me(user: User = Depends(get_current_user)) -> AuthUserResponse:
    return AuthUserResponse.from_user(user)


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, str | int]:
    revoked_count = await change_user_password(
        session,
        user,
        current_password=payload.current_password,
        new_password=payload.new_password,
        revoke_other_sessions=payload.revoke_other_sessions,
        current_session_id=request.state.current_session_id,
    )
    return {"status": "ok", "revoked_count": revoked_count}


@router.post("/login")
async def password_login(
    payload: PasswordLoginRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    if request.app.state.settings.auth_mode != "password":
        raise HTTPException(404, "Password login is disabled")
    user = await verify_login_password(
        request,
        payload.identifier,
        lambda: authenticate_password(session, payload.identifier, payload.password),
    )
    if user is None:
        raise HTTPException(401, "Invalid username, email or password")
    return await create_login_session(
        request, session, user, payload.device_name, payload.platform, request_ip(request), payload.client_id
    )


@router.post("/setup", dependencies=[Depends(_require_initial_setup)])
async def setup(
    payload: SetupRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await complete_initial_setup(
        request,
        session,
        username=payload.username,
        email=payload.email,
        password=payload.password,
        device_name=payload.device_name,
        platform=payload.platform,
        ip=request_ip(request),
        client_id=payload.client_id,
    )


@router.post("/register", status_code=201)
@router.post("/signup", status_code=201)
async def signup(
    payload: SignupRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> AuthUserResponse:
    settings = request.app.state.settings
    if settings.auth_mode != "password" or settings.signup_mode == "closed":
        raise HTTPException(403, "Account signup is disabled")
    code = (payload.invite_code or "").strip().upper()
    if settings.signup_mode == "invite" and not code:
        raise HTTPException(400, "An invite code is required")
    await verify_captcha(request, payload.captcha_verify_param)
    user = await signup_password_account(
        session,
        settings,
        username=payload.username,
        email=payload.email,
        password=payload.password,
        invite_code=code,
    )
    return AuthUserResponse.from_user(user)
