"""Shared domain service for projects and smart filters."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Project, SmartFilter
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


async def validate_project_parent(
    session: AsyncSession, user_id: UUID, parent_id: UUID, project_id: UUID,
) -> None:
    parent = await get_active(session, Project, user_id, parent_id)
    if parent is None:
        raise ValidationError("parent_id does not identify an active project")
    parents = dict((await session.execute(
        select(Project.id, Project.parent_id).where(Project.user_id == user_id)
    )).all())
    seen = {project_id}
    cursor: UUID | None = parent_id
    while cursor is not None:
        if cursor in seen:
            raise ValidationError("parent_id would create or enter a project cycle")
        seen.add(cursor)
        cursor = parents.get(cursor)


async def list_projects(
    session: AsyncSession, user_id: UUID, *, order_by_name: bool = True,
) -> list[Project]:
    stmt = active_query(Project, user_id)
    if order_by_name:
        stmt = stmt.order_by(Project.sort_order, Project.name)
    else:
        stmt = stmt.order_by(Project.sort_order)
    return list((await session.scalars(stmt)).all())


async def get_project(session: AsyncSession, user_id: UUID, project_id: UUID) -> Project:
    return await require_active(session, Project, user_id, project_id)


async def create_project_from_dict(
    session: AsyncSession, user_id: UUID, data: dict[str, Any],
) -> Project:
    return await create_entity(session, Project, user_id, data)


async def create_project(
    session: AsyncSession,
    user_id: UUID,
    *,
    name: str,
    color_hex: str | None = None,
    icon: str | None = None,
    parent_id: UUID | None = None,
    is_folder: bool = False,
) -> Project:
    await acquire_user_sync_lock(session, user_id)
    if parent_id is not None:
        parent = await get_active(session, Project, user_id, parent_id)
        if parent is None:
            raise ValidationError("parent_id does not identify an active project")
    project = Project(
        user_id=user_id,
        name=name,
        color_hex=color_hex,
        icon=icon,
        parent_id=parent_id,
        is_folder=is_folder,
    )
    session.add(project)
    await session.flush()
    await commit_entity(session, project)
    return project


async def update_project_from_dict(
    session: AsyncSession, user_id: UUID, project_id: UUID, data: dict[str, Any],
) -> Project:
    row = await require_active(session, Project, user_id, project_id, for_write=True)
    update_entity(row, data)
    await commit_entity(session, row)
    return row


async def update_project(
    session: AsyncSession,
    user_id: UUID,
    project_id: UUID,
    *,
    name: str | None = None,
    color_hex: str | None = None,
    icon: str | None = None,
    parent_id: UUID | str | None = None,
) -> Project | None:
    await acquire_user_sync_lock(session, user_id)
    project = await get_active(session, Project, user_id, project_id)
    if project is None:
        return None
    if parent_id:
        assert isinstance(parent_id, UUID)
        await validate_project_parent(session, user_id, parent_id, project_id)
    for key, value in (("name", name), ("color_hex", color_hex), ("icon", icon)):
        if value is not None:
            setattr(project, key, value)
    if parent_id is not None:
        project.parent_id = parent_id or None
    bump_version(project)
    await commit_entity(session, project)
    return project


async def delete_project(
    session: AsyncSession, user_id: UUID, project_id: UUID, *, missing_ok: bool = False,
) -> bool:
    if missing_ok:
        await acquire_user_sync_lock(session, user_id)
        row = await get_active(session, Project, user_id, project_id)
        if row is None:
            return False
    else:
        row = await require_active(session, Project, user_id, project_id, for_write=True)
    await soft_delete_entity(session, row)
    return True


async def list_smart_filters(session: AsyncSession, user_id: UUID) -> list[SmartFilter]:
    stmt = active_query(SmartFilter, user_id).order_by(SmartFilter.sort_order)
    return list((await session.scalars(stmt)).all())


async def create_smart_filter(
    session: AsyncSession, user_id: UUID, data: dict[str, Any],
) -> SmartFilter:
    if "query_json" not in data:
        raise ValidationError("query_json is required")
    return await create_entity(session, SmartFilter, user_id, data)


async def get_smart_filter(session: AsyncSession, user_id: UUID, filter_id: UUID) -> SmartFilter:
    return await require_active(session, SmartFilter, user_id, filter_id)


async def update_smart_filter(
    session: AsyncSession, user_id: UUID, filter_id: UUID, data: dict[str, Any],
) -> SmartFilter:
    row = await require_active(session, SmartFilter, user_id, filter_id, for_write=True)
    update_entity(row, data)
    await commit_entity(session, row)
    return row


async def delete_smart_filter(session: AsyncSession, user_id: UUID, filter_id: UUID) -> None:
    row = await require_active(session, SmartFilter, user_id, filter_id, for_write=True)
    await soft_delete_entity(session, row)
