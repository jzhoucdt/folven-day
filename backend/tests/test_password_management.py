from __future__ import annotations

import asyncio
import sys
from types import SimpleNamespace
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Base, DeviceSession, User
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account, verify_user_password

AUTH = "/api/v1/auth"
PASSWORD = "original-password"


def _client(tmp_path):
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'passwords.sqlite3').as_posix()}",
        jwt_secret="password-management-test-secret-32bytes",
        files_root=tmp_path / "files",
        auth_mode="password",
        captcha_provider="none",
    )
    engine = create_db_engine(settings.database_url)

    async def prepare():
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            await create_account(session, username="admin", email=None, password=PASSWORD,
                                 is_admin=True, with_default_projects=False)
            await create_account(session, username="member", email=None, password=PASSWORD,
                                 with_default_projects=False)
        await engine.dispose()

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def _login(client, username="member", client_id=None):
    response = client.post(f"{AUTH}/login", json={
        "identifier": username,
        "password": PASSWORD,
        "client_id": client_id,
    })
    assert response.status_code == 200, response.text
    body = response.json()
    return body, {"Authorization": f"Bearer {body['access_token']}"}


def test_change_password_validation_update_and_current_user_field(tmp_path):
    with _client(tmp_path) as client:
        login, headers = _login(client)
        me = client.get(f"{AUTH}/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["has_password"] is True

        wrong = client.post(f"{AUTH}/change-password", headers=headers, json={
            "current_password": "incorrect-password", "new_password": "new-password",
        })
        assert wrong.status_code == 400
        short = client.post(f"{AUTH}/change-password", headers=headers, json={
            "current_password": PASSWORD, "new_password": "short",
        })
        assert short.status_code == 422
        changed = client.post(f"{AUTH}/change-password", headers=headers, json={
            "current_password": PASSWORD, "new_password": "updated-password",
        })
        assert changed.status_code == 200
        assert changed.json() == {"status": "ok", "revoked_count": 0}
        assert client.get(f"{AUTH}/me", headers=headers).status_code == 200
        assert client.post(f"{AUTH}/login", json={"identifier": "member", "password": PASSWORD}).status_code == 401
        assert client.post(f"{AUTH}/login", json={
            "identifier": "member", "password": "updated-password",
        }).status_code == 200


def test_change_password_can_revoke_other_devices_but_keep_current(tmp_path):
    with _client(tmp_path) as client:
        _, current_headers = _login(client, client_id="device-current")
        other, other_headers = _login(client, client_id="device-other")
        response = client.post(f"{AUTH}/change-password", headers=current_headers, json={
            "current_password": PASSWORD,
            "new_password": "updated-password",
            "revoke_other_sessions": True,
        })
        assert response.status_code == 200
        assert response.json()["revoked_count"] == 1
        assert client.get(f"{AUTH}/me", headers=current_headers).status_code == 200
        assert client.get(f"{AUTH}/me", headers=other_headers).status_code == 401


def test_admin_reset_password_requires_admin_and_revokes_target_sessions(tmp_path):
    with _client(tmp_path) as client:
        target, target_headers = _login(client, client_id="target-device")
        _, member_headers = _login(client)
        denied = client.post(
            f"/api/v1/admin/users/{target['user']['id']}/reset-password",
            headers=member_headers,
            json={"new_password": "admin-updated-password"},
        )
        assert denied.status_code == 403

        _, admin_headers = _login(client, "admin")
        response = client.post(
            f"/api/v1/admin/users/{target['user']['id']}/reset-password",
            headers=admin_headers,
            json={"new_password": "admin-updated-password"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["revoked_count"] == 2
        assert client.get(f"{AUTH}/me", headers=target_headers).status_code == 401
        assert client.post(f"{AUTH}/login", json={
            "identifier": "member", "password": "admin-updated-password",
        }).status_code == 200


def test_reset_account_password_revokes_sessions_for_cli_flow(tmp_path):
    from app.services.accounts import reset_account_password

    with _client(tmp_path) as client:
        login, _ = _login(client, client_id="cli-device")
        settings_url = client.app.state.settings.database_url
        engine = create_db_engine(settings_url)

        async def reset_and_verify():
            async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
                user, revoked_ids, revoked_count = await reset_account_password(
                    session, username=" MEMBER ", password="cli-updated-password",
                )
                assert str(user.id) == login["user"]["id"]
                assert len(revoked_ids) == 1
                assert revoked_count == 1
                assert await verify_user_password(user, "cli-updated-password")
            async with async_sessionmaker(engine)() as session:
                device = await session.scalar(select(DeviceSession).where(
                    DeviceSession.user_id == user.id,
                    DeviceSession.client_id == "cli-device",
                ))
                assert device is not None and device.revoked_at is not None
            await engine.dispose()

        asyncio.run(reset_and_verify())


def test_cli_reset_password_subcommand_updates_account_and_reports_revocation(tmp_path, monkeypatch, capsys):
    with _client(tmp_path) as client:
        _, old_headers = _login(client, client_id="cli-command-device")
        database_url = client.app.state.settings.database_url
        from app import cli

        monkeypatch.setattr(cli, "DatabaseSettings", lambda: SimpleNamespace(database_url=database_url))
        monkeypatch.setattr(sys, "argv", ["dailyos", "reset-password", "--username", "member", "--password", "cli-password-updated"])
        cli.main()

        output = capsys.readouterr().out
        assert "Reset password for DailyOS user" in output
        assert "(revoked 1 active sessions)" in output
        assert client.get(f"{AUTH}/me", headers=old_headers).status_code == 401
        assert client.post(f"{AUTH}/login", json={
            "identifier": "member", "password": "cli-password-updated",
        }).status_code == 200
