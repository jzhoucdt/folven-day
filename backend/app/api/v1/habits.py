from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import create_row, dump_model, owned, update_row
from app.api.deps import get_current_user, get_ws_hub
from app.db.models import Habit, HabitCheckin
from app.db.session import get_session
from app.schemas.habits import HabitCheckinResponse, HabitResponse, HabitStatsResponse
from app.services.sync_engine import commit_entity, find_habit_checkin, find_or_prepare_habit_checkin
from app.ws.hub import WebSocketHub

router = APIRouter(prefix="/habits", tags=["habits"])


@router.get("", response_model=list[HabitResponse])
async def list_habits(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = (await db.scalars(select(Habit).where(Habit.user_id == user.id, Habit.deleted_at.is_(None)).order_by(Habit.sort_order))).all()
    return [dump_model(row) for row in rows]


@router.post("", status_code=201, response_model=HabitResponse)
async def create_habit(
    data: dict[str, Any],
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    if not data.get("name"):
        raise HTTPException(422, "name is required")
    data.setdefault("frequency_json", {})
    return dump_model(await create_row(db, Habit, user.id, data, ws_hub=ws_hub))


@router.get("/{habit_id}", response_model=HabitResponse)
async def get_habit(habit_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await owned(db, Habit, user.id, habit_id))


@router.patch("/{habit_id}", response_model=HabitResponse)
async def patch_habit(
    habit_id: UUID,
    data: dict[str, Any],
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    row = await owned(db, Habit, user.id, habit_id, for_write=True)
    update_row(row, data)
    await commit_entity(db, row, ws_hub=ws_hub)
    return dump_model(row)


@router.delete("/{habit_id}", status_code=204)
async def delete_habit(
    habit_id: UUID,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    row = await owned(db, Habit, user.id, habit_id, for_write=True)
    row.deleted_at, row.version = datetime.now(UTC), row.version + 1
    await commit_entity(db, row, "delete", ws_hub=ws_hub)


@router.post("/{habit_id}/checkins", status_code=201, response_model=HabitCheckinResponse)
async def checkin(
    habit_id: UUID,
    data: dict[str, Any],
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    user_id = user.id
    habit = await owned(db, Habit, user_id, habit_id, for_write=True)
    try:
        timezone = ZoneInfo(data.get("timezone", "UTC"))
        checkin_date = date.fromisoformat(data["date"]) if "date" in data else datetime.now(timezone).date()
        count = int(data["count"]) if "count" in data else None
    except (TypeError, ValueError, ZoneInfoNotFoundError):
        raise HTTPException(422, "Use a YYYY-MM-DD date, positive count, and IANA time zone") from None
    if count is not None and count < 1:
        raise HTTPException(422, "count must be positive")
    existing = await find_habit_checkin(db, user_id, habit.id, checkin_date)
    if existing:
        existing.count = count if count is not None else existing.count + 1
        if "note" in data:
            existing.note = data.get("note")
        existing.version += 1
        await commit_entity(db, existing, ws_hub=ws_hub)
        return dump_model(existing)
    row = await find_or_prepare_habit_checkin(db, user_id, habit.id, checkin_date)
    row.timezone, row.count, row.note = timezone.key, count or 1, data.get("note")
    await commit_entity(db, row, ws_hub=ws_hub)
    return dump_model(row)


@router.get("/{habit_id}/stats", response_model=HabitStatsResponse)
async def habit_stats(habit_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    await owned(db, Habit, user.id, habit_id)
    rows = (await db.scalars(select(HabitCheckin).where(HabitCheckin.user_id == user.id, HabitCheckin.habit_id == habit_id, HabitCheckin.deleted_at.is_(None)).order_by(HabitCheckin.checkin_date.desc()))).all()
    dates = {row.checkin_date for row in rows}
    streak = 0
    cursor = date.today()
    while cursor in dates:
        streak += 1
        cursor -= timedelta(days=1)
    return {"total_checkins": len(rows), "current_streak": streak, "checkins": [dump_model(row) for row in rows]}
