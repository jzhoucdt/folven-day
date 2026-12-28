from __future__ import annotations

from datetime import UTC, date, datetime, time
from enum import Enum
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Task, User
from app.services.sync_engine import SYNC_MANAGED_FIELDS, acquire_user_sync_lock, commit_entity, serialize_entity

SENSITIVE_MODEL_COLUMNS = frozenset({"password_hash"})


def dump_model(model) -> dict:
    if isinstance(model, User):
        raise TypeError("User models must be serialized with an explicit allowlist, not dump_model()")
    if isinstance(model, Task) and model.ical_uid:
        return serialize_entity(model)
    result = {}
    for column in model.__table__.columns:
        if column.name in SENSITIVE_MODEL_COLUMNS:
            continue
        value = getattr(model, column.name)
        if isinstance(value, UUID):
            value = str(value)
        elif isinstance(value, (datetime, date, time)):
            value = value.isoformat()
        elif isinstance(value, Enum):
            value = value.value
        result[column.name] = value
    return result


async def owned(session: AsyncSession, model, user_id: UUID, entity_id: UUID, *, for_write: bool = False):
    if for_write:
        await acquire_user_sync_lock(session, user_id)
    row = await session.scalar(select(model).where(model.id == entity_id, model.user_id == user_id))
    if row is None or getattr(row, "deleted_at", None) is not None:
        raise HTTPException(404, "Not found")
    return row


def _write_values(model, data: dict) -> dict:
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
            raise HTTPException(422, f"Invalid {python_type.__name__} for {key}") from exc
    return values


async def create_row(session: AsyncSession, model, user_id: UUID, data: dict):
    await acquire_user_sync_lock(session, user_id)
    values = _write_values(model, data)
    row = model(user_id=user_id, **values)
    session.add(row)
    await commit_entity(session, row)
    return row


def update_row(row, data: dict):
    for key, value in _write_values(row, data).items():
        setattr(row, key, value)
    if hasattr(row, "version"):
        row.version += 1


async def soft_delete_row(session: AsyncSession, model, user_id: UUID, entity_id: UUID) -> None:
    row = await owned(session, model, user_id, entity_id, for_write=True)
    row.deleted_at = datetime.now(UTC)
    row.version += 1
    await commit_entity(session, row, "delete")
