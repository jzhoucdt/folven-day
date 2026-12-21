"""Shared domain exceptions, query helpers, and entity persistence primitives."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import UserPreference
from app.services.sync_engine import SYNC_MANAGED_FIELDS, acquire_user_sync_lock, commit_entity
from app.services.time_preferences import (
    DEFAULT_TIMEZONE,
    TIME_PREFERENCE_KEYS,
    active_hours,
    time_zone,
    validate_time_preferences,
)


class DomainError(Exception):
    """Base domain exception translated by REST or MCP layers."""

    status_code: int = 400

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class NotFoundError(DomainError):
    status_code = 404


class ConflictError(DomainError):
    status_code = 409


class ValidationError(DomainError, ValueError):
    status_code = 422


def bump_version(entity) -> None:
    entity.version = (entity.version or 0) + 1


def utc_datetime(value: datetime) -> datetime:
    return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC)


def validate_date_range(start_date: date | None, end_date: date | None) -> None:
    if start_date is not None and end_date is not None and start_date > end_date:
        raise ValidationError("start_date must be on or before end_date")


def in_date_window(statement, column, start_date: date | None, end_date: date | None, zone: ZoneInfo):
    if start_date is not None:
        start = utc_datetime(datetime.combine(start_date, time.min, zone))
        statement = statement.where(column >= start)
    if end_date is not None and end_date < date.max:
        end = utc_datetime(datetime.combine(end_date + timedelta(days=1), time.min, zone))
        statement = statement.where(column < end)
    return statement


def analytics_dates(
    start_date: date | None, end_date: date | None, today: date, days: int,
) -> tuple[date, date]:
    validate_date_range(start_date, end_date)
    if start_date is None:
        end_date = end_date or today
        start_date = date.fromordinal(max(date.min.toordinal(), end_date.toordinal() - days + 1))
    if end_date is None:
        end_date = date.fromordinal(min(date.max.toordinal(), start_date.toordinal() + days - 1))
    return start_date, end_date


def active_query(model, user_id: UUID):
    return select(model).where(model.user_id == user_id, model.deleted_at.is_(None))


async def get_active(session: AsyncSession, model, user_id: UUID, entity_id: UUID):
    return await session.scalar(active_query(model, user_id).where(model.id == entity_id))


async def require_active(
    session: AsyncSession,
    model,
    user_id: UUID,
    entity_id: UUID,
    *,
    message: str = "Not found",
    for_write: bool = False,
):
    if for_write:
        await acquire_user_sync_lock(session, user_id)
    row = await get_active(session, model, user_id, entity_id)
    if row is None:
        raise NotFoundError(message)
    return row


def write_values(model, data: dict[str, Any]) -> dict[str, Any]:
    columns = model.__table__.columns
    allowed = set(columns.keys()) - SYNC_MANAGED_FIELDS
    values = {key: value for key, value in data.items() if key in allowed}
    for key, value in values.items():
        if not isinstance(value, str):
            continue
        python_type = columns[key].type.python_type
        try:
            if python_type in (datetime, date, time):
                values[key] = python_type.fromisoformat(value)
            elif python_type is UUID:
                values[key] = UUID(value)
        except ValueError as exc:
            raise ValidationError(f"Invalid {python_type.__name__} for {key}") from exc
    return values


async def create_entity(session: AsyncSession, model, user_id: UUID, data: dict[str, Any]):
    await acquire_user_sync_lock(session, user_id)
    values = write_values(model, data)
    row = model(user_id=user_id, **values)
    session.add(row)
    await commit_entity(session, row)
    return row


def update_entity(row, data: dict[str, Any]) -> None:
    for key, value in write_values(row, data).items():
        setattr(row, key, value)
    if hasattr(row, "version"):
        bump_version(row)


async def soft_delete_entity(
    session: AsyncSession, row, *, include_inline_changes: bool = False,
) -> None:
    row.deleted_at = datetime.now(UTC)
    bump_version(row)
    await commit_entity(session, row, "delete", include_inline_changes=include_inline_changes)


async def get_user_preferences(session: AsyncSession, user_id: UUID) -> dict[str, Any]:
    row = await session.get(UserPreference, user_id)
    return row.prefs_json if row else {}


async def resolve_timezone(session: AsyncSession, user_id: UUID, timezone: str | None) -> ZoneInfo:
    if timezone is None:
        prefs = await get_user_preferences(session, user_id)
        timezone = prefs.get("timezone", DEFAULT_TIMEZONE)
    return time_zone(timezone)


async def resolve_active_hours(
    session: AsyncSession, user_id: UUID, active_hours_start: str | None, active_hours_end: str | None,
) -> tuple[time, time]:
    overrides = {"active_hours_start": active_hours_start, "active_hours_end": active_hours_end}
    if active_hours_start is not None and active_hours_end is not None:
        return active_hours(overrides)
    prefs = await get_user_preferences(session, user_id)
    return active_hours({**prefs, **{key: value for key, value in overrides.items() if value is not None}})


def extract_view_preferences(prefs: dict[str, Any]) -> dict[str, Any]:
    view = prefs.get("view")
    result = dict(view) if isinstance(view, dict) else {}
    for key in TIME_PREFERENCE_KEYS:
        result.pop(key, None)
    result.update({key: value for key, value in prefs.items() if key.startswith("week") or key in TIME_PREFERENCE_KEYS})
    return result


async def get_view_preferences(session: AsyncSession, user_id: UUID) -> dict[str, Any]:
    return extract_view_preferences(await get_user_preferences(session, user_id))


async def update_view_preferences(
    session: AsyncSession, user_id: UUID, preferences: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any], int]:
    await acquire_user_sync_lock(session, user_id)
    row = await session.get(UserPreference, user_id)
    if row is None:
        row = UserPreference(user_id=user_id, prefs_json={})
        session.add(row)
    prefs = dict(row.prefs_json or {})
    validate_time_preferences(prefs, preferences)
    view = {**extract_view_preferences(prefs), **preferences}
    prefs["view"] = {key: value for key, value in view.items() if key not in TIME_PREFERENCE_KEYS}
    prefs.update({
        key: value for key, value in preferences.items() if key.startswith("week") or key in TIME_PREFERENCE_KEYS
    })
    row.prefs_json = prefs
    row.version = (row.version or 0) + 1
    await session.commit()
    return view, prefs, row.version
