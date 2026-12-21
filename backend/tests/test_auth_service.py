from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.core.security import as_utc, verify_pat
from app.db.models import Base, DeviceSession, User
from app.db.session import create_db_engine
from app.main import create_app
from app.services import auth_service
from app.services.accounts import create_account


def _make_settings(tmp_path) -> Settings:
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "auth-service.sqlite3"
    return Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="auth-service-unit-test-secret-32b",
        files_root=tmp_path / "files",
        allow_signup=True,
    )


def _dummy_request(settings: Settings) -> SimpleNamespace:
    return SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(settings=settings)),
        client=SimpleNamespace(host="127.0.0.1"),
    )


async def _init_db(settings: Settings):
    engine = create_db_engine(settings.database_url)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory.begin() as session:
        user = await create_account(
            session,
            username="alice",
            email="alice@example.test",
            password="strong-password",
            is_admin=True,
        )
    return engine, session_factory, user.id


def test_refresh_token_rotation_grace_window_and_reuse_revocation(tmp_path, monkeypatch) -> None:
    settings = _make_settings(tmp_path)
    request = _dummy_request(settings)
    closed_events: list[tuple[UUID, list[UUID]]] = []

    async def fake_close_sessions(user_id: UUID, session_ids) -> None:
        closed_events.append((user_id, list(session_ids)))

    monkeypatch.setattr(auth_service.hub, "close_sessions", fake_close_sessions)

    async def scenario() -> None:
        engine, session_factory, user_id = await _init_db(settings)
        try:
            async with session_factory() as session:
                user = await session.get(User, user_id)
                first = await auth_service.create_login_session(
                    request, session, user, "Desktop", "macos", "127.0.0.1", "client-a"
                )
                first_session_id = UUID(first["session_id"])

                # Normal rotation creates a successor in the same family.
                rotated = await auth_service.rotate_refresh_token(
                    request, session, first["refresh_token"], ip="127.0.0.2"
                )
                rotated_session_id = UUID(rotated["session_id"])
                assert rotated_session_id != first_session_id
                assert rotated["refresh_token"] != first["refresh_token"]
                assert rotated["token_type"] == "bearer"
                assert rotated["expires_in"] == 900

                # Replay within the 10-second grace window returns the same successor token.
                grace_replay = await auth_service.rotate_refresh_token(
                    request, session, first["refresh_token"], ip="127.0.0.2"
                )
                assert grace_replay["session_id"] == rotated["session_id"]
                assert grace_replay["refresh_token"] == rotated["refresh_token"]

                # Age the used_at timestamp past the 10-second grace window to trigger reuse detection.
                await session.execute(
                    update(DeviceSession)
                    .where(DeviceSession.id == first_session_id)
                    .values(used_at=datetime.now(UTC) - timedelta(seconds=30))
                )
                await session.commit()

                closed_events.clear()
                with pytest.raises(HTTPException) as exc:
                    await auth_service.rotate_refresh_token(
                        request, session, first["refresh_token"], ip="127.0.0.3"
                    )
                assert exc.value.status_code == 401
                assert exc.value.detail == "Refresh token reuse detected"

                # Entire family must be revoked in DB and closed via hub after commit.
                rows = (
                    await session.scalars(select(DeviceSession).where(DeviceSession.user_id == user_id))
                ).all()
                assert len(rows) == 2
                assert all(row.revoked_at is not None for row in rows)
                assert len(closed_events) == 1
                assert closed_events[0][0] == user_id
                assert set(closed_events[0][1]) == {first_session_id, rotated_session_id}
        finally:
            await engine.dispose()

    asyncio.run(scenario())


def test_session_revocation_and_kick_close_websockets_after_commit(tmp_path, monkeypatch) -> None:
    settings = _make_settings(tmp_path)
    request = _dummy_request(settings)
    events: list[str] = []

    async def scenario() -> None:
        engine, session_factory, user_id = await _init_db(settings)
        try:
            async with session_factory() as session:
                user = await session.get(User, user_id)
                current = await auth_service.create_login_session(
                    request, session, user, "Primary", "macos", "127.0.0.1", None
                )
                other_a = await auth_service.create_login_session(
                    request, session, user, "Phone", "ios", "127.0.0.1", None
                )
                other_b = await auth_service.create_login_session(
                    request, session, user, "Tablet", "ios", "127.0.0.1", None
                )

                active = await auth_service.list_active_sessions(session, user_id)
                assert len(active) == 3

                orig_commit = session.commit

                async def tracked_commit():
                    await orig_commit()
                    events.append("commit")

                async def tracked_close(uid: UUID, session_ids) -> None:
                    assert uid == user_id
                    events.append(f"close:{len(list(session_ids))}")

                monkeypatch.setattr(session, "commit", tracked_commit)
                monkeypatch.setattr(auth_service.hub, "close_sessions", tracked_close)

                # Kick one specific session and verify commit happens before close_sessions.
                await auth_service.kick_user_session(session, user_id, UUID(other_a["session_id"]))
                assert events == ["commit", "close:1"]

                # Revoke remaining other sessions.
                events.clear()
                revoked_count = await auth_service.revoke_other_user_sessions(
                    session, user_id, UUID(current["session_id"])
                )
                assert revoked_count == 1
                assert events == ["commit", "close:1"]

                remaining = await auth_service.list_active_sessions(session, user_id)
                assert [item["id"] for item in remaining] == [current["session_id"]]

                # Missing session raises 404.
                with pytest.raises(HTTPException) as exc:
                    await auth_service.kick_user_session(session, user_id, uuid4())
                assert exc.value.status_code == 404
                assert exc.value.detail == "Session not found"
        finally:
            await engine.dispose()

    asyncio.run(scenario())


def test_pat_scope_validation_creation_and_revocation(tmp_path) -> None:
    settings = _make_settings(tmp_path)

    async def scenario() -> None:
        engine, session_factory, user_id = await _init_db(settings)
        try:
            async with session_factory() as session:
                for bad_scopes in ([], ["admin"], ["read", "delete"]):
                    with pytest.raises(HTTPException) as exc:
                        await auth_service.create_user_pat(
                            session, user_id, name="bad", scopes=bad_scopes, expires_at=None
                        )
                    assert exc.value.status_code == 422
                    assert exc.value.detail == "Scopes may contain read and write only"

                created = await auth_service.create_user_pat(
                    session, user_id, name="CLI token", scopes=["write", "read", "read"], expires_at=None
                )
                assert created["token"].startswith(f"dos_pat_{created['key_prefix']}_")
                assert created["scopes"] == ["read", "write"]

                verified = await verify_pat(created["token"], session)
                assert verified is not None
                assert str(verified.id) == created["id"]

                pats = await auth_service.list_user_pats(session, user_id)
                assert len(pats) == 1
                assert pats[0]["id"] == created["id"]

                await auth_service.revoke_user_pat(session, user_id, UUID(created["id"]))
                assert await auth_service.list_user_pats(session, user_id) == []
                assert await verify_pat(created["token"], session) is None

                with pytest.raises(HTTPException) as exc:
                    await auth_service.revoke_user_pat(session, user_id, uuid4())
                assert exc.value.status_code == 404
                assert exc.value.detail == "PAT not found"
        finally:
            await engine.dispose()

    asyncio.run(scenario())


def test_theme_timestamp_conflict_protection(tmp_path) -> None:
    settings = _make_settings(tmp_path)
    t1 = datetime(2026, 12, 1, 10, 0, 0, tzinfo=UTC)
    t2 = datetime(2026, 12, 1, 11, 0, 0, tzinfo=UTC)
    t3 = datetime(2026, 12, 1, 12, 0, 0, tzinfo=UTC)
    theme_a = {"version": 1, "light": {"accent": "#112233"}, "dark": {}}
    theme_b = {"version": 1, "light": {}, "dark": {"accent": "#445566"}}

    async def scenario() -> None:
        engine, session_factory, user_id = await _init_db(settings)
        try:
            async with session_factory() as session:
                user = await session.get(User, user_id)
                await auth_service.update_user_theme(session, user, custom_theme=theme_a, updated_at=t2)
                assert user.custom_theme == theme_a
                assert as_utc(user.custom_theme_updated_at) == t2

                # Older timestamp must not overwrite newer theme.
                await auth_service.update_user_theme(session, user, custom_theme=theme_b, updated_at=t1)
                assert user.custom_theme == theme_a
                assert as_utc(user.custom_theme_updated_at) == t2

                # Equal timestamp must not overwrite existing theme.
                await auth_service.update_user_theme(session, user, custom_theme=theme_b, updated_at=t2)
                assert user.custom_theme == theme_a
                assert as_utc(user.custom_theme_updated_at) == t2

                # Newer timestamp updates theme, including resetting to None.
                await auth_service.update_user_theme(session, user, custom_theme=theme_b, updated_at=t3)
                assert user.custom_theme == theme_b
                assert as_utc(user.custom_theme_updated_at) == t3
        finally:
            await engine.dispose()

    asyncio.run(scenario())


def test_preferences_theme_and_auth_theme_alias_share_behavior_and_openapi_paths(tmp_path) -> None:
    settings = _make_settings(tmp_path)
    engine = create_db_engine(settings.database_url)

    async def prepare() -> None:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            await create_account(
                session, username="tester", email="tester@example.test", password="test-password", is_admin=True
            )
        await engine.dispose()

    asyncio.run(prepare())
    app = create_app(settings)
    schema_paths = set(app.openapi()["paths"].keys())
    expected_auth_paths = {
        "/api/v1/auth/config",
        "/api/v1/auth/me",
        "/api/v1/auth/change-password",
        "/api/v1/auth/sms/send",
        "/api/v1/auth/request-code",
        "/api/v1/auth/verify-code",
        "/api/v1/auth/login",
        "/api/v1/auth/setup",
        "/api/v1/auth/register",
        "/api/v1/auth/signup",
        "/api/v1/auth/theme",
        "/api/v1/auth/refresh",
        "/api/v1/auth/sessions",
        "/api/v1/auth/sessions/revoke-others",
        "/api/v1/auth/sessions/{session_id}",
        "/api/v1/auth/pats",
        "/api/v1/auth/pats/{pat_id}",
        "/api/v1/theme",
    }
    assert expected_auth_paths <= schema_paths

    with TestClient(app) as client:
        login = client.post("/api/v1/auth/login", json={"identifier": "tester", "password": "test-password"})
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        payload = {
            "custom_theme": {"version": 1, "light": {"accent": "#abcdef"}, "dark": {"canvas": "#101010"}},
            "updated_at": "2026-12-01T10:00:00Z",
        }
        put_res = client.put("/api/v1/theme", headers=headers, json=payload)
        assert put_res.status_code == 200
        assert put_res.json() == payload
        assert client.get("/api/v1/auth/theme", headers=headers).json() == payload
        assert client.get("/api/v1/theme", headers=headers).json() == payload
