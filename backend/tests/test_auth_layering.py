from __future__ import annotations

import ast
import hashlib
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker
from starlette.websockets import WebSocketDisconnect

from app.core.security import as_utc, create_access_token, parse_pat_prefix
from app.db.models import Base, DeviceSession, McpToken, User
from app.db.session import create_db_engine
from app.mcp_server.auth import AccountDisabledError as McpAccountDisabledError
from app.mcp_server.auth import authenticate_token
from app.services.auth_verification import (
    AccountDisabledError,
    InvalidSessionError,
    verify_access_session,
    verify_pat,
)
from test_api_core import _auth, _client


@pytest_asyncio.fixture
async def auth_db():
    engine = create_db_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        await engine.dispose()


def test_core_layer_has_no_db_fastapi_or_sqlalchemy_imports():
    core_dir = Path(__file__).resolve().parent.parent / "app" / "core"
    forbidden_prefixes = ("app.db", "fastapi", "sqlalchemy")
    violations: list[str] = []

    for py_file in sorted(core_dir.rglob("*.py")):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.startswith(forbidden_prefixes):
                        violations.append(f"{py_file.name}:{node.lineno}: import {alias.name}")
            elif isinstance(node, ast.ImportFrom) and node.module:
                if node.module.startswith(forbidden_prefixes):
                    violations.append(f"{py_file.name}:{node.lineno}: from {node.module} import ...")

    assert violations == [], f"Forbidden imports in app/core: {violations}"


def test_parse_pat_prefix_accepts_production_and_legacy_fixture_formats():
    assert parse_pat_prefix("dos_pat_12345678_" + "a" * 32) == "12345678"
    assert parse_pat_prefix("dos_pat_prefix123_secret-value") == "prefix123"
    assert parse_pat_prefix("dos_pat__secret") is None
    assert parse_pat_prefix("invalid_token") is None


@pytest.mark.asyncio
async def test_verify_access_session_handles_naive_utc_expiry_and_touch_flag(auth_db):
    user_id = uuid4()
    valid_session_id = uuid4()
    expired_session_id = uuid4()
    initial_last_active = datetime(2026, 1, 1, 12, 0, 0)
    now = datetime(2026, 1, 2, 12, 0, 0, tzinfo=UTC)

    async with auth_db() as session:
        session.add(User(id=user_id, phone_e164="+15555550199", is_active=True))
        await session.flush()
        session.add(
            DeviceSession(
                id=valid_session_id,
                user_id=user_id,
                device_name="pytest",
                platform="web",
                refresh_token_hash="hash-valid",
                family_id=uuid4(),
                expires_at=datetime(2026, 1, 2, 12, 5, 0),  # naive UTC in future
                last_active_at=initial_last_active,
            )
        )
        session.add(
            DeviceSession(
                id=expired_session_id,
                user_id=user_id,
                device_name="pytest",
                platform="web",
                refresh_token_hash="hash-expired",
                family_id=uuid4(),
                expires_at=datetime(2026, 1, 2, 11, 59, 59),  # naive UTC in past
                last_active_at=initial_last_active,
            )
        )
        await session.commit()

    async with auth_db() as session:
        with pytest.raises(InvalidSessionError):
            await verify_access_session(session, user_id, expired_session_id, now=now)

        user, device = await verify_access_session(
            session, user_id, valid_session_id, touch_last_active=False, now=now
        )
        assert user.id == user_id
        assert device.id == valid_session_id
        assert as_utc(device.last_active_at) == as_utc(initial_last_active)
        assert not session.dirty

        _, touched = await verify_access_session(
            session, user_id, valid_session_id, touch_last_active=True, now=now
        )
        assert as_utc(touched.last_active_at) == now
        assert session.dirty


@pytest.mark.asyncio
async def test_verify_access_session_distinguishes_missing_vs_disabled_user(auth_db):
    disabled_user_id = uuid4()
    disabled_session_id = uuid4()
    orphan_user_id = uuid4()
    orphan_session_id = uuid4()
    future = datetime.now(UTC) + timedelta(hours=1)

    async with auth_db() as session:
        session.add(User(id=disabled_user_id, phone_e164="+15555550198", is_active=False))
        await session.flush()
        session.add(
            DeviceSession(
                id=disabled_session_id,
                user_id=disabled_user_id,
                device_name="pytest",
                platform="web",
                refresh_token_hash="hash-disabled",
                family_id=uuid4(),
                expires_at=future,
            )
        )
        await session.commit()

    async with auth_db() as session:
        await session.execute(text("PRAGMA foreign_keys=OFF"))
        session.add(
            DeviceSession(
                id=orphan_session_id,
                user_id=orphan_user_id,
                device_name="pytest",
                platform="web",
                refresh_token_hash="hash-orphan",
                family_id=uuid4(),
                expires_at=future,
            )
        )
        await session.commit()

    async with auth_db() as session:
        with pytest.raises(AccountDisabledError):
            await verify_access_session(session, disabled_user_id, disabled_session_id)
        with pytest.raises(InvalidSessionError):
            await verify_access_session(session, orphan_user_id, orphan_session_id)


def test_websocket_returns_4401_for_missing_user_or_expired_session_and_4403_for_disabled(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        me = client.get("/api/v1/me", headers=headers).json()
        user_id = me["id"]
        settings = client.app.state.settings
        session_factory = client.app.state.session_factory

        # 1. Expired naive-UTC session -> 4401
        expired_sid = uuid4()

        async def _seed_expired():
            async with session_factory() as db:
                db.add(
                    DeviceSession(
                        id=expired_sid,
                        user_id=UUID(user_id),
                        device_name="expired-ws",
                        platform="web",
                        refresh_token_hash="expired-ws-hash",
                        family_id=uuid4(),
                        expires_at=(datetime.now(UTC) - timedelta(seconds=5)).replace(tzinfo=None),
                    )
                )
                await db.commit()

        client.portal.call(_seed_expired)
        expired_token = create_access_token(settings, UUID(user_id), expired_sid)
        with pytest.raises(WebSocketDisconnect) as exc_expired:
            with client.websocket_connect(f"/ws?token={expired_token}"):
                pass
        assert exc_expired.value.code == 4401

        # 2. Session pointing to missing user -> 4401 (not 4403)
        orphan_uid = uuid4()
        orphan_sid = uuid4()

        async def _seed_orphan():
            async with session_factory() as db:
                await db.execute(text("PRAGMA foreign_keys=OFF"))
                db.add(
                    DeviceSession(
                        id=orphan_sid,
                        user_id=orphan_uid,
                        device_name="orphan-ws",
                        platform="web",
                        refresh_token_hash="orphan-ws-hash",
                        family_id=uuid4(),
                        expires_at=datetime.now(UTC) + timedelta(hours=1),
                    )
                )
                await db.commit()

        client.portal.call(_seed_orphan)
        orphan_token = create_access_token(settings, orphan_uid, orphan_sid)
        with pytest.raises(WebSocketDisconnect) as exc_orphan:
            with client.websocket_connect(f"/ws?token={orphan_token}"):
                pass
        assert exc_orphan.value.code == 4401

        # 3. Disabled account with active session -> 4403
        disabled_sid = uuid4()

        async def _disable_user():
            async with session_factory() as db:
                user = await db.scalar(select(User))
                assert user is not None
                user.is_active = False
                db.add(
                    DeviceSession(
                        id=disabled_sid,
                        user_id=user.id,
                        device_name="disabled-ws",
                        platform="web",
                        refresh_token_hash="disabled-ws-hash",
                        family_id=uuid4(),
                        expires_at=datetime.now(UTC) + timedelta(hours=1),
                    )
                )
                await db.commit()

        client.portal.call(_disable_user)
        disabled_token = create_access_token(settings, UUID(user_id), disabled_sid)
        with pytest.raises(WebSocketDisconnect) as exc_disabled:
            with client.websocket_connect(f"/ws?token={disabled_token}"):
                pass
        assert exc_disabled.value.code == 4403


def test_caldav_readonly_pat_verification_does_not_dirty_or_update_last_used(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        me = client.get("/api/v1/me", headers=headers).json()
        created = client.post(
            "/api/v1/auth/pats",
            headers=headers,
            json={"name": "caldav-ro", "scopes": ["read"]},
        )
        assert created.status_code == 201, created.text
        pat_token = created.json()["token"]
        pat_id = created.json()["id"]

        propfind = client.request(
            "PROPFIND",
            "/caldav/",
            auth=(me["id"], pat_token),
            headers={"Depth": "0"},
            content='<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>',
        )
        assert propfind.status_code == 207, propfind.text

        async def _assert_readonly():
            async with client.app.state.session_factory() as db:
                pat = await verify_pat(pat_token, db, record_usage=False)
                assert pat is not None
                assert str(pat.id) == pat_id
                assert pat.last_used_at is None
                assert not db.dirty

        client.portal.call(_assert_readonly)


@pytest.mark.asyncio
async def test_mcp_verify_pat_throttled_writes_and_disabled_account(auth_db):
    user_id = uuid4()
    token = "dos_pat_prefix123_secret-value"
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    t0 = datetime.now(UTC)

    async with auth_db() as session:
        session.add(User(id=user_id, phone_e164="+15555550197", is_active=True))
        await session.flush()
        row = McpToken(
            user_id=user_id,
            key_prefix="prefix123",
            token_hash=token_hash,
            name="mcp-throttle",
            scopes_json=["read"],
            expires_at=t0 + timedelta(days=1),
        )
        session.add(row)
        await session.commit()

        # First usage records timestamp + IP.
        first = await verify_pat(
            token, session, record_usage=True, client_ip="10.0.0.1", throttle_seconds=60, now=t0
        )
        assert first is not None
        assert as_utc(first.last_used_at) == t0
        assert first.last_ip == "10.0.0.1"
        assert session.dirty
        await session.commit()

        # Within 60s with same IP: no dirty state.
        second = await verify_pat(
            token,
            session,
            record_usage=True,
            client_ip="10.0.0.1",
            throttle_seconds=60,
            now=t0 + timedelta(seconds=30),
        )
        assert second is not None
        assert as_utc(second.last_used_at) == t0
        assert not session.dirty

        # Within 60s with different IP: updates timestamp + IP.
        third = await verify_pat(
            token,
            session,
            record_usage=True,
            client_ip="10.0.0.2",
            throttle_seconds=60,
            now=t0 + timedelta(seconds=35),
        )
        assert third is not None
        assert as_utc(third.last_used_at) == t0 + timedelta(seconds=35)
        assert third.last_ip == "10.0.0.2"
        assert session.dirty
        await session.commit()

        # authenticate_token skips session.commit when within throttle window.
        row.last_used_at = datetime.now(UTC)
        row.last_ip = "10.0.0.2"
        await session.commit()

        commit_spy = AsyncMock(wraps=session.commit)
        session.commit = commit_spy  # type: ignore[method-assign]
        principal = await authenticate_token(session, f"Bearer {token}", "10.0.0.2")
        assert principal.user_id == user_id
        assert commit_spy.await_count == 0

        # Disabled account raises McpAccountDisabledError without committing usage.
        user = await session.get(User, user_id)
        assert user is not None
        user.is_active = False
        await session.commit()
        commit_spy.reset_mock()

        with pytest.raises(McpAccountDisabledError):
            await authenticate_token(session, f"Bearer {token}", "10.0.0.9")
        assert commit_spy.await_count == 0
