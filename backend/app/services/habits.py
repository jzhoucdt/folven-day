"""Shared domain service for habits and habit check-ins."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Habit, HabitCheckin
from app.services.domain_common import (
    ValidationError,
    active_query,
    bump_version,
    create_entity,
    get_active,
    require_active,
    resolve_timezone,
    soft_delete_entity,
    update_entity,
    validate_date_range,
)
from app.services.sync_engine import (
    acquire_user_sync_lock,
    commit_changes,
    commit_entity,
    find_habit_checkin,
    habit_checkin_id,
    record_change,
)


def parse_habit_reminder(value: str) -> time | None:
    if value == "":
        return None
    try:
        parsed = time.fromisoformat(value)
    except ValueError:
        raise ValidationError("reminder_time must use HH:MM or HH:MM:SS") from None
    if parsed.tzinfo is not None:
        raise ValidationError("reminder_time must be a local time without an offset")
    if value not in (parsed.isoformat(timespec="minutes"), parsed.isoformat(timespec="seconds")):
        raise ValidationError("reminder_time must use HH:MM or HH:MM:SS")
    return parsed


async def list_habits(
    session: AsyncSession, user_id: UUID, *, include_archived: bool = True,
) -> list[Habit]:
    stmt = active_query(Habit, user_id)
    if not include_archived:
        stmt = stmt.where(Habit.archived_at.is_(None))
    return list((await session.scalars(stmt.order_by(Habit.sort_order))).all())


async def get_habit(session: AsyncSession, user_id: UUID, habit_id: UUID) -> Habit:
    return await require_active(session, Habit, user_id, habit_id)


async def create_habit_from_dict(
    session: AsyncSession, user_id: UUID, data: dict[str, Any],
) -> Habit:
    if not data.get("name"):
        raise ValidationError("name is required")
    payload = dict(data)
    payload.setdefault("frequency_json", {})
    return await create_entity(session, Habit, user_id, payload)


async def create_habit(
    session: AsyncSession,
    user_id: UUID,
    *,
    name: str,
    frequency: dict[str, Any] | None = None,
    target_count: int = 1,
    icon: str | None = None,
    color_hex: str | None = None,
    reminder_time: time | None = None,
) -> Habit:
    if reminder_time is not None and reminder_time.tzinfo is not None:
        raise ValidationError("reminder_time must be a local time without an offset")
    await acquire_user_sync_lock(session, user_id)
    habit = Habit(
        user_id=user_id,
        name=name,
        frequency_json=frequency or {"type": "daily"},
        target_count=target_count,
        icon=icon,
        color_hex=color_hex,
        reminder_time=reminder_time,
    )
    session.add(habit)
    await commit_entity(session, habit)
    return habit


async def update_habit_from_dict(
    session: AsyncSession, user_id: UUID, habit_id: UUID, data: dict[str, Any],
) -> Habit:
    row = await require_active(session, Habit, user_id, habit_id, for_write=True)
    update_entity(row, data)
    await commit_entity(session, row)
    return row


async def update_habit(
    session: AsyncSession,
    user_id: UUID,
    habit_id: UUID,
    *,
    name: str | None = None,
    frequency: dict[str, Any] | list[Any] | None = None,
    target_count: int | None = None,
    icon: str | None = None,
    color_hex: str | None = None,
    reminder_time: str | None = None,
    sort_order: int | None = None,
    archived: bool | None = None,
) -> Habit:
    await acquire_user_sync_lock(session, user_id)
    habit = await get_active(session, Habit, user_id, habit_id)
    if habit is None:
        raise ValidationError("habit_id does not identify an active habit")
    if reminder_time is not None:
        habit.reminder_time = parse_habit_reminder(reminder_time)
    if name is not None:
        habit.name = name
    if frequency is not None:
        habit.frequency_json = frequency
    if target_count is not None:
        habit.target_count = target_count
    if icon is not None:
        habit.icon = icon
    if color_hex is not None:
        habit.color_hex = color_hex
    if sort_order is not None:
        habit.sort_order = sort_order
    if archived is True and habit.archived_at is None:
        habit.archived_at = datetime.now(UTC)
    elif archived is False:
        habit.archived_at = None
    bump_version(habit)
    await commit_entity(session, habit)
    return habit


async def delete_habit(
    session: AsyncSession,
    user_id: UUID,
    habit_id: UUID,
    *,
    cascade_checkins: bool = False,
    include_inline_changes: bool = False,
) -> Habit:
    if not cascade_checkins:
        row = await require_active(session, Habit, user_id, habit_id, for_write=True)
        await soft_delete_entity(session, row, include_inline_changes=include_inline_changes)
        return row

    await acquire_user_sync_lock(session, user_id)
    habit = await get_active(session, Habit, user_id, habit_id)
    if habit is None:
        raise ValidationError("habit_id does not identify an active habit")
    checkins = await session.scalars(
        active_query(HabitCheckin, user_id).where(HabitCheckin.habit_id == habit.id)
    )
    entities: list[tuple[str, Any]] = [("habit", habit)]
    entities.extend(("habit_checkin", checkin) for checkin in checkins)
    deleted_at = datetime.now(UTC)
    for _, entity in entities:
        entity.deleted_at = deleted_at
        bump_version(entity)
    await session.flush()
    for _, entity in entities:
        await session.refresh(entity)
    changes = [record_change(session, entity_type, entity, "delete") for entity_type, entity in entities]
    await commit_changes(session, changes, include_inline_changes=include_inline_changes)
    return habit


async def checkin_habit_rest(
    session: AsyncSession, user_id: UUID, habit_id: UUID, data: dict[str, Any],
) -> HabitCheckin:
    habit = await require_active(session, Habit, user_id, habit_id, for_write=True)
    try:
        timezone = ZoneInfo(data.get("timezone", "UTC"))
        checkin_date = date.fromisoformat(data["date"]) if "date" in data else datetime.now(timezone).date()
        count = int(data["count"]) if "count" in data else None
    except (TypeError, ValueError, ZoneInfoNotFoundError):
        raise ValidationError("Use a YYYY-MM-DD date, positive count, and IANA time zone") from None
    if count is not None and count < 1:
        raise ValidationError("count must be positive")
    existing = await find_habit_checkin(session, user_id, habit.id, checkin_date)
    if existing:
        existing.count = count if count is not None else existing.count + 1
        if "note" in data:
            existing.note = data.get("note")
        bump_version(existing)
        await commit_entity(session, existing)
        return existing
    checkin_id = habit_checkin_id(habit.id, checkin_date)
    row = await session.get(HabitCheckin, checkin_id)
    if row is None:
        row = HabitCheckin(id=checkin_id, user_id=user_id, habit_id=habit.id, checkin_date=checkin_date)
        session.add(row)
    else:
        row.deleted_at = None
        bump_version(row)
    row.timezone, row.count, row.note = timezone.key, count or 1, data.get("note")
    await commit_entity(session, row)
    return row


async def checkin_habit(
    session: AsyncSession,
    user_id: UUID,
    habit_id: UUID,
    *,
    checkin_date: date | None = None,
    count: int = 1,
    note: str | None = None,
    timezone: str | None = None,
) -> tuple[HabitCheckin | None, str | None]:
    await acquire_user_sync_lock(session, user_id)
    zone = await resolve_timezone(session, user_id, timezone)
    day = checkin_date or datetime.now(zone).date()
    habit = await get_active(session, Habit, user_id, habit_id)
    if habit is None:
        return None, "habit_not_found"
    if habit.archived_at is not None:
        return None, "habit_archived"
    checkin = await find_habit_checkin(session, user_id, habit.id, day)
    if checkin is None:
        checkin_id = habit_checkin_id(habit.id, day)
        checkin = await session.get(HabitCheckin, checkin_id)
        if checkin is None:
            checkin = HabitCheckin(id=checkin_id, user_id=user_id, habit_id=habit.id, checkin_date=day)
            session.add(checkin)
        else:
            checkin.deleted_at = None
            bump_version(checkin)
    else:
        bump_version(checkin)
    checkin.count, checkin.note, checkin.timezone = count, note, zone.key
    await commit_entity(session, checkin)
    return checkin, None


async def delete_habit_checkin(
    session: AsyncSession,
    user_id: UUID,
    *,
    checkin_id: str | None = None,
    habit_id: str | None = None,
    checkin_date: str | None = None,
) -> HabitCheckin:
    if checkin_id is not None:
        if habit_id is not None or checkin_date is not None:
            raise ValidationError("Provide either checkin_id or both habit_id and checkin_date")
        checkin_uuid = UUID(checkin_id)
        habit_uuid = None
        day = None
    else:
        if habit_id is None or checkin_date is None:
            raise ValidationError("Provide either checkin_id or both habit_id and checkin_date")
        checkin_uuid = None
        habit_uuid = UUID(habit_id)
        try:
            day = date.fromisoformat(checkin_date)
        except ValueError:
            raise ValidationError("checkin_date must use YYYY-MM-DD") from None
        if day.isoformat() != checkin_date:
            raise ValidationError("checkin_date must use YYYY-MM-DD")

    await acquire_user_sync_lock(session, user_id)
    if checkin_uuid is not None:
        checkin = await get_active(session, HabitCheckin, user_id, checkin_uuid)
    else:
        assert habit_uuid is not None and day is not None
        checkin = await find_habit_checkin(session, user_id, habit_uuid, day)
    if checkin is None:
        raise ValidationError("No active habit check-in matches the supplied selector")
    await soft_delete_entity(session, checkin, include_inline_changes=True)
    return checkin


async def get_habit_stats_rest(
    session: AsyncSession, user_id: UUID, habit_id: UUID,
) -> tuple[list[HabitCheckin], int]:
    await require_active(session, Habit, user_id, habit_id)
    rows = list((await session.scalars(
        active_query(HabitCheckin, user_id)
        .where(HabitCheckin.habit_id == habit_id)
        .order_by(HabitCheckin.checkin_date.desc())
    )).all())
    dates = {row.checkin_date for row in rows}
    streak = 0
    cursor = date.today()
    while cursor in dates:
        streak += 1
        cursor -= timedelta(days=1)
    return rows, streak


async def get_habit_stats(
    session: AsyncSession,
    user_id: UUID,
    habit_id: UUID,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
) -> list[HabitCheckin] | None:
    validate_date_range(start_date, end_date)
    habit = await get_active(session, Habit, user_id, habit_id)
    if habit is None:
        return None
    statement = active_query(HabitCheckin, user_id).where(HabitCheckin.habit_id == habit_id)
    if start_date is not None:
        statement = statement.where(HabitCheckin.checkin_date >= start_date)
    if end_date is not None:
        statement = statement.where(HabitCheckin.checkin_date <= end_date)
    return list((await session.scalars(statement.order_by(HabitCheckin.checkin_date))).all())
