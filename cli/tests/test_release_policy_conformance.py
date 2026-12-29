from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from dailyos_cli import update

REPO_ROOT = Path(__file__).resolve().parents[2]
CANONICAL_POLICY_PATH = REPO_ROOT / "shared" / "release-policy.json"
VECTORS_PATH = REPO_ROOT / "shared" / "release-policy-vectors.json"
VECTORS: dict[str, Any] = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))


def test_cli_packaged_policy_matches_canonical_manifest() -> None:
    canonical = json.loads(CANONICAL_POLICY_PATH.read_text(encoding="utf-8"))
    assert update.load_release_policy() == canonical
    assert update.RELEASE_API_URLS == {
        "github": canonical["release_check"]["github"]["api_url"],
        "mirror": canonical["release_check"]["mirror"]["api_url"],
    }
    assert update.RELEASE_PAGE_URLS == {
        "github": canonical["release_check"]["github"]["latest_page_url"],
        "mirror": canonical["release_check"]["mirror"]["latest_page_url"],
    }


@pytest.mark.parametrize("case", VECTORS["semver_comparisons"])
def test_cli_semver_comparison_vectors(case: dict[str, Any]) -> None:
    assert update.compare_semver(case["a"], case["b"]) == case["expected"]
    left = update.version_parts(case["a"])
    right = update.version_parts(case["b"])
    assert left is not None and right is not None
    if case["expected"] < 0:
        assert left < right
    elif case["expected"] > 0:
        assert left > right
    else:
        assert left == right


@pytest.mark.parametrize("invalid", VECTORS["semver_invalid"])
def test_cli_semver_invalid_vectors(invalid: str) -> None:
    assert update.version_parts(invalid) is None
    assert update.compare_semver(invalid, "1.0.0") is None
    assert update.compare_semver("1.0.0", invalid) is None


def test_cli_extracts_min_server_version_aliases_from_manifest_vectors() -> None:
    for case in VECTORS["manifest_normalization"]:
        extracted = update._extract_min_server_version(case["input"])
        assert extracted == case["expected"]["min_server_version"], case["name"]
