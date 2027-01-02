from __future__ import annotations

import json
import re
from collections.abc import Iterable
from functools import lru_cache
from importlib.resources import files
from typing import Any
from urllib.parse import urlsplit

_RAW_HTTPS_RE = re.compile(r"^https://([^/?#]+)([^?#]*)", re.IGNORECASE)
_SEMVER_RE = re.compile(
    r"^(\d+)(?:\.(\d+))?(?:\.(\d+))?"
    r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
    r"(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$"
)

SemverKey = tuple[int, int, int, int, tuple[tuple[int, int, str], ...]]


@lru_cache(maxsize=1)
def load_release_policy() -> dict[str, Any]:
    raw = files("app.core").joinpath("release_policy.json").read_text(encoding="utf-8")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("release_policy.json must contain a JSON object")
    return data


def default_release_download_hosts() -> tuple[str, ...]:
    trusted_hosts = load_release_policy()["trusted_hosts"]
    return tuple(str(host).strip().lower() for host in trusted_hosts)


DEFAULT_RELEASE_DOWNLOAD_HOSTS: tuple[str, ...] = default_release_download_hosts()


def manifest_field_aliases(field: str) -> tuple[str, ...]:
    aliases = load_release_policy()["manifest_field_aliases"].get(field, ())
    return tuple(str(name) for name in aliases)


def is_trusted_release_url(value: Any, allowed_hosts: Iterable[str] | None = None) -> bool:
    if not isinstance(value, str) or not value:
        return False
    if any(char in ("\\", "#") or char.isspace() or ord(char) < 32 or ord(char) == 127 for char in value):
        return False

    raw_match = _RAW_HTTPS_RE.match(value)
    if raw_match is None:
        return False
    raw_authority = raw_match.group(1).lower()
    raw_path = raw_match.group(2).lower()

    try:
        parsed = urlsplit(value)
    except ValueError:
        return False

    if (
        parsed.scheme.lower() != "https"
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment != ""
    ):
        return False
    try:
        port = parsed.port
    except ValueError:
        return False
    if port not in (None, 443):
        return False

    host = (parsed.hostname or "").lower()
    if not host or raw_authority not in (host, f"{host}:443"):
        return False

    policy = load_release_policy()
    trusted_hosts: dict[str, Any] = policy["trusted_hosts"]
    host_rule = trusted_hosts.get(host)
    if not isinstance(host_rule, dict):
        return False

    if allowed_hosts is not None:
        normalized_allowed = {item.strip().lower() for item in allowed_hosts}
        if host not in normalized_allowed:
            return False

    if not host_rule.get("allow_query", True) and "?" in value:
        return False

    parsed_path = parsed.path.lower()
    blocked_substrings = [str(token).lower() for token in policy.get("blocked_path_substrings", ())]
    if any(token in raw_path or token in parsed_path for token in blocked_substrings):
        return False

    prefixes = [str(prefix).lower() for prefix in host_rule.get("allowed_path_prefixes", ())]
    if not prefixes:
        return True

    allow_exact = bool(host_rule.get("allow_exact_prefix", False))
    return any(
        parsed_path.startswith(f"{prefix}/") or (allow_exact and parsed_path == prefix)
        for prefix in prefixes
    )


def parse_semver(value: Any) -> SemverKey | None:
    if not isinstance(value, str):
        return None
    normalized = value.strip()
    if normalized.startswith(("v", "V")):
        normalized = normalized[1:]
    match = _SEMVER_RE.fullmatch(normalized)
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


def compare_semver(a: Any, b: Any) -> int | None:
    left = parse_semver(a)
    right = parse_semver(b)
    if left is None or right is None:
        return None
    if left < right:
        return -1
    if left > right:
        return 1
    return 0
