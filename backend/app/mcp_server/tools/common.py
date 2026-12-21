"""Shared MCP tool schemas, principal context, and serialization helpers."""

from __future__ import annotations

from contextvars import ContextVar
from datetime import UTC, date, datetime, time
from typing import Annotated, Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import BaseModel, BeforeValidator, Field, StrictInt, StringConstraints, WithJsonSchema

from app.mcp_server.auth import McpPrincipal, require_scope
from app.services.domain_common import resolve_active_hours, resolve_timezone, utc_datetime
from app.services.sync_engine import TaskStatus

current_principal: ContextVar[McpPrincipal | None] = ContextVar("mcp_principal", default=None)

NonBlank = Annotated[str, StringConstraints(pattern=r"\S")]
PositiveCount = Annotated[int, Field(ge=1, le=2_147_483_647)]
Duration = Annotated[int, Field(ge=0, le=2_147_483_647)]
Priority = Annotated[int, Field(ge=0, le=3)]
Opacity = Annotated[float, Field(ge=0, le=1)]
Color = Annotated[str, Field(max_length=7)]
OptionalUUID = UUID | Literal[""]
OptionalTimestamp = datetime | Literal[""]
BatchIdempotencyKey = Annotated[str, Field(min_length=16, max_length=160, pattern=r"^[A-Za-z0-9._:-]+$")]

TAG_IDS_DESCRIPTION = (
    "Tag order is preserved and meaningful: `tag_ids[0]` (the first tag) determines the task's primary display color "
    "in Calendar and Task views. Place the primary domain/color tag first (e.g. content tag before metadata tags "
    "like source/scheduling)."
)
REMINDER_OFFSETS_DESCRIPTION = (
    "Minutes before start_at, or due_at if start_at is unset. "
    "The same rule selects the anchor date for all-day tasks. "
    "Use integers from 0 (at the anchor time) through 10080 (7 days)."
)
REMINDER_OFFSETS_CREATE_DESCRIPTION = (
    REMINDER_OFFSETS_DESCRIPTION + " "
    "Omit or pass null: if the task has an anchor, "
    "default to two reminders, 5 minutes before and on time ([0, 5]); a task without any anchor "
    "gets no default reminders. Pass [] for no reminders; a non-empty list replaces the offsets "
    "as-is, sorted ascending with duplicates removed."
)
REMINDER_OFFSETS_UPDATE_DESCRIPTION = (
    REMINDER_OFFSETS_DESCRIPTION + " "
    "Omit or pass null to keep the existing reminders. Pass [] to clear them; a non-empty list "
    "replaces them, sorted ascending with duplicates removed."
)
TASK_STATUS_UPDATE_DESCRIPTION = (
    "Use `todo` to reopen a task and `completed` for work actually done. Use `abandoned` (wont_do) "
    "when planned work went unfinished during execution, for example due to procrastination or low energy. "
    "This keeps the task for daily and weekly reviews and completion-rate statistics. Use `daily_delete_task` "
    "for a plan canceled or superseded before execution, or a mistaken or duplicate entry."
)

PROJECT_FIELDS = ("id", "parent_id", "name", "color_hex", "icon", "sort_order", "is_folder", "version")
TAG_FIELDS = ("id", "name", "color_hex", "opacity", "sort_order", "version")
COMMENT_FIELDS = ("id", "task_id", "content", "kind", "version", "created_at")
SUBTASK_FIELDS = ("id", "task_id", "title", "is_completed", "sort_order", "version")
FOCUS_FIELDS = (
    "id", "task_id", "mode", "status", "planned_minutes", "actual_seconds",
    "note", "started_at", "ended_at", "version",
)
TASK_DETAIL_FIELDS = (
    "id", "project_id", "title", "content", "priority", "status", "is_all_day",
    "start_at", "end_at", "due_at", "completed_at", "timezone", "rrule_json",
    "tag_ids_json", "reminder_offsets_json", "version",
)
TASK_SCHEDULE_FIELDS = tuple(
    field for field in TASK_DETAIL_FIELDS if field not in {"completed_at", "version"}
)


def require_principal(scope: str = "read") -> McpPrincipal:
    principal = current_principal.get()
    if principal is None:
        raise RuntimeError("MCP authentication context is missing")
    require_scope(principal, scope)
    return principal


def jsonable(value: Any) -> Any:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, datetime):
        return value.replace(tzinfo=value.tzinfo or UTC).isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: jsonable(item) for key, item in value.items()}
    if isinstance(value, list):
        return [jsonable(item) for item in value]
    return value


def entity_dict(entity: Any, fields: tuple[str, ...], *, zone: ZoneInfo | None = None) -> dict[str, Any]:
    result = {}
    for field in fields:
        value = getattr(entity, field)
        if zone is not None and isinstance(value, datetime):
            value = utc_datetime(value).astimezone(zone)
        result[field] = jsonable(value)
    return result


def validate_rrule(value: Any) -> dict[str, Any] | None:
    if value is not None and not isinstance(value, dict):
        raise ValueError("rrule_json must be an object")
    return value


class BatchCreateItem(BaseModel):
    title: NonBlank
    content: str | None = None
    project_id: OptionalUUID | None = None
    priority: Priority = 0
    due_at: OptionalTimestamp | None = None
    start_at: OptionalTimestamp | None = None
    end_at: OptionalTimestamp | None = None
    tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None
    subtasks: list[NonBlank] | None = None
    reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_CREATE_DESCRIPTION)] = None
    is_all_day: bool | None = None
    rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(validate_rrule)] = None
    timezone: str | None = None


class BatchUpdateItem(BaseModel):
    task_id: UUID
    title: NonBlank | None = None
    content: str | None = None
    project_id: OptionalUUID | None = None
    priority: Priority | None = None
    due_at: OptionalTimestamp | None = None
    start_at: OptionalTimestamp | None = None
    end_at: OptionalTimestamp | None = None
    tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None
    status: Annotated[TaskStatus | None, Field(description=TASK_STATUS_UPDATE_DESCRIPTION)] = None
    reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_UPDATE_DESCRIPTION)] = None
    is_all_day: bool | None = None
    rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(validate_rrule)] = None
    timezone: str | None = None


InlineCreateItem = Annotated[BatchCreateItem, WithJsonSchema(BatchCreateItem.model_json_schema())]
InlineUpdateItem = Annotated[BatchUpdateItem, WithJsonSchema(BatchUpdateItem.model_json_schema())]

_resolve_timezone = resolve_timezone
_resolve_active_hours = resolve_active_hours
