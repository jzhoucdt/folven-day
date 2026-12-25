from __future__ import annotations

from pydantic import BaseModel, ConfigDict


class ApiResponseModel(BaseModel):
    """Base response schema preserving forward- and backward-compatible wire keys."""

    model_config = ConfigDict(extra="allow")


class SyncEntityResponse(ApiResponseModel):
    id: str
    user_id: str
    version: int
    created_at: str
    updated_at: str
    deleted_at: str | None = None
