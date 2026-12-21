from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model, raise_http_for_domain_error
from app.api.deps import get_current_user
from app.db.session import get_session
from app.services import projects as project_service
from app.services.domain_common import DomainError

router = APIRouter(tags=["projects"])


@router.get("/projects")
async def list_projects(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = await project_service.list_projects(db, user.id, order_by_name=True)
    return [dump_model(row) for row in rows]


@router.post("/projects", status_code=201)
async def create_project(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await project_service.create_project_from_dict(db, user.id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.get("/projects/{project_id}")
async def get_project(project_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await project_service.get_project(db, user.id, project_id))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.patch("/projects/{project_id}")
async def patch_project(project_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await project_service.update_project_from_dict(db, user.id, project_id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.delete("/projects/{project_id}", status_code=204)
async def delete_project(project_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        await project_service.delete_project(db, user.id, project_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.get("/smart-filters")
async def list_smart_filters(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = await project_service.list_smart_filters(db, user.id)
    return [dump_model(row) for row in rows]


@router.post("/smart-filters", status_code=201)
async def create_smart_filter(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await project_service.create_smart_filter(db, user.id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.get("/smart-filters/{filter_id}")
async def get_smart_filter(filter_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await project_service.get_smart_filter(db, user.id, filter_id))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.patch("/smart-filters/{filter_id}")
async def patch_smart_filter(filter_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await project_service.update_smart_filter(db, user.id, filter_id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.delete("/smart-filters/{filter_id}", status_code=204)
async def delete_smart_filter(filter_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        await project_service.delete_smart_filter(db, user.id, filter_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
