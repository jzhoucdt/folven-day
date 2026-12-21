"""MCP tools for tasks, subtasks, and task comments."""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from mcp.server.fastmcp import FastMCP
from pydantic import BeforeValidator, Field, StrictInt
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.mcp_server.tools.common import (
    COMMENT_FIELDS,
    REMINDER_OFFSETS_CREATE_DESCRIPTION,
    REMINDER_OFFSETS_UPDATE_DESCRIPTION,
    SUBTASK_FIELDS,
    TAG_IDS_DESCRIPTION,
    TASK_DETAIL_FIELDS,
    TASK_STATUS_UPDATE_DESCRIPTION,
    BatchCreateItem,
    BatchIdempotencyKey,
    BatchUpdateItem,
    InlineCreateItem,
    InlineUpdateItem,
    NonBlank,
    OptionalTimestamp,
    OptionalUUID,
    Priority,
    entity_dict,
    require_principal,
    validate_rrule,
)
from app.services import tasks as task_service
from app.services.domain_common import resolve_timezone
from app.services.sync_engine import TaskStatus


def _serialize_task_with_subtasks(task, subtasks) -> dict[str, Any]:
    result = entity_dict(task, TASK_DETAIL_FIELDS)
    result["subtasks"] = [
        entity_dict(child, ("id", "title", "is_completed", "sort_order", "version")) for child in subtasks
    ]
    return result


def register_task_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    @mcp.tool()
    async def daily_list_tasks(
        status: TaskStatus | None = None, project_id: OptionalUUID | None = None, limit: int = 100,
        include_completed: bool = False, query: str | None = None,
        tag_ids: list[UUID] | None = None, priority: Priority | None = None,
        due_from: OptionalTimestamp | None = None, due_to: OptionalTimestamp | None = None,
        unscheduled_only: bool = False,
        offset: Annotated[int, Field(ge=0)] = 0, timezone: str | None = None,
    ) -> dict[str, Any]:
        """List or search tasks with optional filters and pagination.

        Returns an envelope ``{"tasks": [...], "count": n, "offset": o, "limit": l,
        "has_more": bool}`` so the result stays a single MCP content block (the SDK
        otherwise splits a bare list into one block per element, which clients reading
        only the first block would misreport as a single result).

        Abandoned tasks require status="abandoned" or include_completed=True.
        Tasks must match every requested tag. The due window includes both endpoints.
        ``unscheduled_only`` keeps only tasks with neither a start nor a due anchor.
        Timestamps use the requested IANA time zone.
        """
        principal = require_principal()
        effective_limit = max(1, min(limit, 500))
        async with session_factory() as session:
            zone = await resolve_timezone(session, principal.user_id, timezone)
            rows = await task_service.list_tasks(
                session,
                principal.user_id,
                status=status,
                project_id=project_id or None,
                include_completed=include_completed,
                query=query,
                tag_ids=tag_ids,
                priority=priority,
                due_from=due_from or None,
                due_to=due_to or None,
                unscheduled_only=unscheduled_only,
                offset=offset,
                limit=effective_limit,
                require_active_project=True,
            )
            tasks = [entity_dict(row, TASK_DETAIL_FIELDS, zone=zone) for row in rows]
            return {
                "tasks": tasks,
                "count": len(tasks),
                "offset": offset,
                "limit": effective_limit,
                "has_more": len(rows) == effective_limit,
            }

    @mcp.tool()
    async def daily_get_task(task_id: UUID) -> dict[str, Any] | None:
        """Get a task and its active subtasks."""
        principal = require_principal()
        async with session_factory() as session:
            loaded = await task_service.get_task_with_relations(
                session, principal.user_id, task_id, include_comments=False, missing_ok=True,
            )
            if loaded is None:
                return None
            task, subtasks, _ = loaded
            return _serialize_task_with_subtasks(task, subtasks)

    @mcp.tool()
    async def daily_create_task(
        title: NonBlank, content: str | None = None, project_id: OptionalUUID | None = None,
        priority: Priority = 0, due_at: OptionalTimestamp | None = None, start_at: OptionalTimestamp | None = None,
        end_at: OptionalTimestamp | None = None,
        tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None,
        subtasks: list[NonBlank] | None = None,
        reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_CREATE_DESCRIPTION)] = None,
        is_all_day: bool | None = None,
        rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(validate_rrule)] = None,
        timezone: str | None = None,
    ) -> dict[str, Any]:
        """Create a task and optional subtasks.

        Tag order is preserved and meaningful: `tag_ids[0]` (the first tag) determines the task's primary display color
        in Calendar and Task views. Place the primary domain/color tag first (e.g. content tag before metadata tags
        like source/scheduling).

        Reminder offsets are minutes before `start_at`, or `due_at` when `start_at` is unset. The same rule
        selects the anchor date for all-day tasks. Zero means on time.
        Omit `reminder_offsets` or pass None to default to two reminders ([0, 5]) when the task has an
        anchor. Pass `[]` for no reminders, or a non-empty list to set reminders in ascending order with
        duplicates removed.
        """
        principal = require_principal("write")
        item = BatchCreateItem(
            title=title, content=content, project_id=project_id, priority=priority, due_at=due_at,
            start_at=start_at, end_at=end_at, tag_ids=tag_ids, subtasks=subtasks, reminder_offsets=reminder_offsets,
            is_all_day=is_all_day, rrule_json=rrule_json, timezone=timezone,
        )
        async with session_factory() as session:
            task, children = await task_service.create_task_with_subtasks(
                session, principal.user_id, item.model_dump(),
            )
            return _serialize_task_with_subtasks(task, children)

    @mcp.tool()
    async def daily_batch_create_tasks(
        items: Annotated[list[InlineCreateItem], Field(min_length=1, max_length=50)],
        idempotency_key: BatchIdempotencyKey,
    ) -> dict[str, Any]:
        """Create tasks and subtasks in one transaction after validating every item.

        Reuse the same idempotency key for retries. Replay tracking is caller-side.
        """
        principal = require_principal("write")
        async with session_factory() as session:
            created, failures = await task_service.batch_create_tasks(
                session, principal.user_id, [item.model_dump() for item in items],
            )
            if failures:
                return {"error": "validation_failed", "failures": failures}
            return {
                "created": [_serialize_task_with_subtasks(task, subtasks) for task, subtasks in created],
                "failed": [],
            }

    @mcp.tool()
    async def daily_update_task(
        task_id: UUID, title: NonBlank | None = None, content: str | None = None,
        project_id: OptionalUUID | None = None, priority: Priority | None = None, due_at: OptionalTimestamp | None = None,
        start_at: OptionalTimestamp | None = None, end_at: OptionalTimestamp | None = None,
        tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None,
        status: Annotated[TaskStatus | None, Field(description=TASK_STATUS_UPDATE_DESCRIPTION)] = None,
        reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_UPDATE_DESCRIPTION)] = None,
        is_all_day: bool | None = None,
        rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(validate_rrule)] = None,
        timezone: str | None = None,
    ) -> dict[str, Any] | None:
        """Update task fields that are provided.

        Set `status` to `abandoned` (wont_do) for planned work that went unfinished during execution,
        keeping it in daily and weekly reviews and completion-rate statistics. Use `daily_delete_task`
        for plans canceled or superseded before execution and for mistaken or duplicate entries.

        Tag order is preserved and meaningful: `tag_ids[0]` (the first tag) determines the task's primary display color
        in Calendar and Task views. Place the primary domain/color tag first (e.g. content tag before metadata tags
        like source/scheduling).

        Reminder offsets are minutes before `start_at`, or `due_at` when `start_at` is unset. The same rule
        selects the anchor date for all-day tasks. Zero means on time.
        Omit `reminder_offsets` or pass None to keep the existing reminders unchanged. Pass `[]` to clear them,
        or a non-empty list to replace them in ascending order with duplicates removed.
        """
        principal = require_principal("write")
        item = BatchUpdateItem(
            task_id=task_id, title=title, content=content, project_id=project_id, priority=priority, due_at=due_at,
            start_at=start_at, end_at=end_at, tag_ids=tag_ids, status=status, reminder_offsets=reminder_offsets,
            is_all_day=is_all_day, rrule_json=rrule_json, timezone=timezone,
        )
        async with session_factory() as session:
            task = await task_service.update_task_fields(session, principal.user_id, task_id, item.model_dump())
            if task is None:
                return None
            return entity_dict(task, TASK_DETAIL_FIELDS)

    @mcp.tool()
    async def daily_batch_update_tasks(
        items: Annotated[list[InlineUpdateItem], Field(
            min_length=1, max_length=50,
            description="Partial updates. Use `status: abandoned` (wont_do) to retain unfinished work for reviews "
                        "and completion-rate statistics. Use `daily_delete_task` for pre-execution cancellations, "
                        "superseded plans, and mistaken or duplicate entries.",
        )],
        idempotency_key: BatchIdempotencyKey,
    ) -> dict[str, Any]:
        """Apply partial task updates in one transaction and report missing or invalid items.

        Use `abandoned` (wont_do) for planned work that went unfinished during execution, keeping it in
        daily and weekly reviews and completion-rate statistics. Call `daily_delete_task` separately
        for plans canceled or superseded before execution and for mistaken or duplicate entries.

        Reuse the same idempotency key for retries. Replay tracking is caller-side.
        """
        principal = require_principal("write")
        async with session_factory() as session:
            updated_tasks, not_found, failures = await task_service.batch_update_tasks(
                session, principal.user_id, [item.model_dump() for item in items],
            )
            result: dict[str, Any] = {
                "updated": [entity_dict(task, TASK_DETAIL_FIELDS) for task in updated_tasks],
                "not_found": not_found,
            }
            if failures:
                result["failures"] = failures
            return result

    async def set_task_status(task_id: UUID | str, status: TaskStatus) -> dict[str, Any] | None:
        principal = require_principal("write")
        if isinstance(task_id, str):
            try:
                task_id = UUID(task_id)
            except ValueError:
                raise ValueError("task_id must be a valid UUID") from None
        async with session_factory() as session:
            task = await task_service.set_task_status(session, principal.user_id, task_id, status)
            if task is None:
                return None
            return entity_dict(task, ("id", "title", "status", "completed_at", "version"))

    @mcp.tool()
    async def daily_complete_task(
        task_id: Annotated[UUID, Field(description="ID of the task whose work was actually completed.")],
    ) -> dict[str, Any] | None:
        """Mark work that was actually done as completed.

        Use `daily_abandon_task` for work that went unfinished during execution to keep its review history.
        Use `daily_delete_task` for plans canceled or superseded before execution and for mistaken or duplicate entries.
        """
        return await set_task_status(task_id, "completed")

    @mcp.tool()
    async def daily_abandon_task(
        task_id: Annotated[str, Field(description=(
            "UUID of planned work that went unfinished during execution. "
            "Keeps the task for reviews and completion-rate statistics."
        ))],
    ) -> dict[str, Any] | None:
        """Mark planned work that went unfinished during execution as `abandoned` (wont_do).

        Use this for procrastination, low energy, or other failure to get the work done. The task stays in
        daily and weekly reviews and completion-rate statistics, without generating a repeat occurrence.
        Use `daily_delete_task` for plans canceled or superseded before execution and for mistaken or duplicate entries.
        """
        return await set_task_status(task_id, "abandoned")

    @mcp.tool()
    async def daily_reopen_task(
        task_id: Annotated[UUID, Field(description="ID of the completed or abandoned task to return to `todo`.")],
    ) -> dict[str, Any] | None:
        """Return a completed or abandoned task to `todo` when the same task should be open again.

        Keep a genuine missed attempt `abandoned` (wont_do) and create a new task for a separate attempt.
        Use `daily_delete_task` for plans canceled or superseded before execution and for mistaken or duplicate entries.
        """
        return await set_task_status(task_id, "todo")

    @mcp.tool()
    async def daily_delete_task(
        task_id: Annotated[UUID, Field(description=(
            "ID of the canceled or superseded plan, or the mistaken or duplicate entry, "
            "to remove from plans and review statistics."
        ))],
    ) -> bool:
        """Remove a task from plans, review history, and completion-rate statistics.

        Use for a plan canceled or superseded before execution (for example a canceled meeting or the old
        entry for a rescheduled class), or a mistaken or duplicate entry. Deletion emits a sync tombstone.
        Use `daily_abandon_task` or `status=abandoned` (wont_do) for planned work that went unfinished
        during execution, so its outcome stays in the review history.
        """
        principal = require_principal("write")
        async with session_factory() as session:
            return await task_service.delete_task(session, principal.user_id, task_id, missing_ok=True)

    @mcp.tool()
    async def daily_create_subtask(task_id: UUID, title: NonBlank, sort_order: int = 0) -> dict[str, Any]:
        """Add a subtask to an active task."""
        principal = require_principal("write")
        async with session_factory() as session:
            subtask = await task_service.create_subtask(
                session, principal.user_id, task_id, title=title, sort_order=sort_order,
            )
            return entity_dict(subtask, SUBTASK_FIELDS)

    @mcp.tool()
    async def daily_update_subtask(
        subtask_id: UUID, title: NonBlank | None = None, is_completed: bool | None = None,
        sort_order: int | None = None,
    ) -> dict[str, Any]:
        """Update only the supplied fields of a subtask on an active task."""
        principal = require_principal("write")
        async with session_factory() as session:
            subtask = await task_service.update_active_subtask(
                session, principal.user_id, subtask_id, title=title, is_completed=is_completed, sort_order=sort_order,
            )
            return entity_dict(subtask, SUBTASK_FIELDS)

    @mcp.tool()
    async def daily_delete_subtask(subtask_id: UUID) -> dict[str, Any]:
        """Soft-delete a subtask on an active task and emit its sync tombstone."""
        principal = require_principal("write")
        async with session_factory() as session:
            subtask = await task_service.delete_subtask(
                session, principal.user_id, subtask_id, require_active_task=True, include_inline_changes=True,
            )
            return {"deleted": True, "subtask_id": str(subtask.id)}

    @mcp.tool()
    async def daily_toggle_subtask(subtask_id: UUID, is_completed: bool | None = None) -> dict[str, Any] | None:
        """Toggle or set subtask completion."""
        principal = require_principal("write")
        async with session_factory() as session:
            subtask = await task_service.toggle_active_subtask(
                session, principal.user_id, subtask_id, is_completed=is_completed,
            )
            if subtask is None:
                return None
            return entity_dict(subtask, ("id", "task_id", "title", "is_completed", "version"))

    @mcp.tool()
    async def daily_add_comment(
        task_id: UUID, content: NonBlank, kind: Literal["comment", "log", "ai_note"] = "comment"
    ) -> dict[str, Any]:
        """Add a comment, log, or AI note to a task."""
        principal = require_principal("write")
        async with session_factory() as session:
            comment = await task_service.add_comment(
                session, principal.user_id, task_id, content=content, kind=kind,
            )
            if comment is None:
                return {"error": "task_not_found"}
            return entity_dict(comment, COMMENT_FIELDS)

    @mcp.tool()
    async def daily_list_comments(task_id: UUID) -> dict[str, Any]:
        """List comments for a task as ``{"comments": [...], "count": n}``."""
        principal = require_principal()
        async with session_factory() as session:
            rows = await task_service.list_comments(session, principal.user_id, task_id)
            comments = [entity_dict(row, COMMENT_FIELDS) for row in rows]
            return {"comments": comments, "count": len(comments)}
