from __future__ import annotations

import asyncio

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Attachment, Base
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account


def _client(tmp_path, **settings_overrides):
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "dailyos-files.sqlite3"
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
            await create_account(
                session, username="tester", email="tester@example.test", password="test-password",
                phone="+15555550123", is_admin=True,
            )
        await engine.dispose()

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def _auth(client: TestClient) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/login",
        json={"identifier": "tester", "password": "test-password", "device_name": "pytest"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_max_upload_bytes_rejects_file_without_persisting_it(tmp_path):
    client = _client(tmp_path, max_upload_bytes=4)
    with client:
        headers = _auth(client)
        response = client.post(
            "/api/v1/files/upload", files={"file": ("too-large.txt", b"12345", "text/plain")}, headers=headers,
        )
        assert response.status_code == 413
        assert list((tmp_path / "files").rglob("*")) == []

        async def attachment_count():
            async with client.app.state.session_factory() as session:
                return await session.scalar(select(func.count(Attachment.id)))

        assert client.portal.call(attachment_count) == 0

        exact = client.post(
            "/api/v1/files/upload", files={"file": ("exact.txt", b"1234", "text/plain")}, headers=headers,
        )
        assert exact.status_code == 200, exact.text
        assert client.portal.call(attachment_count) == 1


def test_max_user_storage_bytes_limits_cumulative_files_without_orphans(tmp_path):
    with _client(tmp_path, max_user_storage_bytes=6) as client:
        headers = _auth(client)
        first = client.post(
            "/api/v1/files/upload", files={"file": ("first.txt", b"1234", "text/plain")}, headers=headers,
        )
        assert first.status_code == 200, first.text
        rejected = client.post(
            "/api/v1/files/upload", files={"file": ("second.txt", b"567", "text/plain")}, headers=headers,
        )
        assert rejected.status_code == 413
        files = [path for path in (tmp_path / "files").rglob("*") if path.is_file()]
        assert len(files) == 1
        assert files[0].read_bytes() == b"1234"

        async def attachment_count():
            async with client.app.state.session_factory() as session:
                return await session.scalar(select(func.count(Attachment.id)))

        assert client.portal.call(attachment_count) == 1


def test_default_upload_limit_rejects_oversized_file_before_writing_to_disk(tmp_path):
    from app.core.config import DEFAULT_MAX_UPLOAD_BYTES, DEFAULT_MAX_USER_STORAGE_BYTES

    with _client(tmp_path) as client:
        assert client.app.state.settings.max_upload_bytes == DEFAULT_MAX_UPLOAD_BYTES
        assert client.app.state.settings.max_user_storage_bytes == DEFAULT_MAX_USER_STORAGE_BYTES
        headers = _auth(client)
        oversized = b"a" * (DEFAULT_MAX_UPLOAD_BYTES + 1)
        response = client.post(
            "/api/v1/files/upload",
            files={"file": ("too-big.bin", oversized, "application/octet-stream")},
            headers=headers,
        )
        assert response.status_code == 413
        assert list((tmp_path / "files").rglob("*")) == []

        async def attachment_count():
            async with client.app.state.session_factory() as session:
                return await session.scalar(select(func.count(Attachment.id)))

        assert client.portal.call(attachment_count) == 0


def test_local_attachment_download_emits_immutable_cache_etag_and_304(tmp_path):
    with _client(tmp_path, allow_signup=True) as client:
        headers = _auth(client)
        payload = b"immutable attachment content"
        uploaded = client.post(
            "/api/v1/files/upload",
            files={"file": ("report.txt", payload, "text/plain")},
            headers=headers,
        )
        assert uploaded.status_code == 200, uploaded.text
        file_id = uploaded.json()["id"]
        sha256 = uploaded.json()["sha256"]
        expected_etag = f'"{sha256}"'

        first = client.get(f"/api/v1/files/{file_id}", headers=headers)
        assert first.status_code == 200
        assert first.content == payload
        assert first.headers["Cache-Control"] == "private, max-age=31536000, immutable"
        assert first.headers["ETag"] == expected_etag
        assert first.headers["X-Content-Type-Options"] == "nosniff"

        for inm in (expected_etag, f"W/{expected_etag}", f'"other", {expected_etag}', "*"):
            cached = client.get(
                f"/api/v1/files/{file_id}",
                headers={**headers, "If-None-Match": inm},
            )
            assert cached.status_code == 304, inm
            assert cached.content == b""
            assert cached.headers["ETag"] == expected_etag
            assert cached.headers["Cache-Control"] == "private, max-age=31536000, immutable"

        miss = client.get(
            f"/api/v1/files/{file_id}",
            headers={**headers, "If-None-Match": '"different-etag"'},
        )
        assert miss.status_code == 200
        assert miss.content == payload

        # Unauthorized user still gets 404 even with matching If-None-Match.
        signup = client.post(
            "/api/v1/auth/signup",
            json={"username": "other", "password": "other-password-123"},
        )
        assert signup.status_code == 201
        login = client.post(
            "/api/v1/auth/login",
            json={"identifier": "other", "password": "other-password-123"},
        )
        other_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        assert client.get(
            f"/api/v1/files/{file_id}",
            headers={**other_headers, "If-None-Match": expected_etag},
        ).status_code == 404

