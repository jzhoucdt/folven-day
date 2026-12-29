from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1.releases import _trusted_download_url
from app.core.config import Settings
from app.core.release_policy import (
    DEFAULT_RELEASE_DOWNLOAD_HOSTS,
    compare_semver,
    is_trusted_release_url,
    load_release_policy,
    parse_semver,
)
from app.db.models import Base
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account

REPO_ROOT = Path(__file__).resolve().parents[2]
CANONICAL_POLICY_PATH = REPO_ROOT / "shared" / "release-policy.json"
VECTORS_PATH = REPO_ROOT / "shared" / "release-policy-vectors.json"
VECTORS: dict[str, Any] = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))


def _admin_client(tmp_path: Path) -> TestClient:
    database = tmp_path / "releases.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="release-policy-test-secret-key-32b",
        files_root=tmp_path / "files",
    )
    engine = create_db_engine(settings.database_url)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    app = create_app(settings)

    async def prepare() -> None:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with session_factory() as db:
            await create_account(
                db,
                username="release-admin",
                email="release-admin@example.test",
                password="strong-password-123",
                is_admin=True,
            )
            await db.commit()
        await engine.dispose()

    asyncio.run(prepare())
    return TestClient(app)


def test_backend_policy_matches_canonical_manifest() -> None:
    canonical = json.loads(CANONICAL_POLICY_PATH.read_text(encoding="utf-8"))
    assert load_release_policy() == canonical
    assert set(DEFAULT_RELEASE_DOWNLOAD_HOSTS) == {
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "dl.jzhou.zj.cn",
        "dl.folven.cn",
    }
    settings = Settings(
        database_url="sqlite+aiosqlite:///:memory:",
        jwt_secret="test-secret-32-bytes-minimum-len",
    )
    assert set(settings.release_download_hosts) == set(DEFAULT_RELEASE_DOWNLOAD_HOSTS)


@pytest.mark.parametrize("url", VECTORS["trusted_urls"])
def test_trusted_release_url_vectors_accepted(url: str) -> None:
    assert is_trusted_release_url(url) is True
    assert _trusted_download_url(url, list(DEFAULT_RELEASE_DOWNLOAD_HOSTS)) is True


@pytest.mark.parametrize("url", VECTORS["rejected_urls"])
def test_rejected_release_url_vectors_blocked(url: str) -> None:
    assert is_trusted_release_url(url) is False
    assert _trusted_download_url(url, list(DEFAULT_RELEASE_DOWNLOAD_HOSTS)) is False


@pytest.mark.parametrize("case", VECTORS["semver_comparisons"])
def test_semver_comparison_vectors(case: dict[str, Any]) -> None:
    assert compare_semver(case["a"], case["b"]) == case["expected"]


@pytest.mark.parametrize("invalid", VECTORS["semver_invalid"])
def test_semver_invalid_vectors(invalid: str) -> None:
    assert parse_semver(invalid) is None
    assert compare_semver(invalid, "1.0.0") is None
    assert compare_semver("1.0.0", invalid) is None


def test_publish_and_latest_release_mirror_hosts_and_min_server_version(tmp_path: Path) -> None:
    with _admin_client(tmp_path) as client:
        login = client.post(
            "/api/v1/auth/login",
            json={"identifier": "release-admin", "password": "strong-password-123"},
        )
        assert login.status_code == 200, login.text
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        base_payload = {
            "platform": "windows",
            "version_name": "1.0.4",
            "version_code": 104,
            "changelog": "Mirror build",
            "sha256": "a" * 64,
            "signature": "test-sig",
        }

        # Rejects untrusted GitHub repository path
        bad_repo = client.post(
            "/api/v1/releases",
            json={**base_payload, "download_url": "https://github.com/other/folven-day/releases/download/v1.0.4/app.exe"},
            headers=headers,
        )
        assert bad_repo.status_code == 422

        # Rejects encoded traversal on official mirror
        bad_traversal = client.post(
            "/api/v1/releases",
            json={**base_payload, "download_url": "https://dl.folven.cn/folven-day/%2e%2e/other.exe"},
            headers=headers,
        )
        assert bad_traversal.status_code == 422

        # Rejects invalid min_server_version
        bad_semver = client.post(
            "/api/v1/releases",
            json={
                **base_payload,
                "download_url": "https://dl.folven.cn/folven-day/releases/v1.0.4/app.exe",
                "min_server_version": "not-a-version",
            },
            headers=headers,
        )
        assert bad_semver.status_code == 422

        # Accepts dl.jzhou.zj.cn without min_server_version (backward compatible null)
        first = client.post(
            "/api/v1/releases",
            json={
                **base_payload,
                "download_url": "https://dl.jzhou.zj.cn/dailyos/windows/FolvenDay-1.0.4.exe",
            },
            headers=headers,
        )
        assert first.status_code == 201, first.text
        assert first.json()["min_server_version"] is None

        latest_first = client.get("/api/v1/releases/latest", params={"platform": "windows"})
        assert latest_first.status_code == 200
        assert latest_first.json()["min_server_version"] is None

        # Accepts dl.folven.cn with min_server_version
        second = client.post(
            "/api/v1/releases",
            json={
                **base_payload,
                "version_name": "1.0.5",
                "version_code": 105,
                "download_url": "https://dl.folven.cn/folven-day/releases/v1.0.5/FolvenDay-1.0.5.exe",
                "min_server_version": "1.0.3",
            },
            headers=headers,
        )
        assert second.status_code == 201, second.text
        assert second.json()["min_server_version"] == "1.0.3"

        latest_second = client.get("/api/v1/releases/latest", params={"platform": "windows"})
        assert latest_second.status_code == 200
        assert latest_second.json()["version_name"] == "1.0.5"
        assert latest_second.json()["min_server_version"] == "1.0.3"
