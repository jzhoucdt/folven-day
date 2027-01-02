from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.config import Settings
from app.db.models import Base, InviteCode, User
from app.main import create_app
from app.services.accounts import create_account


AUTH = "/api/v1/auth"
ADMIN = "/api/v1/admin"
PASSWORD = "test-password"


def _settings(tmp_path, **overrides):
    values = {
        "signup_mode": "open",
        **overrides,
    }
    return Settings(
        _env_file=None,
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'seat-limits.sqlite3').as_posix()}",
        jwt_secret="test-seat-limit-signing-key-only",
        files_root=tmp_path / "files",
        **values,
    )


def _create_tables(client):
    async def create():
        async with client.app.state.session_factory.kw["bind"].begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
    client.portal.call(create)


def test_seat_limit_environment_aliases_and_empty_defaults(tmp_path, monkeypatch):
    from app.core.config import DEFAULT_MAX_UPLOAD_BYTES, DEFAULT_MAX_USER_STORAGE_BYTES

    monkeypatch.setenv("MAX_SEATS", "2")
    assert _settings(tmp_path).max_seats == 2
    monkeypatch.delenv("MAX_SEATS")
    monkeypatch.setenv("SEAT_LIMIT", "2")
    assert _settings(tmp_path).max_seats == 2
    monkeypatch.setenv("SEAT_LIMIT", "")
    assert _settings(tmp_path).max_seats is None
    assert _settings(tmp_path).max_upload_bytes == DEFAULT_MAX_UPLOAD_BYTES
    assert _settings(tmp_path).max_user_storage_bytes == DEFAULT_MAX_USER_STORAGE_BYTES
    monkeypatch.setenv("MAX_UPLOAD_BYTES", "")
    monkeypatch.setenv("MAX_USER_STORAGE_BYTES", "")
    assert _settings(tmp_path).max_upload_bytes is None
    assert _settings(tmp_path).max_user_storage_bytes is None


def test_negative_limits_are_rejected(tmp_path):
    with pytest.raises(ValueError):
        _settings(tmp_path, max_seats=-1)
    with pytest.raises(ValueError):
        _settings(tmp_path, max_upload_bytes=-1)
    with pytest.raises(ValueError):
        _settings(tmp_path, max_user_storage_bytes=-1)


def test_initial_setup_respects_seat_limit(tmp_path):
    with TestClient(create_app(_settings(tmp_path, signup_mode="closed", max_seats=0))) as client:
        _create_tables(client)
        rejected = client.post(f"{AUTH}/setup", json={"username": "admin", "password": PASSWORD})
        assert rejected.status_code == 403, rejected.text
        assert rejected.json() == {"detail": "Seat limit reached"}
        assert client.get(f"{AUTH}/config").json()["needs_setup"] is True


def test_signup_is_unlimited_without_cap_and_invite_is_not_consumed_at_cap(tmp_path):
    with TestClient(create_app(_settings(tmp_path))) as client:
        _create_tables(client)
        for name in ("first", "second", "third"):
            response = client.post(f"{AUTH}/signup", json={"username": name, "password": PASSWORD})
            assert response.status_code == 201, response.text

    invite_dir = tmp_path / "invite"
    invite_dir.mkdir()
    with TestClient(create_app(_settings(invite_dir, signup_mode="invite", max_seats=0))) as client:
        _create_tables(client)
        async def make_invite():
            async with client.app.state.session_factory.begin() as session:
                invite = InviteCode(code="SEAT-CAP", max_uses=1)
                session.add(invite)
        client.portal.call(make_invite)
        rejected = client.post(f"{AUTH}/signup", json={
            "username": "blocked", "password": PASSWORD, "invite_code": "SEAT-CAP",
        })
        assert rejected.status_code == 403, rejected.text
        assert rejected.json() == {"detail": "Seat limit reached"}
        async def read_invite():
            async with client.app.state.session_factory() as session:
                invite = await session.scalar(select(InviteCode).where(InviteCode.code == "SEAT-CAP"))
                return invite.used_count
        assert client.portal.call(read_invite) == 0


def test_concurrent_signup_never_exceeds_seat_limit(tmp_path):
    app = create_app(_settings(tmp_path, max_seats=2))
    with TestClient(app) as client, ThreadPoolExecutor(max_workers=5) as pool:
        _create_tables(client)
        barrier = Barrier(5)

        def signup(name):
            barrier.wait(timeout=5)
            return client.post(f"{AUTH}/signup", json={"username": name, "password": PASSWORD})

        responses = [job.result(timeout=30) for job in [
            pool.submit(signup, f"member-{index}") for index in range(5)
        ]]
        assert sum(response.status_code == 201 for response in responses) == 2
        assert sum(response.status_code == 403 for response in responses) == 3

        async def count_users():
            async with app.state.session_factory() as session:
                return await session.scalar(select(func.count(User.id)).where(User.is_active.is_(True)))

        assert client.portal.call(count_users) == 2


def test_admin_reactivation_respects_seat_limit(tmp_path):
    app = create_app(_settings(tmp_path, signup_mode="closed", max_seats=2))
    with TestClient(app) as client:
        _create_tables(client)

        async def seed_users():
            async with app.state.session_factory.begin() as session:
                admin = await create_account(
                    session, username="admin", email=None, password=PASSWORD,
                    is_admin=True, with_default_projects=False,
                )
                await create_account(
                    session, username="active", email=None, password=PASSWORD,
                    with_default_projects=False,
                )
                disabled = await create_account(
                    session, username="disabled", email=None, password=PASSWORD,
                    with_default_projects=False,
                )
                disabled.is_active = False
                return str(admin.id), str(disabled.id)

        admin_id, disabled_id = client.portal.call(seed_users)
        login = client.post(f"{AUTH}/login", json={"identifier": "admin", "password": PASSWORD})
        assert login.status_code == 200, login.text
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        rejected = client.patch(f"{ADMIN}/users/{disabled_id}", headers=headers, json={"is_active": True})
        assert rejected.status_code == 403, rejected.text
        assert rejected.json() == {"detail": "Seat limit reached"}
