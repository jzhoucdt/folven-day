from __future__ import annotations

import asyncio
from uuid import uuid4

from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Base
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account


def _build_app(tmp_path, **settings_overrides):
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "gzip-test.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="gzip-compression-test-secret-32-bytes",
        files_root=tmp_path / "files",
        **settings_overrides,
    )
    engine = create_db_engine(settings.database_url)

    async def prepare() -> None:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            await create_account(
                session,
                username="tester",
                email="tester@example.test",
                password="test-password",
                is_admin=True,
            )
        await engine.dispose()

    asyncio.run(prepare())
    return create_app(settings)


def _login(client: TestClient) -> str:
    response = client.post(
        "/api/v1/auth/login",
        json={"identifier": "tester", "password": "test-password"},
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


def _seed_sync_tasks(client: TestClient, token: str, count: int = 12) -> None:
    mutations = [
        {
            "client_mutation_id": str(uuid4()),
            "entity_type": "task",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "payload": {
                "title": f"Low-bandwidth sync task {idx}",
                "description": (
                    "Detailed task notes repeated across sync payloads to ensure "
                    "representative JSON structure and high compressibility."
                ),
            },
        }
        for idx in range(count)
    ]
    pushed = client.post(
        "/api/v1/sync/push",
        json={"mutations": mutations},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert pushed.status_code == 200, pushed.text


def test_sync_endpoints_compress_large_json_and_reduce_wire_size(tmp_path) -> None:
    origin = "https://app.example.test"
    app = _build_app(tmp_path, cors_origins=[origin])

    with TestClient(app) as client:
        token = _login(client)
        _seed_sync_tasks(client, token, count=12)

        for path in ("/api/v1/sync/snapshot", "/api/v1/sync/pull?since_seq=0"):
            compressed = client.get(
                path,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept-Encoding": "gzip",
                    "Origin": origin,
                },
            )
            assert compressed.status_code == 200, compressed.text
            assert compressed.headers.get("content-encoding") == "gzip"
            vary_tokens = {
                token_part.strip().lower()
                for token_part in compressed.headers.get("vary", "").split(",")
                if token_part.strip()
            }
            assert "accept-encoding" in vary_tokens
            assert compressed.headers.get("access-control-allow-origin") == origin

            raw_uncompressed_bytes = len(compressed.content)
            wire_compressed_bytes = int(compressed.headers["content-length"])
            assert raw_uncompressed_bytes >= 500
            assert wire_compressed_bytes < raw_uncompressed_bytes * 0.5

            # Without gzip in Accept-Encoding, response remains uncompressed.
            plain = client.get(
                path,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept-Encoding": "identity",
                },
            )
            assert plain.status_code == 200, plain.text
            assert "content-encoding" not in plain.headers
            assert plain.json() == compressed.json()


def test_small_json_responses_remain_uncompressed(tmp_path) -> None:
    app = _build_app(tmp_path)

    with TestClient(app) as client:
        for route in ("/api/v1/health", "/api/v1/healthz", "/healthz"):
            response = client.get(route, headers={"Accept-Encoding": "gzip"})
            assert response.status_code == 200
            assert len(response.content) < 500
            assert "content-encoding" not in response.headers


def test_precompressed_binary_and_range_file_responses_skip_gzip(tmp_path) -> None:
    app = _build_app(tmp_path)

    with TestClient(app) as client:
        png = client.get("/icons/dailyos-512.png", headers={"Accept-Encoding": "gzip"})
        assert png.status_code == 200
        assert png.headers.get("content-type", "").startswith("image/png")
        assert len(png.content) >= 500
        assert "content-encoding" not in png.headers

        partial = client.get(
            "/icons/dailyos-logo.svg",
            headers={"Accept-Encoding": "gzip", "Range": "bytes=0-599"},
        )
        assert partial.status_code == 206
        assert "content-encoding" not in partial.headers
        assert partial.headers.get("content-range", "").startswith("bytes 0-599/")
        assert len(partial.content) == 600


def test_sse_stream_is_not_compressed(tmp_path) -> None:
    app = _build_app(tmp_path)

    @app.get("/_test/sse")
    async def _sse_endpoint():
        async def _events():
            for idx in range(5):
                yield f"data: event-{idx}-{'x' * 200}\n\n"

        return StreamingResponse(_events(), media_type="text/event-stream")

    with TestClient(app) as client:
        response = client.get("/_test/sse", headers={"Accept-Encoding": "gzip"})
        assert response.status_code == 200
        assert response.headers.get("content-type", "").startswith("text/event-stream")
        assert "content-encoding" not in response.headers
        assert "data: event-0-" in response.text
        assert "data: event-4-" in response.text


def test_websocket_endpoint_unaffected_by_gzip_middleware(tmp_path) -> None:
    app = _build_app(tmp_path)

    with TestClient(app) as client:
        token = _login(client)
        with client.websocket_connect(f"/ws?token={token}") as websocket:
            _seed_sync_tasks(client, token, count=1)
            event = websocket.receive_json()
            assert event["type"] == "sync_available"
            assert event["data"]["latest_seq"] >= 1
