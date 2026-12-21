from __future__ import annotations

from typing import Any

from app.schemas.common import ApiResponseModel, SyncEntityResponse


class HabitResponse(SyncEntityResponse):
    name: str
    icon: str | None = None
    color_hex: str | None = None
    frequency_json: dict[str, Any]
    target_count: int
    reminder_time: str | None = None
    archived_at: str | None = None
    sort_order: int


class HabitCheckinResponse(SyncEntityResponse):
    habit_id: str
    checkin_date: str
    timezone: str
    count: int
    note: str | None = None


class HabitStatsResponse(ApiResponseModel):
    total_checkins: int
    current_streak: int
    checkins: list[HabitCheckinResponse]
