from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from threading import Barrier
from uuid import UUID, uuid4, uuid5

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update

from app.core.config import Settings
from app.db.models import Base, DeviceSession, Habit, SyncChangelog
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account
from app.services.sync_engine import compact_sync_changelog, habit_checkin_id
from sqlalchemy.ext.asyncio import async_sessionmaker


def _client(tmp_path, **settings_overrides):
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "dailyos-sync.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="test-secret-long-enough",
        files_root=tmp_path / "files",
        **settings_overrides,
    )
    engine = create_db_engine(settings.database_url)

    async def prepare():
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            await create_account(session, username="tester", email="tester@example.test",
                                 password="test-password", phone="+15555550123", is_admin=True)
        await engine.dispose()

    import asyncio

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def test_captcha_config_disabled_and_enabled(tmp_path):
    with _client(tmp_path / "disabled") as client:
        response = client.get("/api/v1/auth/captcha/config")
        assert response.status_code == 200
        assert response.json()["auth_mode"] == "password"
        assert response.json()["provider"] == "none"
        assert response.json()["allow_signup"] is False

        config = client.get("/api/v1/auth/config")
        assert config.status_code == 200
        assert config.json() == {
            **response.json(),
            "version": "1.0.3",
            "server_version": "1.0.3",
            "api_version": "v1",
            "signup_mode": "closed",
            "announcements": [],
            "needs_setup": False,
        }

    with _client(
        tmp_path / "enabled",
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
        aliyun_captcha_region="cn",
    ) as client:
        response = client.get("/api/v1/auth/captcha/config")
        assert response.status_code == 200
        assert response.json()["provider"] == "aliyun"
        assert response.json()["scene_id"] == "scene-123"


def test_sms_send_requires_captcha_when_enabled(tmp_path):
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post("/api/v1/auth/sms/send", json={"phone": "+15555550123"})
        assert response.status_code == 400
        assert response.json()["detail"].startswith("CAPTCHA")


def test_sms_send_rejects_failed_captcha(tmp_path, monkeypatch):
    from app.services import aliyun_captcha, aliyun_sms

    async def verify(self, captcha_verify_param, scene_id=None):
        return False, "Invalid"

    monkeypatch.setattr(aliyun_captcha.AliyunCaptchaClient, "verify", verify)
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "+15555550123", "captcha_verify_param": "token"},
        )
        assert response.status_code == 403
        assert response.json()["detail"].startswith("CAPTCHA")


def test_sms_send_sends_sms_after_successful_captcha(tmp_path, monkeypatch):
    from app.services import aliyun_captcha, aliyun_sms

    calls = {"captcha": 0, "sms": 0}

    async def verify(self, captcha_verify_param, scene_id=None):
        calls["captcha"] += 1
        return True, "Success"

    async def send_sms(self, phone, code, template_code=None):
        calls["sms"] += 1
        return {"Code": "OK"}

    monkeypatch.setattr(aliyun_captcha.AliyunCaptchaClient, "verify", verify)
    monkeypatch.setattr(aliyun_sms.AliyunSmsClient, "send_sms_verify_code", send_sms)
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "+15555550123", "captcha_verify_param": "token"},
        )
        assert response.status_code == 200, response.text
        assert calls == {"captcha": 1, "sms": 1}


def test_sms_send_maps_captcha_upstream_error_to_502(tmp_path, monkeypatch):
    from app.services import aliyun_captcha, aliyun_sms

    async def verify(self, captcha_verify_param, scene_id=None):
        raise RuntimeError("upstream unavailable")

    monkeypatch.setattr(aliyun_captcha.AliyunCaptchaClient, "verify", verify)
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "+15555550123", "captcha_verify_param": "token"},
        )
        assert response.status_code == 502
        assert response.json()["detail"].startswith("CAPTCHA")


def _login(client: TestClient, **details):
    response = client.post(
        "/api/v1/auth/login",
        json={"identifier": "tester", "password": "test-password", **details},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    return result, {"Authorization": f"Bearer {result['access_token']}"}


def test_login_replaces_client_session_after_rotation(tmp_path):
    client_id = str(uuid4())
    with _client(tmp_path, allow_signup=True) as client:
        metadata = {"client_id": client_id, "device_name": "DailyOS Web", "platform": "web"}
        signup = client.post("/api/v1/auth/signup", json={
            "username": "another", "password": "test-password", **metadata,
        })
        assert signup.status_code == 201, signup.text
        assert set(signup.json()) == {
            "id", "phone", "nickname", "username", "email", "is_admin", "is_active", "has_password",
        }
        first, _ = _login(client, identifier="another", **metadata)
        rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
        assert rotated.status_code == 200, rotated.text

        latest, headers = _login(client, identifier="another", client_id=client_id, device_name="DailyOS Web (Firefox)")
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 200
        assert [(row["id"], row["device_name"]) for row in sessions.json()] == [
            (latest["session_id"], "DailyOS Web (Firefox)"),
        ]
        for replaced in (first, rotated.json()):
            old_headers = {"Authorization": f"Bearer {replaced['access_token']}"}
            assert client.get("/api/v1/auth/sessions", headers=old_headers).status_code == 401
            assert client.post("/api/v1/auth/refresh", json={
                "refresh_token": replaced["refresh_token"],
            }).status_code == 401
        assert client.post("/api/v1/auth/refresh", json={
            "refresh_token": latest["refresh_token"],
        }).status_code == 200


def test_login_without_client_id_keeps_independent_sessions(tmp_path):
    with _client(tmp_path) as client:
        cli, cli_headers = _login(client, device_name="DailyOS CLI")
        other, headers = _login(client, device_name="DailyOS CLI")
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 200
        assert {row["id"] for row in sessions.json()} == {cli["session_id"], other["session_id"]}
        assert client.get("/api/v1/auth/sessions", headers=cli_headers).status_code == 200


def test_revoke_other_sessions_preserves_calling_device_and_other_users(tmp_path):
    revoke_url = "/api/v1/auth/sessions/revoke-others"
    sessions_url = "/api/v1/auth/sessions"
    refresh_url = "/api/v1/auth/refresh"
    client_id = str(uuid4())
    with _client(tmp_path, allow_signup=True) as client:
        current, current_headers = _login(client, client_id=client_id)
        other, other_headers = _login(client)
        assert client.post("/api/v1/auth/signup", json={
            "username": "another", "password": "test-password",
        }).status_code == 201
        _, different_user_headers = _login(client, identifier="another", client_id=client_id)
        rotate_current = client.post(refresh_url, json={"refresh_token": current["refresh_token"]})
        rotate_other = client.post(refresh_url, json={"refresh_token": other["refresh_token"]})
        assert rotate_current.status_code == rotate_other.status_code == 200

        assert client.post(revoke_url).status_code == 401
        revoked = client.post(revoke_url, headers=current_headers)
        assert revoked.status_code == 200
        assert revoked.json() == {"revoked_count": 1}
        assert client.post(revoke_url, headers=current_headers).json() == {"revoked_count": 0}

        active = client.get(sessions_url, headers=current_headers)
        assert active.status_code == 200
        assert [row["id"] for row in active.json()] == [rotate_current.json()["session_id"]]
        assert client.get(sessions_url, headers=different_user_headers).status_code == 200
        assert client.get(sessions_url, headers=other_headers).status_code == 401
        assert client.post(refresh_url, json={"refresh_token": rotate_other.json()["refresh_token"]}).status_code == 401
        assert client.post(refresh_url, json={"refresh_token": rotate_current.json()["refresh_token"]}).status_code == 200


def test_custom_theme_is_authenticated_and_uses_last_write_wins(tmp_path):
    theme_url = "/api/v1/auth/theme"
    original = {
        "custom_theme": {"version": 1, "light": {"accent": "#112233"}, "dark": {"canvas": "#222222"}},
        "updated_at": "2026-12-01T10:00:00Z",
    }
    newer = {
        "custom_theme": {"version": 1, "light": {}, "dark": {"accent": "#445566"}},
        "updated_at": "2026-12-01T11:00:00Z",
    }
    reset = {"custom_theme": None, "updated_at": "2026-12-01T12:00:00Z"}

    with _client(tmp_path) as client:
        _, first = _login(client)
        _, second = _login(client)
        assert client.get(theme_url).status_code == 401
        assert client.put(theme_url, json=original).status_code == 401
        assert client.get(theme_url, headers=first).json() == {"custom_theme": None, "updated_at": None}
        for invalid in (
            {**original, "updated_at": "2026-12-01T10:00:00"},
            {**original, "custom_theme": {"light": {"accent": "red"}, "dark": {}}},
        ):
            assert client.put(theme_url, headers=first, json=invalid).status_code == 422

        created = client.put(theme_url, headers=first, json=original)
        assert created.status_code == 200, created.text
        assert created.json() == original
        assert client.get(theme_url, headers=second).json() == original
        changed = client.put(theme_url, headers=second, json={**newer, "updated_at": "2026-12-01T12:00:00+01:00"})
        assert changed.json() == newer
        assert client.put(theme_url, headers=first, json=original).json() == newer
        assert client.put(theme_url, headers=first, json={**original, "updated_at": newer["updated_at"]}).json() == newer

        profile = client.get("/api/v1/me", headers=first).json()
        assert profile["custom_theme"] == newer["custom_theme"]
        assert datetime.fromisoformat(profile["custom_theme_updated_at"]) == datetime.fromisoformat(newer["updated_at"])
        snapshot = client.get("/api/v1/sync/snapshot", headers=first).json()
        assert snapshot["entities"]["user_profile"] == [profile]
        assert client.put(theme_url, headers=first, json=reset).json() == reset

    with TestClient(create_app(Settings(
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'dailyos-sync.sqlite3').as_posix()}",
        jwt_secret="test-secret-long-enough",
        files_root=tmp_path / "files",
    ))) as client:
        _, headers = _login(client)
        assert client.get(theme_url, headers=headers).json() == reset
        assert client.put(theme_url, headers=headers, json=newer).json() == reset


def test_password_signup_disabled_and_email_login(tmp_path):
    with _client(tmp_path) as client:
        assert client.post("/api/v1/auth/signup", json={
            "username": "another", "password": "strong-password",
        }).status_code == 403
        assert client.post("/api/v1/auth/login", json={
            "identifier": "tester", "password": "wrong-password",
        }).status_code == 401
        result = client.post("/api/v1/auth/login", json={
            "identifier": " TESTER@EXAMPLE.TEST ", "password": "test-password",
        })
        assert result.status_code == 200, result.text
        assert result.json()["user"]["is_admin"] is True
        assert client.post("/api/v1/auth/sms/send", json={"phone": "+15555550123"}).status_code == 404


def test_mutation_id_and_release_access_are_isolated_by_account(tmp_path):
    with _client(tmp_path, allow_signup=True) as client:
        _, admin = _login(client)
        signup = client.post("/api/v1/auth/signup", json={
            "username": "second-user", "email": "second@example.test", "password": "second-password",
            "is_admin": True,
        })
        assert signup.status_code == 201, signup.text
        login = client.post("/api/v1/auth/login", json={
            "identifier": "second@example.test", "password": "second-password",
        }).json()
        assert login["user"]["phone"] is None
        assert login["user"]["is_admin"] is False
        regular = {"Authorization": f"Bearer {login['access_token']}"}
        assert client.post("/api/v1/releases", json={}, headers=regular).status_code == 403

        shared_mutation_id = str(uuid4())
        for name, headers in [("Admin task", admin), ("Regular task", regular)]:
            mutation = {"client_mutation_id": shared_mutation_id, "entity_id": str(uuid4()),
                        "entity_type": "task", "op": "upsert", "payload": {"title": name}}
            first = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
            assert first.status_code == 200, first.text
            assert first.json()["results"][0]["status"] == "applied", first.text
            retry = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
            assert retry.json() == first.json()
            tasks = client.get("/api/v1/tasks", headers=headers).json()
            assert [task["title"] for task in tasks] == [name]


def test_sync_abandoned_tasks_clear_completion_and_skip_recurrence(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        pull_url = "/api/v1/sync/pull"
        cursor = client.get(pull_url, headers=headers).json()["latest_seq"]
        completed_at = "2026-11-24T10:00:00Z"
        task_response = client.post("/api/v1/tasks", json={
            "title": "Previously completed", "status": "completed", "completed_at": completed_at,
            "due_at": "2026-11-24T09:00:00Z", "rrule_json": {"freq": "daily", "count": 3},
        }, headers=headers)
        assert task_response.status_code == 201, task_response.text
        task = task_response.json()
        cursor = client.get(pull_url, params={"since_seq": cursor}, headers=headers).json()["latest_seq"]
        new_id = str(uuid4())
        mutations = [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": task["id"],
                "op": "upsert",
                "base_version": task["version"],
                "payload": {"status": "abandoned"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": new_id,
                "op": "upsert",
                "base_version": 0,
                "payload": {
                    "title": "New abandoned task", "status": "abandoned", "completed_at": completed_at,
                    "due_at": "2026-11-24T09:00:00Z", "rrule_json": {"freq": "daily", "count": 3},
                },
            },
        ]
        push_url = "/api/v1/sync/push"
        response = client.post(push_url, json={"mutations": mutations}, headers=headers)
        assert response.status_code == 200, response.text
        results = response.json()["results"]
        assert [result["status"] for result in results] == ["applied", "applied"]
        assert [result["version"] for result in results] == [task["version"] + 1, 1]
        for result in results:
            assert result["entity"]["status"] == "abandoned"
            assert result["entity"]["completed_at"] is None
        assert client.post(push_url, json={"mutations": mutations}, headers=headers).json()["results"] == results

        pulled = client.get(pull_url, params={"since_seq": cursor}, headers=headers)
        assert pulled.status_code == 200, pulled.text
        changes = pulled.json()["changes"]
        assert [change["entity_id"] for change in changes] == [task["id"], new_id]
        assert [change["payload"] for change in changes] == [result["entity"] for result in results]


def test_sync_applies_offline_edits_after_creation_in_the_same_batch(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        push_url = "/api/v1/sync/push"
        task_id = str(uuid4())
        task_upsert = {"entity_type": "task", "entity_id": task_id, "op": "upsert"}
        start_at = "2026-11-30T09:00:00"
        mutations = [
            {
                **task_upsert,
                "client_mutation_id": str(uuid4()),
                "base_version": None,
                "payload": {"title": "Offline task"},
            },
            {
                **task_upsert,
                "client_mutation_id": str(uuid4()),
                "base_version": 0,
                "payload": {"start_at": start_at},
            },
            {
                **task_upsert,
                "client_mutation_id": str(uuid4()),
                "base_version": None,
                "payload": {"title": "Edited offline"},
            },
        ]
        response = client.post(push_url, json={"mutations": mutations}, headers=headers)
        assert response.status_code == 200, response.text
        results = response.json()["results"]
        assert [result["status"] for result in results] == ["applied", "applied", "applied"]
        assert [result["version"] for result in results] == [1, 2, 3]
        assert results[-1]["entity"]["start_at"] == start_at
        assert results[-1]["entity"]["title"] == "Edited offline"

        stale_edit = {**mutations[1], "client_mutation_id": str(uuid4())}
        retry = client.post(push_url, json={"mutations": [*mutations, stale_edit]}, headers=headers)
        assert retry.status_code == 200, retry.text
        retry_results = retry.json()["results"]
        assert retry_results[:-1] == results
        assert retry_results[-1]["status"] == "conflict"
        assert retry_results[-1]["reason"] == "version_mismatch"
        assert retry_results[-1]["version"] == 3
        assert retry_results[-1]["entity"]["title"] == "Edited offline"
        assert retry_results[-1]["entity"]["start_at"] == start_at


def test_sync_task_reminder_offsets_default_on_insert_only(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        push_url = "/api/v1/sync/push"
        due_at = "2026-12-05T09:00:00+00:00"

        def push(payload, entity_id=None, base_version=None):
            mutation = {
                "client_mutation_id": str(uuid4()), "entity_type": "task",
                "entity_id": entity_id or str(uuid4()), "op": "upsert",
                "base_version": base_version, "payload": payload,
            }
            response = client.post(push_url, json={"mutations": [mutation]}, headers=headers)
            assert response.status_code == 200, response.text
            result = response.json()["results"][0]
            assert result["status"] == "applied", result
            return result["entity"]

        # 新建 + 有锚点 + 未传提醒 → 默认 [0, 5]
        defaulted = push({"title": "默认提醒", "due_at": due_at})
        assert defaulted["reminder_offsets_json"] == [0, 5]

        # 新建 + 无锚点 + 未传提醒 → []
        no_anchor = push({"title": "无锚点任务"})
        assert no_anchor["reminder_offsets_json"] == []

        # 新建 + 显式 [] → []，不叠加默认
        explicit_empty = push({"title": "显式空提醒", "due_at": due_at, "reminder_offsets_json": []})
        assert explicit_empty["reminder_offsets_json"] == []

        # 新建 + 显式 [10] → [10]，不叠加默认
        explicit_one = push({"title": "显式单提醒", "due_at": due_at, "reminder_offsets_json": [10]})
        assert explicit_one["reminder_offsets_json"] == [10]

        # 已有任务打补丁：未传提醒不注入默认，原有提醒保留
        patched_default = push(
            {"title": "默认提醒改标题"}, entity_id=defaulted["id"], base_version=defaulted["version"],
        )
        assert patched_default["reminder_offsets_json"] == [0, 5]

        kept = push({"title": "保留提醒", "due_at": due_at, "reminder_offsets_json": [15]})
        patched_kept = push(
            {"title": "保留提醒改标题"}, entity_id=kept["id"], base_version=kept["version"],
        )
        assert patched_kept["reminder_offsets_json"] == [15]

        # 无锚点创建的空提醒任务，后续补丁补上时间锚点，提醒仍为 []
        patched_empty = push(
            {"due_at": due_at}, entity_id=no_anchor["id"], base_version=no_anchor["version"],
        )
        assert patched_empty["reminder_offsets_json"] == []


def test_sync_push_pull_idempotency_conflict_and_tombstone(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        initial_pull = client.get("/api/v1/sync/pull?since_seq=0", headers=headers).json()
        assert [change["payload"]["name"] for change in initial_pull["changes"]] == [
            "课程", "自主学习", "科研", "家教·工作", "生活", "复盘",
        ]
        _, second_headers = _login(client)
        assert client.get("/api/v1/sync/pull?since_seq=0", headers=second_headers).json() == initial_pull
        initial_cursor = initial_pull["latest_seq"]
        project_id = str(uuid4())
        mutation_id = str(uuid4())
        mutation = {
            "client_mutation_id": mutation_id,
            "entity_type": "project",
            "entity_id": project_id,
            "op": "upsert",
            "base_version": 0,
            "payload": {"name": "首次离线项目", "is_folder": True, "color_hex": "#123456"},
        }
        pushed = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
        assert pushed.status_code == 200, pushed.text
        result = pushed.json()["results"][0]
        assert result["status"] == "applied"
        replay = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
        assert replay.json()["results"][0] == result

        conflict = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": project_id,
            "op": "upsert",
            "base_version": 0,
            "payload": {"name": "过期客户端修改"},
        }
        stale_result = client.post("/api/v1/sync/push", json={"mutations": [conflict]}, headers=headers).json()["results"][0]
        assert stale_result["status"] == "conflict"
        assert stale_result["reason"] == "version_mismatch"
        assert stale_result["version"] == 1
        assert stale_result["entity"]["name"] == "首次离线项目"
        assert client.post("/api/v1/sync/push", json={"mutations": [conflict]}, headers=headers).json()["results"][0] == stale_result

        deletion = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": project_id,
            "op": "delete",
            "base_version": 1,
            "payload": {},
        }
        deleted = client.post("/api/v1/sync/push", json={"mutations": [deletion]}, headers=headers).json()["results"][0]
        assert deleted["status"] == "applied"
        restore_without_flag = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": project_id,
            "op": "upsert",
            "base_version": deleted["version"],
            "payload": {"name": "被墓碑保护"},
        }
        tombstone = client.post("/api/v1/sync/push", json={"mutations": [restore_without_flag]}, headers=headers).json()["results"][0]
        assert tombstone["status"] == "conflict"
        assert tombstone["reason"] == "deleted"
        assert tombstone["version"] == deleted["version"]
        assert tombstone["entity"]["deleted_at"] == deleted["entity"]["deleted_at"]

        second_entity = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "base_version": 0,
            "payload": {"name": "第二个项目"},
        }
        assert client.post("/api/v1/sync/push", json={"mutations": [second_entity]}, headers=headers).json()["results"][0]["status"] == "applied"

        pull = client.get(f"/api/v1/sync/pull?since_seq={initial_cursor}&limit=3", headers=headers)
        assert pull.status_code == 200, pull.text
        assert len(pull.json()["changes"]) == 3
        delete_changes = [change for change in pull.json()["changes"] if change["op"] == "delete"]
        assert delete_changes
        assert isinstance(delete_changes[0].get("deleted_at"), str) and delete_changes[0]["deleted_at"]
        assert pull.json()["has_more"] is False
        next_pull = client.get(f"/api/v1/sync/pull?since_seq={pull.json()['latest_seq']}", headers=headers)
        assert next_pull.json()["changes"] == []
        snapshot = client.get("/api/v1/sync/snapshot", headers=headers)
        assert snapshot.status_code == 200
        assert "project" in snapshot.json()["entities"]
        active_ids = {row["id"] for row in snapshot.json()["entities"]["project"]}
        assert project_id not in active_ids
        assert second_entity["entity_id"] in active_ids
        client.app.state.sync_compaction_floor = 10
        stale_pull = client.get("/api/v1/sync/pull?since_seq=2", headers=headers)
        assert stale_pull.status_code == 410
        assert stale_pull.json()["detail"] == "resync_required"


def test_sync_rejects_stale_versions_for_upserts_and_deletes(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        push_url = "/api/v1/sync/push"
        task_id = str(uuid4())
        create = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "task",
            "entity_id": task_id,
            "op": "upsert",
            "base_version": 0,
            "payload": {"title": "Version one"},
        }
        created = client.post(push_url, headers=headers, json={"mutations": [create]}).json()["results"][0]
        update = {
            **create,
            "client_mutation_id": str(uuid4()),
            "base_version": created["version"],
            "payload": {"title": "Version two"},
        }
        current = client.post(push_url, headers=headers, json={"mutations": [update]}).json()["results"][0]
        assert current["status"] == "applied"
        assert current["version"] == 2
        cursor = client.get("/api/v1/sync/pull", headers=headers).json()["latest_seq"]

        for op in ("upsert", "delete"):
            for stale_version in (None, 0, 1, 3):
                mutation = {
                    **create,
                    "client_mutation_id": str(uuid4()),
                    "op": op,
                    "base_version": stale_version,
                    "payload": {"title": "Stale overwrite"} if op == "upsert" else {},
                }
                response = client.post(push_url, headers=headers, json={"mutations": [mutation]})
                assert response.status_code == 200, response.text
                result = response.json()["results"][0]
                assert result == {
                    "client_mutation_id": mutation["client_mutation_id"],
                    "status": "conflict",
                    "reason": "version_mismatch",
                    "version": current["version"],
                    "entity": current["entity"],
                }
                replay = client.post(push_url, headers=headers, json={"mutations": [mutation]})
                assert replay.json()["results"][0] == result

        snapshot = client.get("/api/v1/sync/snapshot", headers=headers).json()
        (stored,) = [row for row in snapshot["entities"]["task"] if row["id"] == task_id]
        assert stored["title"] == "Version two"
        assert stored["version"] == current["version"]
        assert client.get("/api/v1/sync/pull", params={"since_seq": cursor}, headers=headers).json()["changes"] == []

        matching = {
            **update,
            "client_mutation_id": str(uuid4()),
            "base_version": current["version"],
            "payload": {"title": "Version three"},
        }
        result = client.post(push_url, headers=headers, json={"mutations": [matching]}).json()["results"][0]
        assert result["status"] == "applied"
        assert result["version"] == current["version"] + 1


def test_sync_tombstones_a_physically_missing_habit_with_active_history(tmp_path):
    import asyncio

    with _client(tmp_path) as client:
        _, headers = _login(client)
        habit_id = uuid4()
        mutation = {
            "client_mutation_id": str(uuid4()), "entity_type": "habits",
            "entity_id": str(habit_id), "op": "upsert",
            "payload": {"name": "Walk", "frequency_json": {"type": "daily"}},
        }

        def push(*mutations):
            response = client.post("/api/v1/sync/push", json={"mutations": mutations}, headers=headers)
            assert response.status_code == 200, response.text
            return response.json()["results"]

        created, = push(mutation)

        async def remove_habit_row():
            engine = create_db_engine(f"sqlite+aiosqlite:///{(tmp_path / 'dailyos-sync.sqlite3').as_posix()}")
            async with engine.begin() as connection:
                await connection.execute(delete(Habit).where(Habit.id == habit_id))
            await engine.dispose()

        asyncio.run(remove_habit_row())
        removal = {**mutation, "client_mutation_id": str(uuid4()), "entity_type": "habit",
                   "op": "delete", "base_version": created["version"], "payload": {}}
        unknown = {**removal, "client_mutation_id": str(uuid4()), "entity_id": str(uuid4())}
        removed, missing = push(removal, unknown)
        assert removed["status"] == "applied"
        assert removed["version"] == created["version"] + 1
        assert missing["status"] == "not_found"
        assert push(removal) == [removed]
        assert push({**removal, "client_mutation_id": str(uuid4())})[0]["status"] == "not_found"
        changes = client.get(f"/api/v1/sync/pull?since_seq={created['seq']}", headers=headers).json()["changes"]
        tombstone, = changes
        assert (tombstone["entity_id"], tombstone["op"], tombstone["version"]) == (
            str(habit_id), "delete", removed["version"],
        )
        assert tombstone["payload"]["deleted_at"] == removed["deleted_at"]


def test_sync_rejects_invalid_missing_and_deleted_habit_checkins_without_rolling_back(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)

        def mutation(entity_type, entity_id, payload, op="upsert", base_version=None):
            return {"client_mutation_id": str(uuid4()), "entity_type": entity_type,
                    "entity_id": str(entity_id), "op": op, "payload": payload,
                    "base_version": base_version}

        def push(*mutations):
            response = client.post("/api/v1/sync/push", json={"mutations": mutations}, headers=headers)
            assert response.status_code == 200, response.text
            return response.json()["results"]

        deleted_id, active_id = uuid4(), uuid4()
        habit = {"name": "Walk", "frequency_json": {"type": "daily"}}
        created, = push(mutation("habit", deleted_id, habit))
        assert created["status"] == "applied"
        assert push(mutation("habit", deleted_id, {}, op="delete", base_version=created["version"]))[0]["status"] == "applied"

        def checkin(parent):
            return mutation("habit_checkin", uuid4(), {"habit_id": str(parent),
                            "checkin_date": "2026-12-01", "timezone": "Asia/Shanghai"})

        missing, deleted, valid = checkin(uuid4()), checkin(deleted_id), checkin(active_id)
        malformed = checkin("not-a-uuid")
        results = push(malformed, missing, mutation("habit", active_id, habit), deleted, valid)
        assert [result["status"] for result in results] == ["rejected", "rejected", "applied", "rejected", "applied"]
        assert results[0]["error"] == "Habit checkin has an invalid habit_id"
        assert results[1]["error"] == results[3]["error"] == "Habit checkin requires an active habit"
        assert push(malformed, missing, deleted) == [results[0], results[1], results[3]]
        snapshot = client.get("/api/v1/sync/snapshot", headers=headers).json()["entities"]
        assert [row["id"] for row in snapshot["habit_checkin"]] == [valid["entity_id"]]


def test_sync_rejects_dirty_tag_and_commits_valid_task(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        dirty_tag = {
            "client_mutation_id": str(uuid4()), "entity_type": "tag",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"name": None},
        }
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"title": "Task from the same batch"},
        }
        batch = {"mutations": [dirty_tag, task]}
        response = client.post("/api/v1/sync/push", headers=headers, json=batch)
        assert response.status_code == 200, response.text
        tag_result, task_result = response.json()["results"]
        assert tag_result == {
            "client_mutation_id": dirty_tag["client_mutation_id"],
            "status": "rejected",
            "error": "Tag name is required",
        }
        assert task_result["status"] == "applied"

        snapshot = client.get("/api/v1/sync/snapshot", headers=headers)
        assert snapshot.status_code == 200, snapshot.text
        entities = snapshot.json()["entities"]
        assert all(tag["id"] != dirty_tag["entity_id"] for tag in entities["tag"])
        assert any(
            row["id"] == task["entity_id"] and row["title"] == task["payload"]["title"]
            for row in entities["task"]
        )

        replay = client.post("/api/v1/sync/push", headers=headers, json=batch)
        assert replay.status_code == 200, replay.text
        assert replay.json() == response.json()


def test_sync_rejects_invalid_tag_id_without_overwriting_task_tags(tmp_path, caplog):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        tag = client.post("/api/v1/tags", json={"name": "Keep"}, headers=headers).json()
        task = client.post("/api/v1/tasks", json={"title": "Keep tags", "tag_ids_json": [tag["id"]]}, headers=headers).json()
        invalid = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": task["id"], "op": "upsert", "base_version": task["version"],
            "payload": {"tag_ids_json": ["not-a-uuid"]},
        }
        batch = {"mutations": [invalid]}
        push_url = "/api/v1/sync/push"
        response = client.post(push_url, json=batch, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["results"] == [{
            "client_mutation_id": invalid["client_mutation_id"], "status": "rejected",
            "error": "Task has an invalid tag_id",
        }]
        assert f"tag_id='not-a-uuid' for task_id={task['id']}" in caplog.text
        assert client.post(push_url, json=batch, headers=headers).json() == response.json()
        stored = client.get(f"/api/v1/tasks/{task['id']}", headers=headers).json()
        assert stored["tag_ids_json"] == [tag["id"]]
        assert stored["version"] == task["version"]


def test_sync_duplicate_tag_uuid_is_remapped_for_tasks(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        push_url = "/api/v1/sync/push"
        pull_url = "/api/v1/sync/pull"
        canonical_tag_id = str(uuid4())
        first_tag = {
            "client_mutation_id": str(uuid4()), "entity_type": "tag",
            "entity_id": canonical_tag_id, "op": "upsert", "base_version": 0,
            "payload": {"name": "Sync collision regression", "color_hex": "#4772FA"},
        }
        created = client.post(push_url, headers=headers, json={"mutations": [first_tag]})
        assert created.status_code == 200, created.text
        cursor = client.get(pull_url, headers=headers).json()["latest_seq"]

        duplicate_tag_id = str(uuid4())
        duplicate_tag = {
            "client_mutation_id": str(uuid4()), "entity_type": "tag",
            "entity_id": duplicate_tag_id, "op": "upsert", "base_version": 0,
            "payload": {"name": "Sync collision regression", "color_hex": "#CC3300"},
        }
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {
                "title": "Task with remapped tag",
                "tag_ids_json": [
                    duplicate_tag_id, str(uuid4()), canonical_tag_id, duplicate_tag_id,
                ],
            },
        }
        response = client.post(push_url, headers=headers, json={"mutations": [duplicate_tag, task]})
        assert response.status_code == 200, response.text
        duplicate_result, task_result = response.json()["results"]
        assert duplicate_result["status"] == task_result["status"] == "applied"
        assert duplicate_result["canonical_entity_id"] == canonical_tag_id
        assert duplicate_result["entity"]["id"] == canonical_tag_id
        assert task_result["entity"]["tag_ids_json"] == [canonical_tag_id]

        snapshot = client.get("/api/v1/sync/snapshot", headers=headers).json()
        matching_tags = [
            row for row in snapshot["entities"]["tag"]
            if row["name"] == "Sync collision regression"
        ]
        assert [row["id"] for row in matching_tags] == [canonical_tag_id]
        pulled = client.get(pull_url, params={"since_seq": cursor}, headers=headers)
        assert pulled.status_code == 200, pulled.text
        assert any(change["entity_id"] == canonical_tag_id for change in pulled.json()["changes"])
        assert any(change["entity_id"] == task["entity_id"] for change in pulled.json()["changes"])


def test_refresh_reuse_after_grace_revokes_family_and_kick_revokes_access(tmp_path):
    with _client(tmp_path) as client:
        login, headers = _login(client)
        original = login["refresh_token"]
        rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": original})
        assert rotated.status_code == 200
        session_factory = client.app.state.session_factory

        async def age_source_session():
            async with session_factory() as db:
                row = await db.scalar(select(DeviceSession).where(DeviceSession.id == UUID(login["session_id"])))
                assert row is not None
                row.used_at = datetime.now(UTC) - timedelta(seconds=15)
                await db.commit()

        import asyncio

        asyncio.run(age_source_session())
        reuse = client.post("/api/v1/auth/refresh", json={"refresh_token": original})
        assert reuse.status_code == 401
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 401  # the old access JWT references the revoked source session
        assert client.get("/api/v1/me", headers={"Authorization": f"Bearer {rotated.json()['access_token']}"}).status_code == 401

    with _client(tmp_path / "kick") as client:
        login, headers = _login(client)
        rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": login["refresh_token"]}).json()
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 200
        assert [row["id"] for row in sessions.json()] == [rotated["session_id"]]
        kicked = client.delete(f"/api/v1/auth/sessions/{login['session_id']}", headers=headers)
        assert kicked.status_code == 204
        assert client.get("/api/v1/me", headers=headers).status_code == 401
        assert client.post("/api/v1/auth/refresh", json={"refresh_token": rotated["refresh_token"]}).status_code == 401


@pytest.mark.parametrize(("schedule", "next_schedule"), [
    (
        {"start_at": "2026-12-01T21:15:00", "end_at": "2026-12-01T22:05:00", "due_at": "2026-12-01T22:05:00"},
        {"start_at": "2026-12-02T21:15:00+00:00", "end_at": "2026-12-02T22:05:00+00:00", "due_at": "2026-12-02T22:05:00+00:00"},
    ),
    (
        {"start_at": "2026-12-01T23:45:00", "end_at": "2026-12-02T00:35:00", "due_at": "2026-12-02T00:50:00"},
        {"start_at": "2026-12-02T23:45:00+00:00", "end_at": "2026-12-03T00:35:00+00:00", "due_at": "2026-12-03T00:50:00+00:00"},
    ),
    (
        {"start_at": "2026-12-01T21:15:00", "due_at": None},
        {"start_at": "2026-12-02T21:15:00+00:00", "due_at": None},
    ),
    (
        {"start_at": None, "due_at": "2026-12-01T22:05:00"},
        {"start_at": None, "due_at": "2026-12-02T22:05:00+00:00"},
    ),
    (
        {"start_at": "2026-12-01T00:00:00", "due_at": "2026-12-03T00:00:00", "is_all_day": True},
        {"start_at": "2026-12-02T00:00:00+00:00", "due_at": "2026-12-04T00:00:00+00:00", "is_all_day": True},
    ),
], ids=["timed-range", "overnight-range", "start-only", "due-only", "all-day-range"])
def test_sync_completion_advances_recurring_task_once(tmp_path, schedule, next_schedule):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        task_id = str(uuid4())
        reminders = [0, 5, 9_999_001, 9_999_002]
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": task_id,
            "op": "upsert", "payload": {
                "title": "Repeat", **schedule, "reminder_offsets_json": reminders, "is_pinned": True,
                "rrule_json": {"freq": "daily", "count": 2, "until": "2026-12-02"}, "timezone": "UTC",
            },
        }
        created = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [task]}).json()["results"][0]
        completion = {
            **task, "client_mutation_id": str(uuid4()), "base_version": created["version"],
            "payload": {"status": "completed"},
        }
        for _ in range(2):
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [completion]})
            assert response.json()["results"][0]["status"] == "applied"

        response = client.get(f"/api/v1/sync/pull?since_seq={created['seq']}", headers=headers)
        changes = response.json()["changes"]
        assert len(changes) == 2
        assert changes[0]["payload"]["status"] == "completed"
        successor = changes[1]["payload"]
        assert successor["status"] == "todo"
        assert successor["is_pinned"] is True
        assert {key: successor[key] for key in next_schedule} == next_schedule
        assert successor["reminder_offsets_json"] == reminders
        assert successor["rrule_json"]["count"] == 1


@pytest.mark.parametrize("client_handles_recurrence", [False, True])
def test_offline_recurring_tasks_sync_without_duplicate_tasks_or_subtasks(tmp_path, client_handles_recurrence):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        task_id, subtask_id = uuid4(), uuid4()
        # Wall clock 01:30 transitions from EDT in October to EST in December.
        next_id = uuid5(task_id, "2026-12-01T01:30:45.123000-05:00")
        next_subtask_id = uuid5(next_id, str(subtask_id))
        yearly_rule = {"freq": "yearly", "bymonth": [12], "bymonthday": 1}

        def mutation(entity_type, entity_id, payload, base_version=0):
            return {
                "client_mutation_id": str(uuid4()), "entity_type": entity_type, "entity_id": str(entity_id),
                "op": "upsert", "payload": payload, "base_version": base_version,
            }

        def push(mutations):
            response = client.post("/api/v1/sync/push", json={"mutations": mutations}, headers=headers)
            assert response.status_code == 200, response.text
            results = response.json()["results"]
            assert all(result["status"] == "applied" for result in results), results
            return results

        original, _ = push([
            mutation("task", task_id, {
                "title": "Review", "start_at": "2026-10-01T05:30:45.123Z", "timezone": "America/New_York",
                "rrule_json": yearly_rule, "is_pinned": True,
            }),
            mutation("subtask", subtask_id, {"title": "Read notes", "task_id": str(task_id), "is_completed": True}),
        ])
        completion_payload = {"status": "completed", "completed_at": "2026-10-01T09:00:00Z"}
        if client_handles_recurrence:
            completion_payload["recurrence_handled"] = True
        completion = mutation("task", task_id, completion_payload, original["version"])
        offline_occurrence = [
            mutation("task", next_id, {
                "title": "Review locally edited", "start_at": "2026-12-01T06:30:45.123Z",
                "timezone": "America/New_York", "rrule_json": yearly_rule, "is_pinned": False,
            }),
            mutation("subtask", next_subtask_id, {"title": "Read notes", "task_id": str(next_id)}),
        ]
        if client_handles_recurrence:
            push([completion])
            assert client.get("/api/v1/tasks?status=todo", headers=headers).json() == []
            push(offline_occurrence)
        else:
            push([completion, *offline_occurrence])
        push([completion, *offline_occurrence])  # Idempotent retry of the full batch.

        (successor,) = client.get("/api/v1/tasks?status=todo", headers=headers).json()
        assert successor["id"] == str(next_id)
        assert successor["title"] == "Review locally edited"
        assert successor["is_pinned"] is False
        assert successor["rrule_json"] == yearly_rule
        assert datetime.fromisoformat(successor["start_at"]).replace(tzinfo=UTC) == datetime(
            2026, 12, 1, 6, 30, 45, 123000, tzinfo=UTC,
        )
        task = client.get(f"/api/v1/tasks/{next_id}", headers=headers).json()
        (child,) = task["subtasks"]
        assert child["id"] == str(next_subtask_id)
        assert child["is_completed"] is False


def test_task_pin_is_compatible_with_older_api_and_sync_updates(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        path = "/api/v1/tasks"
        created = client.post(path, headers=headers, json={"title": "Legacy creation"})
        assert created.status_code == 201
        task = created.json()
        assert task["is_pinned"] is False

        path = f"{path}/{task['id']}"
        pinned = client.patch(path, headers=headers, json={"is_pinned": True})
        assert pinned.status_code == 200
        assert pinned.json()["is_pinned"] is True
        updated = client.patch(path, headers=headers, json={"title": "Legacy API update"})
        assert updated.status_code == 200
        assert updated.json()["is_pinned"] is True

        mutation = {
            "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": task["id"],
            "op": "upsert", "base_version": updated.json()["version"], "payload": {"title": "Legacy sync update"},
        }
        response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [mutation]})
        assert response.status_code == 200
        (result,) = response.json()["results"]
        assert result["status"] == "applied"
        assert result["entity"]["is_pinned"] is True

        unpin = {
            **mutation, "client_mutation_id": str(uuid4()), "base_version": result["version"],
            "payload": {"is_pinned": False},
        }
        response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [unpin]})
        assert response.status_code == 200
        (result,) = response.json()["results"]
        assert result["status"] == "applied"
        assert result["entity"]["is_pinned"] is False
        changes = client.get("/api/v1/sync/pull", headers=headers, params={"since_seq": 0}).json()["changes"]
        assert [change["payload"]["is_pinned"] for change in changes if change["entity_type"] == "task"] == [
            False, True, True, True, False,
        ]


@pytest.mark.parametrize("legacy_successor", [False, True])
def test_undated_recurring_task_deduplicates_distinct_completion_times(tmp_path, legacy_successor):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        path = "/api/v1/tasks"
        rule = {"freq": "daily"}
        original = client.post(path, headers=headers, json={"title": "Undated", "rrule_json": rule}).json()
        task_id = UUID(original["id"])
        dated_id = uuid5(task_id, "2026-10-02T09:00:00+00:00")
        stable_id = uuid5(task_id, "dailyos:undated-recurrence")
        expected_id = dated_id if legacy_successor else stable_id

        def mutation(entity_id, payload, base_version=None):
            return {
                "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": str(entity_id),
                "op": "upsert", "payload": payload, "base_version": base_version,
            }

        def push(mutations):
            response = client.post("/api/v1/sync/push", json={"mutations": mutations}, headers=headers)
            assert response.status_code == 200, response.text
            return [result["status"] for result in response.json()["results"]]

        if legacy_successor:
            assert push([mutation(dated_id, {
                "title": "Old successor", "due_at": "2026-10-02T09:00:00Z", "rrule_json": rule,
            })]) == ["applied"]
        assert push([mutation(task_id, {
            "status": "completed", "completed_at": "2026-10-01T09:00:00Z",
        }, original["version"])]) == ["applied"]
        if not legacy_successor:
            assert push([
                mutation(stable_id, {"title": "Undated", "due_at": "2026-10-02T10:00:00Z", "rrule_json": rule}),
                mutation(task_id, {
                    "status": "completed", "completed_at": "2026-10-01T10:00:00Z", "recurrence_handled": True,
                }, original["version"]),
            ]) == ["conflict", "conflict"]
        (successor,) = client.get(f"{path}?status=todo", headers=headers).json()
        assert successor["id"] == str(expected_id)
        assert datetime.fromisoformat(successor["due_at"]).replace(tzinfo=UTC) == datetime(2026, 10, 2, 9, tzinfo=UTC)


def test_sync_completion_keeps_existing_due_based_recurrence_successor(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)

        def upsert(task_id, payload, base_version=None):
            mutation = {
                "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": str(task_id),
                "op": "upsert", "payload": payload, "base_version": base_version,
            }
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [mutation]})
            result = response.json()["results"][0]
            assert result["status"] == "applied", result
            return result

        task_id = uuid4()
        task = upsert(task_id, {
            "title": "Reopened task", "start_at": "2026-12-01T21:15:00", "due_at": "2026-12-01T22:05:00",
            "rrule_json": {"freq": "daily"}, "timezone": "UTC",
        })
        legacy_id = uuid5(task_id, "2026-12-02T22:05:00+00:00")
        legacy = upsert(legacy_id, {
            "title": "Existing successor", "start_at": "2026-12-02T21:15:00", "due_at": "2026-12-02T22:05:00",
            "rrule_json": {"freq": "daily"}, "timezone": "UTC",
        })

        upsert(task_id, {"status": "completed"}, task["version"])
        response = client.get(f"/api/v1/sync/pull?since_seq={legacy['seq']}", headers=headers)
        (change,) = response.json()["changes"]
        assert change["payload"]["id"] == str(task_id)
        assert change["payload"]["status"] == "completed"


def test_sync_completion_advances_and_finishes_ebbinghaus_series(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)

        def push(task_id, payload, base_version=None):
            mutation = {
                "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": task_id,
                "op": "upsert", "payload": payload, "base_version": base_version,
            }
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [mutation]})
            assert response.status_code == 200, response.text
            result = response.json()["results"][0]
            assert result["status"] == "applied"
            return result["entity"]

        due = datetime(2026, 1, 1, 9)
        task = push(str(uuid4()), {
            "title": "Review", "due_at": due.isoformat(), "timezone": "UTC",
            "rrule_json": {"freq": "ebbinghaus"},
        })
        for step, days in enumerate((1, 2, 4, 7, 15, 30), start=1):
            completed = push(task["id"], {"status": "completed"}, task["version"])
            assert completed["rrule_json"] == task["rrule_json"]

            response = client.get("/api/v1/tasks?status=todo", headers=headers)
            assert response.status_code == 200, response.text
            (task,) = response.json()
            due += timedelta(days=days)
            assert datetime.fromisoformat(task["due_at"]).replace(tzinfo=None) == due
            assert task["rrule_json"] == {"freq": "ebbinghaus", "ebbinghaus_step": step}

        push(task["id"], {"status": "completed"}, task["version"])
        response = client.get("/api/v1/tasks?status=todo", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json() == []


def test_concurrent_rest_and_sync_focus_and_habit_uniqueness(tmp_path):
    with _client(tmp_path) as client, ThreadPoolExecutor(max_workers=2) as pool:
        _, headers = _login(client)

        def push(*mutations):
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": mutations})
            assert response.status_code == 200, response.text
            return response.json()["results"]

        focus_mutation = {
            "client_mutation_id": str(uuid4()), "entity_type": "focus_session",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"mode": "stopwatch", "started_at": "2026-12-01T08:00:00+00:00"},
        }
        focus_barrier = Barrier(2)

        def start_rest():
            focus_barrier.wait(timeout=5)
            return client.post("/api/v1/focus/start", headers=headers, json={"mode": "stopwatch"})

        pending_start = pool.submit(start_rest)
        focus_barrier.wait(timeout=5)
        synced = push(focus_mutation)[0]
        opened = pending_start.result(timeout=10)
        assert (opened.status_code, synced["status"]) in {(201, "conflict"), (409, "applied")}
        if synced["status"] == "conflict":
            assert synced["reason"] == "focus_already_active"
            assert push(focus_mutation)[0] == synced
        snapshot = client.get("/api/v1/sync/snapshot", headers=headers).json()
        assert len(snapshot["entities"]["focus_session"]) == 1

        habit = client.post("/api/v1/habits", headers=headers, json={"name": "Read"}).json()
        route = f"/api/v1/habits/{habit['id']}/checkins"
        checkin_barrier = Barrier(2)

        def check_in():
            checkin_barrier.wait(timeout=5)
            return client.post(route, headers=headers, json={"date": "2026-12-01", "timezone": "UTC"})

        pending_checkin = pool.submit(check_in)
        current = check_in()
        other = pending_checkin.result(timeout=10)
        assert current.status_code == other.status_code == 201
        assert current.json()["id"] == other.json()["id"]
        assert sorted((current.json()["count"], other.json()["count"])) == [1, 2]
        duplicate = {
            "client_mutation_id": str(uuid4()), "entity_type": "habit_checkin",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"habit_id": habit["id"], "checkin_date": "2026-12-01", "timezone": "UTC"},
        }
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"title": "Still applied"},
        }
        rejected, applied = push(duplicate, task)
        assert rejected["status"] == "conflict"
        assert rejected["reason"] == "habit_already_checked_in"
        assert applied["status"] == "applied"
        assert push(duplicate)[0] == rejected


def test_habit_checkin_isolates_cross_tenant_deterministic_id_collision(tmp_path):
    with _client(tmp_path, allow_signup=True) as client:
        _, headers_a = _login(client)
        signup_b = client.post(
            "/api/v1/auth/signup",
            json={"username": "victim", "password": "test-password"},
        )
        assert signup_b.status_code == 201, signup_b.text
        user_b_id = signup_b.json()["id"]
        _, headers_b = _login(client, identifier="victim")

        habit_a = client.post("/api/v1/habits", headers=headers_a, json={"name": "Attacker Habit"}).json()
        habit_b = client.post("/api/v1/habits", headers=headers_b, json={"name": "Victim Habit"}).json()
        habit_b_id = UUID(habit_b["id"])
        target_date = date(2026, 12, 15)
        colliding_id = str(habit_checkin_id(habit_b_id, target_date))

        # User A pre-seeds the deterministic ID belonging to User B's habit and date.
        preseed = client.post(
            "/api/v1/sync/push",
            headers=headers_a,
            json={
                "mutations": [
                    {
                        "client_mutation_id": str(uuid4()),
                        "entity_type": "habit_checkin",
                        "entity_id": colliding_id,
                        "op": "upsert",
                        "base_version": 0,
                        "payload": {
                            "habit_id": habit_a["id"],
                            "checkin_date": target_date.isoformat(),
                            "timezone": "UTC",
                            "count": 1,
                            "note": "attacker-note",
                        },
                    }
                ]
            },
        )
        assert preseed.status_code == 200, preseed.text
        assert preseed.json()["results"][0]["status"] == "applied"

        # User B checks in via REST; must succeed with own tenant and fallback UUID.
        canary_note = "canary-private-checkin-note-2026"
        checkin_resp = client.post(
            f"/api/v1/habits/{habit_b_id}/checkins",
            headers=headers_b,
            json={"date": target_date.isoformat(), "count": 3, "note": canary_note, "timezone": "UTC"},
        )
        assert checkin_resp.status_code == 201, checkin_resp.text
        body = checkin_resp.json()
        assert body["user_id"] == user_b_id
        assert body["habit_id"] == str(habit_b_id)
        assert body["id"] != colliding_id
        assert body["count"] == 3
        assert body["note"] == canary_note

        # User A's sync snapshot must never contain User B's canary note.
        snapshot_a = client.get("/api/v1/sync/snapshot", headers=headers_a).json()["entities"]
        assert canary_note not in str(snapshot_a)
        assert [(row["id"], row["habit_id"], row["note"]) for row in snapshot_a["habit_checkin"]] == [
            (colliding_id, habit_a["id"], "attacker-note"),
        ]

        # Uncontested single-user soft-delete + re-checkin still reuses deterministic ID.
        uncontested_date = date(2026, 12, 16)
        expected_id = str(habit_checkin_id(habit_b_id, uncontested_date))
        first = client.post(
            f"/api/v1/habits/{habit_b_id}/checkins",
            headers=headers_b,
            json={"date": uncontested_date.isoformat(), "count": 1, "timezone": "UTC"},
        )
        assert first.status_code == 201
        assert first.json()["id"] == expected_id
        delete_resp = client.post(
            "/api/v1/sync/push",
            headers=headers_b,
            json={
                "mutations": [
                    {
                        "client_mutation_id": str(uuid4()),
                        "entity_type": "habit_checkin",
                        "entity_id": expected_id,
                        "op": "delete",
                        "base_version": first.json()["version"],
                        "payload": {},
                    }
                ]
            },
        )
        assert delete_resp.status_code == 200
        assert delete_resp.json()["results"][0]["status"] == "applied"
        restored = client.post(
            f"/api/v1/habits/{habit_b_id}/checkins",
            headers=headers_b,
            json={"date": uncontested_date.isoformat(), "count": 2, "note": "restored", "timezone": "UTC"},
        )
        assert restored.status_code == 201
        assert restored.json()["id"] == expected_id
        assert restored.json()["count"] == 2
        assert restored.json()["note"] == "restored"


def test_sync_push_rejects_cross_tenant_entity_id_collision(tmp_path):
    with _client(tmp_path, allow_signup=True) as client:
        _, headers_a = _login(client)
        signup_b = client.post(
            "/api/v1/auth/signup",
            json={"username": "tenantb", "password": "test-password"},
        )
        assert signup_b.status_code == 201, signup_b.text
        _, headers_b = _login(client, identifier="tenantb")

        habit_a = client.post("/api/v1/habits", headers=headers_a, json={"name": "Habit A"}).json()
        habit_b = client.post("/api/v1/habits", headers=headers_b, json={"name": "Habit B"}).json()
        checkin_b = client.post(
            f"/api/v1/habits/{habit_b['id']}/checkins",
            headers=headers_b,
            json={"date": "2026-12-18", "count": 2, "note": "tenant-b-secret", "timezone": "UTC"},
        ).json()
        client.post("/api/v1/tasks", headers=headers_b, json={"title": "Tenant B Task"}).json()

        colliding_checkin = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "habit_checkin",
            "entity_id": checkin_b["id"],
            "op": "upsert",
            "base_version": 0,
            "payload": {
                "habit_id": habit_a["id"],
                "checkin_date": "2026-12-18",
                "timezone": "UTC",
                "count": 9,
                "note": "squatted",
            },
        }
        valid_task = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "task",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "base_version": 0,
            "payload": {"title": "Tenant A Valid Task"},
        }
        push_resp = client.post(
            "/api/v1/sync/push",
            headers=headers_a,
            json={"mutations": [colliding_checkin, valid_task]},
        )
        assert push_resp.status_code == 200, push_resp.text
        results = push_resp.json()["results"]
        assert [result["status"] for result in results] == ["rejected", "applied"]

        # Retrying rejected mutations returns the same recorded rejection idempotently.
        retry = client.post(
            "/api/v1/sync/push",
            headers=headers_a,
            json={"mutations": [colliding_checkin]},
        )
        assert retry.status_code == 200
        assert retry.json()["results"] == results[:1]

        # Tenant B's entities remain completely unmodified.
        snapshot_b = client.get("/api/v1/sync/snapshot", headers=headers_b).json()["entities"]
        assert [row["note"] for row in snapshot_b["habit_checkin"]] == ["tenant-b-secret"]
        assert [row["title"] for row in snapshot_b["task"]] == ["Tenant B Task"]


def test_acquire_user_sync_lock_caches_postgresql_lock_per_transaction():
    import asyncio
    from types import SimpleNamespace
    from app.services.sync_engine import acquire_user_sync_lock

    executed: list[tuple[str, dict]] = []
    state = {"tx": None}

    class FakeSession:
        def __init__(self) -> None:
            self.info: dict = {}
            self.sync_session = SimpleNamespace(get_transaction=lambda: state["tx"])

        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def in_transaction(self) -> bool:
            return state["tx"] is not None

        async def execute(self, statement, params=None):
            if state["tx"] is None:
                state["tx"] = object()
            executed.append((str(statement), dict(params or {})))

    async def run():
        session = FakeSession()
        user_a, user_b = uuid4(), uuid4()

        # Multiple calls for the same user in one transaction execute pg_advisory_xact_lock once.
        await acquire_user_sync_lock(session, user_a)
        await acquire_user_sync_lock(session, user_a)
        await acquire_user_sync_lock(session, user_a)
        assert len(executed) == 1
        assert "pg_advisory_xact_lock" in executed[0][0]
        assert executed[0][1] == {"user_id": str(user_a)}

        # A different user_id in the same transaction acquires its own lock once.
        await acquire_user_sync_lock(session, user_b)
        await acquire_user_sync_lock(session, user_b)
        assert len(executed) == 2
        assert executed[1][1] == {"user_id": str(user_b)}

        # A new transaction re-acquires the lock for user_a.
        state["tx"] = object()
        await acquire_user_sync_lock(session, user_a)
        await acquire_user_sync_lock(session, user_a)
        assert len(executed) == 3
        assert executed[2][1] == {"user_id": str(user_a)}

    asyncio.run(run())


def test_sync_push_batch_query_count_is_bounded(tmp_path):
    from sqlalchemy import event

    def count_sync_queries(statements: list[str]) -> list[str]:
        return [
            stmt for stmt in statements
            if not stmt.lstrip().startswith((
                "SELECT users.",
                "SELECT device_sessions.",
                "UPDATE device_sessions",
            ))
        ]

    with _client(tmp_path) as client:
        _, headers = _login(client)
        tag = client.post("/api/v1/tags", json={"name": "BatchTag"}, headers=headers).json()

        queries: list[str] = []
        sync_engine = client.app.state.session_factory.kw["bind"].sync_engine

        @event.listens_for(sync_engine, "before_cursor_execute")
        def record_query(_conn, _cursor, statement, _parameters, _context, _executemany):
            queries.append(statement)

        # 1. 100 plain task upserts: <= 10 sync SQL queries.
        plain_mutations = [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"title": f"Plain task {i}"},
            }
            for i in range(100)
        ]
        queries.clear()
        plain_resp = client.post("/api/v1/sync/push", json={"mutations": plain_mutations}, headers=headers)
        assert plain_resp.status_code == 200, plain_resp.text
        plain_sync_queries = count_sync_queries(queries)
        assert len(plain_sync_queries) <= 10, f"Expected <= 10 sync queries, got {len(plain_sync_queries)}"
        plain_results = plain_resp.json()["results"]
        assert len(plain_results) == 100
        assert all(result["status"] == "applied" for result in plain_results)
        seqs = [result["seq"] for result in plain_results]
        assert seqs == sorted(seqs) and len(set(seqs)) == 100

        # 2. 100 idempotent replays: <= 5 sync SQL queries and exact result equality.
        queries.clear()
        replay_resp = client.post("/api/v1/sync/push", json={"mutations": plain_mutations}, headers=headers)
        assert replay_resp.status_code == 200, replay_resp.text
        replay_sync_queries = count_sync_queries(queries)
        assert len(replay_sync_queries) <= 5, f"Expected <= 5 sync queries, got {len(replay_sync_queries)}"
        assert replay_resp.json()["results"] == plain_results

        # 3. 100 tagged task upserts: <= 12 sync SQL queries.
        tagged_mutations = [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"title": f"Tagged task {i}", "tag_ids_json": [tag["id"]]},
            }
            for i in range(100)
        ]
        queries.clear()
        tagged_resp = client.post("/api/v1/sync/push", json={"mutations": tagged_mutations}, headers=headers)
        assert tagged_resp.status_code == 200, tagged_resp.text
        tagged_sync_queries = count_sync_queries(queries)
        assert len(tagged_sync_queries) <= 12, f"Expected <= 12 sync queries, got {len(tagged_sync_queries)}"
        tagged_results = tagged_resp.json()["results"]
        assert all(
            result["status"] == "applied" and result["entity"]["tag_ids_json"] == [tag["id"]]
            for result in tagged_results
        )

        # 4. Same-batch tag create -> task uses tag -> tag delete -> task drops deleted tag.
        ephemeral_tag_id = str(uuid4())
        mixed_mutations = [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "tag",
                "entity_id": ephemeral_tag_id,
                "op": "upsert",
                "base_version": 0,
                "payload": {"name": "Ephemeral"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"title": "Uses new tag", "tag_ids_json": [ephemeral_tag_id]},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "tag",
                "entity_id": ephemeral_tag_id,
                "op": "delete",
                "base_version": 1,
                "payload": {},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"title": "Uses deleted tag", "tag_ids_json": [ephemeral_tag_id]},
            },
        ]
        mixed_resp = client.post("/api/v1/sync/push", json={"mutations": mixed_mutations}, headers=headers)
        assert mixed_resp.status_code == 200, mixed_resp.text
        mixed_results = mixed_resp.json()["results"]
        assert [result["status"] for result in mixed_results] == ["applied", "applied", "applied", "applied"]
        assert mixed_results[1]["entity"]["tag_ids_json"] == [ephemeral_tag_id]
        assert mixed_results[3]["entity"]["tag_ids_json"] == []


def test_sync_compaction_floor_configurable_and_persisted_with_pruning(tmp_path):
    import asyncio

    # 1. Configurable sync_compaction_floor via Settings enforces 410 resync_required.
    with _client(tmp_path / "configured", sync_compaction_floor=5) as client:
        _, headers = _login(client)
        stale = client.get("/api/v1/sync/pull?since_seq=4", headers=headers)
        assert stale.status_code == 410
        assert stale.json() == {"detail": "resync_required", "compaction_floor": 5}
        current = client.get("/api/v1/sync/pull?since_seq=5", headers=headers)
        assert current.status_code == 200
        assert all(change["seq"] > 5 for change in current.json()["changes"])

    # 2. Persisted compaction floor prunes seq <= floor, keeps seq > floor, and survives restart.
    db_dir = tmp_path / "persisted"
    with _client(db_dir) as client:
        _, headers = _login(client)
        seqs: list[int] = []
        for idx in range(4):
            resp = client.post(
                "/api/v1/sync/push",
                json={
                    "mutations": [
                        {
                            "client_mutation_id": str(uuid4()),
                            "entity_type": "task",
                            "entity_id": str(uuid4()),
                            "op": "upsert",
                            "base_version": 0,
                            "payload": {"title": f"Task {idx}"},
                        }
                    ]
                },
                headers=headers,
            )
            assert resp.status_code == 200, resp.text
            seqs.append(resp.json()["results"][0]["seq"])

        floor = seqs[1]

        async def run_compaction():
            async with client.app.state.session_factory.begin() as session:
                return await compact_sync_changelog(session, floor)

        persisted_floor, deleted_count = asyncio.run(run_compaction())
        assert persisted_floor == floor
        assert deleted_count >= 2

        async def remaining_seqs():
            async with client.app.state.session_factory() as session:
                return list((await session.scalars(select(SyncChangelog.seq).order_by(SyncChangelog.seq))).all())

        kept = asyncio.run(remaining_seqs())
        assert all(seq > floor for seq in kept)
        assert seqs[2] in kept and seqs[3] in kept

        # Stale cursor below floor receives 410 resync_required.
        stale = client.get(f"/api/v1/sync/pull?since_seq={floor - 1}", headers=headers)
        assert stale.status_code == 410
        assert stale.json() == {"detail": "resync_required", "compaction_floor": floor}

        # Cursor at the floor pulls only rows strictly newer than floor.
        ok = client.get(f"/api/v1/sync/pull?since_seq={floor}", headers=headers)
        assert ok.status_code == 200
        assert [c["seq"] for c in ok.json()["changes"]] == [seqs[2], seqs[3]]

    # Restart a fresh app with default sync_compaction_floor=0 against the same DB:
    # the persisted floor must still be enforced.
    restarted_settings = Settings(
        database_url=f"sqlite+aiosqlite:///{(db_dir / 'dailyos-sync.sqlite3').as_posix()}",
        jwt_secret="test-secret-long-enough",
        files_root=db_dir / "files",
    )
    with TestClient(create_app(restarted_settings)) as restarted:
        _, headers = _login(restarted)
        stale_after_restart = restarted.get(f"/api/v1/sync/pull?since_seq={floor - 1}", headers=headers)
        assert stale_after_restart.status_code == 410
        assert stale_after_restart.json() == {"detail": "resync_required", "compaction_floor": floor}
        fresh_after_restart = restarted.get(f"/api/v1/sync/pull?since_seq={floor}", headers=headers)
        assert fresh_after_restart.status_code == 200
        assert [c["seq"] for c in fresh_after_restart.json()["changes"]] == [seqs[2], seqs[3]]

        async def prune_remaining():
            async with restarted.app.state.session_factory.begin() as session:
                await compact_sync_changelog(session, seqs[-1])
                return await compact_sync_changelog(session, floor)

        assert asyncio.run(prune_remaining()) == (seqs[-1], 0)
        snapshot = restarted.get("/api/v1/sync/snapshot", headers=headers)
        assert snapshot.status_code == 200, snapshot.text
        assert snapshot.json()["latest_seq"] == seqs[-1]
        assert len(snapshot.json()["entities"]["task"]) == 4
        empty_delta = restarted.get(
            f"/api/v1/sync/pull?since_seq={snapshot.json()['latest_seq']}", headers=headers
        )
        assert empty_delta.status_code == 200, empty_delta.text
        assert empty_delta.json()["changes"] == []
