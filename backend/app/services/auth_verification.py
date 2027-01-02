"""Transport-agnostic database-backed session and PAT verification helpers."""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import as_utc, parse_pat_prefix, safe_hash_equals
from app.db.models import DeviceSession, McpToken, User


class SessionAuthError(Exception):
    """Base error for database-backed authentication verification."""


class InvalidSessionError(SessionAuthError):
    """Raised when a device session or associated user is invalid or expired."""


class AccountDisabledError(SessionAuthError):
    """Raised when a valid credential belongs to a disabled account."""


async def verify_access_session(
    session: AsyncSession,
    user_id: UUID,
    session_id: UUID,
    *,
    touch_last_active: bool = False,
    now: datetime | None = None,
) -> tuple[User, DeviceSession]:
    """Verify that a decoded access token maps to an active DeviceSession and User."""
    current_time = as_utc(now) if now is not None else datetime.now(UTC)
    device = await session.get(DeviceSession, session_id)
    if (
        device is None
        or device.user_id != user_id
        or device.revoked_at is not None
        or as_utc(device.expires_at) <= current_time
    ):
        raise InvalidSessionError("Invalid or expired access token")
    user = await session.get(User, user_id)
    if user is None:
        raise InvalidSessionError("Invalid or expired access token")
    if not user.is_active:
        raise AccountDisabledError("Account is disabled")
    if touch_last_active:
        device.last_active_at = current_time
    return user, device


async def verify_pat(
    token: str,
    session: AsyncSession,
    *,
    active_only: bool = True,
    raise_on_disabled: bool = False,
    record_usage: bool = False,
    client_ip: str | None = None,
    throttle_seconds: int = 60,
    now: datetime | None = None,
) -> McpToken | None:
    """Resolve a PAT by its public prefix and verify its full digest in constant time."""
    prefix = parse_pat_prefix(token)
    if prefix is None:
        return None
    query = select(McpToken).where(McpToken.key_prefix == prefix, McpToken.revoked_at.is_(None))
    if active_only and not raise_on_disabled:
        query = query.join(User, McpToken.user_id == User.id).where(User.is_active.is_(True))
    candidates = await session.scalars(query)
    expected = hashlib.sha256(token.encode("utf-8")).hexdigest()
    current_time = as_utc(now) if now is not None else datetime.now(UTC)
    for row in candidates:
        if row.expires_at is not None and as_utc(row.expires_at) <= current_time:
            continue
        if safe_hash_equals(row.token_hash, expected):
            if raise_on_disabled:
                is_active = await session.scalar(select(User.is_active).where(User.id == row.user_id))
                if is_active is not True:
                    raise AccountDisabledError("Account is disabled")
            if record_usage:
                last_used = as_utc(row.last_used_at) if row.last_used_at is not None else None
                ip_changed = client_ip is not None and row.last_ip != client_ip
                if (
                    last_used is None
                    or throttle_seconds <= 0
                    or (current_time - last_used).total_seconds() >= throttle_seconds
                    or ip_changed
                ):
                    row.last_used_at = current_time
                    if client_ip is not None:
                        row.last_ip = client_ip
            return row
    return None
