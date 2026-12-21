"""Shared domain service for focus sessions."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import FocusSession, Task
from app.services.domain_common import (
    ConflictError,
    NotFoundError,
    ValidationError,
    active_query,
    bump_version,
    create_entity,
    get_active,
    in_date_window,
    require_active,
    soft_delete_entity,
    update_entity,
    utc_datetime,
    validate_date_range,
)
from app.services.sync_engine import (
    ACTIVE_FOCUS_STATUSES,
    acquire_user_sync_lock,
    commit_entity,
    find_active_focus,
)

MAX_ACTUAL_SECONDS = 2_147_483_647  # PostgreSQL integer column limit.


class FocusAlreadyActiveError(ConflictError):
    def __init__(self, active_focus_id: UUID):
        super().__init__("A focus session is already active")
        self.active_focus_id = active_focus_id


def _completed_focus_query(
    user_id: UUID,
    start_date: date | None = None,
    end_date: date | None = None,
    zone: ZoneInfo | None = None,
):
    statement = active_query(FocusSession, user_id).where(FocusSession.status == "completed")
    if zone is not None:
        statement = in_date_window(statement, FocusSession.started_at, start_date, end_date, zone)
    return statement


async def start_focus(
    session: AsyncSession,
    user_id: UUID,
    *,
    mode: str = "stopwatch",
    planned_minutes: int | None = None,
    actual_seconds: int = 0,
    task_id: UUID | None = None,
    note: str | None = None,
    started_at: datetime | None = None,
    ended_at: datetime | None = None,
    missing_task_as_validation: bool = False,
) -> FocusSession:
    await acquire_user_sync_lock(session, user_id)
    active_id = await find_active_focus(session, user_id)
    if active_id is not None:
        raise FocusAlreadyActiveError(active_id)
    if task_id is not None:
        existing_task_id = await session.scalar(
            select(Task.id).where(
                Task.id == task_id, Task.user_id == user_id, Task.deleted_at.is_(None),
            )
        )
        if existing_task_id is None:
            if missing_task_as_validation:
                raise ValidationError("task_id does not identify an active task")
            raise NotFoundError("Task not found")
    if started_at is None:
        started_at = datetime.now(UTC)
    return await create_entity(
        session,
        FocusSession,
        user_id,
        {
            "mode": mode,
            "planned_minutes": planned_minutes,
            "actual_seconds": actual_seconds,
            "task_id": task_id,
            "note": note,
            "started_at": started_at,
            "ended_at": ended_at,
            "status": "running",
        },
    )


async def pause_focus(session: AsyncSession, user_id: UUID, session_id: UUID) -> FocusSession:
    focus = await require_active(session, FocusSession, user_id, session_id, for_write=True)
    if focus.status != "running":
        raise ConflictError("Session is not running")
    now = datetime.now(UTC)
    started = focus.started_at if focus.started_at.tzinfo else focus.started_at.replace(tzinfo=UTC)
    focus.actual_seconds += max(0, int((now - started).total_seconds()))
    focus.status = "paused"
    bump_version(focus)
    await commit_entity(session, focus)
    return focus


async def resume_focus(session: AsyncSession, user_id: UUID, session_id: UUID) -> FocusSession:
    focus = await require_active(session, FocusSession, user_id, session_id, for_write=True)
    if focus.status != "paused":
        raise ConflictError("Session is not paused")
    focus.status, focus.started_at = "running", datetime.now(UTC)
    bump_version(focus)
    await commit_entity(session, focus)
    return focus


async def stop_focus(
    session: AsyncSession,
    user_id: UUID,
    session_id: UUID,
    *,
    ended_at: datetime | None = None,
    actual_seconds: int | None = None,
    note: str | None = None,
    missing_ok: bool = False,
    allow_empty_note: bool = False,
    abandoned_error_message: str = "Cannot stop an abandoned focus session",
) -> tuple[FocusSession | None, bool]:
    if missing_ok:
        await acquire_user_sync_lock(session, user_id)
        focus = await get_active(session, FocusSession, user_id, session_id)
        if focus is None:
            return None, False
    else:
        focus = await require_active(session, FocusSession, user_id, session_id, for_write=True)

    if focus.status == "completed":
        return focus, False
    if focus.status not in ACTIVE_FOCUS_STATUSES:
        raise ConflictError(abandoned_error_message)

    was_running = focus.status == "running"
    resolved_end = ended_at if ended_at is not None else datetime.now(UTC)
    if actual_seconds is not None:
        focus.actual_seconds = actual_seconds
    elif was_running:
        started = focus.started_at if focus.started_at.tzinfo else focus.started_at.replace(tzinfo=UTC)
        computed = focus.actual_seconds + max(0, int((resolved_end - started).total_seconds()))
        if computed > MAX_ACTUAL_SECONDS:
            raise ValidationError("Focus duration exceeds the maximum actual_seconds")
        focus.actual_seconds = computed
    focus.status, focus.ended_at = "completed", resolved_end
    if allow_empty_note:
        if note is not None:
            focus.note = note
    elif note:
        focus.note = note
    bump_version(focus)
    await commit_entity(session, focus)
    return focus, True


async def update_focus_log(
    session: AsyncSession, user_id: UUID, session_id: UUID, data: dict[str, Any],
) -> FocusSession:
    focus = await require_active(session, FocusSession, user_id, session_id, for_write=True)
    update_entity(focus, data)
    await commit_entity(session, focus)
    return focus


async def log_completed_focus(
    session: AsyncSession,
    user_id: UUID,
    *,
    task_id: UUID | None = None,
    actual_seconds: int = 0,
    note: str | None = None,
    started_at: datetime | None = None,
    ended_at: datetime | None = None,
) -> FocusSession:
    end = utc_datetime(ended_at) if ended_at else datetime.now(UTC)
    start = utc_datetime(started_at) if started_at else end - timedelta(seconds=actual_seconds)
    if start > end:
        raise ValidationError("started_at must be on or before ended_at")
    await acquire_user_sync_lock(session, user_id)
    if task_id is not None:
        task = await get_active(session, Task, user_id, task_id)
        if task is None:
            raise ValidationError("task_id does not identify an active task")
    focus = FocusSession(
        user_id=user_id,
        task_id=task_id,
        mode="stopwatch",
        status="completed",
        actual_seconds=actual_seconds,
        note=note,
        started_at=start,
        ended_at=end,
    )
    session.add(focus)
    await commit_entity(session, focus)
    return focus


async def delete_focus_session(
    session: AsyncSession,
    user_id: UUID,
    session_id: UUID,
    *,
    include_inline_changes: bool = True,
) -> FocusSession:
    await acquire_user_sync_lock(session, user_id)
    focus = await get_active(session, FocusSession, user_id, session_id)
    if focus is None:
        raise ValidationError("session_id does not identify an active focus session")
    await soft_delete_entity(session, focus, include_inline_changes=include_inline_changes)
    return focus


async def get_focus_totals(
    session: AsyncSession,
    user_id: UUID,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    zone: ZoneInfo | None = None,
) -> tuple[int, int]:
    statement = _completed_focus_query(user_id, start_date, end_date, zone).with_only_columns(
        func.count(FocusSession.id),
        func.coalesce(func.sum(FocusSession.actual_seconds), 0),
    )
    sessions_count, total_seconds = (await session.execute(statement)).one()
    return int(sessions_count), int(total_seconds)


async def list_completed_focus_sessions(
    session: AsyncSession,
    user_id: UUID,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    zone: ZoneInfo | None = None,
) -> list[FocusSession]:
    validate_date_range(start_date, end_date)
    statement = _completed_focus_query(user_id, start_date, end_date, zone).order_by(FocusSession.started_at)
    return list((await session.scalars(statement)).all())
