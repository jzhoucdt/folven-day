from __future__ import annotations

import asyncio
import json

from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Base
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account

PASSWORD = "ws-heartbeat-test-password"


def _create_client(tmp_path) -> TestClient:
    database = tmp_path / "ws-heartbeat.sqlite3"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="test-ws-heartbeat-signing-key-only",
        files_root=tmp_path / "files",
        auth_mode="password",
        captcha_provider="none",
    )

    async def prepare() -> None:
        engine = create_db_engine(settings.database_url)
        try:
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            async with async_sessionmaker(engine).begin() as session:
                await create_account(
                    session,
                    username="wsuser",
                    email="wsuser@example.test",
                    password=PASSWORD,
                )
        finally:
            await engine.dispose()

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def test_websocket_replies_pong_to_plain_text_and_json_ping(tmp_path) -> None:
    with _create_client(tmp_path) as client:
        login = client.post(
            "/api/v1/auth/login",
            json={"identifier": "wsuser", "password": PASSWORD, "device_name": "pytest"},
        )
        assert login.status_code == 200, login.text
        token = login.json()["access_token"]

        with client.websocket_connect(f"/ws?token={token}") as ws:
            ws.send_text("ping")
            assert ws.receive_text() == "pong"

            ws.send_text(json.dumps({"type": "ping"}))
            assert ws.receive_text() == "pong"
