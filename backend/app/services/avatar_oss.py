import base64
import hashlib
import hmac
import time
from collections.abc import AsyncIterable
from email.utils import formatdate
from urllib.parse import quote, urlencode
from uuid import UUID

import httpx

from app.core.config import Settings

AVATAR_EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
}


def avatar_disposition(content_type: str) -> str:
    return f'inline; filename="avatar.{AVATAR_EXTENSIONS[content_type]}"'


def avatar_object_key(settings: Settings, user_id: UUID, file_id: UUID, content_type: str) -> str:
    extension = AVATAR_EXTENSIONS[content_type]
    prefix = settings.avatar_oss_prefix.strip().strip("/")
    return f"{prefix}/{user_id}/{file_id}.{extension}".lstrip("/")


def avatar_cdn_url(settings: Settings, storage_path: str) -> str | None:
    base_url = settings.avatar_cdn_base_url.strip().rstrip("/")
    if not base_url or not storage_path.startswith("oss:"):
        return None
    return f"{base_url}/{quote(storage_path.removeprefix('oss:'))}"


def presign_avatar_put_url(
    settings: Settings,
    object_key: str,
    content_type: str,
    *,
    expires_in: int | None = None,
) -> tuple[str, dict[str, str], int]:
    ttl = expires_in or settings.files_storage_presign_ttl_seconds
    bucket = settings.avatar_oss_bucket.strip()
    endpoint = settings.avatar_oss_endpoint.strip().removeprefix("https://").rstrip("/")
    access_key = settings.avatar_oss_access_key_id.strip()
    secret = settings.avatar_oss_access_key_secret.get_secret_value().encode()
    expires = int(time.time()) + ttl
    canonical = f"PUT\n\n{content_type}\n{expires}\n/{bucket}/{object_key}"
    signature = base64.b64encode(hmac.new(secret, canonical.encode(), hashlib.sha1).digest()).decode("ascii")
    query = urlencode([
        ("OSSAccessKeyId", access_key),
        ("Expires", str(expires)),
        ("Signature", signature),
    ], quote_via=quote)
    url = f"https://{bucket}.{endpoint}/{quote(object_key)}?{query}"
    headers = {
        "Content-Type": content_type,
        "Content-Disposition": avatar_disposition(content_type),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable",
    }
    return url, headers, ttl


async def _request(
    settings: Settings, method: str, object_key: str, *, content_type: str = "",
    content: AsyncIterable[bytes] | None = None, size: int = 0,
) -> httpx.Response:
    bucket = settings.avatar_oss_bucket.strip()
    endpoint = settings.avatar_oss_endpoint.strip().removeprefix("https://").rstrip("/")
    date = formatdate(usegmt=True)
    canonical = f"{method}\n\n{content_type}\n{date}\n/{bucket}/{object_key}"
    secret = settings.avatar_oss_access_key_secret.get_secret_value().encode()
    signature = base64.b64encode(hmac.new(secret, canonical.encode(), hashlib.sha1).digest()).decode("ascii")
    headers = {
        "Date": date,
        "Authorization": f"OSS {settings.avatar_oss_access_key_id.strip()}:{signature}",
    }
    if method == "PUT":
        headers.update({
            "Content-Type": content_type,
            "Content-Length": str(size),
            "Content-Disposition": avatar_disposition(content_type),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=31536000, immutable",
        })
    url = f"https://{bucket}.{endpoint}/{quote(object_key)}"
    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.request(method, url, headers=headers, content=content)
    if method == "DELETE" and response.status_code in (200, 204, 404):
        return response
    if method == "HEAD" and response.status_code == 404:
        return response
    response.raise_for_status()
    return response


async def upload_avatar_object(
    settings: Settings, object_key: str, content: AsyncIterable[bytes], content_type: str, size: int,
) -> None:
    await _request(settings, "PUT", object_key, content_type=content_type, content=content, size=size)


async def head_avatar_object(settings: Settings, object_key: str) -> tuple[bool, int | None]:
    response = await _request(settings, "HEAD", object_key)
    if response.status_code == 404:
        return False, None
    raw_len = response.headers.get("content-length")
    if raw_len is None:
        return True, None
    try:
        return True, int(raw_len)
    except ValueError:
        return True, None


async def delete_avatar_object(settings: Settings, object_key: str) -> None:
    await _request(settings, "DELETE", object_key)
