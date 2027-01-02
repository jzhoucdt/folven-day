from __future__ import annotations

import asyncio
from datetime import date
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Attachment, Base, Habit, Project, SmartFilter, Tag, Task, TaskComment, User
from app.db.session import create_db_engine
from app.main import create_app
from app.services.sync_engine import (
    ENTITY_HANDLERS,
    ENTITY_MODELS,
    apply_mutation,
    apply_sync_batch,
)
from app.services.sync_handlers import (
    AttachmentSyncHandler,
    FocusSessionSyncHandler,
    HabitCheckinSyncHandler,
    HabitSyncHandler,
    SubtaskSyncHandler,
    SyncEntityHandler,
    TagSyncHandler,
    TaskSyncHandler,
    ordered_prefetch_handlers,
)
from app.ws.hub import WebSocketHub, hub as global_hub


@pytest_asyncio.fixture
async def db_session():
    engine = create_db_engine("sqlite+aiosqlite:///:memory:")
    factory = async_sessionmaker(engine, expire_on_commit=False)
    user_id = uuid4()
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with factory.begin() as session:
            session.add(User(id=user_id, phone_e164="+15555550101"))
        async with factory() as session:
            yield session, user_id
    finally:
        await engine.dispose()


def test_handler_registry_covers_all_synced_models_and_prefetch_order():
    registered_models = set(ENTITY_MODELS.values())
    assert set(ENTITY_HANDLERS.keys()) == registered_models
    assert len(ENTITY_HANDLERS) == 10

    # Simple models use the default SyncEntityHandler directly.
    for simple_model in (Project, TaskComment, SmartFilter):
        assert type(ENTITY_HANDLERS[simple_model]) is SyncEntityHandler

    # Specialized models use their dedicated handlers.
    assert isinstance(ENTITY_HANDLERS[Tag], TagSyncHandler)
    assert isinstance(ENTITY_HANDLERS[Task], TaskSyncHandler)
    assert isinstance(ENTITY_HANDLERS[Habit], HabitSyncHandler)
    assert isinstance(ENTITY_HANDLERS[HabitCheckinSyncHandler().model], HabitCheckinSyncHandler)
    assert isinstance(ENTITY_HANDLERS[FocusSessionSyncHandler().model], FocusSessionSyncHandler)
    assert isinstance(ENTITY_HANDLERS[Attachment], AttachmentSyncHandler)
    assert isinstance(ENTITY_HANDLERS[SubtaskSyncHandler().model], SubtaskSyncHandler)

    # Tag canonicalization must prefetch before Task tag_ids_json resolution.
    ordered_models = [handler.model for handler in ordered_prefetch_handlers()]
    assert ordered_models.index(Tag) < ordered_models.index(Task)
    assert ordered_models.index(Habit) < ordered_models.index(HabitCheckinSyncHandler().model)


@pytest.mark.asyncio
async def test_batch_prefetch_canonicalizes_tag_before_task_tag_ids_remap(db_session):
    session, user_id = db_session
    canonical_tag = Tag(id=uuid4(), user_id=user_id, name="Work", color_hex="#3B82F6")
    session.add(canonical_tag)
    await session.commit()

    incoming_tag_id = uuid4()
    task_id = uuid4()
    batch_result = await apply_sync_batch(
        session,
        user_id,
        [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "tag",
                "entity_id": str(incoming_tag_id),
                "op": "upsert",
                "base_version": 0,
                "payload": {"name": "Work"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": str(task_id),
                "op": "upsert",
                "base_version": 0,
                "payload": {"title": "Ship refactor", "tag_ids_json": [str(incoming_tag_id)]},
            },
        ],
    )
    await session.commit()

    tag_res, task_res = batch_result.results
    assert tag_res["status"] == "applied"
    assert tag_res["canonical_entity_id"] == str(canonical_tag.id)
    assert task_res["status"] == "applied"
    assert task_res["entity"]["tag_ids_json"] == [str(canonical_tag.id)]


@pytest.mark.asyncio
async def test_per_entity_handler_validation_and_conflict_rules(db_session):
    session, user_id = db_session

    # Attachment cannot be created via sync without upload; blob fields are stripped on update.
    missing_att = await apply_mutation(
        session,
        user_id,
        {
            "client_mutation_id": str(uuid4()),
            "entity_type": "attachment",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "base_version": 0,
            "payload": {"filename": "a.txt", "mime_type": "text/plain", "size_bytes": 10},
        },
    )
    assert missing_att["status"] == "rejected"
    assert "uploaded" in missing_att["error"]

    existing_att = Attachment(
        id=uuid4(),
        user_id=user_id,
        filename="orig.txt",
        mime_type="text/plain",
        size_bytes=12,
        sha256="abc",
        storage_path="local/orig.txt",
    )
    session.add(existing_att)
    await session.commit()

    updated_att = await apply_mutation(
        session,
        user_id,
        {
            "client_mutation_id": str(uuid4()),
            "entity_type": "attachment",
            "entity_id": str(existing_att.id),
            "op": "upsert",
            "base_version": 1,
            "payload": {"filename": "renamed.txt", "storage_path": "evil/path", "sha256": "tampered"},
        },
    )
    assert updated_att["status"] == "applied"
    assert updated_att["entity"]["filename"] == "renamed.txt"
    assert updated_att["entity"]["storage_path"] == "local/orig.txt"
    assert updated_att["entity"]["sha256"] == "abc"

    # Task invalid status returns invalid_payload (unrecorded); invalid is_pinned is rejected.
    bad_status = await apply_mutation(
        session,
        user_id,
        {
            "client_mutation_id": str(uuid4()),
            "entity_type": "task",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "base_version": 0,
            "payload": {"title": "Bad status", "status": "bogus"},
        },
    )
    assert bad_status["status"] == "invalid_payload"
    assert bad_status["reason"] == "invalid_task_status"

    bad_pin = await apply_mutation(
        session,
        user_id,
        {
            "client_mutation_id": str(uuid4()),
            "entity_type": "task",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "base_version": 0,
            "payload": {"title": "Bad pin", "is_pinned": "yes"},
        },
    )
    assert bad_pin["status"] == "rejected"
    assert "boolean" in bad_pin["error"]

    # FocusSession active conflict within the same batch flushes dirty entities first.
    focus_batch = await apply_sync_batch(
        session,
        user_id,
        [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "focus_session",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"mode": "pomodoro", "status": "running", "started_at": "2026-01-01T10:00:00Z"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "focus_session",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"mode": "stopwatch", "status": "running", "started_at": "2026-01-01T10:05:00Z"},
            },
        ],
    )
    assert focus_batch.results[0]["status"] == "applied"
    assert focus_batch.results[1]["status"] == "conflict"
    assert focus_batch.results[1]["reason"] == "focus_already_active"
    assert focus_batch.focus_entity is not None

    # Habit + HabitCheckin duplicate date conflict in the same batch.
    habit_id = uuid4()
    checkin_batch = await apply_sync_batch(
        session,
        user_id,
        [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "habit",
                "entity_id": str(habit_id),
                "op": "upsert",
                "base_version": 0,
                "payload": {"name": "Read", "frequency_json": {"freq": "daily"}},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "habit_checkin",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"habit_id": str(habit_id), "checkin_date": date(2026, 2, 1).isoformat(), "timezone": "UTC"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "habit_checkin",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"habit_id": str(habit_id), "checkin_date": date(2026, 2, 1).isoformat(), "timezone": "UTC"},
            },
        ],
    )
    assert [r["status"] for r in checkin_batch.results] == ["applied", "applied", "conflict"]
    assert checkin_batch.results[2]["reason"] == "habit_already_checked_in"

    # Task + Subtask created together in one batch flush parent before child insert.
    parent_task_id = uuid4()
    subtask_batch = await apply_sync_batch(
        session,
        user_id,
        [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": str(parent_task_id),
                "op": "upsert",
                "base_version": 0,
                "payload": {"title": "Parent"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "subtask",
                "entity_id": str(uuid4()),
                "op": "upsert",
                "base_version": 0,
                "payload": {"task_id": str(parent_task_id), "title": "Child"},
            },
        ],
    )
    assert [r["status"] for r in subtask_batch.results] == ["applied", "applied"]


def _make_isolated_client(tmp_path, name: str, ws_hub: WebSocketHub) -> TestClient:
    db_path = tmp_path / f"{name}.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{db_path.as_posix()}",
        jwt_secret="isolated-hub-di-test-secret-key-32b",
        files_root=tmp_path / f"files-{name}",
        allow_signup=True,
    )
    engine = create_db_engine(settings.database_url)

    async def prepare() -> None:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        await engine.dispose()

    asyncio.run(prepare())
    return TestClient(create_app(settings, ws_hub=ws_hub))


def test_isolated_ws_hub_injection_does_not_leak_to_global_hub(tmp_path, monkeypatch):
    global_broadcast = AsyncMock()
    global_close = AsyncMock()
    monkeypatch.setattr(global_hub, "broadcast", global_broadcast)
    monkeypatch.setattr(global_hub, "close_sessions", global_close)

    hub_a = WebSocketHub()
    hub_b = WebSocketHub()
    broadcast_a = AsyncMock()
    broadcast_b = AsyncMock()
    close_a = AsyncMock()
    monkeypatch.setattr(hub_a, "broadcast", broadcast_a)
    monkeypatch.setattr(hub_b, "broadcast", broadcast_b)
    monkeypatch.setattr(hub_a, "close_sessions", close_a)

    with (
        _make_isolated_client(tmp_path, "app-a", hub_a) as client_a,
        _make_isolated_client(tmp_path, "app-b", hub_b) as client_b,
    ):
        signup = client_a.post(
            "/api/v1/auth/signup",
            json={"username": "isolated", "password": "strong-password"},
        )
        assert signup.status_code == 201, signup.text
        login = client_a.post(
            "/api/v1/auth/login",
            json={"identifier": "isolated", "password": "strong-password"},
        )
        assert login.status_code == 200, login.text
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

        # Sync push broadcasts only to hub_a, never hub_b or global_hub.
        push = client_a.post(
            "/api/v1/sync/push",
            headers=headers,
            json={
                "mutations": [
                    {
                        "client_mutation_id": str(uuid4()),
                        "entity_type": "project",
                        "entity_id": str(uuid4()),
                        "op": "upsert",
                        "payload": {"name": "Isolated Project"},
                    }
                ]
            },
        )
        assert push.status_code == 200, push.text
        assert any(call.args[1] == "sync_available" for call in broadcast_a.await_args_list)
        assert broadcast_b.await_count == 0
        assert global_broadcast.await_count == 0

        # Preferences update broadcasts only to hub_a.
        prefs = client_a.patch("/api/v1/preferences", headers=headers, json={"language": "en-US"})
        assert prefs.status_code == 200, prefs.text
        assert any(call.args[1] == "preferences_updated" for call in broadcast_a.await_args_list)
        assert broadcast_b.await_count == 0
        assert global_broadcast.await_count == 0

        # Session revocation closes sessions only on hub_a.
        revoke = client_a.post("/api/v1/auth/sessions/revoke-others", headers=headers)
        assert revoke.status_code == 200, revoke.text
        assert close_a.await_count >= 1
        assert global_close.await_count == 0

        # Verify client_b is healthy and untouched.
        assert client_b.get("/api/v1/health").status_code == 200
