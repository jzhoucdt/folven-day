"""DailyOS database-backed MCP tool aggregator."""

from __future__ import annotations

from mcp.server.fastmcp import FastMCP
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.mcp_server.auth import McpPrincipal
from app.mcp_server.tools.common import (
    BatchCreateItem,
    BatchUpdateItem,
    _resolve_active_hours,
    _resolve_timezone,
    current_principal,
)
from app.mcp_server.tools.focus import register_focus_tools
from app.mcp_server.tools.habits import register_habit_tools
from app.mcp_server.tools.projects import register_project_tools
from app.mcp_server.tools.tags import register_tag_tools
from app.mcp_server.tools.tasks import register_task_tools
from app.mcp_server.tools.views import register_view_tools

__all__ = [
    "BatchCreateItem",
    "BatchUpdateItem",
    "McpPrincipal",
    "_resolve_active_hours",
    "_resolve_timezone",
    "current_principal",
    "register_daily_tools",
]


def register_daily_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    register_task_tools(mcp, session_factory)
    register_view_tools(mcp, session_factory)
    register_project_tools(mcp, session_factory)
    register_tag_tools(mcp, session_factory)
    register_focus_tools(mcp, session_factory)
    register_habit_tools(mcp, session_factory)
