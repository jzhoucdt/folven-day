from __future__ import annotations

from typing import Any

from app.schemas.common import ApiResponseModel


class UserProfileResponse(ApiResponseModel):
    id: str
    phone_e164: str | None = None
    username: str | None = None
    email: str | None = None
    password_hash: str | None = None
    is_admin: bool
    is_active: bool
    invited_by_code_id: str | None = None
    nickname: str | None = None
    bio: str | None = None
    avatar_file_id: str | None = None
    custom_theme: dict[str, Any] | None = None
    custom_theme_updated_at: str | None = None
    version: int
    created_at: str
    updated_at: str
    deleted_at: str | None = None
    avatar_url: str | None = None


class UserPreferencesResponse(ApiResponseModel):
    prefs_json: dict[str, Any]
    version: int
