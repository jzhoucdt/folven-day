from __future__ import annotations

import asyncio
from io import BytesIO
from pathlib import Path
from typing import Any

import httpx
import pytest
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.v1 import files as files_api
from app.core.config import Settings
from app.db.models import Attachment, Base
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account

OSS_SETTINGS: dict[str, Any] = {
    "avatar_oss_bucket": "test-bucket",
    "avatar_oss_endpoint": "oss.test",
    "avatar_cdn_base_url": "https://cdn.test/media/",
    "avatar_oss_access_key_id": "test-id",
    "avatar_oss_access_key_secret": "test-only",
}
TEST_TIMEOUT = 30


def _make_avatar_bytes() -> bytes:
    buf = BytesIO()
    Image.new("RGB", (2, 2), "navy").save(buf, "PNG")
    return buf.getvalue()


AVATAR_BYTES = _make_avatar_bytes()


async def _setup_app(tmp_path: Path, **settings_overrides: Any):
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "dailyos-upload-concurrency.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="test-secret-long-enough-for-hs256-keys",
        files_root=tmp_path / "files",
        **settings_overrides,
    )
    engine = create_db_engine(settings.database_url)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
        await create_account(
            session,
            username="alice",
            email="alice@example.test",
            password="test-password",
            phone="+15555550101",
            is_admin=True,
        )
        await create_account(
            session,
            username="bob",
            email="bob@example.test",
            password="test-password",
            phone="+15555550102",
            is_admin=False,
        )
    await engine.dispose()
    return create_app(settings)


async def _login(client: httpx.AsyncClient, username: str) -> dict[str, str]:
    response = await client.post(
        "/api/v1/auth/login",
        json={"identifier": username, "password": "test-password", "device_name": "pytest"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


async def _attachment_count(app) -> int:
    async with app.state.session_factory() as session:
        return int(await session.scalar(select(func.count(Attachment.id))) or 0)


@pytest.mark.asyncio
async def test_local_file_upload_runs_io_before_sync_lock_without_active_transaction(tmp_path, monkeypatch):
    app = await _setup_app(tmp_path, max_user_storage_bytes=1024)
    events: list[str] = []
    active_sessions: list[AsyncSession] = []

    orig_save_upload = files_api._save_upload
    orig_copy_local = files_api._copy_local
    orig_acquire_lock = files_api.acquire_user_sync_lock

    async def tracked_save_upload(request, file, user_id, session, task_id, *, avatar=False):
        active_sessions.append(session)
        return await orig_save_upload(request, file, user_id, session, task_id, avatar=avatar)

    def tracked_copy_local(file, target):
        assert active_sessions and not active_sessions[-1].in_transaction()
        events.append("copy_local")
        return orig_copy_local(file, target)

    async def tracked_acquire_lock(session, user_id):
        events.append("acquire_user_sync_lock")
        return await orig_acquire_lock(session, user_id)

    monkeypatch.setattr(files_api, "_save_upload", tracked_save_upload)
    monkeypatch.setattr(files_api, "_copy_local", tracked_copy_local)
    monkeypatch.setattr(files_api, "acquire_user_sync_lock", tracked_acquire_lock)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = await _login(client, "alice")
            events.clear()
            response = await client.post(
                "/api/v1/files/upload",
                files={"file": ("hello.txt", b"hello world", "text/plain")},
                headers=headers,
            )
            assert response.status_code == 200, response.text

    assert events == ["copy_local", "acquire_user_sync_lock"]


@pytest.mark.asyncio
async def test_oss_avatar_upload_runs_io_before_sync_lock_without_active_transaction(tmp_path, monkeypatch):
    app = await _setup_app(tmp_path, max_user_storage_bytes=1024 * 1024, **OSS_SETTINGS)
    events: list[str] = []
    active_sessions: list[AsyncSession] = []

    orig_save_upload = files_api._save_upload
    orig_acquire_lock = files_api.acquire_user_sync_lock

    async def tracked_save_upload(request, file, user_id, session, task_id, *, avatar=False):
        active_sessions.append(session)
        return await orig_save_upload(request, file, user_id, session, task_id, avatar=avatar)

    async def tracked_upload_avatar(settings, object_key, content, content_type, size):
        assert active_sessions and not active_sessions[-1].in_transaction()
        async for _ in content:
            pass
        events.append("upload_avatar_object")

    async def tracked_acquire_lock(session, user_id):
        events.append("acquire_user_sync_lock")
        return await orig_acquire_lock(session, user_id)

    monkeypatch.setattr(files_api, "_save_upload", tracked_save_upload)
    monkeypatch.setattr(files_api, "upload_avatar_object", tracked_upload_avatar)
    monkeypatch.setattr(files_api, "acquire_user_sync_lock", tracked_acquire_lock)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = await _login(client, "alice")
            events.clear()
            response = await client.post(
                "/api/v1/me/avatar",
                files={"file": ("portrait.png", AVATAR_BYTES, "image/png")},
                headers=headers,
            )
            assert response.status_code == 200, response.text

    assert events == ["upload_avatar_object", "acquire_user_sync_lock"]


@pytest.mark.asyncio
async def test_local_avatar_upload_runs_io_before_sync_lock_without_active_transaction(tmp_path, monkeypatch):
    app = await _setup_app(tmp_path, max_user_storage_bytes=1024 * 1024)
    events: list[str] = []
    active_sessions: list[AsyncSession] = []

    orig_save_upload = files_api._save_upload
    orig_copy_local = files_api._copy_local
    orig_acquire_lock = files_api.acquire_user_sync_lock

    async def tracked_save_upload(request, file, user_id, session, task_id, *, avatar=False):
        active_sessions.append(session)
        return await orig_save_upload(request, file, user_id, session, task_id, avatar=avatar)

    def tracked_copy_local(file, target):
        assert active_sessions and not active_sessions[-1].in_transaction()
        events.append("copy_local")
        return orig_copy_local(file, target)

    async def tracked_acquire_lock(session, user_id):
        events.append("acquire_user_sync_lock")
        return await orig_acquire_lock(session, user_id)

    monkeypatch.setattr(files_api, "_save_upload", tracked_save_upload)
    monkeypatch.setattr(files_api, "_copy_local", tracked_copy_local)
    monkeypatch.setattr(files_api, "acquire_user_sync_lock", tracked_acquire_lock)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = await _login(client, "alice")
            events.clear()
            response = await client.post(
                "/api/v1/me/avatar",
                files={"file": ("portrait.png", AVATAR_BYTES, "image/png")},
                headers=headers,
            )
            assert response.status_code == 200, response.text

    assert events == ["copy_local", "acquire_user_sync_lock"]


@pytest.mark.asyncio
async def test_concurrent_task_writes_do_not_stall_during_slow_local_and_oss_uploads(tmp_path, monkeypatch):
    app = await _setup_app(tmp_path, **OSS_SETTINGS)

    local_io_started = asyncio.Event()
    oss_io_started = asyncio.Event()
    resume_upload = asyncio.Event()
    loop = asyncio.get_running_loop()
    orig_copy_local = files_api._copy_local

    def slow_copy_local(file, target):
        loop.call_soon_threadsafe(local_io_started.set)
        future = asyncio.run_coroutine_threadsafe(resume_upload.wait(), loop)
        future.result()
        return orig_copy_local(file, target)

    async def slow_upload_avatar(settings, object_key, content, content_type, size):
        async for _ in content:
            pass
        oss_io_started.set()
        await resume_upload.wait()

    monkeypatch.setattr(files_api, "_copy_local", slow_copy_local)
    monkeypatch.setattr(files_api, "upload_avatar_object", slow_upload_avatar)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            alice_headers = await _login(client, "alice")
            bob_headers = await _login(client, "bob")

            uploads = (
                ("/api/v1/files/upload", ("slow.txt", b"payload", "text/plain"), local_io_started),
                ("/api/v1/me/avatar", ("portrait.png", AVATAR_BYTES, "image/png"), oss_io_started),
            )
            for url, file, io_started in uploads:
                resume_upload.clear()
                upload_task = asyncio.create_task(client.post(url, files={"file": file}, headers=alice_headers))
                try:
                    await asyncio.wait_for(io_started.wait(), timeout=TEST_TIMEOUT)
                    for headers in (alice_headers, bob_headers):
                        response = await asyncio.wait_for(
                            client.post("/api/v1/tasks", json={"title": "During upload"}, headers=headers),
                            timeout=TEST_TIMEOUT,
                        )
                        assert response.status_code == 201, response.text
                    assert not upload_task.done()
                finally:
                    resume_upload.set()
                    response = await upload_task
                    assert response.status_code == 200, response.text


@pytest.mark.asyncio
async def test_concurrent_local_uploads_quota_race_commits_one_and_cleans_orphan(tmp_path, monkeypatch):
    # Quota allows 5 bytes; two concurrent 4-byte uploads both pass pre-flight check (0 + 4 <= 5),
    # then race at the commit lock where only one can commit (4 + 4 > 5).
    app = await _setup_app(tmp_path, max_user_storage_bytes=5)
    orig_save_upload = files_api._save_upload
    both_saved = asyncio.Event()
    release_commits = asyncio.Event()
    saved = 0

    async def synchronized_save_upload(request, file, user_id, session, task_id, *, avatar=False):
        nonlocal saved
        attachment = await orig_save_upload(request, file, user_id, session, task_id, avatar=avatar)
        saved += 1
        if saved == 2:
            both_saved.set()
        await release_commits.wait()
        return attachment

    monkeypatch.setattr(files_api, "_save_upload", synchronized_save_upload)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = await _login(client, "alice")
            t1 = asyncio.create_task(
                client.post(
                    "/api/v1/files/upload",
                    files={"file": ("one.txt", b"1111", "text/plain")},
                    headers=headers,
                )
            )
            t2 = asyncio.create_task(
                client.post(
                    "/api/v1/files/upload",
                    files={"file": ("two.txt", b"2222", "text/plain")},
                    headers=headers,
                )
            )
            try:
                await asyncio.wait_for(both_saved.wait(), timeout=TEST_TIMEOUT)
                assert len([p for p in (tmp_path / "files").rglob("*") if p.is_file()]) == 2
            finally:
                release_commits.set()
                responses = await asyncio.gather(t1, t2, return_exceptions=True)

            assert all(isinstance(response, httpx.Response) for response in responses), responses
            statuses = sorted(r.status_code for r in responses)
            assert statuses == [200, 413]
            assert await _attachment_count(app) == 1

            remaining_files = [p for p in (tmp_path / "files").rglob("*") if p.is_file()]
            assert len(remaining_files) == 1


@pytest.mark.asyncio
async def test_concurrent_oss_avatar_uploads_quota_race_commits_one_and_deletes_orphan(tmp_path, monkeypatch):
    # Quota fits one avatar (AVATAR_BYTES) but not two.
    app = await _setup_app(tmp_path, max_user_storage_bytes=len(AVATAR_BYTES) + 10, **OSS_SETTINGS)
    put_keys: list[str] = []
    deleted_keys: list[str] = []
    both_uploaded = asyncio.Event()
    release_uploads = asyncio.Event()

    async def synchronized_upload_avatar(settings, object_key, content, content_type, size):
        async for _ in content:
            pass
        put_keys.append(object_key)
        if len(put_keys) == 2:
            both_uploaded.set()
        await release_uploads.wait()

    async def tracked_delete_avatar(settings, object_key):
        deleted_keys.append(object_key)

    monkeypatch.setattr(files_api, "upload_avatar_object", synchronized_upload_avatar)
    monkeypatch.setattr(files_api, "delete_avatar_object", tracked_delete_avatar)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = await _login(client, "alice")
            t1 = asyncio.create_task(
                client.post(
                    "/api/v1/me/avatar",
                    files={"file": ("a.png", AVATAR_BYTES, "image/png")},
                    headers=headers,
                )
            )
            t2 = asyncio.create_task(
                client.post(
                    "/api/v1/me/avatar",
                    files={"file": ("b.png", AVATAR_BYTES, "image/png")},
                    headers=headers,
                )
            )
            try:
                await asyncio.wait_for(both_uploaded.wait(), timeout=TEST_TIMEOUT)
            finally:
                release_uploads.set()
                responses = await asyncio.gather(t1, t2, return_exceptions=True)

            assert all(isinstance(response, httpx.Response) for response in responses), responses
            statuses = sorted(r.status_code for r in responses)
            assert statuses == [200, 413]
            assert await _attachment_count(app) == 1
            assert len(put_keys) == 2
            assert len(deleted_keys) == 1
            winner_resp = next(r for r in responses if r.status_code == 200)
            winner_id = winner_resp.json()["avatar_file_id"]
            assert winner_id not in deleted_keys[0]
            assert deleted_keys[0] in put_keys


@pytest.mark.asyncio
async def test_upload_to_task_soft_deleted_during_io_returns_404_and_removes_file(tmp_path, monkeypatch):
    app = await _setup_app(tmp_path)
    orig_copy_local = files_api._copy_local
    loop = asyncio.get_running_loop()
    io_started = asyncio.Event()
    allow_commit = asyncio.Event()

    def paused_copy_local(file, target):
        orig_copy_local(file, target)
        loop.call_soon_threadsafe(io_started.set)
        future = asyncio.run_coroutine_threadsafe(allow_commit.wait(), loop)
        future.result()

    monkeypatch.setattr(files_api, "_copy_local", paused_copy_local)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = await _login(client, "alice")
            created = await client.post("/api/v1/tasks", json={"title": "Will be deleted"}, headers=headers)
            assert created.status_code == 201, created.text
            task_id = created.json()["id"]

            upload_task = asyncio.create_task(
                client.post(
                    "/api/v1/files/upload",
                    data={"task_id": task_id},
                    files={"file": ("note.txt", b"attachment bytes", "text/plain")},
                    headers=headers,
                )
            )
            try:
                await asyncio.wait_for(io_started.wait(), timeout=TEST_TIMEOUT)
                assert len([p for p in (tmp_path / "files").rglob("*") if p.is_file()]) == 1

                # Soft-delete the task while storage I/O is in flight.
                deleted = await asyncio.wait_for(
                    client.delete(f"/api/v1/tasks/{task_id}", headers=headers), timeout=TEST_TIMEOUT,
                )
                assert deleted.status_code == 204, deleted.text
            finally:
                allow_commit.set()
                upload_resp = await upload_task

            assert upload_resp.status_code == 404, upload_resp.text
            assert await _attachment_count(app) == 0
            assert [p for p in (tmp_path / "files").rglob("*") if p.is_file()] == []


@pytest.mark.asyncio
async def test_cancelled_local_upload_discards_file_after_copy_finishes(tmp_path, monkeypatch):
    app = await _setup_app(tmp_path)
    orig_copy_local = files_api._copy_local
    loop = asyncio.get_running_loop()
    copy_started = asyncio.Event()
    finish_copy = asyncio.Event()

    def paused_copy(file, target):
        loop.call_soon_threadsafe(copy_started.set)
        future = asyncio.run_coroutine_threadsafe(finish_copy.wait(), loop)
        future.result()
        orig_copy_local(file, target)

    monkeypatch.setattr(files_api, "_copy_local", paused_copy)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            headers = await _login(client, "alice")
            upload = asyncio.create_task(client.post(
                "/api/v1/files/upload",
                files={"file": ("cancelled.txt", b"bytes", "text/plain")},
                headers=headers,
            ))
            try:
                await asyncio.wait_for(copy_started.wait(), timeout=TEST_TIMEOUT)
            finally:
                upload.cancel()
                finish_copy.set()
            with pytest.raises(asyncio.CancelledError):
                await upload
            assert await _attachment_count(app) == 0
            assert not any(path.is_file() for path in (tmp_path / "files").rglob("*"))
