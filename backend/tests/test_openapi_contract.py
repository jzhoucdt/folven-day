from __future__ import annotations

import asyncio
import warnings
from uuid import uuid4

from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.api.v1 import auth, preferences
from app.core.config import Settings
from app.db.models import Base
from app.db.session import create_db_engine
from app.main import create_app


TYPED_V1_MODULES = {
    "app.api.v1.auth",
    "app.api.v1.focus",
    "app.api.v1.habits",
    "app.api.v1.preferences",
    "app.api.v1.projects",
    "app.api.v1.sync",
    "app.api.v1.tasks",
}


def _contract_client(tmp_path) -> TestClient:
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "openapi_contract.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="openapi-contract-test-secret-key-32b",
        files_root=tmp_path / "files",
        allow_signup=True,
    )
    engine = create_db_engine(settings.database_url)

    async def prepare() -> None:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        await engine.dispose()

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def _iter_api_routes(routes, prefix: str = ""):
    for route in routes:
        if isinstance(route, APIRoute):
            yield prefix + route.path, route
        nested = getattr(route, "routes", None)
        if nested is not None:
            yield from _iter_api_routes(nested, prefix)
        original_router = getattr(route, "original_router", None)
        if original_router is not None:
            include_prefix = getattr(getattr(route, "include_context", None), "prefix", "") or ""
            yield from _iter_api_routes(original_router.routes, prefix + include_prefix)


def test_openapi_schema_generates_without_warnings_and_typed_core_routes(tmp_path) -> None:
    app = _contract_client(tmp_path).app

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        schema = app.openapi()

    assert caught == [], f"Unexpected OpenAPI generation warnings: {[str(w.message) for w in caught]}"
    assert "paths" in schema
    assert "components" in schema and "schemas" in schema["components"]

    checked_routes = 0
    for full_path, route in _iter_api_routes(app.routes):
        if not route.include_in_schema:
            continue
        if route.endpoint.__module__ not in TYPED_V1_MODULES:
            continue
        if route.status_code == 204:
            continue

        checked_routes += 1
        assert route.response_model is not None, (
            f"Route {route.methods} {full_path} ({route.endpoint.__module__}.{route.endpoint.__name__}) "
            "must declare response_model"
        )

        path_item = schema["paths"][full_path]
        for method in route.methods:
            op = path_item[method.lower()]
            success_status = str(route.status_code or 200)
            assert success_status in op["responses"], f"Missing {success_status} response for {method} {full_path}"
            json_schema = op["responses"][success_status]["content"]["application/json"]["schema"]
            assert json_schema != {}, f"Empty OpenAPI response schema for {method} {full_path}"

    assert checked_routes >= 40


def test_typed_response_models_preserve_v02_and_v1_wire_keys(tmp_path) -> None:
    with _contract_client(tmp_path) as client:
        # Auth config & signup/login
        config = client.get("/api/v1/auth/config")
        assert config.status_code == 200
        assert {
            "auth_mode",
            "allow_signup",
            "signup_mode",
            "needs_setup",
            "version",
            "server_version",
            "api_version",
            "provider",
            "enabled",
            "announcements",
        } <= config.json().keys()
        assert config.json()["local_login_enabled"] is True

        signup = client.post(
            "/api/v1/auth/signup",
            json={"username": "contract_user", "password": "contract-password-123"},
        )
        assert signup.status_code == 201, signup.text
        assert {"id", "username", "is_admin", "is_active", "has_password"} <= signup.json().keys()

        login = client.post(
            "/api/v1/auth/login",
            json={"identifier": "contract_user", "password": "contract-password-123"},
        )
        assert login.status_code == 200, login.text
        login_payload = login.json()
        assert {"access_token", "refresh_token", "token_type", "expires_in", "session_id", "user"} <= login_payload.keys()
        headers = {"Authorization": f"Bearer {login_payload['access_token']}"}

        # Profile & preferences
        me = client.get("/api/v1/me", headers=headers)
        assert me.status_code == 200
        me_payload = me.json()
        assert {"id", "username", "is_admin", "is_active", "version", "created_at", "updated_at", "deleted_at"} <= me_payload.keys()
        assert "avatar_url" not in me_payload

        prefs = client.patch("/api/v1/preferences", json={"language": "en-US"}, headers=headers)
        assert prefs.status_code == 200
        assert {"prefs_json", "version"} <= prefs.json().keys()

        # Projects & smart filters
        project = client.post("/api/v1/projects", json={"name": "Contract Project"}, headers=headers)
        assert project.status_code == 201
        project_payload = project.json()
        assert {"id", "user_id", "name", "sort_order", "is_folder", "version", "deleted_at"} <= project_payload.keys()

        smart_filter = client.post(
            "/api/v1/smart-filters",
            json={"name": "Today", "query_json": {"status": "todo"}},
            headers=headers,
        )
        assert smart_filter.status_code == 201
        assert {"id", "name", "query_json", "sort_order", "version"} <= smart_filter.json().keys()

        # Tasks, subtasks, comments, week view
        task = client.post(
            "/api/v1/tasks",
            json={"title": "Contract Task", "project_id": project_payload["id"], "is_pinned": True},
            headers=headers,
        )
        assert task.status_code == 201
        task_payload = task.json()
        assert {
            "id", "user_id", "project_id", "title", "status", "priority",
            "is_all_day", "tag_ids_json", "reminder_offsets_json", "version", "deleted_at",
        } <= task_payload.keys()
        assert task_payload["is_pinned"] is True

        subtask = client.post(
            f"/api/v1/tasks/{task_payload['id']}/subtasks",
            json={"title": "Subtask 1"},
            headers=headers,
        )
        assert subtask.status_code == 201
        assert {"id", "task_id", "title", "is_completed", "version"} <= subtask.json().keys()

        comment = client.post(
            f"/api/v1/tasks/{task_payload['id']}/comments",
            json={"content": "Note"},
            headers=headers,
        )
        assert comment.status_code == 201
        assert {"id", "task_id", "content", "kind", "version"} <= comment.json().keys()

        detail = client.get(f"/api/v1/tasks/{task_payload['id']}", headers=headers)
        assert detail.status_code == 200
        assert {"id", "title", "subtasks", "comments"} <= detail.json().keys()
        assert detail.json()["is_pinned"] is True

        week = client.get("/api/v1/calendar/week", params={"start": "2026-04-06"}, headers=headers)
        assert week.status_code == 200
        assert {"start", "end", "color_mode", "tasks", "timeblocks", "days"} <= week.json().keys()
        assert next(row for row in week.json()["tasks"] if row["id"] == task_payload["id"])["is_pinned"] is True

        # Habits, checkins, stats
        habit = client.post("/api/v1/habits", json={"name": "Read"}, headers=headers)
        assert habit.status_code == 201
        habit_payload = habit.json()
        assert {"id", "name", "frequency_json", "target_count", "version"} <= habit_payload.keys()

        checkin = client.post(
            f"/api/v1/habits/{habit_payload['id']}/checkins",
            json={"date": "2026-04-06", "count": 1},
            headers=headers,
        )
        assert checkin.status_code == 201
        assert {"id", "habit_id", "checkin_date", "timezone", "count", "version"} <= checkin.json().keys()

        habit_stats = client.get(f"/api/v1/habits/{habit_payload['id']}/stats", headers=headers)
        assert habit_stats.status_code == 200
        assert {"total_checkins", "current_streak", "checkins"} <= habit_stats.json().keys()

        # Focus start, stop, stats
        focus = client.post("/api/v1/focus/start", json={"mode": "stopwatch"}, headers=headers)
        assert focus.status_code == 201
        focus_payload = focus.json()
        assert {"id", "mode", "status", "actual_seconds", "started_at", "version"} <= focus_payload.keys()

        stopped = client.post(f"/api/v1/focus/{focus_payload['id']}/stop", json={}, headers=headers)
        assert stopped.status_code == 200
        assert stopped.json()["status"] == "completed"

        focus_stats = client.get("/api/v1/focus/stats", headers=headers)
        assert focus_stats.status_code == 200
        assert {"sessions", "actual_seconds"} <= focus_stats.json().keys()

        # Sync push, pull, snapshot
        rejected_id = str(uuid4())
        pushed = client.post(
            "/api/v1/sync/push",
            json={
                "mutations": [
                    {
                        "client_mutation_id": str(uuid4()),
                        "entity_type": "task",
                        "entity_id": str(uuid4()),
                        "op": "upsert",
                        "payload": {"title": "Synced task"},
                    },
                    {
                        "client_mutation_id": rejected_id,
                        "entity_type": "task",
                        "entity_id": str(uuid4()),
                        "op": "upsert",
                        "payload": {},
                    },
                ]
            },
            headers=headers,
        )
        assert pushed.status_code == 200
        push_result, rejected = pushed.json()["results"]
        assert push_result.keys() == {"client_mutation_id", "status", "seq", "version", "entity"}
        assert rejected == {
            "client_mutation_id": rejected_id,
            "status": "rejected",
            "error": "Task title is required",
        }

        deleted = client.post(
            "/api/v1/sync/push",
            json={"mutations": [{
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": push_result["entity"]["id"],
                "base_version": push_result["version"],
                "op": "delete",
            }]},
            headers=headers,
        )
        assert deleted.status_code == 200, deleted.text
        tombstone, = deleted.json()["results"]
        assert tombstone.keys() == push_result.keys() | {"deleted_at"}
        assert tombstone["deleted_at"] == tombstone["entity"]["deleted_at"]

        pulled = client.get("/api/v1/sync/pull", params={"since_seq": 0}, headers=headers)
        assert pulled.status_code == 200
        assert pulled.json().keys() == {"changes", "latest_seq", "has_more"}
        changes = pulled.json()["changes"]
        assert all("deleted_at" not in change for change in changes if change["op"] == "upsert")
        assert changes[-1]["deleted_at"] == tombstone["deleted_at"]

        snapshot = client.get("/api/v1/sync/snapshot", headers=headers)
        assert snapshot.status_code == 200
        assert {"entities", "latest_seq"} <= snapshot.json().keys()


def test_response_models_keep_additive_fields(tmp_path, monkeypatch) -> None:
    captcha_config = auth.captcha_config
    profile_payload = preferences.profile_payload

    async def extended_config(request):
        config = await captcha_config(request)
        config["provider_capabilities"] = ["desktop"]
        config["oidc"]["supports_desktop"] = True
        return config

    def extended_profile(user, avatar_url=None):
        payload = profile_payload(user, avatar_url)
        payload["profile_capabilities"] = {"avatar_upload": True}
        return payload

    monkeypatch.setattr(auth, "captcha_config", extended_config)
    monkeypatch.setattr(preferences, "profile_payload", extended_profile)

    with _contract_client(tmp_path) as client:
        config = client.get("/api/v1/auth/config")
        assert config.status_code == 200
        assert config.json()["provider_capabilities"] == ["desktop"]
        assert config.json()["oidc"]["supports_desktop"] is True

        setup = client.post("/api/v1/auth/setup", json={"username": "reviewer", "password": "contract-password-123"})
        assert setup.status_code == 200, setup.text
        headers = {"Authorization": f"Bearer {setup.json()['access_token']}"}
        me = client.get("/api/v1/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["profile_capabilities"] == {"avatar_upload": True}
        assert "avatar_url" not in me.json()
        assert me.json()["avatar_file_id"] is None


def test_response_models_preserve_flexible_persisted_json(tmp_path) -> None:
    with _contract_client(tmp_path) as client:
        setup = client.post("/api/v1/auth/setup", json={"username": "reviewer", "password": "contract-password-123"})
        assert setup.status_code == 200, setup.text
        headers = {"Authorization": f"Bearer {setup.json()['access_token']}"}

        for path, data, field in (
            ("/api/v1/tasks", {"title": "Legacy task", "reminder_offsets_json": ["5", 10]}, "reminder_offsets_json"),
            ("/api/v1/habits", {"name": "Legacy habit", "frequency_json": [1, "daily"]}, "frequency_json"),
            ("/api/v1/smart-filters", {"name": "Legacy filter", "query_json": ["todo"]}, "query_json"),
        ):
            created = client.post(path, headers=headers, json=data)
            assert created.status_code == 201, created.text
            assert created.json()[field] == data[field]
            listed = client.get(path, headers=headers)
            assert listed.status_code == 200, listed.text
            assert listed.json()[0][field] == data[field]
