from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model, raise_http_for_domain_error
from app.api.deps import get_current_user
from app.db.session import get_session
from app.services import tags as tag_service
from app.services.domain_common import DomainError

router = APIRouter(prefix="/tags", tags=["tags"])


@router.get("")
async def list_tags(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = await tag_service.list_tags(db, user.id, order_by_name=True)
    return [dump_model(row) for row in rows]


@router.post("", status_code=201)
async def create_tag(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await tag_service.create_tag(db, user.id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.get("/{tag_id}")
async def get_tag(tag_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await tag_service.get_tag(db, user.id, tag_id))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.patch("/{tag_id}")
async def patch_tag(tag_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await tag_service.update_tag(db, user.id, tag_id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.delete("/{tag_id}", status_code=204)
async def delete_tag(tag_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        await tag_service.delete_tag(db, user.id, tag_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
