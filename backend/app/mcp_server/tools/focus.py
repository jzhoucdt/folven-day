"""MCP tools for focus sessions."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from mcp.server.fastmcp import FastMCP
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.mcp_server.tools.common import (
    FOCUS_FIELDS,
    Duration,
    PositiveCount,
    entity_dict,
    require_principal,
)
from app.services import focus as focus_service
from app.services.domain_common import ConflictError, resolve_timezone, validate_date_range
from app.services.focus import FocusAlreadyActiveError
from app.ws.hub import hub


async def _broadcast_focus(entity) -> None:
    await hub.broadcast(
        entity.user_id,
        "focus_state_changed",
        entity_dict(entity, tuple(column.name for column in entity.__table__.columns)),
    )


def register_focus_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    @mcp.tool()
    async def daily_start_focus(
        task_id: UUID | None = None, mode: Literal["pomodoro", "stopwatch"] = "pomodoro",
        planned_minutes: PositiveCount | None = None, note: str | None = None,
    ) -> dict[str, Any]:
        """Start a focus session."""
        principal = require_principal("write")
        async with session_factory() as session:
            try:
                focus = await focus_service.start_focus(
                    session,
                    principal.user_id,
                    task_id=task_id,
                    mode=mode,
                    planned_minutes=planned_minutes,
                    note=note,
                    missing_task_as_validation=True,
                )
            except FocusAlreadyActiveError as exc:
                return {"error": "focus_already_active", "focus_id": str(exc.active_focus_id)}
            await _broadcast_focus(focus)
            return entity_dict(focus, FOCUS_FIELDS)

    @mcp.tool()
    async def daily_stop_focus(
        focus_id: UUID, actual_seconds: Duration | None = None, note: str | None = None,
    ) -> dict[str, Any] | None:
        """Complete a running or paused focus session."""
        principal = require_principal("write")
        async with session_factory() as session:
            try:
                focus, changed = await focus_service.stop_focus(
                    session,
                    principal.user_id,
                    focus_id,
                    actual_seconds=actual_seconds,
                    note=note,
                    missing_ok=True,
                    allow_empty_note=True,
                    abandoned_error_message="An abandoned focus session cannot be stopped",
                )
            except ConflictError as exc:
                raise ValueError(exc.message) from None
            if focus is None:
                return None
            if changed:
                await _broadcast_focus(focus)
            return entity_dict(focus, FOCUS_FIELDS)

    @mcp.tool()
    async def daily_log_focus(
        task_id: UUID | None = None, actual_seconds: Duration = 0, note: str | None = None,
        started_at: datetime | None = None, ended_at: datetime | None = None,
    ) -> dict[str, Any]:
        """Record a completed focus session retroactively."""
        principal = require_principal("write")
        async with session_factory() as session:
            focus = await focus_service.log_completed_focus(
                session,
                principal.user_id,
                task_id=task_id,
                actual_seconds=actual_seconds,
                note=note,
                started_at=started_at,
                ended_at=ended_at,
            )
            await _broadcast_focus(focus)
            return entity_dict(focus, FOCUS_FIELDS)

    @mcp.tool()
    async def daily_delete_focus_session(session_id: str) -> dict[str, Any]:
        """Soft-delete a focus session and emit its sync tombstone."""
        principal = require_principal("write")
        focus_id = UUID(session_id)
        async with session_factory() as session:
            focus = await focus_service.delete_focus_session(
                session, principal.user_id, focus_id, include_inline_changes=True,
            )
            await _broadcast_focus(focus)
            return {"deleted": True, "session_id": str(focus.id)}

    @mcp.tool()
    async def daily_get_focus_stats(
        start_date: date | None = None, end_date: date | None = None, timezone: str | None = None,
    ) -> dict[str, Any]:
        """Get completed focus sessions and duration for an inclusive date range in an IANA time zone."""
        principal = require_principal()
        validate_date_range(start_date, end_date)
        async with session_factory() as session:
            zone = await resolve_timezone(session, principal.user_id, timezone)
            rows = await focus_service.list_completed_focus_sessions(
                session, principal.user_id, start_date=start_date, end_date=end_date, zone=zone,
            )
            return {
                "total_seconds": sum(row.actual_seconds for row in rows),
                "sessions": [entity_dict(row, FOCUS_FIELDS) for row in rows],
            }
