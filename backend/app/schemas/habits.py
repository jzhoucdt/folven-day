from __future__ import annotations

from pydantic import JsonValue

from app.schemas.common import ApiResponseModel, SyncEntityResponse


class HabitResponse(SyncEntityResponse):
    name: str
    icon: str | None
    color_hex: str | None
    frequency_json: JsonValue
    target_count: int
    reminder_time: str | None
    archived_at: str | None
    sort_order: int


class HabitCheckinResponse(SyncEntityResponse):
    habit_id: str
    checkin_date: str
    timezone: str
    count: int
    note: str | None


class HabitStatsResponse(ApiResponseModel):
    total_checkins: int
    current_streak: int
    checkins: list[HabitCheckinResponse]
