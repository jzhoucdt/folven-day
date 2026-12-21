from __future__ import annotations

from app.schemas.common import ApiResponseModel, SyncEntityResponse


class FocusSessionResponse(SyncEntityResponse):
    task_id: str | None = None
    mode: str
    status: str
    planned_minutes: int | None = None
    actual_seconds: int
    note: str | None = None
    started_at: str
    ended_at: str | None = None


class FocusStatsResponse(ApiResponseModel):
    sessions: int
    actual_seconds: int
