"""MCP tools for projects."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from mcp.server.fastmcp import FastMCP
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.mcp_server.tools.common import (
    PROJECT_FIELDS,
    Color,
    NonBlank,
    OptionalUUID,
    entity_dict,
    require_principal,
)
from app.services import projects as project_service


def register_project_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    @mcp.tool()
    async def daily_list_projects() -> dict[str, Any]:
        """List active projects as ``{"projects": [...], "count": n}``."""
        principal = require_principal()
        async with session_factory() as session:
            rows = await project_service.list_projects(session, principal.user_id, order_by_name=False)
            projects = [entity_dict(row, PROJECT_FIELDS) for row in rows]
            return {"projects": projects, "count": len(projects)}

    @mcp.tool()
    async def daily_create_project(
        name: NonBlank, color_hex: Color | None = None, icon: str | None = None,
        parent_id: OptionalUUID | None = None, is_folder: bool = False,
    ) -> dict[str, Any]:
        """Create a project."""
        principal = require_principal("write")
        async with session_factory() as session:
            project = await project_service.create_project(
                session,
                principal.user_id,
                name=name,
                color_hex=color_hex,
                icon=icon,
                parent_id=parent_id or None,
                is_folder=is_folder,
            )
            return entity_dict(project, PROJECT_FIELDS)

    @mcp.tool()
    async def daily_update_project(
        project_id: UUID, name: NonBlank | None = None, color_hex: Color | None = None,
        icon: str | None = None, parent_id: OptionalUUID | None = None,
    ) -> dict[str, Any] | None:
        """Update project metadata."""
        principal = require_principal("write")
        async with session_factory() as session:
            project = await project_service.update_project(
                session,
                principal.user_id,
                project_id,
                name=name,
                color_hex=color_hex,
                icon=icon,
                parent_id=parent_id,
            )
            if project is None:
                return None
            return entity_dict(project, PROJECT_FIELDS)

    @mcp.tool()
    async def daily_delete_project(project_id: UUID) -> bool:
        """Soft-delete a project."""
        principal = require_principal("write")
        async with session_factory() as session:
            return await project_service.delete_project(session, principal.user_id, project_id, missing_ok=True)
