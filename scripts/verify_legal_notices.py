#!/usr/bin/env python3
"""Verify that compiled release artifacts bundle exact root legal notice files.

Supports all four Folven Day compiled release targets:
  - web: dailyos-web-v*.tar.gz (and optional dist directory)
  - docker: dailyos-docker-v*-linux-amd64.tar.gz (dailyos-api + dailyos-web images)
  - desktop: Tauri config and optional Windows NSIS installer / resources dir
  - android: signed FolvenDay-v*-android.apk
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

LEGAL_NOTICE_FILES: tuple[str, ...] = ("LICENSE", "THIRD_PARTY_NOTICES.md")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_expected_digests(repo_root: Path) -> dict[str, str]:
    digests: dict[str, str] = {}
    for name in LEGAL_NOTICE_FILES:
        src = repo_root / name
        if not src.is_file():
            raise FileNotFoundError(f"Missing required root legal notice file: {src}")
        raw = src.read_bytes()
        if not raw:
            raise ValueError(f"Root legal notice file is empty: {src}")
        digests[name] = sha256_bytes(raw)
    return digests


def normalize_archive_path(name: str) -> str:
    normalized = name.replace("\\", "/")
    while normalized.startswith("./"):
        normalized = normalized[2:]
    return normalized.lstrip("/")


def verify_web(
    expected: dict[str, str],
    archive: Path,
    dist_dir: Path | None = None,
) -> None:
    if not archive.is_file():
        raise FileNotFoundError(f"Web archive not found: {archive}")

    found: dict[str, str] = {}
    with tarfile.open(archive, mode="r:*") as tar:
        for member in tar.getmembers():
            rel = normalize_archive_path(member.name)
            if rel in expected and member.isfile():
                extracted = tar.extractfile(member)
                if extracted is None:
                    continue
                found[rel] = sha256_bytes(extracted.read())

    for name, expected_sha in expected.items():
        if name not in found:
            raise AssertionError(f"Missing {name} in web archive {archive}")
        if found[name] != expected_sha:
            raise AssertionError(
                f"SHA-256 mismatch for {name} in {archive}: "
                f"expected {expected_sha}, got {found[name]}"
            )

    if dist_dir is not None:
        for name, expected_sha in expected.items():
            dist_file = dist_dir / name
            if not dist_file.is_file():
                raise AssertionError(f"Missing {name} in dist directory {dist_dir}")
            actual_sha = sha256_file(dist_file)
            if actual_sha != expected_sha:
                raise AssertionError(
                    f"SHA-256 mismatch for {dist_file}: "
                    f"expected {expected_sha}, got {actual_sha}"
                )

    print(f"Verified web archive {archive}: {', '.join(LEGAL_NOTICE_FILES)} match root SHA-256.")


def _extract_tar_member_bytes(tar: tarfile.TarFile, member_name: str) -> bytes:
    candidates = [member_name, f"./{member_name}", member_name.lstrip("./")]
    for candidate in candidates:
        try:
            member = tar.getmember(candidate)
        except KeyError:
            continue
        handle = tar.extractfile(member)
        if handle is not None:
            return handle.read()
    raise KeyError(f"Member {member_name!r} not found in Docker archive")


def _inspect_image_layers(
    outer_tar: tarfile.TarFile,
    layer_paths: list[str],
    target_paths: set[str],
) -> dict[str, tuple[str, int]]:
    """Replay image layers in order and return {path: (sha256, mode)} for target_paths."""
    state: dict[str, tuple[str, int]] = {}
    normalized_targets = {normalize_archive_path(p) for p in target_paths}

    for layer_path in layer_paths:
        layer_bytes = _extract_tar_member_bytes(outer_tar, layer_path)
        with tarfile.open(fileobj=io.BytesIO(layer_bytes), mode="r:*") as layer_tar:
            for member in layer_tar.getmembers():
                rel = normalize_archive_path(member.name)
                parts = rel.split("/")
                basename = parts[-1] if parts else ""
                parent = "/".join(parts[:-1])

                # Handle OCI/Docker whiteout entries.
                if basename == ".wh..wh..opq":
                    prefix = f"{parent}/" if parent else ""
                    for existing in list(state):
                        if existing.startswith(prefix):
                            del state[existing]
                    continue
                if basename.startswith(".wh."):
                    deleted_name = basename[len(".wh.") :]
                    deleted_path = f"{parent}/{deleted_name}" if parent else deleted_name
                    for existing in list(state):
                        if existing == deleted_path or existing.startswith(f"{deleted_path}/"):
                            del state[existing]
                    continue

                if rel not in normalized_targets:
                    continue

                if member.isfile():
                    extracted = layer_tar.extractfile(member)
                    if extracted is not None:
                        state[rel] = (sha256_bytes(extracted.read()), member.mode & 0o777)
                elif rel in state:
                    del state[rel]

    return state


def verify_docker(
    expected: dict[str, str],
    archive: Path,
    api_prefix: str = "dailyos-api:",
    web_prefix: str = "dailyos-web:",
) -> None:
    if not archive.is_file():
        raise FileNotFoundError(f"Docker archive not found: {archive}")

    with tarfile.open(archive, mode="r:*") as outer_tar:
        manifest_bytes = _extract_tar_member_bytes(outer_tar, "manifest.json")
        manifests = json.loads(manifest_bytes.decode("utf-8"))
        if not isinstance(manifests, list) or not manifests:
            raise AssertionError(f"Invalid manifest.json in Docker archive {archive}")

        image_checks = [
            (api_prefix, "app", True),
            (web_prefix, "usr/share/nginx/html", False),
        ]

        for tag_prefix, dest_dir, require_readonly in image_checks:
            matched_entry = None
            for entry in manifests:
                tags = entry.get("RepoTags") or []
                if any(isinstance(tag, str) and tag.startswith(tag_prefix) for tag in tags):
                    matched_entry = entry
                    break
            if matched_entry is None:
                raise AssertionError(
                    f"Image matching prefix {tag_prefix!r} not found in {archive}"
                )

            layers = matched_entry.get("Layers") or []
            if not layers:
                raise AssertionError(f"No layers found for image {tag_prefix!r} in {archive}")

            targets = {f"{dest_dir}/{name}" for name in expected}
            found = _inspect_image_layers(outer_tar, layers, targets)

            for name, expected_sha in expected.items():
                rel = f"{dest_dir}/{name}"
                if rel not in found:
                    raise AssertionError(
                        f"Missing /{rel} in Docker image {tag_prefix!r} ({archive})"
                    )
                actual_sha, mode = found[rel]
                if actual_sha != expected_sha:
                    raise AssertionError(
                        f"SHA-256 mismatch for /{rel} in Docker image {tag_prefix!r}: "
                        f"expected {expected_sha}, got {actual_sha}"
                    )
                if require_readonly and (mode & (stat.S_IWUSR | stat.S_IWGRP | stat.S_IWOTH)):
                    raise AssertionError(
                        f"Expected read-only permissions on /{rel} in {tag_prefix!r}, "
                        f"got mode {oct(mode)}"
                    )

    print(
        f"Verified Docker archive {archive}: dailyos-api (/app/) and "
        f"dailyos-web (/usr/share/nginx/html/) contain matching {', '.join(LEGAL_NOTICE_FILES)}."
    )


def _find_7z() -> str | None:
    found = shutil.which("7z") or shutil.which("7zz")
    if found:
        return found
    for candidate in (
        r"C:\Program Files\7-Zip\7z.exe",
        r"C:\Program Files (x86)\7-Zip\7z.exe",
    ):
        if Path(candidate).is_file():
            return candidate
    return None


def verify_desktop(
    expected: dict[str, str],
    tauri_config: Path,
    installer: Path | None = None,
    resources_dir: Path | None = None,
) -> None:
    if not tauri_config.is_file():
        raise FileNotFoundError(f"Tauri config not found: {tauri_config}")

    config = json.loads(tauri_config.read_text(encoding="utf-8"))
    bundle = config.get("bundle")
    if not isinstance(bundle, dict):
        raise AssertionError(f"Missing 'bundle' object in {tauri_config}")

    config_dir = tauri_config.resolve().parent

    # 1. Verify bundle.licenseFile
    license_file = bundle.get("licenseFile")
    if not isinstance(license_file, str) or not license_file:
        raise AssertionError(f"Missing bundle.licenseFile in {tauri_config}")
    resolved_license = (config_dir / license_file).resolve()
    if not resolved_license.is_file():
        raise AssertionError(f"bundle.licenseFile does not exist: {resolved_license}")
    if sha256_file(resolved_license) != expected["LICENSE"]:
        raise AssertionError(
            f"bundle.licenseFile ({resolved_license}) does not match root LICENSE SHA-256"
        )

    # 2. Verify bundle.resources maps or lists both notice files
    resources = bundle.get("resources")
    resolved_sources: dict[str, Path] = {}
    if isinstance(resources, dict):
        for src_rel, dest_rel in resources.items():
            resolved = (config_dir / src_rel).resolve()
            dest_name = Path(dest_rel).name
            if dest_name in expected:
                resolved_sources[dest_name] = resolved
    elif isinstance(resources, list):
        for src_rel in resources:
            if isinstance(src_rel, str):
                resolved = (config_dir / src_rel).resolve()
                if resolved.name in expected:
                    resolved_sources[resolved.name] = resolved
    else:
        raise AssertionError(f"Missing or invalid bundle.resources in {tauri_config}")

    for name, expected_sha in expected.items():
        if name not in resolved_sources:
            raise AssertionError(f"bundle.resources in {tauri_config} omits {name}")
        src_path = resolved_sources[name]
        if not src_path.is_file():
            raise AssertionError(f"bundle.resources entry for {name} does not exist: {src_path}")
        actual_sha = sha256_file(src_path)
        if actual_sha != expected_sha:
            raise AssertionError(
                f"bundle.resources entry {src_path} SHA-256 mismatch: "
                f"expected {expected_sha}, got {actual_sha}"
            )

    # 3. Optional staged resources directory check
    if resources_dir is not None:
        if not resources_dir.is_dir():
            raise FileNotFoundError(f"Desktop resources directory not found: {resources_dir}")
        for name, expected_sha in expected.items():
            candidate = resources_dir / name
            if not candidate.is_file():
                raise AssertionError(f"Missing {name} in desktop resources dir {resources_dir}")
            actual_sha = sha256_file(candidate)
            if actual_sha != expected_sha:
                raise AssertionError(
                    f"SHA-256 mismatch for {candidate}: "
                    f"expected {expected_sha}, got {actual_sha}"
                )

    # 4. Optional NSIS installer extraction check
    if installer is not None:
        if not installer.is_file():
            raise FileNotFoundError(f"Desktop installer not found: {installer}")
        seven_zip = _find_7z()
        if seven_zip is None:
            raise RuntimeError("7z executable is required to inspect NSIS installer contents")
        with tempfile.TemporaryDirectory(prefix="verify-nsis-") as tmp_str:
            tmp_dir = Path(tmp_str)
            proc = subprocess.run(
                [seven_zip, "x", "-y", f"-o{tmp_dir}", str(installer)],
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode != 0:
                raise RuntimeError(
                    f"7z failed to extract {installer} (exit {proc.returncode}): {proc.stderr}"
                )
            for name, expected_sha in expected.items():
                matches = [p for p in tmp_dir.rglob(name) if p.is_file()]
                if not matches:
                    raise AssertionError(
                        f"Missing {name} inside NSIS installer {installer}"
                    )
                for match in matches:
                    actual_sha = sha256_file(match)
                    if actual_sha != expected_sha:
                        raise AssertionError(
                            f"SHA-256 mismatch for {match.relative_to(tmp_dir)} in {installer}: "
                            f"expected {expected_sha}, got {actual_sha}"
                        )

    print(f"Verified desktop packaging ({tauri_config}): {', '.join(LEGAL_NOTICE_FILES)} match root SHA-256.")


def verify_android(expected: dict[str, str], apk: Path) -> None:
    if not apk.is_file():
        raise FileNotFoundError(f"Android APK not found: {apk}")

    with zipfile.ZipFile(apk, "r") as zf:
        entries = set(zf.namelist())
        for name, expected_sha in expected.items():
            primary_candidates = [f"assets/{name}", f"assets/public/{name}"]
            present = [entry for entry in primary_candidates if entry in entries]
            if not present:
                raise AssertionError(
                    f"Missing {name} in APK assets ({', '.join(primary_candidates)}) of {apk}"
                )
            for entry in present:
                actual_sha = sha256_bytes(zf.read(entry))
                if actual_sha != expected_sha:
                    raise AssertionError(
                        f"SHA-256 mismatch for {entry} in {apk}: "
                        f"expected {expected_sha}, got {actual_sha}"
                    )

    print(f"Verified Android APK {apk}: {', '.join(LEGAL_NOTICE_FILES)} present in assets and match root SHA-256.")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    default_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(
        description="Verify compiled release artifacts bundle root LICENSE and THIRD_PARTY_NOTICES.md.",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=default_root,
        help="Repository root containing LICENSE and THIRD_PARTY_NOTICES.md.",
    )
    subparsers = parser.add_subparsers(dest="target", required=True)

    web_parser = subparsers.add_parser("web", help="Verify web release tarball.")
    web_parser.add_argument("--archive", type=Path, required=True, help="Path to dailyos-web-*.tar.gz.")
    web_parser.add_argument("--dist-dir", type=Path, default=None, help="Optional frontend/dist directory.")

    docker_parser = subparsers.add_parser("docker", help="Verify saved Docker images archive.")
    docker_parser.add_argument(
        "--archive",
        type=Path,
        required=True,
        help="Path to dailyos-docker-*-linux-amd64.tar.gz.",
    )

    desktop_parser = subparsers.add_parser("desktop", help="Verify Tauri desktop config and NSIS bundle.")
    desktop_parser.add_argument(
        "--tauri-config",
        type=Path,
        required=True,
        help="Path to frontend/src-tauri/tauri.conf.json.",
    )
    desktop_parser.add_argument(
        "--installer",
        type=Path,
        default=None,
        help="Optional path to built NSIS .exe installer to extract and inspect via 7z.",
    )
    desktop_parser.add_argument(
        "--resources-dir",
        type=Path,
        default=None,
        help="Optional path to staged Tauri bundle resources directory.",
    )

    android_parser = subparsers.add_parser("android", help="Verify signed Android APK assets.")
    android_parser.add_argument("--apk", type=Path, required=True, help="Path to FolvenDay-*-android.apk.")

    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    repo_root = args.repo_root.resolve()
    try:
        expected = load_expected_digests(repo_root)
        if args.target == "web":
            verify_web(expected, archive=args.archive, dist_dir=args.dist_dir)
        elif args.target == "docker":
            verify_docker(expected, archive=args.archive)
        elif args.target == "desktop":
            verify_desktop(
                expected,
                tauri_config=args.tauri_config,
                installer=args.installer,
                resources_dir=args.resources_dir,
            )
        elif args.target == "android":
            verify_android(expected, apk=args.apk)
        else:
            raise ValueError(f"Unsupported target: {args.target}")
    except Exception as exc:  # noqa: BLE001
        print(f"Legal notice verification failed ({args.target}): {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
