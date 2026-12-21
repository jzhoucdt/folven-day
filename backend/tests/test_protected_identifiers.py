"""Guardrail tests verifying Category B protected identifiers remain unchanged."""

from datetime import date
from hashlib import sha256
from pathlib import Path
from uuid import UUID

from app.api.caldav.resources import sync_token
from app.mcp_server import SERVER_NAME
from app.services.ical_service import _DAILYOS_COMPLETED, _DAILYOS_DUE, _DAILYOS_END, _DAILYOS_STATUS
from app.services.sync_engine import habit_checkin_id

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_habit_checkin_uuid_preserves_dailyos_namespace() -> None:
    habit_id = UUID("11111111-1111-4111-8111-111111111111")
    checkin_date = date(2026, 4, 12)
    digest = bytearray(sha256(f"dailyos:habit-checkin:{habit_id}:{checkin_date}".encode()).digest()[:16])
    digest[6] = (digest[6] & 0x0F) | 0x80
    digest[8] = (digest[8] & 0x3F) | 0x80
    assert habit_checkin_id(habit_id, checkin_date) == UUID(bytes=bytes(digest))


def test_ical_headers_and_caldav_urn_remain_unchanged() -> None:
    assert _DAILYOS_DUE == "X-DAILYOS-DUE"
    assert _DAILYOS_END == "X-DAILYOS-END"
    assert _DAILYOS_STATUS == "X-DAILYOS-STATUS"
    assert _DAILYOS_COMPLETED == "X-DAILYOS-COMPLETED-AT"

    user_id = UUID("22222222-2222-4222-8222-222222222222")
    assert sync_token(user_id, "tasks", 42) == f"urn:dailyos:caldav:{user_id}:tasks:42"


def test_mcp_oauth_server_name_matches_ci_assertion() -> None:
    ci_yml = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert SERVER_NAME == "DailyOS"
    assert f'.resource_name == "{SERVER_NAME}"' in ci_yml


def test_docker_compose_preserves_dailyos_defaults() -> None:
    compose = (REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    assert "POSTGRES_DB: dailyos" in compose
    assert "POSTGRES_USER: dailyos" in compose
    assert "DAILYOS_ENV_FILE" in compose
    assert "DAILYOS_BIND" in compose
    assert "DAILYOS_PORT" in compose
