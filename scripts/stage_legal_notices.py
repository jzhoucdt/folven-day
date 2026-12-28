#!/usr/bin/env python3
"""Validate and stage root legal notice files for compiled release targets.

Root LICENSE and THIRD_PARTY_NOTICES.md remain the single source of truth;
this script stages untracked copies into build output directories on demand
and verifies SHA-256 parity.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import sys
from pathlib import Path

LEGAL_NOTICE_FILES: tuple[str, ...] = ("LICENSE", "THIRD_PARTY_NOTICES.md")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_root_notices(repo_root: Path) -> dict[str, tuple[Path, str]]:
    """Validate that root legal notice files exist, are non-empty, and valid UTF-8."""
    notices: dict[str, tuple[Path, str]] = {}
    for name in LEGAL_NOTICE_FILES:
        src = repo_root / name
        if not src.is_file():
            raise FileNotFoundError(f"Missing required root legal notice file: {src}")
        raw = src.read_bytes()
        if not raw:
            raise ValueError(f"Root legal notice file is empty: {src}")
        try:
            raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ValueError(f"Root legal notice file is not valid UTF-8: {src}") from exc
        notices[name] = (src, hashlib.sha256(raw).hexdigest())
    return notices


def stage_notices(
    repo_root: Path,
    destinations: list[Path],
    mode: int | None = None,
) -> dict[str, str]:
    """Validate root notices and copy them into each destination directory."""
    notices = validate_root_notices(repo_root)
    for dest_dir in destinations:
        dest_dir.mkdir(parents=True, exist_ok=True)
        for name, (src, expected_sha) in notices.items():
            target = dest_dir / name
            if target.exists():
                # Ensure read-only files from previous runs can be replaced cleanly.
                os.chmod(target, 0o644)
            shutil.copyfile(src, target)
            if mode is not None:
                os.chmod(target, mode)
            actual_sha = sha256_file(target)
            if actual_sha != expected_sha:
                raise RuntimeError(
                    f"SHA-256 mismatch after staging {target}: "
                    f"expected {expected_sha}, got {actual_sha}"
                )
    return {name: digest for name, (_, digest) in notices.items()}


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    default_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(
        description="Validate and stage root LICENSE and THIRD_PARTY_NOTICES.md.",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=default_root,
        help="Repository root containing LICENSE and THIRD_PARTY_NOTICES.md.",
    )
    parser.add_argument(
        "--dest",
        type=Path,
        action="append",
        default=[],
        help="Destination directory to stage legal notices into (repeatable).",
    )
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="Only validate the root legal notice files without copying.",
    )
    parser.add_argument(
        "--mode",
        type=lambda value: int(value, 8),
        default=None,
        help="Optional octal file mode to apply to staged files (e.g. 0444).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    repo_root = args.repo_root.resolve()

    if not args.validate_only and not args.dest:
        print(
            "Error: specify at least one --dest directory or pass --validate-only.",
            file=sys.stderr,
        )
        return 2

    try:
        if args.validate_only:
            notices = validate_root_notices(repo_root)
            for name, (_, digest) in notices.items():
                print(f"Validated root {name} (sha256:{digest})")
        else:
            digests = stage_notices(repo_root, args.dest, mode=args.mode)
            for dest_dir in args.dest:
                for name, digest in digests.items():
                    print(f"Staged {dest_dir / name} (sha256:{digest})")
    except Exception as exc:  # noqa: BLE001
        print(f"Legal notice staging failed: {exc}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
