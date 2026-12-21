from __future__ import annotations

from typing import Any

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
    project_id: str | None = None
    title: str
    content: str | None = None
    priority: int
    status: str
    is_all_day: bool
    start_at: str | None = None
    end_at: str | None = None
    due_at: str | None = None
    timezone: str | None = None
    rrule_json: Any = None
    ical_uid: str | None = None
    ical_component: str | None = None
    caldav_resource_name: str | None = None
    tag_ids_json: list[str]
    reminder_offsets_json: list[int]
    sort_order: int
    completed_at: str | None = None


class TaskDetailResponse(TaskResponse):
    subtasks: list[SubtaskResponse]
    comments: list[TaskCommentResponse]


class WeekTaskResponse(TaskResponse):
    resolved_color: str | None = None
    resolved_opacity: float


class DayMetadataResponse(ApiResponseModel):
    date: str
    lunar: str
    lunar_year: str
    holiday: str | None = None
    workday: bool
    workday_mark: str | None = None


class WeekViewResponse(ApiResponseModel):
    start: str
    end: str
    color_mode: str
    tasks: list[WeekTaskResponse]
    timeblocks: list[FocusSessionResponse]
    days: list[DayMetadataResponse]
