"""Shared domain service for tags."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Tag
from app.services.domain_common import (
    ValidationError,
    active_query,
    bump_version,
    create_entity,
    get_active,
    require_active,
    soft_delete_entity,
    update_entity,
)
from app.services.sync_engine import acquire_user_sync_lock, commit_entity


async def list_tags(
    session: AsyncSession, user_id: UUID, *, order_by_name: bool = True,
) -> list[Tag]:
    stmt = active_query(Tag, user_id)
    if order_by_name:
        stmt = stmt.order_by(Tag.sort_order, Tag.name)
    else:
        stmt = stmt.order_by(Tag.sort_order)
    return list((await session.scalars(stmt)).all())


async def get_tag(session: AsyncSession, user_id: UUID, tag_id: UUID) -> Tag:
    return await require_active(session, Tag, user_id, tag_id)


async def create_tag(session: AsyncSession, user_id: UUID, data: dict[str, Any]) -> Tag:
    return await create_entity(session, Tag, user_id, data)


async def update_tag(
    session: AsyncSession, user_id: UUID, tag_id: UUID, data: dict[str, Any],
) -> Tag:
    row = await require_active(session, Tag, user_id, tag_id, for_write=True)
    update_entity(row, data)
    await commit_entity(session, row)
    return row


async def upsert_tag(
    session: AsyncSession,
    user_id: UUID,
    *,
    name: str,
    color_hex: str | None = None,
    opacity: float = 0.85,
    tag_id: UUID | None = None,
) -> Tag:
    await acquire_user_sync_lock(session, user_id)
    named_tag = await session.scalar(active_query(Tag, user_id).where(Tag.name == name))
    if tag_id is not None:
        tag = await get_active(session, Tag, user_id, tag_id)
        if tag is None:
            raise ValidationError("tag_id does not identify an active tag")
    else:
        tag = named_tag
    if named_tag is not None and named_tag is not tag:
        raise ValidationError("name is already used by another active tag")
    if tag is None:
        tag = Tag(user_id=user_id, name=name, color_hex=color_hex, opacity=opacity)
        session.add(tag)
    else:
        tag.name, tag.color_hex, tag.opacity = name, color_hex, opacity
        bump_version(tag)
    await commit_entity(session, tag)
    return tag


async def delete_tag(
    session: AsyncSession, user_id: UUID, tag_id: UUID, *, missing_ok: bool = False,
) -> bool:
    if missing_ok:
        await acquire_user_sync_lock(session, user_id)
        row = await get_active(session, Tag, user_id, tag_id)
        if row is None:
            return False
    else:
        row = await require_active(session, Tag, user_id, tag_id, for_write=True)
    await soft_delete_entity(session, row)
    return True
