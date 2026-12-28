from __future__ import annotations

from typing import Any

from pydantic import JsonValue

from app.schemas.common import ApiResponseModel


class UserProfileResponse(ApiResponseModel):
    id: str
    phone_e164: str | None
    username: str | None
    email: str | None
    is_admin: bool
    is_active: bool
    invited_by_code_id: str | None
    nickname: str | None
    bio: str | None
    avatar_file_id: str | None
    custom_theme: JsonValue
    custom_theme_updated_at: str | None
    version: int
    created_at: str | None
    updated_at: str | None
    deleted_at: str | None
    avatar_url: str | None = None


class UserPreferencesResponse(ApiResponseModel):
    prefs_json: dict[str, Any]
    version: int
