"""MCP tools for calendar views, analytics summaries, and view preferences."""

from __future__ import annotations

from datetime import date
from typing import Any

from mcp.server.fastmcp import FastMCP
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.mcp_server.tools.common import (
    TASK_SCHEDULE_FIELDS,
    entity_dict,
    require_principal,
)
from app.services import domain_common
from app.services import tasks as task_service
from app.ws.hub import hub


def register_view_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    @mcp.tool()
    async def daily_get_today(day: date | None = None, timezone: str | None = None) -> dict[str, Any]:
        """Get open tasks due on a date and the count due before it in an IANA time zone."""
        principal = require_principal()
        async with session_factory() as session:
            today, zone, rows, overdue_count = await task_service.get_today_tasks(
                session, principal.user_id, day=day, timezone=timezone,
            )
            tasks = [entity_dict(row, (*TASK_SCHEDULE_FIELDS, "completed_at"), zone=zone) for row in rows]
        return {"date": today.isoformat(), "tasks": tasks, "overdue_count": overdue_count}

    @mcp.tool()
    async def daily_get_week_view(week_start: date | None = None, timezone: str | None = None) -> dict[str, Any]:
        """Get seven days of open tasks, tag appearance, and calendar notes in an IANA time zone."""
        principal = require_principal()
        async with session_factory() as session:
            start_day, zone, tasks, tag_map, days = await task_service.get_mcp_week_view(
                session, principal.user_id, week_start=week_start, timezone=timezone,
            )
            result = []
            for task in tasks:
                item = entity_dict(task, TASK_SCHEDULE_FIELDS, zone=zone)
                item["tags"] = [
                    entity_dict(tag_map[tag_id], ("id", "name", "color_hex", "opacity"))
                    for tag_id in (task.tag_ids_json or [])
                    if tag_id in tag_map
                ]
                result.append(item)
        return {"week_start": start_day.isoformat(), "days": days, "tasks": result}

    @mcp.tool()
    async def daily_get_overdue(timezone: str | None = None) -> dict[str, Any]:
        """List open tasks due before today as ``{"tasks": [...], "count": n}`` in an IANA time zone."""
        principal = require_principal()
        async with session_factory() as session:
            zone, rows = await task_service.get_overdue_tasks(session, principal.user_id, timezone=timezone)
            tasks = [
                entity_dict(
                    row,
                    ("id", "project_id", "title", "content", "priority", "status", "due_at", "tag_ids_json"),
                    zone=zone,
                )
                for row in rows
            ]
        return {"tasks": tasks, "count": len(tasks)}

    @mcp.tool()
    async def daily_get_view_preferences() -> dict[str, Any]:
        """Get saved view preferences including timezone, active_hours_start and active_hours_end."""
        principal = require_principal()
        async with session_factory() as session:
            return await domain_common.get_view_preferences(session, principal.user_id)

    @mcp.tool()
    async def daily_update_view_preferences(preferences: dict[str, Any]) -> dict[str, Any]:
        """Merge view preferences, including timezone (IANA), active_hours_start and active_hours_end (HH:MM).

        Local active hours must start before they end. Defaults are Asia/Shanghai and 08:00–22:00.
        """
        principal = require_principal("write")
        async with session_factory() as session:
            view, prefs, version = await domain_common.update_view_preferences(
                session, principal.user_id, preferences,
            )
            await hub.broadcast(principal.user_id, "preferences_updated", {"prefs_json": prefs, "version": version})
            return view

    @mcp.tool()
    async def daily_analyze_schedule(
        start_date: date | None = None, end_date: date | None = None, timezone: str | None = None,
        active_hours_start: str | None = None, active_hours_end: str | None = None,
    ) -> dict[str, Any]:
        """Summarize tasks, focus, scheduling conflicts, free windows, and planned time.

        Override the saved IANA timezone and local active hours (HH:MM) independently.
        Defaults: Asia/Shanghai, 08:00–22:00. Use seven days ending today or supply a date range.
        """
        user_id = require_principal().user_id
        async with session_factory() as session:
            return await task_service.analyze_schedule(
                session,
                user_id,
                start_date=start_date,
                end_date=end_date,
                timezone=timezone,
                active_hours_start=active_hours_start,
                active_hours_end=active_hours_end,
            )

    @mcp.tool()
    async def daily_get_execution_summary(
        start_date: date | None = None, end_date: date | None = None, timezone: str | None = None,
    ) -> dict[str, Any]:
        """Summarize task execution and focus. Default to 30 local days ending today.

        Supply both dates for a custom range, or one date to anchor the 30-day window.
        Completion rate divides in-range completions by in-range completed and abandoned tasks plus
        open tasks. Deleted tasks are excluded from the summary.
        """
        user_id = require_principal().user_id
        async with session_factory() as session:
            zone, completed, abandoned_count, open_todo_count, overdue_count, focus = (
                await task_service.get_execution_summary(
                    session, user_id, start_date=start_date, end_date=end_date, timezone=timezone,
                )
            )
            completed_tasks = [
                entity_dict(task, ("id", "title", "project_id", "completed_at", "due_at"), zone=zone)
                for task in completed
            ]
        completed_count = len(completed_tasks)
        denominator = completed_count + abandoned_count + open_todo_count
        return {
            "completed_count": completed_count,
            "abandoned_count": abandoned_count,
            "open_todo_count": open_todo_count,
            "completion_rate": round(completed_count / denominator, 4) if denominator else None,
            "focus": focus,
            "completed_tasks": completed_tasks,
            "overdue_count": overdue_count,
        }
