#!/usr/bin/env python3
"""Unit tests for scripts/stage_legal_notices.py and scripts/verify_legal_notices.py."""

from __future__ import annotations

import io
import json
import stat
import sys
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS_DIR.parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import stage_legal_notices  # noqa: E402
import verify_legal_notices  # noqa: E402


def _make_tar_bytes(entries: list[tuple[str, bytes, int]]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name, data, mode in entries:
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            info.mode = mode
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def _write_docker_save_archive(
    dest: Path,
    api_layers: list[list[tuple[str, bytes, int]]],
    web_layers: list[list[tuple[str, bytes, int]]],
) -> None:
    manifest = []
    with tarfile.open(dest, mode="w:gz") as outer:
        for prefix, layers in [("dailyos-api:1.0.3", api_layers), ("dailyos-web:1.0.3", web_layers)]:
            layer_names = []
            for idx, layer_entries in enumerate(layers):
                layer_name = f"blobs/sha256/{prefix.split(':')[0]}-{idx}.tar"
                layer_bytes = _make_tar_bytes(layer_entries)
                info = tarfile.TarInfo(name=layer_name)
                info.size = len(layer_bytes)
                outer.addfile(info, io.BytesIO(layer_bytes))
                layer_names.append(layer_name)
            manifest.append({"RepoTags": [prefix], "Layers": layer_names})
        manifest_bytes = json.dumps(manifest).encode("utf-8")
        info = tarfile.TarInfo(name="manifest.json")
        info.size = len(manifest_bytes)
        outer.addfile(info, io.BytesIO(manifest_bytes))


class LegalNoticeScriptsTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.repo = self.tmp / "repo"
        self.repo.mkdir()
        self.license_bytes = b"GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3\n"
        self.notices_bytes = b"# Third-Party Notices\nSample attribution\n"
        (self.repo / "LICENSE").write_bytes(self.license_bytes)
        (self.repo / "THIRD_PARTY_NOTICES.md").write_bytes(self.notices_bytes)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_stage_validate_only_and_copy(self) -> None:
        rc = stage_legal_notices.main(["--repo-root", str(self.repo), "--validate-only"])
        self.assertEqual(rc, 0)

        dest = self.tmp / "out"
        rc = stage_legal_notices.main(
            ["--repo-root", str(self.repo), "--dest", str(dest), "--mode", "0444"]
        )
        self.assertEqual(rc, 0)
        self.assertEqual((dest / "LICENSE").read_bytes(), self.license_bytes)
        self.assertEqual((dest / "THIRD_PARTY_NOTICES.md").read_bytes(), self.notices_bytes)
        mode = stat.S_IMODE((dest / "LICENSE").stat().st_mode)
        self.assertEqual(mode & 0o222, 0)

    def test_stage_fails_when_root_missing(self) -> None:
        (self.repo / "LICENSE").unlink()
        rc = stage_legal_notices.main(["--repo-root", str(self.repo), "--validate-only"])
        self.assertEqual(rc, 1)

    def test_verify_web_passes_and_fails_on_missing_or_modified(self) -> None:
        dist = self.tmp / "dist"
        stage_legal_notices.stage_notices(self.repo, [dist])
        archive = self.tmp / "web.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(dist / "LICENSE", arcname="./LICENSE")
            tar.add(dist / "THIRD_PARTY_NOTICES.md", arcname="./THIRD_PARTY_NOTICES.md")

        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "web", "--archive", str(archive), "--dist-dir", str(dist)]
        )
        self.assertEqual(rc, 0)

        # Missing THIRD_PARTY_NOTICES.md should fail.
        missing_archive = self.tmp / "web-missing.tar.gz"
        with tarfile.open(missing_archive, "w:gz") as tar:
            tar.add(dist / "LICENSE", arcname="LICENSE")
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "web", "--archive", str(missing_archive)]
        )
        self.assertEqual(rc, 1)

        # Modified LICENSE should fail.
        tampered_archive = self.tmp / "web-tampered.tar.gz"
        tampered_file = self.tmp / "LICENSE.tampered"
        tampered_file.write_bytes(self.license_bytes + b"tampered")
        with tarfile.open(tampered_archive, "w:gz") as tar:
            tar.add(tampered_file, arcname="LICENSE")
            tar.add(dist / "THIRD_PARTY_NOTICES.md", arcname="THIRD_PARTY_NOTICES.md")
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "web", "--archive", str(tampered_archive)]
        )
        self.assertEqual(rc, 1)

    def test_verify_docker_passes_and_enforces_readonly_and_whiteouts(self) -> None:
        archive = self.tmp / "docker.tar.gz"
        _write_docker_save_archive(
            archive,
            api_layers=[
                [
                    ("app/LICENSE", self.license_bytes, 0o444),
                    ("app/THIRD_PARTY_NOTICES.md", self.notices_bytes, 0o444),
                ]
            ],
            web_layers=[
                [
                    ("usr/share/nginx/html/LICENSE", self.license_bytes, 0o444),
                    ("usr/share/nginx/html/THIRD_PARTY_NOTICES.md", self.notices_bytes, 0o444),
                ]
            ],
        )
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "docker", "--archive", str(archive)]
        )
        self.assertEqual(rc, 0)

        # Writable file in dailyos-api should fail.
        writable_archive = self.tmp / "docker-writable.tar.gz"
        _write_docker_save_archive(
            writable_archive,
            api_layers=[
                [
                    ("app/LICENSE", self.license_bytes, 0o644),
                    ("app/THIRD_PARTY_NOTICES.md", self.notices_bytes, 0o444),
                ]
            ],
            web_layers=[
                [
                    ("usr/share/nginx/html/LICENSE", self.license_bytes, 0o444),
                    ("usr/share/nginx/html/THIRD_PARTY_NOTICES.md", self.notices_bytes, 0o444),
                ]
            ],
        )
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "docker", "--archive", str(writable_archive)]
        )
        self.assertEqual(rc, 1)

        # Whiteout deleting LICENSE in a later layer should fail.
        whiteout_archive = self.tmp / "docker-whiteout.tar.gz"
        _write_docker_save_archive(
            whiteout_archive,
            api_layers=[
                [
                    ("app/LICENSE", self.license_bytes, 0o444),
                    ("app/THIRD_PARTY_NOTICES.md", self.notices_bytes, 0o444),
                ],
                [("app/.wh.LICENSE", b"", 0o444)],
            ],
            web_layers=[
                [
                    ("usr/share/nginx/html/LICENSE", self.license_bytes, 0o444),
                    ("usr/share/nginx/html/THIRD_PARTY_NOTICES.md", self.notices_bytes, 0o444),
                ]
            ],
        )
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "docker", "--archive", str(whiteout_archive)]
        )
        self.assertEqual(rc, 1)

    def test_verify_desktop_real_repo_config_and_failures(self) -> None:
        real_config = REPO_ROOT / "frontend" / "src-tauri" / "tauri.conf.json"
        rc = verify_legal_notices.main(
            ["--repo-root", str(REPO_ROOT), "desktop", "--tauri-config", str(real_config)]
        )
        self.assertEqual(rc, 0)

        # Missing licenseFile should fail.
        bad_dir = self.repo / "frontend" / "src-tauri"
        bad_dir.mkdir(parents=True)
        bad_config = bad_dir / "tauri.conf.json"
        bad_config.write_text(
            json.dumps(
                {
                    "bundle": {
                        "resources": {
                            "../../LICENSE": "LICENSE",
                            "../../THIRD_PARTY_NOTICES.md": "THIRD_PARTY_NOTICES.md",
                        }
                    }
                }
            ),
            encoding="utf-8",
        )
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "desktop", "--tauri-config", str(bad_config)]
        )
        self.assertEqual(rc, 1)

    def test_verify_android_passes_and_fails_on_missing_or_modified(self) -> None:
        apk = self.tmp / "FolvenDay-v1.0.3-android.apk"
        with zipfile.ZipFile(apk, "w") as zf:
            zf.writestr("assets/LICENSE", self.license_bytes)
            zf.writestr("assets/THIRD_PARTY_NOTICES.md", self.notices_bytes)
            zf.writestr("assets/public/LICENSE", self.license_bytes)
            zf.writestr("assets/public/THIRD_PARTY_NOTICES.md", self.notices_bytes)

        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "android", "--apk", str(apk)]
        )
        self.assertEqual(rc, 0)

        # Missing assets/THIRD_PARTY_NOTICES.md should fail.
        missing_apk = self.tmp / "missing.apk"
        with zipfile.ZipFile(missing_apk, "w") as zf:
            zf.writestr("assets/LICENSE", self.license_bytes)
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "android", "--apk", str(missing_apk)]
        )
        self.assertEqual(rc, 1)

        # Stale copy in assets/public/LICENSE should fail.
        stale_apk = self.tmp / "stale.apk"
        with zipfile.ZipFile(stale_apk, "w") as zf:
            zf.writestr("assets/LICENSE", self.license_bytes)
            zf.writestr("assets/THIRD_PARTY_NOTICES.md", self.notices_bytes)
            zf.writestr("assets/public/LICENSE", b"stale")
        rc = verify_legal_notices.main(
            ["--repo-root", str(self.repo), "android", "--apk", str(stale_apk)]
        )
        self.assertEqual(rc, 1)


if __name__ == "__main__":
    unittest.main()
