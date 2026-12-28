from __future__ import annotations

import asyncio
import json
import sqlite3
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from PIL import Image
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.crud_helpers import dump_model
from app.api.v1.auth import AuthUserResponse
from app.db.models import SyncChangelog, User
from app.db.session import create_db_engine
from app.services.sync_engine import serialize_change
from app.ws.hub import hub
from test_sync_and_auth import _client, _login

EXPECTED_PUBLIC_PROFILE_KEYS = {
    "id",
    "phone_e164",
    "username",
    "email",
    "is_admin",
    "is_active",
    "invited_by_code_id",
    "nickname",
    "bio",
    "avatar_file_id",
    "custom_theme",
    "custom_theme_updated_at",
    "version",
    "created_at",
    "updated_at",
    "deleted_at",
}

_avatar_buf = BytesIO()
Image.new("RGB", (2, 2), "teal").save(_avatar_buf, "PNG")
AVATAR_FILE = {"file": ("avatar.png", _avatar_buf.getvalue(), "image/png")}


def _assert_no_password_hash(payload: dict) -> None:
    assert "password_hash" not in payload
    assert EXPECTED_PUBLIC_PROFILE_KEYS.issubset(payload.keys())


def test_profile_and_sync_endpoints_never_expose_password_hash(tmp_path, monkeypatch):
    broadcast = AsyncMock()
    monkeypatch.setattr(hub, "broadcast", broadcast)

    with _client(tmp_path) as client:
        _, headers = _login(client)

        me_resp = client.get("/api/v1/me", headers=headers)
        assert me_resp.status_code == 200
        me_data = me_resp.json()
        _assert_no_password_hash(me_data)

        patch_resp = client.patch(
            "/api/v1/me",
            json={"nickname": "verify-marker", "bio": "public bio"},
            headers=headers,
        )
        assert patch_resp.status_code == 200
        patch_data = patch_resp.json()
        _assert_no_password_hash(patch_data)
        assert patch_data["nickname"] == "verify-marker"
        assert patch_data["bio"] == "public bio"

        avatar_resp = client.post("/api/v1/me/avatar", files=AVATAR_FILE, headers=headers)
        assert avatar_resp.status_code == 200
        avatar_data = avatar_resp.json()
        assert "password_hash" not in avatar_data
        assert avatar_data["avatar_file_id"]

        me_after_avatar = client.get("/api/v1/me", headers=headers)
        assert me_after_avatar.status_code == 200
        _assert_no_password_hash(me_after_avatar.json())
        assert me_after_avatar.json()["avatar_file_id"] == avatar_data["avatar_file_id"]

        snap_resp = client.get("/api/v1/sync/snapshot", headers=headers)
        assert snap_resp.status_code == 200
        snap_profiles = snap_resp.json()["entities"]["user_profile"]
        assert len(snap_profiles) == 1
        _assert_no_password_hash(snap_profiles[0])

        pull_resp = client.get("/api/v1/sync/pull?since_seq=0", headers=headers)
        assert pull_resp.status_code == 200
        profile_changes = [
            change
            for change in pull_resp.json()["changes"]
            if change["entity_type"] == "user_profile"
        ]
        assert len(profile_changes) >= 2
        for change in profile_changes:
            _assert_no_password_hash(change["payload"])

        # Verify preferences_updated WebSocket broadcasts omitted password_hash.
        pref_broadcasts = [
            call.args[2]
            for call in broadcast.await_args_list
            if call.args[1] == "preferences_updated"
        ]
        assert len(pref_broadcasts) >= 2
        for event_payload in pref_broadcasts:
            _assert_no_password_hash(event_payload["profile"])

        # Verify persisted SyncChangelog rows in the database omit password_hash.
        db_url = client.app.state.settings.database_url

        async def fetch_changelog_payloads():
            engine = create_db_engine(db_url)
            try:
                async with async_sessionmaker(engine, expire_on_commit=False)() as session:
                    rows = (
                        await session.scalars(
                            select(SyncChangelog).where(SyncChangelog.entity_type == "user_profile")
                        )
                    ).all()
                    return [row.payload_json for row in rows]
            finally:
                await engine.dispose()

        stored_payloads = asyncio.run(fetch_changelog_payloads())
        assert len(stored_payloads) >= 2
        for stored in stored_payloads:
            _assert_no_password_hash(stored)


def test_preexisting_changelog_rows_are_redacted_on_pull_and_serialize_change(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        me_data = client.get("/api/v1/me", headers=headers).json()
        user_id = UUID(me_data["id"])
        db_url = client.app.state.settings.database_url

        async def seed_legacy_rows():
            engine = create_db_engine(db_url)
            try:
                async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
                    session.add(
                        SyncChangelog(
                            user_id=user_id,
                            entity_type="user_profile",
                            entity_id=user_id,
                            op="upsert",
                            version=10,
                            payload_json={
                                **me_data,
                                "password_hash": "synthetic-legacy-value",
                            },
                        )
                    )
                    session.add(
                        SyncChangelog(
                            user_id=user_id,
                            entity_type="user_profile",
                            entity_id=user_id,
                            op="upsert",
                            version=11,
                            payload_json={
                                **me_data,
                                "password_hash": None,
                            },
                        )
                    )
            finally:
                await engine.dispose()

        asyncio.run(seed_legacy_rows())

        pull_resp = client.get("/api/v1/sync/pull?since_seq=0", headers=headers)
        assert pull_resp.status_code == 200
        changes = [
            change
            for change in pull_resp.json()["changes"]
            if change["entity_type"] == "user_profile"
        ]
        assert len(changes) == 2
        for change in changes:
            _assert_no_password_hash(change["payload"])

    # Direct unit test of serialize_change ensuring no in-place mutation of ORM payload_json.
    original_payload = {"id": str(uuid4()), "username": "alice", "password_hash": "synthetic-value"}
    change = SyncChangelog(
        seq=1,
        user_id=uuid4(),
        entity_type="user_profile",
        entity_id=uuid4(),
        op="upsert",
        version=1,
        payload_json=original_payload,
        created_at=datetime.now(UTC),
    )
    serialized = serialize_change(change)
    assert "password_hash" not in serialized["payload"]
    assert serialized["payload"]["username"] == "alice"
    assert "password_hash" in change.payload_json


def test_dump_model_guards_user_and_sensitive_columns():
    user = User(
        id=uuid4(),
        username="guarded",
        email="guarded@example.test",
        password_hash="synthetic-value",
        is_admin=False,
        is_active=True,
        version=1,
        created_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )
    with pytest.raises(TypeError, match="allowlist"):
        dump_model(user)

    fake_model = SimpleNamespace(
        __table__=SimpleNamespace(
            columns=[
                SimpleNamespace(name="id"),
                SimpleNamespace(name="label"),
                SimpleNamespace(name="password_hash"),
            ]
        ),
        id=uuid4(),
        label="safe",
        password_hash="synthetic-value",
    )
    dumped = dump_model(fake_model)
    assert "password_hash" not in dumped
    assert dumped["label"] == "safe"


def test_auth_user_response_from_user_unchanged():
    with_password = User(
        id=uuid4(),
        phone_e164="+15555550199",
        username="alice",
        email="alice@example.test",
        nickname="Alice",
        password_hash="synthetic-value",
        is_admin=False,
        is_active=True,
    )
    without_password = User(
        id=uuid4(),
        phone_e164="+15555550198",
        username="bob",
        email="bob@example.test",
        nickname="Bob",
        password_hash=None,
        is_admin=False,
        is_active=True,
    )
    res_with = AuthUserResponse.from_user(with_password).model_dump()
    res_without = AuthUserResponse.from_user(without_password).model_dump()
    assert res_with["has_password"] is True
    assert res_without["has_password"] is False
    assert "password_hash" not in res_with
    assert "password_hash" not in res_without


def test_migration_0012_scrubs_user_profile_changelog_sqlite_and_generates_pg_sql(
    tmp_path, monkeypatch, capsys
):
    backend_dir = Path(__file__).resolve().parents[1]
    script_location = str(backend_dir / "alembic")
    db_file = tmp_path / "migration-test.sqlite3"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_file.as_posix()}")

    cfg = Config()
    cfg.set_main_option("script_location", script_location)
    command.upgrade(cfg, "0011")

    user_id = uuid4().hex
    task_id = uuid4().hex
    conn = sqlite3.connect(db_file)
    try:
        conn.execute(
            "INSERT INTO users (id, username, is_admin, is_active, version) VALUES (?, ?, 0, 1, 1)",
            (user_id, "migrated-user"),
        )
        conn.execute(
            """
            INSERT INTO sync_changelog (user_id, entity_type, entity_id, op, version, payload_json)
            VALUES (?, 'user_profile', ?, 'upsert', 1, ?)
            """,
            (
                user_id,
                user_id,
                json.dumps({"id": user_id, "username": "migrated-user", "password_hash": "synthetic-old"}),
            ),
        )
        conn.execute(
            """
            INSERT INTO sync_changelog (user_id, entity_type, entity_id, op, version, payload_json)
            VALUES (?, 'user_profile', ?, 'upsert', 2, ?)
            """,
            (
                user_id,
                user_id,
                json.dumps({"id": user_id, "username": "migrated-user", "password_hash": None}),
            ),
        )
        conn.execute(
            """
            INSERT INTO sync_changelog (user_id, entity_type, entity_id, op, version, payload_json)
            VALUES (?, 'task', ?, 'upsert', 1, ?)
            """,
            (
                user_id,
                task_id,
                json.dumps({"id": task_id, "title": "keep untouched", "password_hash": "unrelated"}),
            ),
        )
        conn.commit()
    finally:
        conn.close()

    command.upgrade(cfg, "0012")

    conn = sqlite3.connect(db_file)
    try:
        rows = conn.execute(
            "SELECT entity_type, payload_json FROM sync_changelog ORDER BY seq"
        ).fetchall()
    finally:
        conn.close()

    assert len(rows) == 3
    for entity_type, raw_payload in rows[:2]:
        assert entity_type == "user_profile"
        payload = json.loads(raw_payload)
        assert "password_hash" not in payload
        assert payload["username"] == "migrated-user"

    # Non-user_profile rows are not modified by the migration.
    assert rows[2][0] == "task"
    assert json.loads(rows[2][1])["title"] == "keep untouched"

    # Verify PostgreSQL offline SQL generation succeeds cleanly.
    capsys.readouterr()
    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://user:pass@localhost:5432/dailyos")
    pg_cfg = Config()
    pg_cfg.set_main_option("script_location", script_location)
    command.upgrade(pg_cfg, "0011:0012", sql=True)
    rendered = capsys.readouterr().out
    assert "payload_json - 'password_hash'" in rendered
    assert "entity_type = 'user_profile'" in rendered
