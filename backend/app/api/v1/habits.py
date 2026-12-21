from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model, raise_http_for_domain_error
from app.api.deps import get_current_user
from app.db.session import get_session
from app.services import habits as habit_service
from app.services.domain_common import DomainError

router = APIRouter(prefix="/habits", tags=["habits"])


@router.get("")
async def list_habits(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = await habit_service.list_habits(db, user.id, include_archived=True)
    return [dump_model(row) for row in rows]


@router.post("", status_code=201)
async def create_habit(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await habit_service.create_habit_from_dict(db, user.id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.get("/{habit_id}")
async def get_habit(habit_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await habit_service.get_habit(db, user.id, habit_id))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.patch("/{habit_id}")
async def patch_habit(habit_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        return dump_model(await habit_service.update_habit_from_dict(db, user.id, habit_id, data))
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.delete("/{habit_id}", status_code=204)
async def delete_habit(habit_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        await habit_service.delete_habit(db, user.id, habit_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.post("/{habit_id}/checkins", status_code=201)
async def checkin(habit_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await habit_service.checkin_habit_rest(db, user.id, habit_id, data)
        return dump_model(row)
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.get("/{habit_id}/stats")
async def habit_stats(habit_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        rows, streak = await habit_service.get_habit_stats_rest(db, user.id, habit_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return {"total_checkins": len(rows), "current_streak": streak, "checkins": [dump_model(row) for row in rows]}
