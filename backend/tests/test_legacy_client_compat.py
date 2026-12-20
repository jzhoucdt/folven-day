from uuid import uuid4

from fastapi.testclient import TestClient
from app.core.config import Settings
from app.db.models import Base
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account


def _legacy_client(tmp_path) -> TestClient:
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "legacy.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="legacy-client-test-secret",
        files_root=tmp_path / "files",
        allow_signup=True,
    )
    engine = create_db_engine(settings.database_url)

    async def prepare() -> None:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        await engine.dispose()

    import asyncio

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def test_legacy_health_routes_keep_fields_and_add_server_metadata(tmp_path) -> None:
    with _legacy_client(tmp_path) as client:
        health = client.get("/api/v1/health")
        healthz = client.get("/api/v1/healthz")
        legacy = client.get("/healthz")
        for response in (health, healthz, legacy):
            assert response.status_code == 200
            assert response.json()["status"] == "ok"
        assert health.json()["version"] == "0.2.8"
        assert health.json()["server_version"] == "0.2.8"
        assert health.json()["api_version"] == "v1"
        assert healthz.json()["version"] == "0.2.8"
        assert healthz.json()["server_version"] == "0.2.8"
        assert healthz.json()["api_version"] == "v1"


def test_legacy_auth_config_contains_v02_keys_and_server_metadata(tmp_path) -> None:
    with _legacy_client(tmp_path) as client:
        response = client.get("/api/v1/auth/config")
        assert response.status_code == 200
        payload = response.json()
        assert {
            "auth_mode", "allow_signup", "signup_mode", "needs_setup", "version",
            "provider", "enabled", "announcements",
        } <= payload.keys()
        assert payload["version"] == "0.2.8"
        assert payload["server_version"] == "0.2.8"
        assert payload["api_version"] == "v1"


def test_legacy_v028_registration_login_and_sync_round_trip(tmp_path) -> None:
    with _legacy_client(tmp_path) as client:
        signup = client.post(
            "/api/v1/auth/signup",
            json={"username": "legacy", "password": "legacy-password"},
        )
        assert signup.status_code == 201, signup.text
        login = client.post(
            "/api/v1/auth/login",
            json={"identifier": "legacy", "password": "legacy-password"},
        )
        assert login.status_code == 200, login.text
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

        project_id, task_id, habit_id = (str(uuid4()) for _ in range(3))
        mutations = [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "project",
                "entity_id": project_id,
                "op": "upsert",
                "payload": {"name": "Legacy project"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": task_id,
                "op": "upsert",
                "payload": {"title": "Legacy task", "project_id": project_id},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "habit",
                "entity_id": habit_id,
                "op": "upsert",
                "payload": {"name": "Legacy habit", "frequency_json": {"freq": "daily"}},
            },
        ]
        pushed = client.post("/api/v1/sync/push", json={"mutations": mutations}, headers=headers)
        assert pushed.status_code == 200, pushed.text
        results = pushed.json()["results"]
        assert [result["status"] for result in results] == ["applied", "applied", "applied"]
        assert results[0]["entity"]["name"] == "Legacy project"
        assert results[1]["entity"]["title"] == "Legacy task"
        assert results[2]["entity"]["name"] == "Legacy habit"

        pulled = client.get("/api/v1/sync/pull", params={"since_seq": 0}, headers=headers)
        assert pulled.status_code == 200, pulled.text
        payloads = [change["payload"] for change in pulled.json()["changes"]]
        assert any(item.get("name") == "Legacy project" for item in payloads)
        assert any(item.get("title") == "Legacy task" for item in payloads)
        assert any(item.get("name") == "Legacy habit" for item in payloads)
