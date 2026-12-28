from __future__ import annotations

import json
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
EXPECTED_LICENSE = "AGPL-3.0-only"
EXPECTED_AUTHOR = "Zheyue (Nanjing) Technology Co., Ltd."
EXPECTED_COPYRIGHT = f"Copyright (c) {EXPECTED_AUTHOR}"


def _load_toml(path: Path) -> dict:
    with path.open("rb") as handle:
        return tomllib.load(handle)


def _load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_python_manifests_declare_standard_license_and_author():
    for rel_path in ("backend/pyproject.toml", "cli/pyproject.toml"):
        manifest = _load_toml(REPO_ROOT / rel_path)
        requires = manifest["build-system"]["requires"]
        assert "setuptools>=77" in requires, f"{rel_path} must require setuptools>=77 for PEP 639 license strings"
        project = manifest["project"]
        assert project.get("license") == EXPECTED_LICENSE, f"{rel_path} license mismatch"
        authors = project.get("authors") or []
        assert any(entry.get("name") == EXPECTED_AUTHOR for entry in authors), f"{rel_path} author mismatch"


def test_npm_manifests_declare_standard_license_and_author():
    for rel_path in ("frontend/package.json", "frontend/src-tauri/package.json"):
        manifest = _load_json(REPO_ROOT / rel_path)
        assert manifest.get("license") == EXPECTED_LICENSE, f"{rel_path} license mismatch"
        assert manifest.get("author") == EXPECTED_AUTHOR, f"{rel_path} author mismatch"


def test_cargo_manifest_declares_standard_license_and_author():
    manifest = _load_toml(REPO_ROOT / "frontend/src-tauri/Cargo.toml")
    package = manifest["package"]
    assert package.get("license") == EXPECTED_LICENSE
    assert package.get("authors") == [EXPECTED_AUTHOR]


def test_tauri_bundle_declares_standard_legal_metadata_and_license_file():
    conf_path = REPO_ROOT / "frontend/src-tauri/tauri.conf.json"
    config = _load_json(conf_path)
    bundle = config["bundle"]
    assert bundle.get("license") == EXPECTED_LICENSE
    assert bundle.get("publisher") == EXPECTED_AUTHOR
    assert bundle.get("copyright") == EXPECTED_COPYRIGHT

    license_file = bundle.get("licenseFile")
    assert isinstance(license_file, str) and license_file
    resolved_license = (conf_path.parent / license_file).resolve()
    root_license = (REPO_ROOT / "LICENSE").resolve()
    assert resolved_license == root_license
    assert resolved_license.is_file()
