"""Cross-stack contract tests between frontend syncWire.ts and backend sync_engine.py.

Verifies that all 12 synced entity types (10 ENTITY_MODELS + userProfile + userPreferences)
have consistent entity-type names and bidirectional field mappings between:
- frontend/src/storage/syncWire.ts (wireFields, wireEntityTypes)
- frontend/src/types/domain.ts (SyncEntities and entity interfaces)
- backend/app/services/sync_engine.py (ENTITY_MODELS, serialize_entity)
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, time
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from app.db import models
from app.services.sync_engine import ENTITY_MODELS, serialize_entity

REPO_ROOT = Path(__file__).resolve().parents[2]
SYNC_WIRE_PATH = REPO_ROOT / "frontend" / "src" / "storage" / "syncWire.ts"
DOMAIN_TYPES_PATH = REPO_ROOT / "frontend" / "src" / "types" / "domain.ts"

# Backend-only columns intentionally omitted from frontend domain DTOs.
BACKEND_ONLY_COLUMNS: dict[str, set[str]] = {
    "task": {"ical_uid", "ical_component", "caldav_resource_name"},
    "attachment": {"storage_path"},
}

# Profile columns exposed on /api/v1/me and stored in frontend UserProfile.
USER_PROFILE_WIRE_COLUMNS = {
    "id",
    "version",
    "created_at",
    "updated_at",
    "phone_e164",
    "nickname",
    "bio",
    "avatar_file_id",
}


def _extract_ts_object_map(source: str, export_name: str) -> dict[str, str]:
    pattern = rf"export const {re.escape(export_name)}\s*=\s*\{{(.*?)\}}\s*as const"
    match = re.search(pattern, source, re.DOTALL)
    assert match is not None, f"Could not find `export const {export_name}` in syncWire.ts"
    return dict(re.findall(r"(\w+)\s*:\s*'([^']+)'", match.group(1)))


def _extract_sync_entities(source: str) -> dict[str, str]:
    match = re.search(r"export interface SyncEntities\s*\{(.*?)\}", source, re.DOTALL)
    assert match is not None, "Could not find `export interface SyncEntities` in domain.ts"
    return dict(re.findall(r"(\w+)\s*:\s*(\w+)\s*;", match.group(1)))


def _extract_interface_fields(source: str, interface_name: str) -> set[str]:
    pattern = rf"(?:export\s+)?interface\s+{re.escape(interface_name)}(?:\s+extends\s+([\w,\s]+))?\s*\{{(.*?)\}}"
    match = re.search(pattern, source, re.DOTALL)
    assert match is not None, f"Could not find interface `{interface_name}` in domain.ts"
    fields: set[str] = set()
    if match.group(1):
        for parent in match.group(1).split(","):
            parent_name = parent.strip()
            if parent_name:
                fields |= _extract_interface_fields(source, parent_name)
    body = re.sub(r"/\*.*?\*/", "", match.group(2), flags=re.DOTALL)
    body = re.sub(r"//.*", "", body)
    for field_name in re.findall(r"^\s*(\w+)\??\s*:", body, re.MULTILINE):
        fields.add(field_name)
    return fields


def _to_snake_case(key: str) -> str:
    return re.sub(r"[A-Z]", lambda m: f"_{m.group(0).lower()}", key)


def _to_camel_case(key: str) -> str:
    return re.sub(r"_([a-z])", lambda m: m.group(1).upper(), key)


def _encode_key(key: str, wire_fields: dict[str, str]) -> str:
    return wire_fields.get(key, _to_snake_case(key))


def _decode_key(key: str, domain_fields: dict[str, str]) -> str:
    return domain_fields.get(key, _to_camel_case(key))


def _build_sample_sync_entities() -> dict[str, models.SyncEntity]:
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    user_id = uuid4()
    project_id = uuid4()
    task_id = uuid4()
    habit_id = uuid4()
    base: dict[str, Any] = {
        "user_id": user_id,
        "version": 1,
        "created_at": now,
        "updated_at": now,
        "deleted_at": None,
    }
    return {
        "project": models.Project(
            id=project_id,
            parent_id=None,
            name="Alpha",
            color_hex="#5E8BC7",
            icon="folder",
            sort_order=1,
            is_folder=False,
            **base,
        ),
        "tag": models.Tag(
            id=uuid4(),
            name="Work",
            color_hex="#2DBE60",
            opacity=0.9,
            sort_order=1,
            **base,
        ),
        "task": models.Task(
            id=task_id,
            project_id=project_id,
            title="Ship contract tests",
            content="Verify all 12 entities",
            priority=2,
            status="todo",
            is_all_day=False,
            is_pinned=True,
            start_at=now,
            end_at=now,
            due_at=now,
            completed_at=None,
            timezone="UTC",
            rrule_json={"freq": "daily"},
            tag_ids_json=[str(uuid4())],
            reminder_offsets_json=[15],
            sort_order=1,
            **base,
        ),
        "subtask": models.Subtask(
            id=uuid4(),
            task_id=task_id,
            title="Check wire fields",
            is_completed=False,
            sort_order=1,
            **base,
        ),
        "task_comment": models.TaskComment(
            id=uuid4(),
            task_id=task_id,
            content="Looks good",
            kind="comment",
            **base,
        ),
        "attachment": models.Attachment(
            id=uuid4(),
            task_id=task_id,
            filename="spec.pdf",
            mime_type="application/pdf",
            size_bytes=1024,
            sha256="a" * 64,
            storage_path="/tmp/spec.pdf",
            **base,
        ),
        "smart_filter": models.SmartFilter(
            id=uuid4(),
            name="High Priority",
            icon="filter",
            color_hex="#E5484D",
            query_json={"priority": 3},
            sort_order=1,
            **base,
        ),
        "focus_session": models.FocusSession(
            id=uuid4(),
            task_id=task_id,
            mode="pomodoro",
            status="running",
            planned_minutes=25,
            actual_seconds=120,
            note="Deep work",
            started_at=now,
            ended_at=None,
            **base,
        ),
        "habit": models.Habit(
            id=habit_id,
            name="Read",
            icon="book",
            color_hex="#5E8BC7",
            frequency_json={"type": "daily"},
            target_count=1,
            reminder_time=time(8, 30),
            sort_order=1,
            archived_at=None,
            **base,
        ),
        "habit_checkin": models.HabitCheckin(
            id=uuid4(),
            habit_id=habit_id,
            checkin_date=date(2026, 6, 15),
            timezone="UTC",
            count=1,
            note="Done",
            **base,
        ),
    }


def test_wire_entity_types_cover_all_backend_entity_models() -> None:
    sync_wire_src = SYNC_WIRE_PATH.read_text(encoding="utf-8")
    domain_src = DOMAIN_TYPES_PATH.read_text(encoding="utf-8")

    wire_entity_types = _extract_ts_object_map(sync_wire_src, "wireEntityTypes")
    domain_entity_types = {wire: domain for domain, wire in wire_entity_types.items()}
    sync_entities = _extract_sync_entities(domain_src)

    assert len(sync_entities) == 12, f"Expected 12 SyncEntities, found {len(sync_entities)}"

    # Every ENTITY_MODELS key (singular and plural) must map to a valid frontend SyncEntityType.
    for backend_name in ENTITY_MODELS:
        singular = backend_name.removesuffix("s")
        frontend_type = domain_entity_types.get(singular, _to_camel_case(singular))
        assert frontend_type in sync_entities, (
            f"Backend entity type '{backend_name}' mapped to '{frontend_type}', "
            f"which is missing from frontend SyncEntities"
        )
        wire_back = wire_entity_types.get(frontend_type, frontend_type)
        assert wire_back == singular, (
            f"Frontend entity type '{frontend_type}' encoded to '{wire_back}', "
            f"expected '{singular}'"
        )

    # Account-level synced entities must also map cleanly.
    assert wire_entity_types["userProfile"] == "user_profile"
    assert wire_entity_types["userPreferences"] == "user_preference"


@pytest.mark.parametrize(
    "wire_entity_name",
    [
        "project",
        "tag",
        "task",
        "subtask",
        "task_comment",
        "attachment",
        "smart_filter",
        "focus_session",
        "habit",
        "habit_checkin",
    ],
)
def test_sync_entity_field_round_trip_matches_serialize_entity(wire_entity_name: str) -> None:
    sync_wire_src = SYNC_WIRE_PATH.read_text(encoding="utf-8")
    domain_src = DOMAIN_TYPES_PATH.read_text(encoding="utf-8")

    wire_fields = _extract_ts_object_map(sync_wire_src, "wireFields")
    domain_fields = {wire: domain for domain, wire in wire_fields.items()}
    wire_entity_types = _extract_ts_object_map(sync_wire_src, "wireEntityTypes")
    domain_entity_types = {wire: domain for domain, wire in wire_entity_types.items()}
    sync_entities = _extract_sync_entities(domain_src)

    frontend_type = domain_entity_types.get(wire_entity_name, _to_camel_case(wire_entity_name))
    interface_name = sync_entities[frontend_type]
    frontend_fields = _extract_interface_fields(domain_src, interface_name)

    sample = _build_sample_sync_entities()[wire_entity_name]
    assert isinstance(sample, ENTITY_MODELS[wire_entity_name])
    serialized = serialize_entity(sample)

    ignored = BACKEND_ONLY_COLUMNS.get(wire_entity_name, set())
    wire_columns = set(serialized.keys()) - ignored

    # Backend -> Frontend decode must match frontend domain interface fields exactly.
    decoded_fields = {_decode_key(col, domain_fields) for col in wire_columns}
    assert decoded_fields == frontend_fields, (
        f"Field mismatch for '{wire_entity_name}' ({interface_name}): "
        f"only in backend={sorted(decoded_fields - frontend_fields)}, "
        f"only in frontend={sorted(frontend_fields - decoded_fields)}"
    )

    # Frontend -> Backend encode must round-trip back to the exact backend wire column names.
    reencoded_columns = {_encode_key(field, wire_fields) for field in frontend_fields}
    assert reencoded_columns == wire_columns, (
        f"Round-trip encode mismatch for '{wire_entity_name}': "
        f"missing={sorted(wire_columns - reencoded_columns)}, "
        f"extra={sorted(reencoded_columns - wire_columns)}"
    )


def test_account_entities_wire_contract() -> None:
    sync_wire_src = SYNC_WIRE_PATH.read_text(encoding="utf-8")
    domain_src = DOMAIN_TYPES_PATH.read_text(encoding="utf-8")

    wire_fields = _extract_ts_object_map(sync_wire_src, "wireFields")
    domain_fields = {wire: domain for domain, wire in wire_fields.items()}
    sync_entities = _extract_sync_entities(domain_src)

    # 11. userProfile <-> models.User columns exposed on /api/v1/me
    user_table_columns = {col.name for col in models.User.__table__.columns}
    assert USER_PROFILE_WIRE_COLUMNS.issubset(user_table_columns)
    profile_fields = _extract_interface_fields(domain_src, sync_entities["userProfile"])
    # deletedAt is client-side VersionedEntity metadata; all other UserProfile fields map to users table.
    decoded_profile = {_decode_key(col, domain_fields) for col in USER_PROFILE_WIRE_COLUMNS}
    assert decoded_profile == (profile_fields - {"deletedAt"})
    assert {_encode_key(field, wire_fields) for field in decoded_profile} == USER_PROFILE_WIRE_COLUMNS

    # 12. userPreferences <-> models.UserPreference (envelope with prefs_json + version)
    pref_table_columns = {col.name for col in models.UserPreference.__table__.columns}
    assert {"user_id", "prefs_json", "version", "created_at", "updated_at"}.issubset(pref_table_columns)
    pref_fields = _extract_interface_fields(domain_src, sync_entities["userPreferences"])
    assert {"id", "userId", "version", "createdAt", "updatedAt", "deletedAt", "theme"}.issubset(pref_fields)
