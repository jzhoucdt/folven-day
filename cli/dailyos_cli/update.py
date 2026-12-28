"""Check GitHub releases and the official China mirror for newer stable CLI versions."""

import json
import os
import re
import time
from pathlib import Path

import httpx

from . import __version__
from .config import write_private_json


RELEASE_API_URLS = {
    "github": "https://api.github.com/repos/jzhoucdt/folven-day/releases/latest",
    "mirror": "https://dl.jzhou.zj.cn/dailyos/latest.json",
}
RELEASE_PAGE_URLS = {
    "github": "https://github.com/jzhoucdt/folven-day/releases/latest",
    "mirror": "https://www.znovel.xyz/zh/download/",
}
CACHE_TTL_SECONDS = 24 * 60 * 60
RELEASE_VERSION = re.compile(r"v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")


def version_parts(tag: object) -> tuple[int, ...] | None:
    match = RELEASE_VERSION.fullmatch(tag) if isinstance(tag, str) else None
    if match is None:
        return None
    try:
        return tuple(map(int, match.groups()))
    except ValueError:
        return None


def cache_path() -> Path:
    return Path.home() / ".config" / "dailyos" / "update_check.json"


def read_cache(path: Path, now: float) -> tuple[str | None, str | None] | None:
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
        return None, None
    source = cached.get("source", "github")  # Earlier releases only checked GitHub.
    if version_parts(latest) is None or not isinstance(source, str) or source not in RELEASE_API_URLS:
        return None
    return latest.removeprefix("v"), source


def fetch_latest_version(timeout: float) -> tuple[str | None, str | None]:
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
            return version.removeprefix("v"), source
    return None, None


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
        latest, source = fetch_latest_version(timeout=5.0 if force else 2.5)
        if path is not None:
            try:
                # Cache failed attempts too so offline commands only retry once a day.
                write_private_json(path, {"checked_at": now, "latest_version": latest, "source": source})
            except OSError:
                pass
    else:
        latest, source = cached

    if latest is not None:
        latest_parts = version_parts(latest)
        current_parts = version_parts(__version__)
        update_available = (
            latest_parts > current_parts
            if latest_parts is not None and current_parts is not None
            else False
        )
        result.update(latest_version=latest, source=source, update_available=update_available)
    return result


def update_hint(latest: str, source: str) -> str:
    return (f"DailyOS CLI {latest} is available (installed: {__version__}, source: {source}): "
            f"{RELEASE_PAGE_URLS[source]}")
