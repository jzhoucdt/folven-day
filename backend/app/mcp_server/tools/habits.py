"""MCP tools for habits and habit check-ins."""

from __future__ import annotations

from datetime import date, time
from typing import Any
from uuid import UUID

from mcp.server.fastmcp import FastMCP
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.mcp_server.tools.common import (
    Color,
    NonBlank,
    PositiveCount,
    entity_dict,
    require_principal,
)
from app.services import habits as habit_service


def register_habit_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    @mcp.tool()
    async def daily_list_habits() -> dict[str, Any]:
        """List active habits as ``{"habits": [...], "count": n}``."""
        principal = require_principal()
        async with session_factory() as session:
            rows = await habit_service.list_habits(session, principal.user_id, include_archived=False)
            habits = [
                entity_dict(row, ("id", "name", "icon", "color_hex", "frequency_json", "target_count", "reminder_time", "version"))
                for row in rows
            ]
            return {"habits": habits, "count": len(habits)}

    @mcp.tool()
    async def daily_create_habit(
        name: NonBlank, frequency: dict[str, Any] | None = None, target_count: PositiveCount = 1,
        icon: str | None = None, color_hex: Color | None = None, reminder_time: time | None = None,
    ) -> dict[str, Any]:
        """Create a habit."""
        principal = require_principal("write")
        async with session_factory() as session:
            habit = await habit_service.create_habit(
                session,
                principal.user_id,
                name=name,
                frequency=frequency,
                target_count=target_count,
                icon=icon,
                color_hex=color_hex,
                reminder_time=reminder_time,
            )
            return entity_dict(habit, ("id", "name", "frequency_json", "target_count", "icon", "color_hex", "reminder_time", "version"))

    @mcp.tool()
    async def daily_update_habit(
        habit_id: UUID, name: NonBlank | None = None, frequency: dict[str, Any] | list[Any] | None = None,
        target_count: PositiveCount | None = None, icon: str | None = None, color_hex: Color | None = None,
        reminder_time: str | None = None, sort_order: int | None = None, archived: bool | None = None,
    ) -> dict[str, Any]:
        """Update a habit, including archived habits. Omitted or null fields stay unchanged.

        Use local HH:MM or HH:MM:SS for reminder_time, or an empty string to clear it.
        Set archived to false to restore the habit to the active list.
        """
        principal = require_principal("write")
        async with session_factory() as session:
            habit = await habit_service.update_habit(
                session,
                principal.user_id,
                habit_id,
                name=name,
                frequency=frequency,
                target_count=target_count,
                icon=icon,
                color_hex=color_hex,
                reminder_time=reminder_time,
                sort_order=sort_order,
                archived=archived,
            )
            return entity_dict(habit, (
                "id", "name", "frequency_json", "target_count", "icon", "color_hex", "reminder_time",
                "sort_order", "archived_at", "version",
            ))

    @mcp.tool()
    async def daily_delete_habit(habit_id: str) -> dict[str, Any]:
        """Soft-delete a habit and its active check-ins and emit their sync tombstones."""
        principal = require_principal("write")
        habit_uuid = UUID(habit_id)
        async with session_factory() as session:
            habit = await habit_service.delete_habit(
                session,
                principal.user_id,
                habit_uuid,
                cascade_checkins=True,
                include_inline_changes=True,
            )
            return {"deleted": True, "habit_id": str(habit.id)}

    @mcp.tool()
    async def daily_checkin_habit(
        habit_id: UUID, checkin_date: date | None = None, count: PositiveCount = 1,
        note: str | None = None, timezone: str | None = None,
    ) -> dict[str, Any]:
        """Create or update a habit check-in for a day."""
        principal = require_principal("write")
        async with session_factory() as session:
            checkin, error = await habit_service.checkin_habit(
                session,
                principal.user_id,
                habit_id,
                checkin_date=checkin_date,
                count=count,
                note=note,
                timezone=timezone,
            )
            if error is not None:
                return {"error": error}
            return entity_dict(checkin, ("id", "habit_id", "checkin_date", "timezone", "count", "note", "version"))

    @mcp.tool()
    async def daily_delete_habit_checkin(
        checkin_id: str | None = None, habit_id: str | None = None, checkin_date: str | None = None,
    ) -> dict[str, Any]:
        """Soft-delete a habit check-in by ID or by habit ID and YYYY-MM-DD date."""
        principal = require_principal("write")
        async with session_factory() as session:
            checkin = await habit_service.delete_habit_checkin(
                session,
                principal.user_id,
                checkin_id=checkin_id,
                habit_id=habit_id,
                checkin_date=checkin_date,
            )
            return {"deleted": True, "checkin_id": str(checkin.id)}

    @mcp.tool()
    async def daily_get_habit_stats(
        habit_id: UUID, start_date: date | None = None, end_date: date | None = None,
    ) -> dict[str, Any]:
        """Get check-in history and aggregate count for a habit."""
        principal = require_principal()
        async with session_factory() as session:
            rows = await habit_service.get_habit_stats(
                session, principal.user_id, habit_id, start_date=start_date, end_date=end_date,
            )
            if rows is None:
                return {"error": "habit_not_found"}
            return {
                "total_count": sum(row.count for row in rows),
                "days_checked_in": len(rows),
                "checkins": [
                    entity_dict(row, ("id", "habit_id", "checkin_date", "timezone", "count", "note", "version"))
                    for row in rows
                ],
            }
