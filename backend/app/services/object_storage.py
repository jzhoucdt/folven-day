from __future__ import annotations

import base64
import hashlib
import hmac
import re
import time
from collections.abc import AsyncIterable
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import formatdate
from pathlib import Path
from urllib.parse import quote, urlencode, urlsplit
from uuid import UUID

import httpx
from fastapi import HTTPException

from app.core.config import Settings
from app.services.avatar_oss import AVATAR_EXTENSIONS, avatar_disposition

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_VALID_MIME_RE = re.compile(r"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+$")

BLOCKED_ATTACHMENT_MIME_TYPES = frozenset({
    "text/html",
    "application/xhtml+xml",
    "text/javascript",
    "application/javascript",
    "application/x-javascript",
    "image/svg+xml",
    "application/x-msdownload",
    "application/x-executable",
    "application/x-sh",
    "application/x-bat",
    "application/x-msi",
})

BLOCKED_ATTACHMENT_EXTENSIONS = frozenset({
    ".html",
    ".htm",
    ".xhtml",
    ".svg",
    ".svgz",
    ".js",
    ".mjs",
    ".cjs",
    ".exe",
    ".bat",
    ".cmd",
    ".com",
    ".msi",
    ".dll",
    ".scr",
    ".pif",
    ".vbs",
    ".ps1",
    ".sh",
})

OBJECT_STORAGE_PREFIX = "obj:"


@dataclass(frozen=True)
class PresignedPut:
    url: str
    headers: dict[str, str]
    expires_in: int


@dataclass(frozen=True)
class ObjectHead:
    exists: bool
    content_length: int | None = None
    content_type: str | None = None


def sanitize_attachment_filename(filename: str) -> str:
    base = Path(filename or "upload").name.strip()
    if not base or base in (".", ".."):
        return "upload"
    return base[:255]


def safe_object_filename(filename: str) -> str:
    original = sanitize_attachment_filename(filename)
    return _SAFE_FILENAME_RE.sub("_", original).strip("._")[:180] or "upload"


def validate_attachment_metadata(filename: str, mime_type: str) -> tuple[str, str]:
    clean_name = sanitize_attachment_filename(filename)
    ext = Path(clean_name).suffix.lower()
    if ext in BLOCKED_ATTACHMENT_EXTENSIONS:
        raise HTTPException(status_code=400, detail="File extension is not allowed")

    clean_mime = (mime_type or "application/octet-stream").split(";", 1)[0].strip().lower()
    if not _VALID_MIME_RE.match(clean_mime):
        raise HTTPException(status_code=400, detail="Invalid MIME type")
    if clean_mime in BLOCKED_ATTACHMENT_MIME_TYPES:
        raise HTTPException(status_code=400, detail="MIME type is not allowed")
    return clean_name, clean_mime


def attachment_disposition(filename: str) -> str:
    safe_ascii = safe_object_filename(filename).replace('"', "_")
    encoded = quote(sanitize_attachment_filename(filename), safe="")
    return f'attachment; filename="{safe_ascii}"; filename*=UTF-8\'\'{encoded}'


def attachment_object_key(settings: Settings, user_id: UUID, file_id: UUID, filename: str) -> str:
    prefix = settings.files_storage_prefix.strip().strip("/")
    safe_name = safe_object_filename(filename)
    return f"{prefix}/{user_id}/{file_id}_{safe_name}".lstrip("/")


def storage_avatar_object_key(settings: Settings, user_id: UUID, file_id: UUID, content_type: str) -> str:
    extension = AVATAR_EXTENSIONS[content_type]
    prefix = settings.files_storage_prefix.strip().strip("/")
    return f"{prefix}/avatars/{user_id}/{file_id}.{extension}".lstrip("/")


def encode_storage_path(provider: str, object_key: str) -> str:
    return f"{OBJECT_STORAGE_PREFIX}{provider}:{object_key}"


def parse_storage_path(storage_path: str) -> tuple[str, str] | None:
    if not storage_path.startswith(OBJECT_STORAGE_PREFIX):
        return None
    rest = storage_path.removeprefix(OBJECT_STORAGE_PREFIX)
    if ":" not in rest:
        return None
    provider, object_key = rest.split(":", 1)
    if provider not in ("oss", "r2", "s3") or not object_key:
        return None
    return provider, object_key


def object_cdn_url(settings: Settings, storage_path: str) -> str | None:
    base_url = settings.files_storage_cdn_base_url.strip().rstrip("/")
    parsed = parse_storage_path(storage_path)
    if not base_url or parsed is None:
        return None
    _, object_key = parsed
    return f"{base_url}/{quote(object_key, safe='/')}"


def _parse_endpoint(raw_endpoint: str) -> tuple[str, str]:
    cleaned = raw_endpoint.strip().rstrip("/")
    if "://" in cleaned:
        parsed = urlsplit(cleaned)
        return parsed.scheme or "https", parsed.netloc
    return "https", cleaned


def _oss_url_and_host(settings: Settings, object_key: str) -> tuple[str, str]:
    scheme, host = _parse_endpoint(settings.files_storage_endpoint)
    bucket = settings.files_storage_bucket.strip()
    full_host = f"{bucket}.{host}"
    encoded_key = quote(object_key, safe="/")
    return f"{scheme}://{full_host}/{encoded_key}", full_host


def _s3_url_and_path(settings: Settings, object_key: str) -> tuple[str, str, str]:
    scheme, host = _parse_endpoint(settings.files_storage_endpoint)
    bucket = settings.files_storage_bucket.strip()
    encoded_key = quote(object_key, safe="/")
    canonical_uri = f"/{quote(bucket, safe='')}/{encoded_key}"
    return f"{scheme}://{host}{canonical_uri}", host, canonical_uri


def _sigv4_signing_key(secret: str, datestamp: str, region: str, service: str = "s3") -> bytes:
    k_date = hmac.new(f"AWS4{secret}".encode(), datestamp.encode(), hashlib.sha256).digest()
    k_region = hmac.new(k_date, region.encode(), hashlib.sha256).digest()
    k_service = hmac.new(k_region, service.encode(), hashlib.sha256).digest()
    return hmac.new(k_service, b"aws4_request", hashlib.sha256).digest()


def _sigv4_presign_url(
    settings: Settings,
    method: str,
    object_key: str,
    *,
    expires_in: int,
    content_type: str | None = None,
    response_content_disposition: str | None = None,
    response_content_type: str | None = None,
    now: datetime | None = None,
) -> str:
    now_utc = now or datetime.now(timezone.utc)
    amz_date = now_utc.strftime("%Y%m%dT%H%M%SZ")
    datestamp = now_utc.strftime("%Y%m%d")
    region = (settings.files_storage_region or "auto").strip() or "auto"
    access_key = settings.files_storage_access_key_id.strip()
    secret = settings.files_storage_access_key_secret.get_secret_value()
    url, host, canonical_uri = _s3_url_and_path(settings, object_key)

    signed_headers_map: dict[str, str] = {"host": host}
    if content_type and method == "PUT":
        signed_headers_map["content-type"] = content_type
    sorted_header_names = sorted(signed_headers_map)
    signed_headers = ";".join(sorted_header_names)
    canonical_headers = "".join(f"{name}:{signed_headers_map[name]}\n" for name in sorted_header_names)

    credential_scope = f"{datestamp}/{region}/s3/aws4_request"
    query_params: list[tuple[str, str]] = [
        ("X-Amz-Algorithm", "AWS4-HMAC-SHA256"),
        ("X-Amz-Credential", f"{access_key}/{credential_scope}"),
        ("X-Amz-Date", amz_date),
        ("X-Amz-Expires", str(expires_in)),
        ("X-Amz-SignedHeaders", signed_headers),
    ]
    if response_content_disposition:
        query_params.append(("response-content-disposition", response_content_disposition))
    if response_content_type:
        query_params.append(("response-content-type", response_content_type))
    query_params.sort(key=lambda item: (item[0], item[1]))
    canonical_query = urlencode(query_params, quote_via=quote)

    canonical_request = "\n".join([
        method,
        canonical_uri,
        canonical_query,
        canonical_headers,
        signed_headers,
        "UNSIGNED-PAYLOAD",
    ])
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode()).hexdigest(),
    ])
    signing_key = _sigv4_signing_key(secret, datestamp, region)
    signature = hmac.new(signing_key, string_to_sign.encode(), hashlib.sha256).hexdigest()
    return f"{url}?{canonical_query}&X-Amz-Signature={signature}"


def _oss_presign_url(
    settings: Settings,
    method: str,
    object_key: str,
    *,
    expires_in: int,
    content_type: str = "",
    response_content_disposition: str | None = None,
    response_content_type: str | None = None,
    now_ts: int | None = None,
) -> str:
    bucket = settings.files_storage_bucket.strip()
    access_key = settings.files_storage_access_key_id.strip()
    secret = settings.files_storage_access_key_secret.get_secret_value().encode()
    expires = (now_ts if now_ts is not None else int(time.time())) + expires_in
    url, _ = _oss_url_and_host(settings, object_key)

    subresources: list[tuple[str, str]] = []
    if response_content_disposition:
        subresources.append(("response-content-disposition", response_content_disposition))
    if response_content_type:
        subresources.append(("response-content-type", response_content_type))
    subresources.sort(key=lambda item: item[0])

    canonical_resource = f"/{bucket}/{object_key}"
    if subresources:
        canonical_resource += "?" + "&".join(f"{k}={v}" for k, v in subresources)

    canonical = f"{method}\n\n{content_type}\n{expires}\n{canonical_resource}"
    signature = base64.b64encode(hmac.new(secret, canonical.encode(), hashlib.sha1).digest()).decode("ascii")
    query = [
        ("OSSAccessKeyId", access_key),
        ("Expires", str(expires)),
        ("Signature", signature),
        *subresources,
    ]
    return f"{url}?{urlencode(query, quote_via=quote)}"


def presign_put_url(
    settings: Settings,
    object_key: str,
    *,
    content_type: str,
    filename: str | None = None,
    avatar: bool = False,
) -> PresignedPut:
    expires_in = settings.files_storage_presign_ttl_seconds
    provider = settings.files_storage_provider
    disposition = avatar_disposition(content_type) if avatar else attachment_disposition(filename or "upload")
    headers = {
        "Content-Type": content_type,
        "Content-Disposition": disposition,
        "X-Content-Type-Options": "nosniff",
    }
    if avatar:
        headers["Cache-Control"] = "public, max-age=31536000, immutable"

    if provider == "oss":
        url = _oss_presign_url(
            settings,
            "PUT",
            object_key,
            expires_in=expires_in,
            content_type=content_type,
        )
    else:
        url = _sigv4_presign_url(
            settings,
            "PUT",
            object_key,
            expires_in=expires_in,
            content_type=content_type,
        )
    return PresignedPut(url=url, headers=headers, expires_in=expires_in)


def presign_get_url(
    settings: Settings,
    object_key: str,
    *,
    provider: str | None = None,
    filename: str | None = None,
    content_type: str | None = None,
    avatar: bool = False,
) -> str:
    effective_provider = provider or settings.files_storage_provider
    expires_in = settings.files_storage_presign_ttl_seconds
    disposition = (
        avatar_disposition(content_type)
        if avatar and content_type in AVATAR_EXTENSIONS
        else (attachment_disposition(filename) if filename else None)
    )
    if effective_provider == "oss":
        return _oss_presign_url(
            settings,
            "GET",
            object_key,
            expires_in=expires_in,
            response_content_disposition=disposition,
            response_content_type=content_type,
        )
    return _sigv4_presign_url(
        settings,
        "GET",
        object_key,
        expires_in=expires_in,
        response_content_disposition=disposition,
        response_content_type=content_type,
    )


async def _oss_request(
    settings: Settings,
    method: str,
    object_key: str,
    *,
    content_type: str = "",
    content: AsyncIterable[bytes] | None = None,
    size: int = 0,
    extra_headers: dict[str, str] | None = None,
) -> httpx.Response:
    bucket = settings.files_storage_bucket.strip()
    date = formatdate(usegmt=True)
    canonical = f"{method}\n\n{content_type}\n{date}\n/{bucket}/{object_key}"
    secret = settings.files_storage_access_key_secret.get_secret_value().encode()
    signature = base64.b64encode(hmac.new(secret, canonical.encode(), hashlib.sha1).digest()).decode("ascii")
    headers = {
        "Date": date,
        "Authorization": f"OSS {settings.files_storage_access_key_id.strip()}:{signature}",
    }
    if method == "PUT":
        headers["Content-Type"] = content_type
        headers["Content-Length"] = str(size)
    if extra_headers:
        headers.update(extra_headers)
    url, _ = _oss_url_and_host(settings, object_key)
    async with httpx.AsyncClient(timeout=60) as client:
        return await client.request(method, url, headers=headers, content=content)


async def _s3_request(
    settings: Settings,
    method: str,
    object_key: str,
    *,
    content_type: str = "",
    content: AsyncIterable[bytes] | None = None,
    size: int = 0,
    extra_headers: dict[str, str] | None = None,
) -> httpx.Response:
    now_utc = datetime.now(timezone.utc)
    amz_date = now_utc.strftime("%Y%m%dT%H%M%SZ")
    datestamp = now_utc.strftime("%Y%m%d")
    region = (settings.files_storage_region or "auto").strip() or "auto"
    access_key = settings.files_storage_access_key_id.strip()
    secret = settings.files_storage_access_key_secret.get_secret_value()
    url, host, canonical_uri = _s3_url_and_path(settings, object_key)

    payload_hash = "UNSIGNED-PAYLOAD" if method == "PUT" else hashlib.sha256(b"").hexdigest()
    sign_headers = {
        "host": host,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
    }
    if method == "PUT" and content_type:
        sign_headers["content-type"] = content_type

    sorted_names = sorted(sign_headers)
    signed_headers = ";".join(sorted_names)
    canonical_headers = "".join(f"{name}:{sign_headers[name]}\n" for name in sorted_names)
    credential_scope = f"{datestamp}/{region}/s3/aws4_request"
    canonical_request = "\n".join([
        method,
        canonical_uri,
        "",
        canonical_headers,
        signed_headers,
        payload_hash,
    ])
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode()).hexdigest(),
    ])
    signing_key = _sigv4_signing_key(secret, datestamp, region)
    signature = hmac.new(signing_key, string_to_sign.encode(), hashlib.sha256).hexdigest()

    headers: dict[str, str] = {
        "x-amz-date": amz_date,
        "x-amz-content-sha256": payload_hash,
        "Authorization": (
            f"AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        ),
    }
    if method == "PUT":
        headers["Content-Type"] = content_type
        headers["Content-Length"] = str(size)
    if extra_headers:
        headers.update(extra_headers)
    async with httpx.AsyncClient(timeout=60) as client:
        return await client.request(method, url, headers=headers, content=content)


async def _storage_request(
    settings: Settings,
    method: str,
    object_key: str,
    *,
    provider: str | None = None,
    content_type: str = "",
    content: AsyncIterable[bytes] | None = None,
    size: int = 0,
    extra_headers: dict[str, str] | None = None,
) -> httpx.Response:
    effective_provider = provider or settings.files_storage_provider
    if effective_provider == "oss":
        return await _oss_request(
            settings,
            method,
            object_key,
            content_type=content_type,
            content=content,
            size=size,
            extra_headers=extra_headers,
        )
    return await _s3_request(
        settings,
        method,
        object_key,
        content_type=content_type,
        content=content,
        size=size,
        extra_headers=extra_headers,
    )


async def upload_storage_object(
    settings: Settings,
    object_key: str,
    content: AsyncIterable[bytes],
    content_type: str,
    size: int,
    *,
    filename: str | None = None,
    avatar: bool = False,
) -> None:
    disposition = avatar_disposition(content_type) if avatar else attachment_disposition(filename or "upload")
    extra_headers = {
        "Content-Disposition": disposition,
        "X-Content-Type-Options": "nosniff",
    }
    if avatar:
        extra_headers["Cache-Control"] = "public, max-age=31536000, immutable"
    response = await _storage_request(
        settings,
        "PUT",
        object_key,
        content_type=content_type,
        content=content,
        size=size,
        extra_headers=extra_headers,
    )
    response.raise_for_status()


async def head_storage_object(
    settings: Settings,
    object_key: str,
    *,
    provider: str | None = None,
) -> ObjectHead:
    response = await _storage_request(settings, "HEAD", object_key, provider=provider)
    if response.status_code == 404:
        return ObjectHead(exists=False)
    response.raise_for_status()
    raw_len = response.headers.get("content-length")
    content_length: int | None = None
    if raw_len is not None:
        try:
            content_length = int(raw_len)
        except ValueError:
            content_length = None
    content_type = response.headers.get("content-type")
    if content_type:
        content_type = content_type.split(";", 1)[0].strip().lower()
    return ObjectHead(exists=True, content_length=content_length, content_type=content_type)


async def delete_storage_object(
    settings: Settings,
    object_key: str,
    *,
    provider: str | None = None,
) -> None:
    response = await _storage_request(settings, "DELETE", object_key, provider=provider)
    if response.status_code in (200, 204, 404):
        return
    response.raise_for_status()
