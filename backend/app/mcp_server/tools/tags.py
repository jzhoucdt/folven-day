"""MCP tools for tags."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from mcp.server.fastmcp import FastMCP
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.mcp_server.tools.common import (
    TAG_FIELDS,
    Color,
    NonBlank,
    Opacity,
    entity_dict,
    require_principal,
)
from app.services import tags as tag_service


def register_tag_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    @mcp.tool()
    async def daily_list_tags() -> dict[str, Any]:
        """List active tags as ``{"tags": [...], "count": n}``."""
        principal = require_principal()
        async with session_factory() as session:
            rows = await tag_service.list_tags(session, principal.user_id, order_by_name=False)
            tags = [entity_dict(row, TAG_FIELDS) for row in rows]
            return {"tags": tags, "count": len(tags)}

    @mcp.tool()
    async def daily_upsert_tag(
        name: NonBlank, color_hex: Color | None = None, opacity: Opacity = 0.85, tag_id: UUID | None = None,
    ) -> dict[str, Any]:
        """Create or update a tag with color and opacity."""
        principal = require_principal("write")
        async with session_factory() as session:
            tag = await tag_service.upsert_tag(
                session,
                principal.user_id,
                name=name,
                color_hex=color_hex,
                opacity=opacity,
                tag_id=tag_id,
            )
            return entity_dict(tag, TAG_FIELDS)

    @mcp.tool()
    async def daily_delete_tag(tag_id: UUID) -> bool:
        """Soft-delete a tag."""
        principal = require_principal("write")
        async with session_factory() as session:
            return await tag_service.delete_tag(session, principal.user_id, tag_id, missing_ok=True)
