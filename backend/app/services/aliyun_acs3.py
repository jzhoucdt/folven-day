from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import UTC, datetime
from urllib.parse import quote


EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


def _encode(value: str) -> str:
    return quote(value, safe="-_.~")


def _canonical_query(values: dict[str, str]) -> str:
    return "&".join(f"{_encode(key)}={_encode(values[key])}" for key in sorted(values))


def _signature(secret: str, canonical_request: str) -> str:
    string_to_sign = "ACS3-HMAC-SHA256\n" + hashlib.sha256(canonical_request.encode()).hexdigest()
    return hmac.new(secret.encode(), string_to_sign.encode(), hashlib.sha256).hexdigest()


def sign_acs3_request(
    host: str,
    action: str,
    version: str,
    access_key: str,
    secret: str,
    params: dict[str, str],
    *,
    timestamp: str | None = None,
    nonce: str | None = None,
) -> tuple[str, dict[str, str]]:
    """Build the signed URL and headers for an Aliyun ACS3-HMAC-SHA256 POST with an empty body."""
    canonical_qs = _canonical_query(params)
    request_timestamp = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ") if timestamp is None else timestamp
    request_nonce = secrets.token_hex(16) if nonce is None else nonce
    headers = {
        "host": host,
        "x-acs-action": action,
        "x-acs-version": version,
        "x-acs-date": request_timestamp,
        "x-acs-signature-nonce": request_nonce,
        "x-acs-content-sha256": EMPTY_SHA256,
    }
    header_names = sorted(headers)
    signed_headers = ";".join(header_names)
    canonical_headers = "\n".join(f"{key}:{headers[key].strip()}" for key in header_names)
    canonical_request = (
        f"POST\n/\n{canonical_qs}\n{canonical_headers}\n\n{signed_headers}\n{EMPTY_SHA256}"
    )
    signature = _signature(secret, canonical_request)
    headers["Authorization"] = (
        f"ACS3-HMAC-SHA256 Credential={access_key},SignedHeaders={signed_headers},Signature={signature}"
    )
    return f"https://{host}/?{canonical_qs}", headers
