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

