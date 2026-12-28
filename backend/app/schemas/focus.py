from __future__ import annotations

from app.schemas.common import ApiResponseModel, SyncEntityResponse


class FocusSessionResponse(SyncEntityResponse):
    task_id: str | None
    mode: str
    status: str
    planned_minutes: int | None
    actual_seconds: int
    note: str | None
    started_at: str
    ended_at: str | None


class FocusStatsResponse(ApiResponseModel):
    sessions: int
    actual_seconds: int
