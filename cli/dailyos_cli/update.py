"""Check GitHub releases and the official China mirror for newer stable CLI versions."""

from __future__ import annotations

import json
import os
import re
import time
from functools import lru_cache
from importlib.resources import files
from pathlib import Path
from typing import Any

import httpx

from . import __version__
from .config import write_private_json

CACHE_TTL_SECONDS = 24 * 60 * 60
SEMVER_PATTERN = re.compile(
    r"^(\d+)(?:\.(\d+))?(?:\.(\d+))?"
    r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
    r"(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$"
)

SemverKey = tuple[int, int, int, int, tuple[tuple[int, int, str], ...]]


@lru_cache(maxsize=1)
def load_release_policy() -> dict[str, Any]:
    raw = files("dailyos_cli").joinpath("release_policy.json").read_text(encoding="utf-8")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("release_policy.json must contain a JSON object")
    return data


def _build_release_urls() -> tuple[dict[str, str], dict[str, str]]:
    release_check = load_release_policy()["release_check"]
    api_urls: dict[str, str] = {}
    page_urls: dict[str, str] = {}
    for source, entry in release_check.items():
        api_urls[str(source)] = str(entry["api_url"])
        page_urls[str(source)] = str(entry["latest_page_url"])
    return api_urls, page_urls


RELEASE_API_URLS, RELEASE_PAGE_URLS = _build_release_urls()


def _normalize_tag(tag: str) -> str:
    stripped = tag.strip()
    if stripped.startswith(("v", "V")):
        return stripped[1:]
    return stripped


def version_parts(tag: object) -> SemverKey | None:
    if not isinstance(tag, str):
        return None
    normalized = _normalize_tag(tag)
    match = SEMVER_PATTERN.fullmatch(normalized)
    if match is None:
        return None
    major_s, minor_s, patch_s, prerelease_s, _build_s = match.groups()
    major = int(major_s)
    minor = int(minor_s) if minor_s is not None else 0
    patch = int(patch_s) if patch_s is not None else 0
    if prerelease_s is None:
        return (major, minor, patch, 1, ())
    prerelease_parts = tuple(
        (0, int(part), "") if part.isdigit() else (1, 0, part)
        for part in prerelease_s.split(".")
    )
    return (major, minor, patch, 0, prerelease_parts)


def compare_semver(a: object, b: object) -> int | None:
    left = version_parts(a)
    right = version_parts(b)
    if left is None or right is None:
        return None
    if left < right:
        return -1
    if left > right:
        return 1
    return 0


def _extract_min_server_version(release: dict[str, Any]) -> str | None:
    aliases = load_release_policy().get("manifest_field_aliases", {}).get("min_server_version", ())
    for key in aliases:
        value = release.get(key)
        if isinstance(value, str) and value.strip() and version_parts(value) is not None:
            return _normalize_tag(value)
    return None


def cache_path() -> Path:
    return Path.home() / ".config" / "dailyos" / "update_check.json"


def read_cache(path: Path, now: float) -> tuple[str | None, str | None, str | None] | None:
    try:
        cached = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(cached, dict) or "latest_version" not in cached:
        return None
    checked_at = cached.get("checked_at")
    if isinstance(checked_at, bool) or not isinstance(checked_at, (int, float)):
        return None
    if not now - CACHE_TTL_SECONDS < checked_at <= now:
        return None
    latest = cached["latest_version"]
    if latest is None:
        return None, None, None
    source = cached.get("source", "github")  # Earlier releases only checked GitHub.
    if version_parts(latest) is None or not isinstance(source, str) or source not in RELEASE_API_URLS:
        return None
    min_server = cached.get("min_server_version")
    normalized_min = (
        _normalize_tag(min_server)
        if isinstance(min_server, str) and version_parts(min_server) is not None
        else None
    )
    return _normalize_tag(latest), source, normalized_min


def fetch_latest_version(timeout: float) -> tuple[str | None, str | None, str | None]:
    headers = {"Accept": "application/json", "User-Agent": f"dailyos-cli/{__version__}"}
    for source, url in RELEASE_API_URLS.items():
        try:
            response = httpx.get(url, headers=headers, timeout=timeout)
            if response.status_code != httpx.codes.OK:
                continue
            release = response.json()
        except (httpx.HTTPError, OSError, ValueError):
            continue
        if not isinstance(release, dict):
            continue
        version = release.get("tag_name" if source == "github" else "version")
        if isinstance(version, str) and version_parts(version) is not None:
            return _normalize_tag(version), source, _extract_min_server_version(release)
    return None, None, None


def check_update(*, force: bool = False) -> dict[str, object]:
    result: dict[str, object] = {
        "current_version": __version__,
        "latest_version": None,
        "update_available": None,
        "source": None,
    }
    if os.environ.get("DAILYOS_NO_UPDATE_CHECK") == "1":
        return result

    try:
        path = cache_path()
    except (OSError, RuntimeError):
        if not force:
            return result
        path = None

    now = time.time()
    cached = read_cache(path, now) if path is not None and not force else None
    if cached is None:
        latest, source, min_server_version = fetch_latest_version(timeout=5.0 if force else 2.5)
        if path is not None:
            try:
                # Cache failed attempts too so offline commands only retry once a day.
                cache_entry: dict[str, object] = {
                    "checked_at": now,
                    "latest_version": latest,
                    "source": source,
                }
                if min_server_version is not None:
                    cache_entry["min_server_version"] = min_server_version
                write_private_json(path, cache_entry)
            except OSError:
                pass
    else:
        latest, source, min_server_version = cached

    if latest is not None:
        latest_parts = version_parts(latest)
        current_parts = version_parts(__version__)
        update_available = (
            latest_parts > current_parts
            if latest_parts is not None and current_parts is not None
            else False
        )
        result.update(latest_version=latest, source=source, update_available=update_available)
        if min_server_version is not None:
            result["min_server_version"] = min_server_version
    return result


def update_hint(latest: str, source: str) -> str:
    return (
        f"DailyOS CLI {latest} is available (installed: {__version__}, source: {source}): "
        f"{RELEASE_PAGE_URLS[source]}"
    )
