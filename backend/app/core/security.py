from __future__ import annotations

import base64
import hashlib
import hmac
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import jwt

from app.core.config import Settings

PAT_TOKEN_PATTERN = re.compile(r"^dos_pat_([A-Za-z0-9]{1,32})_([A-Za-z0-9_-]+)$")


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _secret(settings: Settings) -> str:
    return settings.jwt_secret.get_secret_value()


def decode_access_token(token: str, settings: Settings) -> dict[str, Any]:
    return jwt.decode(token, _secret(settings), algorithms=["HS256"])


def create_access_token(settings: Settings, user_id: UUID, session_id: UUID) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {"sub": str(user_id), "sid": str(session_id), "iat": now, "exp": now + timedelta(minutes=15)},
        _secret(settings),
        algorithm="HS256",
    )


def refresh_token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def make_refresh_token(settings: Settings, old_token: str, session_id: UUID) -> str:
    secret = _secret(settings).encode()
    raw = hmac.new(secret, f"refresh:{old_token}:{session_id}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def hash_otp(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def safe_hash_equals(expected: str, actual: str) -> bool:
    return hmac.compare_digest(expected, actual)


def parse_pat_prefix(token: str) -> str | None:
    match = PAT_TOKEN_PATTERN.fullmatch(token)
    return match.group(1) if match is not None else None
