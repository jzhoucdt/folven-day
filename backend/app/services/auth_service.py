"""Authentication, session rotation, SMS OTP, PAT, and theme persistence services."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, select, text, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    as_utc,
    create_access_token,
    hash_otp,
    make_refresh_token,
    refresh_token_hash,
    safe_hash_equals,
)
from app.db.models import DeviceSession, InviteCode, McpToken, SmsOtpCode, User
from app.services.accounts import (
    SeatLimitReachedError,
    create_account,
    enforce_seat_limit,
    hash_password,
    revoke_user_sessions,
    seat_limit_guard,
    seed_projects,
    verify_user_password,
)
from app.services.sync_engine import acquire_user_sync_lock
from app.ws.hub import hub


def request_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def serialize_auth_user(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "phone": user.phone_e164,
        "nickname": user.nickname,
        "username": user.username,
        "email": user.email,
        "is_admin": user.is_admin,
        "is_active": user.is_active,
        "has_password": bool(user.password_hash),
    }


async def needs_setup(session: AsyncSession) -> bool:
    return not await session.scalar(select(select(User.id).exists()))


async def require_initial_setup(session: AsyncSession) -> None:
    async with session.begin():
        if not await needs_setup(session):
            raise HTTPException(403, "Initial setup already completed")


async def consume_invite(session: AsyncSession, code: str) -> UUID:
    now = datetime.now(UTC)
    result = await session.execute(
        update(InviteCode)
        .where(
            InviteCode.code == code,
            InviteCode.revoked_at.is_(None),
            (InviteCode.expires_at.is_(None)) | (InviteCode.expires_at > now),
            InviteCode.used_count < InviteCode.max_uses,
        )
        .values(used_count=InviteCode.used_count + 1)
        .execution_options(synchronize_session=False)
    )
    invite = await session.scalar(select(InviteCode).where(InviteCode.code == code))
    if result.rowcount == 1 and invite is not None:
        return invite.id
    if invite is None:
        raise HTTPException(400, "Invalid invite code")
    if invite.revoked_at is not None:
        raise HTTPException(400, "Invite code has been revoked")
    if invite.expires_at is not None and as_utc(invite.expires_at) <= now:
        raise HTTPException(400, "Invite code has expired")
    if invite.used_count >= invite.max_uses:
        raise HTTPException(400, "Invite code is exhausted")
    raise HTTPException(400, "Invalid invite code")


async def get_or_create_sms_user(
    session: AsyncSession,
    phone: str,
    *,
    allow_create: bool,
    max_seats: int | None = None,
) -> User:
    user = await session.scalar(select(User).where(User.phone_e164 == phone))
    if user is not None:
        return user
    if not allow_create:
        raise HTTPException(400, "Invalid verification code")

    await enforce_seat_limit(session, max_seats)

    insert = postgres_insert if session.get_bind().dialect.name == "postgresql" else sqlite_insert
    user = await session.scalar(
        insert(User)
        .values(phone_e164=phone)
        .on_conflict_do_nothing(index_elements=[User.phone_e164])
        .returning(User)
    )
    if user is None:
        return (await session.scalars(select(User).where(User.phone_e164 == phone))).one()

    await seed_projects(session, user)
    return user


async def create_login_session(
    request: Request,
    session: AsyncSession,
    user: User,
    device_name: str,
    platform: str,
    ip: str | None,
    client_id: str | None,
) -> dict[str, Any]:
    await acquire_user_sync_lock(session, user.id)
    await session.refresh(user, ["is_active"])
    if not user.is_active:
        raise HTTPException(403, "Account is disabled")
    now = datetime.now(UTC)
    revoked_ids: list[UUID] = []
    if client_id is not None:
        revoked_ids = list(
            (
                await session.scalars(
                    update(DeviceSession)
                    .where(
                        DeviceSession.user_id == user.id,
                        DeviceSession.client_id == client_id,
                        DeviceSession.revoked_at.is_(None),
                        DeviceSession.expires_at > now,
                    )
                    .values(revoked_at=now)
                    .returning(DeviceSession.id)
                )
            ).all()
        )

    refresh = secrets.token_urlsafe(48)
    device = DeviceSession(
        user_id=user.id,
        client_id=client_id,
        device_name=device_name,
        platform=platform,
        refresh_token_hash=refresh_token_hash(refresh),
        family_id=uuid4(),
        used_at=None,
        rotated_to_id=None,
        expires_at=now + timedelta(days=30),
        revoked_at=None,
        last_active_at=now,
        last_ip=ip,
    )
    session.add(device)
    await session.commit()
    await hub.close_sessions(user.id, revoked_ids)
    return {
        "access_token": create_access_token(request, user.id, device.id),
        "refresh_token": refresh,
        "token_type": "bearer",
        "expires_in": 900,
        "session_id": str(device.id),
        "user": serialize_auth_user(user),
    }


async def revoke_session_family(session: AsyncSession, user_id: UUID, family_id: UUID) -> list[UUID]:
    revoked_ids = list(
        (
            await session.scalars(
                update(DeviceSession)
                .where(DeviceSession.user_id == user_id, DeviceSession.family_id == family_id)
                .values(revoked_at=datetime.now(UTC))
                .returning(DeviceSession.id)
            )
        ).all()
    )
    await session.commit()
    await hub.close_sessions(user_id, revoked_ids)
    return revoked_ids


async def change_user_password(
    session: AsyncSession,
    user: User,
    *,
    current_password: str,
    new_password: str,
    revoke_other_sessions: bool,
    current_session_id: UUID,
) -> int:
    if not user.password_hash:
        raise HTTPException(400, "Password login is not enabled for this account")
    if not await verify_user_password(user, current_password):
        raise HTTPException(400, "Current password is incorrect")

    await acquire_user_sync_lock(session, user.id)
    user.password_hash = await run_in_threadpool(hash_password, new_password)
    revoked_ids: list[UUID] = []
    revoked_count = 0
    if revoke_other_sessions:
        now = datetime.now(UTC)
        current_family_id = await session.scalar(
            select(DeviceSession.family_id).where(
                DeviceSession.id == current_session_id,
                DeviceSession.user_id == user.id,
                DeviceSession.revoked_at.is_(None),
                DeviceSession.expires_at > now,
            )
        )
        if current_family_id is None:
            raise HTTPException(status_code=401, detail="Invalid or expired access token")
        revoked_ids, revoked_count = await revoke_user_sessions(
            session, user.id, exclude_family_id=current_family_id
        )
    await session.commit()
    if revoked_ids:
        await hub.close_sessions(user.id, revoked_ids)
    return revoked_count


async def complete_initial_setup(
    request: Request,
    session: AsyncSession,
    *,
    username: str | None,
    email: str | None,
    password: str,
    device_name: str,
    platform: str,
    ip: str | None,
    client_id: str | None,
) -> dict[str, Any]:
    # Serialize the empty-table check with other setups and all user inserts, including the CLI.
    try:
        async with seat_limit_guard(
            session, request.app.state.settings.max_seats, sqlite_immediate=True
        ):
            if session.get_bind().dialect.name == "sqlite" and not session.in_transaction():
                await session.execute(text("BEGIN IMMEDIATE"))
            elif session.get_bind().dialect.name != "sqlite":
                await session.execute(text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"))
            if not await needs_setup(session):
                raise HTTPException(403, "Initial setup already completed")
            await enforce_seat_limit(session, request.app.state.settings.max_seats)
            user = await create_account(
                session, username=username, email=email, password=password, is_admin=True
            )
            # Commit the account, its default projects and the login session together.
            return await create_login_session(
                request, session, user, device_name, platform, ip, client_id
            )
    except SeatLimitReachedError:
        await session.rollback()
        raise HTTPException(403, "Seat limit reached") from None
    except ValueError as error:
        await session.rollback()
        raise HTTPException(422, str(error)) from None


async def signup_password_account(
    session: AsyncSession,
    settings: Any,
    *,
    username: str | None,
    email: str | None,
    password: str,
    invite_code: str,
) -> User:
    try:
        async with seat_limit_guard(session, settings.max_seats, sqlite_immediate=True):
            await enforce_seat_limit(session, settings.max_seats)
            invite_id = await consume_invite(session, invite_code) if settings.signup_mode == "invite" else None
            user = await create_account(session, username=username, email=email, password=password)
            user.invited_by_code_id = invite_id
            await session.commit()
    except SeatLimitReachedError:
        await session.rollback()
        raise HTTPException(403, "Seat limit reached") from None
    except ValueError as error:
        await session.rollback()
        raise HTTPException(422, str(error)) from None
    except IntegrityError:
        await session.rollback()
        raise HTTPException(409, "That username or email is already in use") from None
    return user


async def sms_allowed(session: AsyncSession, settings: Any, phone: str) -> bool:
    return (
        settings.signup_mode == "open"
        or await session.scalar(select(User.id).where(User.phone_e164 == phone)) is not None
    )


async def send_sms_otp(
    session: AsyncSession,
    settings: Any,
    *,
    phone: str,
    template_code: str | None,
    ip: str | None,
) -> bool:
    if not await sms_allowed(session, settings, phone):
        return False
    if template_code and template_code != settings.aliyun_sms_template_code:
        raise HTTPException(422, "Unsupported SMS template")
    from app.services.aliyun_sms import AliyunSmsClient

    now = datetime.now(UTC)
    recent = await session.scalar(
        select(SmsOtpCode).where(SmsOtpCode.phone_e164 == phone).order_by(SmsOtpCode.created_at.desc()).limit(1)
    )
    if recent and as_utc(recent.created_at) > now - timedelta(seconds=60):
        raise HTTPException(status_code=429, detail="Please wait before requesting another code")
    daily_count = await session.scalar(
        select(func.count())
        .select_from(SmsOtpCode)
        .where(
            SmsOtpCode.phone_e164 == phone,
            SmsOtpCode.created_at >= now - timedelta(days=1),
        )
    )
    if daily_count >= 10:
        raise HTTPException(status_code=429, detail="Daily SMS limit reached")
    code = f"{secrets.randbelow(1_000_000):06d}"
    otp = SmsOtpCode(
        phone_e164=phone,
        code_hash=hash_otp(code),
        attempts=0,
        max_attempts=5,
        expires_at=now + timedelta(minutes=5),
        consumed_at=None,
        request_ip=ip,
    )
    session.add(otp)
    await session.flush()
    try:
        result = await AliyunSmsClient(settings).send_sms_verify_code(phone, code, template_code)
        if result.get("Code") not in ("OK", "Success", None):
            raise RuntimeError("SMS provider rejected request")
    except Exception:
        await session.rollback()
        raise HTTPException(status_code=502, detail="SMS delivery failed") from None
    await session.commit()
    return True


async def verify_sms_otp(
    request: Request,
    session: AsyncSession,
    settings: Any,
    *,
    phone: str,
    code: str,
    device_name: str,
    platform: str,
    ip: str | None,
    client_id: str | None,
) -> dict[str, Any]:
    if not await sms_allowed(session, settings, phone):
        raise HTTPException(status_code=400, detail="Invalid verification code")
    now = datetime.now(UTC)
    otp = await session.scalar(
        select(SmsOtpCode)
        .where(
            SmsOtpCode.phone_e164 == phone,
            SmsOtpCode.consumed_at.is_(None),
        )
        .order_by(SmsOtpCode.created_at.desc())
        .limit(1)
        .with_for_update()
    )
    if otp is None or as_utc(otp.expires_at) <= now or otp.attempts >= otp.max_attempts:
        raise HTTPException(status_code=400, detail="Invalid or expired verification code")
    if not safe_hash_equals(otp.code_hash, hash_otp(code)):
        await session.execute(
            update(SmsOtpCode)
            .where(
                SmsOtpCode.id == otp.id,
                SmsOtpCode.consumed_at.is_(None),
                SmsOtpCode.attempts < SmsOtpCode.max_attempts,
            )
            .values(attempts=SmsOtpCode.attempts + 1)
            .execution_options(synchronize_session=False)
        )
        await session.commit()
        raise HTTPException(status_code=400, detail="Invalid or expired verification code")
    # Consume in the same transaction as user/session creation so concurrent replays cannot both log in.
    consume_result = await session.execute(
        update(SmsOtpCode)
        .where(
            SmsOtpCode.id == otp.id,
            SmsOtpCode.consumed_at.is_(None),
            SmsOtpCode.expires_at > now,
            SmsOtpCode.attempts < SmsOtpCode.max_attempts,
            SmsOtpCode.code_hash == hash_otp(code),
        )
        .values(consumed_at=now)
        .execution_options(synchronize_session=False)
    )
    if consume_result.rowcount != 1:
        await session.rollback()
        raise HTTPException(status_code=400, detail="Invalid or expired verification code")
    try:
        async with seat_limit_guard(session, settings.max_seats):
            user = await get_or_create_sms_user(
                session, phone, allow_create=settings.signup_mode == "open", max_seats=settings.max_seats
            )
            # `create_login_session` commits OTP consumption and session together.
            return await create_login_session(
                request, session, user, device_name, platform, ip, client_id
            )
    except SeatLimitReachedError:
        await session.rollback()
        raise HTTPException(403, "Seat limit reached") from None


async def rotate_refresh_token(
    request: Request,
    session: AsyncSession,
    refresh_token: str,
    *,
    ip: str | None,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    token_filter = DeviceSession.refresh_token_hash == refresh_token_hash(refresh_token)
    user_id = await session.scalar(select(DeviceSession.user_id).where(token_filter))
    if user_id is None:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    await acquire_user_sync_lock(session, user_id)
    device = await session.scalar(select(DeviceSession).where(token_filter).with_for_update())
    if device is None or device.revoked_at is not None or as_utc(device.expires_at) <= now:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    if not await session.scalar(select(User.is_active).where(User.id == user_id)):
        raise HTTPException(403, "Account is disabled")
    if device.used_at is not None:
        if device.rotated_to_id and now - as_utc(device.used_at) <= timedelta(seconds=10):
            successor = await session.get(DeviceSession, device.rotated_to_id)
            if successor is not None and successor.revoked_at is None:
                user_id = device.user_id
                successor_id = successor.id
                same_token = make_refresh_token(request, refresh_token, successor_id)
                await session.rollback()
                return {
                    "access_token": create_access_token(request, user_id, successor_id),
                    "refresh_token": same_token,
                    "token_type": "bearer",
                    "expires_in": 900,
                    "session_id": str(successor_id),
                }
        await revoke_session_family(session, device.user_id, device.family_id)
        raise HTTPException(status_code=401, detail="Refresh token reuse detected")
    successor_id = uuid4()
    next_token = make_refresh_token(request, refresh_token, successor_id)
    successor = DeviceSession(
        id=successor_id,
        user_id=device.user_id,
        client_id=device.client_id,
        device_name=device.device_name,
        platform=device.platform,
        refresh_token_hash=refresh_token_hash(next_token),
        family_id=device.family_id,
        used_at=None,
        rotated_to_id=None,
        expires_at=now + timedelta(days=30),
        revoked_at=None,
        last_active_at=now,
        last_ip=ip,
    )
    session.add(successor)
    await session.flush()
    device.used_at = now
    device.rotated_to_id = successor_id
    await session.commit()
    return {
        "access_token": create_access_token(request, device.user_id, successor_id),
        "refresh_token": next_token,
        "token_type": "bearer",
        "expires_in": 900,
        "session_id": str(successor_id),
    }


async def list_active_sessions(session: AsyncSession, user_id: UUID) -> list[dict[str, Any]]:
    devices = (
        await session.scalars(
            select(DeviceSession)
            .where(
                DeviceSession.user_id == user_id,
                DeviceSession.revoked_at.is_(None),
                DeviceSession.used_at.is_(None),
                DeviceSession.expires_at > datetime.now(UTC),
            )
            .order_by(DeviceSession.last_active_at.desc())
        )
    ).all()
    return [
        {
            "id": str(item.id),
            "device_name": item.device_name,
            "platform": item.platform,
            "created_at": item.created_at,
            "last_active_at": item.last_active_at,
            "last_ip": item.last_ip,
            "expires_at": item.expires_at,
        }
        for item in devices
    ]


async def revoke_other_user_sessions(
    session: AsyncSession,
    user_id: UUID,
    current_session_id: UUID,
) -> int:
    await acquire_user_sync_lock(session, user_id)
    now = datetime.now(UTC)
    current_family_id = await session.scalar(
        select(DeviceSession.family_id).where(
            DeviceSession.id == current_session_id,
            DeviceSession.user_id == user_id,
            DeviceSession.revoked_at.is_(None),
            DeviceSession.expires_at > now,
        )
    )
    if current_family_id is None:
        raise HTTPException(status_code=401, detail="Invalid or expired access token")

    # Access tokens can still reference a rotated row. Preserve this device's
    # successor and revoke usable predecessors of other devices as well.
    revoked = (
        await session.execute(
            update(DeviceSession)
            .where(
                DeviceSession.user_id == user_id,
                DeviceSession.family_id != current_family_id,
                DeviceSession.revoked_at.is_(None),
                DeviceSession.expires_at > now,
            )
            .values(revoked_at=now)
            .returning(DeviceSession.id, DeviceSession.used_at)
        )
    ).all()
    revoked_count = sum(used_at is None for _, used_at in revoked)
    await session.commit()
    await hub.close_sessions(user_id, [session_id for session_id, _ in revoked])
    return revoked_count


async def kick_user_session(session: AsyncSession, user_id: UUID, session_id: UUID) -> None:
    await acquire_user_sync_lock(session, user_id)
    device = await session.scalar(
        select(DeviceSession).where(DeviceSession.id == session_id, DeviceSession.user_id == user_id)
    )
    if device is None:
        raise HTTPException(status_code=404, detail="Session not found")
    await revoke_session_family(session, user_id, device.family_id)


async def list_user_pats(session: AsyncSession, user_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await session.scalars(
            select(McpToken)
            .where(McpToken.user_id == user_id, McpToken.revoked_at.is_(None))
            .order_by(McpToken.created_at.desc())
        )
    ).all()
    return [
        {
            "id": str(item.id),
            "key_prefix": item.key_prefix,
            "name": item.name,
            "scopes": item.scopes_json,
            "created_at": item.created_at,
            "expires_at": item.expires_at,
            "revoked_at": item.revoked_at,
            "last_used_at": item.last_used_at,
        }
        for item in rows
    ]


async def create_user_pat(
    session: AsyncSession,
    user_id: UUID,
    *,
    name: str,
    scopes: list[str],
    expires_at: datetime | None,
) -> dict[str, Any]:
    normalized_scopes = sorted(set(scopes))
    if not normalized_scopes or not set(normalized_scopes) <= {"read", "write"}:
        raise HTTPException(status_code=422, detail="Scopes may contain read and write only")
    prefix = secrets.token_hex(4)
    token = f"dos_pat_{prefix}_{secrets.token_urlsafe(24)}"
    row = McpToken(
        user_id=user_id,
        key_prefix=prefix,
        token_hash=hashlib.sha256(token.encode()).hexdigest(),
        name=name,
        scopes_json=normalized_scopes,
        expires_at=expires_at,
        revoked_at=None,
        last_used_at=None,
        last_ip=None,
    )
    session.add(row)
    await session.commit()
    return {
        "id": str(row.id),
        "token": token,
        "key_prefix": prefix,
        "name": row.name,
        "scopes": normalized_scopes,
        "created_at": row.created_at,
        "expires_at": row.expires_at,
    }


async def revoke_user_pat(session: AsyncSession, user_id: UUID, pat_id: UUID) -> None:
    row = await session.scalar(
        select(McpToken).where(McpToken.id == pat_id, McpToken.user_id == user_id)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="PAT not found")
    row.revoked_at = datetime.now(UTC)
    await session.commit()


async def update_user_theme(
    session: AsyncSession,
    user: User,
    *,
    custom_theme: dict[str, Any] | None,
    updated_at: datetime,
) -> User:
    incoming = as_utc(updated_at)
    await acquire_user_sync_lock(session, user.id)
    # Compare in the write so concurrent devices cannot overwrite a newer theme.
    await session.execute(
        update(User.__table__)
        .where(
            User.id == user.id,
            (User.custom_theme_updated_at.is_(None)) | (User.custom_theme_updated_at < incoming),
        )
        .values(
            custom_theme=custom_theme,
            custom_theme_updated_at=incoming,
            updated_at=User.updated_at,
        )
    )
    await session.refresh(user, ["custom_theme", "custom_theme_updated_at"])
    await session.commit()
    return user
