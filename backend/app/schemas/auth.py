from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

from pydantic import BaseModel

from app.schemas.common import ApiResponseModel

if TYPE_CHECKING:
    from app.db.models import User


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


class OtpMessageResponse(ApiResponseModel):
    message: str


class ChangePasswordResponse(ApiResponseModel):
    status: str
    revoked_count: int


class RefreshTokenResponse(ApiResponseModel):
    access_token: str
    refresh_token: str
    token_type: str
    expires_in: int
    session_id: str


class TokenSessionResponse(RefreshTokenResponse):
    user: AuthUserResponse


class DeviceSessionResponse(ApiResponseModel):
    id: str
    device_name: str
    platform: str
    created_at: datetime
    last_active_at: datetime
    last_ip: str | None = None
    expires_at: datetime


class RevokeSessionsResponse(ApiResponseModel):
    revoked_count: int


class PatSummaryResponse(ApiResponseModel):
    id: str
    key_prefix: str
    name: str
    scopes: list[str]
    created_at: datetime
    expires_at: datetime | None = None
    revoked_at: datetime | None = None
    last_used_at: datetime | None = None


class PatCreatedResponse(ApiResponseModel):
    id: str
    token: str
    key_prefix: str
    name: str
    scopes: list[str]
    created_at: datetime
    expires_at: datetime | None = None
