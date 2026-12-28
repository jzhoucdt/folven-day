"""Account creation and password verification shared by API and MCP OAuth."""

import hashlib
import hmac
import re
import secrets
import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from uuid import UUID
from weakref import WeakKeyDictionary

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import DeviceSession, Project, User
from app.services.sync_engine import record_change

ITERATIONS = 600_000
DUMMY_HASH = f"pbkdf2_sha256${ITERATIONS}${'0' * 32}${'0' * 64}"
DEFAULT_PROJECT_NAMES = ("课程", "自主学习", "科研", "家教·工作", "生活", "复盘")


_sqlite_seat_locks: WeakKeyDictionary[object, asyncio.Lock] = WeakKeyDictionary()


class SeatLimitReachedError(Exception):
    """Raised when an account creation or activation would exceed the configured cap."""


@asynccontextmanager
async def seat_limit_guard(
    session: AsyncSession, max_seats: int | None, *, sqlite_immediate: bool = False,
) -> AsyncIterator[None]:
    """Serialize SQLite seat checks through the transaction that creates the user."""
    if max_seats is None:
        yield
        return

    if session.get_bind().dialect.name == "postgresql":
        await session.execute(
            text("SELECT pg_advisory_xact_lock(:lock_key)"),
            {"lock_key": 0x4441494C594F53},
        )
        yield
        return

    if session.get_bind().dialect.name != "sqlite":
        yield
        return

    engine = session.get_bind()
    lock = _sqlite_seat_locks.get(engine)
    if lock is None:
        lock = asyncio.Lock()
        _sqlite_seat_locks[engine] = lock
    async with lock:
        # Reserve SQLite's writer slot before reading the seat count. This also
        # serializes workers that use separate engines or processes.
        if sqlite_immediate and not session.in_transaction():
            await session.execute(text("BEGIN IMMEDIATE"))
        else:
            await session.execute(text("UPDATE users SET id = id WHERE 0"))
        yield


async def enforce_seat_limit(session: AsyncSession, max_seats: int | None) -> None:
    """Check active seats under the transaction's serialization lock."""
    if max_seats is None:
        return
    active_count = await session.scalar(
        select(func.count(User.id)).where(User.is_active.is_(True))
    )
    if active_count >= max_seats:
        raise SeatLimitReachedError("Seat limit reached")


def _derive(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), ITERATIONS).hex()


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    return f"pbkdf2_sha256${ITERATIONS}${salt}${_derive(password, salt)}"


def _verify(password: str, encoded: str) -> bool:
    algorithm, iterations, salt, expected = encoded.split("$")
    if algorithm != "pbkdf2_sha256" or iterations != str(ITERATIONS):
        return False
    return hmac.compare_digest(_derive(password, salt), expected)


def validate_password(password: str) -> str:
    if not 8 <= len(password) <= 1024:
        raise ValueError("Password must be 8 to 1024 characters")
    return password


def hash_password(password: str) -> str:
    validate_password(password)
    return _hash_password(password)


async def verify_user_password(user: User, password: str) -> bool:
    encoded = user.password_hash or DUMMY_HASH
    valid = await run_in_threadpool(_verify, password, encoded)
    return bool(user.password_hash) and valid


async def revoke_user_sessions(
    session: AsyncSession, user_id: UUID, *, exclude_family_id: UUID | None = None,
) -> tuple[list[UUID], int]:
    now = datetime.now(UTC)
    query = select(DeviceSession).where(
        DeviceSession.user_id == user_id,
        DeviceSession.revoked_at.is_(None),
        DeviceSession.expires_at > now,
    )
    if exclude_family_id is not None:
        query = query.where(DeviceSession.family_id != exclude_family_id)
    sessions = (await session.scalars(query)).all()
    for device in sessions:
        device.revoked_at = now
    return [device.id for device in sessions], sum(device.used_at is None for device in sessions)


async def reset_account_password(
    session: AsyncSession, *, username: str | None = None, email: str | None = None,
    password: str,
) -> tuple[User, list[UUID], int]:
    password = validate_password(password)
    normalized_username = username.strip().lower() if username is not None else None
    normalized_email = email.strip().lower() if email is not None else None
    if normalized_username:
        user = await session.scalar(select(User).where(User.username == normalized_username))
    elif normalized_email:
        user = await session.scalar(select(User).where(User.email == normalized_email))
    else:
        raise ValueError("Provide a username or email")
    if user is None:
        raise LookupError("User not found")
    user.password_hash = await run_in_threadpool(_hash_password, password)
    revoked_ids, revoked_count = await revoke_user_sessions(session, user.id)
    return user, revoked_ids, revoked_count


async def authenticate_password(session: AsyncSession, identifier: str, password: str) -> User | None:
    identifier = identifier.strip().lower()
    if not identifier or len(identifier) > 254 or not password or len(password) > 1024:
        return None
    field = User.email if "@" in identifier else User.username
    user = await session.scalar(select(User).where(field == identifier))
    encoded = (user.password_hash if user else None) or DUMMY_HASH
    valid = await run_in_threadpool(_verify, password, encoded)
    return user if valid and user and user.password_hash else None


async def seed_projects(session: AsyncSession, user: User) -> None:
    projects = [
        Project(user_id=user.id, name=name, sort_order=position)
        for position, name in enumerate(DEFAULT_PROJECT_NAMES)
    ]
    session.add_all(projects)
    await session.flush()
    for project in projects:
        record_change(session, "project", project)


async def create_account(
    session: AsyncSession, *, username: str | None, email: str | None,
    password: str, is_admin: bool = False, phone: str | None = None,
    with_default_projects: bool = True,
) -> User:
    username = username.strip().lower() if username is not None else None
    email = email.strip().lower() if email is not None else None
    if username is None and email is None:
        raise ValueError("Provide a username or email")
    if username is not None and not re.fullmatch(r"[a-z0-9_.-]{1,64}", username):
        raise ValueError("Username must be 1–64 letters, numbers, dots, underscores or hyphens")
    if email is not None and (len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)):
        raise ValueError("Invalid email address")
    if not 8 <= len(password) <= 1024:
        raise ValueError("Password must be 8–1024 characters")
    if phone is not None and not re.fullmatch(r"\+[1-9][0-9]{6,14}", phone):
        raise ValueError("Phone must be in E.164 format")
    user = User(
        username=username, email=email, nickname=username,
        password_hash=await run_in_threadpool(_hash_password, password),
        phone_e164=phone, is_admin=is_admin,
    )
    session.add(user)
    await session.flush()
    if with_default_projects:
        await seed_projects(session, user)
    return user
