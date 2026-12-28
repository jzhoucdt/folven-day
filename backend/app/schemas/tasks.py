from __future__ import annotations

from pydantic import JsonValue

from app.schemas.common import ApiResponseModel, SyncEntityResponse
from app.schemas.focus import FocusSessionResponse


class SubtaskResponse(SyncEntityResponse):
    task_id: str
    title: str
    is_completed: bool
    sort_order: int


class TaskCommentResponse(SyncEntityResponse):
    task_id: str
    content: str
    kind: str


class TaskResponse(SyncEntityResponse):
    project_id: str | None
    title: str
    content: str | None
    priority: int
    status: str
    is_all_day: bool
    is_pinned: bool
    start_at: str | None
    end_at: str | None
    due_at: str | None
    timezone: str | None
    rrule_json: JsonValue
    ical_uid: str | None
    ical_component: str | None
    caldav_resource_name: str | None
    tag_ids_json: JsonValue
    reminder_offsets_json: JsonValue
    sort_order: int
    completed_at: str | None


class TaskDetailResponse(TaskResponse):
    subtasks: list[SubtaskResponse]
    comments: list[TaskCommentResponse]


class WeekTaskResponse(TaskResponse):
    resolved_color: str | None
    resolved_opacity: float


class DayMetadataResponse(ApiResponseModel):
    date: str
    lunar: str
    lunar_year: str
    holiday: str | None
    workday: bool
    workday_mark: str | None


class WeekViewResponse(ApiResponseModel):
    start: str
    end: str
    color_mode: JsonValue
    tasks: list[WeekTaskResponse]
    timeblocks: list[FocusSessionResponse]
    days: list[DayMetadataResponse]
