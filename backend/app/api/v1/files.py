import hashlib
import re
import shutil
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import httpx
import jwt
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import Headers, UploadFile as MultipartUploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.api.deps import get_current_user
from app.api.v1.preferences import avatar_storage_path, commit_profile
from app.core.config import Settings
from app.db.models import Attachment, Task, User
from app.db.session import get_session
from app.services.avatar_image import AVATAR_MAX_BYTES, sanitize_avatar
from app.services.avatar_oss import (
    AVATAR_EXTENSIONS,
    avatar_cdn_url,
    avatar_disposition,
    avatar_object_key,
    delete_avatar_object,
    head_avatar_object,
    presign_avatar_put_url,
    upload_avatar_object,
)
from app.services.object_storage import (
    attachment_object_key,
    delete_storage_object,
    encode_storage_path,
    head_storage_object,
    object_cdn_url,
    parse_storage_path,
    presign_get_url,
    presign_put_url,
    storage_avatar_object_key,
    upload_storage_object,
    validate_attachment_metadata,
)
from app.services.sync_engine import acquire_user_sync_lock, commit_entity

router = APIRouter(prefix="/files", tags=["files"])
_SAFE_FILENAME = re.compile(r"[^A-Za-z0-9._-]+")
_CHUNK_SIZE = 1024 * 1024
_UPLOAD_MULTIPART_OVERHEAD_BYTES = 64 * 1024
_AVATAR_BODY_MAX_BYTES = AVATAR_MAX_BYTES + _UPLOAD_MULTIPART_OVERHEAD_BYTES
_AVATAR_TOO_LARGE = "Avatar exceeds the 5 MiB size limit"
_FILE_PRESIGN_PURPOSE = "file_presign_upload"
_AVATAR_PRESIGN_PURPOSE = "avatar_presign_upload"


class AttachmentPresignRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    mime_type: str = Field(default="application/octet-stream", max_length=255)
    size_bytes: int = Field(ge=0)
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{64}$")
    task_id: UUID | None = None


class AttachmentConfirmRequest(BaseModel):
    upload_token: str = Field(min_length=1)
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{64}$")


class AvatarPresignRequest(BaseModel):
    mime_type: str = Field(min_length=1, max_length=64)
    size_bytes: int = Field(ge=1)
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{64}$")


class AvatarConfirmRequest(BaseModel):
    upload_token: str = Field(min_length=1)
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{64}$")


def _encode_upload_token(settings: Settings, payload: dict[str, Any], ttl_seconds: int) -> str:
    now = datetime.now(UTC)
    claims = {
        **payload,
        "iat": now,
        "exp": now + timedelta(seconds=ttl_seconds + 60),
    }
    return jwt.encode(claims, settings.jwt_secret.get_secret_value(), algorithm="HS256")


def _decode_upload_token(settings: Settings, token: str, expected_purpose: str, user_id: UUID) -> dict[str, Any]:
    try:
        claims = jwt.decode(token, settings.jwt_secret.get_secret_value(), algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status_code=400, detail="Invalid or expired upload token") from None
    if claims.get("purpose") != expected_purpose:
        raise HTTPException(status_code=400, detail="Invalid upload token purpose")
    if claims.get("sub") != str(user_id):
        raise HTTPException(status_code=403, detail="Upload token does not belong to current user")
    return claims


async def _verify_task_ownership(session: AsyncSession, user_id: UUID, task_id: UUID | None) -> None:
    if task_id is None:
        return
    task = await session.scalar(
        select(Task.id).where(
            Task.id == task_id,
            Task.user_id == user_id,
            Task.deleted_at.is_(None),
        )
    )
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")


async def _check_user_storage_limit(
    session: AsyncSession, settings: Settings, user_id: UUID, additional_bytes: int,
) -> None:
    max_user_storage_bytes = settings.max_user_storage_bytes
    if max_user_storage_bytes is None:
        return
    stored_bytes = await session.scalar(select(func.coalesce(func.sum(Attachment.size_bytes), 0)).where(
        Attachment.user_id == user_id, Attachment.deleted_at.is_(None),
    )) or 0
    if stored_bytes + additional_bytes > max_user_storage_bytes:
        raise HTTPException(413, "User attachment storage limit exceeded")


async def _delete_stored_object(settings: Settings, storage_path: str) -> None:
    if storage_path.startswith("oss:"):
        await delete_avatar_object(settings, storage_path.removeprefix("oss:"))
        return
    parsed = parse_storage_path(storage_path)
    if parsed is not None:
        provider, object_key = parsed
        await delete_storage_object(settings, object_key, provider=provider)
        return
    await _remove_file(settings, storage_path)


def _resolved_avatar_url(settings: Settings, storage_path: str) -> str | None:
    if storage_path.startswith("oss:"):
        return avatar_cdn_url(settings, storage_path)
    return object_cdn_url(settings, storage_path)


class _AvatarTooLarge(MultiPartException):
    def __init__(self) -> None:
        super().__init__(_AVATAR_TOO_LARGE)


class _AvatarMultipartParser(MultiPartParser):
    _file_bytes = 0

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        self._file_bytes += end - start
        if self._file_bytes > AVATAR_MAX_BYTES:
            raise _AvatarTooLarge()
        super().on_part_data(data, start, end)


async def _avatar_body(request: Request):
    bytes_read = 0
    async for chunk in request.stream():
        bytes_read += len(chunk)
        if bytes_read > _AVATAR_BODY_MAX_BYTES:
            raise _AvatarTooLarge()
        yield chunk


async def _read_avatar(request: Request) -> UploadFile:
    try:
        length = int(request.headers.get("content-length", "0"))
    except ValueError:
        raise HTTPException(400, "Invalid Content-Length") from None
    if length > _AVATAR_BODY_MAX_BYTES:
        raise HTTPException(413, _AVATAR_TOO_LARGE)
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "multipart/form-data":
        raise HTTPException(415, "Avatar upload requires multipart/form-data")
    try:
        form = await _AvatarMultipartParser(request.headers, _avatar_body(request), max_files=1, max_fields=0).parse()
    except _AvatarTooLarge:
        raise HTTPException(413, _AVATAR_TOO_LARGE) from None
    except MultiPartException:
        raise HTTPException(400, "Invalid avatar form") from None
    try:
        file = form.get("file")
        if not isinstance(file, MultipartUploadFile):
            raise HTTPException(422, "Avatar file is required")
        data = await file.read(AVATAR_MAX_BYTES)
    finally:
        await form.close()
    clean, mime_type = await run_in_threadpool(sanitize_avatar, data)
    return UploadFile(
        BytesIO(clean), size=len(clean), filename=f"avatar.{AVATAR_EXTENSIONS[mime_type]}",
        headers=Headers({"Content-Type": mime_type}),
    )


def _local_avatar_path(user_id: UUID, file_id: UUID, extension: str) -> str:
    return f"{user_id}/avatar-{file_id.hex}.{extension}"


def _safe_storage_path(root: Path, relative: str) -> Path:
    resolved_root = root.resolve()
    resolved_path = (resolved_root / relative).resolve()
    if resolved_root not in resolved_path.parents:
        raise HTTPException(status_code=404, detail="File not found")
    return resolved_path


async def _chunks(file: UploadFile):
    while chunk := await file.read(_CHUNK_SIZE):
        yield chunk


def _copy_local(file: UploadFile, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as output:
        shutil.copyfileobj(file.file, output, _CHUNK_SIZE)


async def _remove_file(settings: Settings, relative: str) -> None:
    await run_in_threadpool(_safe_storage_path(settings.files_root, relative).unlink, missing_ok=True)


async def _save_upload(
    request: Request, file: UploadFile, user: User, session: AsyncSession, task_id: UUID | None,
    *, avatar: bool = False,
):
    await _verify_task_ownership(session, user.id, task_id)
    digest = hashlib.sha256()
    size = 0
    async for chunk in _chunks(file):
        digest.update(chunk)
        size += len(chunk)
        max_upload_bytes = request.app.state.settings.max_upload_bytes
        if max_upload_bytes is not None and size > max_upload_bytes:
            raise HTTPException(413, "Upload exceeds the configured per-file size limit")
    await file.seek(0)
    original = Path(file.filename or "upload").name
    settings: Settings = request.app.state.settings
    # Keep accounting and persistence in the same per-user write transaction.
    await acquire_user_sync_lock(session, user.id)
    await _check_user_storage_limit(session, settings, user.id, size)
    content_type = file.content_type or "application/octet-stream"
    file_id = uuid4()
    if avatar and settings.avatar_oss_enabled:
        object_key = avatar_object_key(settings, user.id, file_id, content_type)
        try:
            await upload_avatar_object(settings, object_key, _chunks(file), content_type, size)
        except (httpx.HTTPError, OSError):
            raise HTTPException(502, "File storage unavailable") from None
        return Attachment(
            id=file_id, user_id=user.id, task_id=None, filename=original, mime_type=content_type,
            size_bytes=size, sha256=digest.hexdigest(), storage_path=f"oss:{object_key}",
        )
    if settings.files_storage_enabled:
        if avatar:
            object_key = storage_avatar_object_key(settings, user.id, file_id, content_type)
        else:
            object_key = attachment_object_key(settings, user.id, file_id, original)
        try:
            await upload_storage_object(
                settings, object_key, _chunks(file), content_type, size,
                filename=original, avatar=avatar,
            )
        except (httpx.HTTPError, OSError):
            raise HTTPException(502, "File storage unavailable") from None
        return Attachment(
            id=file_id, user_id=user.id, task_id=None if avatar else task_id, filename=original,
            mime_type=content_type, size_bytes=size, sha256=digest.hexdigest(),
            storage_path=encode_storage_path(settings.files_storage_provider, object_key),
        )
    if avatar:
        relative = _local_avatar_path(user.id, file_id, AVATAR_EXTENSIONS[content_type])
    else:
        safe_name = _SAFE_FILENAME.sub("_", original).strip("._")[:180] or "upload"
        relative = f"{user.id}/{uuid4().hex}_{safe_name}"
    try:
        await run_in_threadpool(_copy_local, file, _safe_storage_path(settings.files_root, relative))
    except OSError:
        with suppress(OSError):
            await _remove_file(settings, relative)
        raise HTTPException(502, "File storage unavailable") from None
    attachment = Attachment(
        id=file_id,
        user_id=user.id,
        task_id=task_id,
        filename=original,
        mime_type=content_type,
        size_bytes=size,
        sha256=digest.hexdigest(),
        storage_path=relative,
    )
    return attachment


def _attachment_json(attachment: Attachment) -> dict:
    return {
        "id": str(attachment.id),
        "filename": attachment.filename,
        "mime_type": attachment.mime_type,
        "size_bytes": attachment.size_bytes,
        "sha256": attachment.sha256,
    }


@router.post("/presign")
async def presign_file_upload(
    body: AttachmentPresignRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    settings: Settings = request.app.state.settings
    if not settings.files_storage_enabled:
        raise HTTPException(status_code=501, detail="Direct object storage upload is not configured")
    await _verify_task_ownership(session, user.id, body.task_id)
    filename, mime_type = validate_attachment_metadata(body.filename, body.mime_type)
    if settings.max_upload_bytes is not None and body.size_bytes > settings.max_upload_bytes:
        raise HTTPException(413, "Upload exceeds the configured per-file size limit")
    await _check_user_storage_limit(session, settings, user.id, body.size_bytes)

    file_id = uuid4()
    object_key = attachment_object_key(settings, user.id, file_id, filename)
    storage_path = encode_storage_path(settings.files_storage_provider, object_key)
    presigned = presign_put_url(settings, object_key, content_type=mime_type, filename=filename)
    upload_token = _encode_upload_token(
        settings,
        {
            "purpose": _FILE_PRESIGN_PURPOSE,
            "sub": str(user.id),
            "file_id": str(file_id),
            "storage_path": storage_path,
            "filename": filename,
            "mime_type": mime_type,
            "size_bytes": body.size_bytes,
            "sha256": body.sha256.lower() if body.sha256 else "",
            "task_id": str(body.task_id) if body.task_id is not None else None,
        },
        presigned.expires_in,
    )
    return {
        "file_id": str(file_id),
        "upload_url": presigned.url,
        "method": "PUT",
        "headers": presigned.headers,
        "expires_in": presigned.expires_in,
        "upload_token": upload_token,
    }


@router.post("/confirm")
async def confirm_file_upload(
    body: AttachmentConfirmRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    settings: Settings = request.app.state.settings
    if not settings.files_storage_enabled:
        raise HTTPException(status_code=501, detail="Direct object storage upload is not configured")
    claims = _decode_upload_token(settings, body.upload_token, _FILE_PRESIGN_PURPOSE, user.id)
    try:
        file_id = UUID(claims["file_id"])
        task_id = UUID(claims["task_id"]) if claims.get("task_id") else None
        storage_path = str(claims["storage_path"])
        filename = str(claims["filename"])
        mime_type = str(claims["mime_type"])
        claimed_size = int(claims["size_bytes"])
    except (KeyError, ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Malformed upload token") from None

    parsed = parse_storage_path(storage_path)
    if parsed is None:
        raise HTTPException(status_code=400, detail="Invalid upload storage target")
    provider, object_key = parsed

    await _verify_task_ownership(session, user.id, task_id)
    try:
        head = await head_storage_object(settings, object_key, provider=provider)
    except (httpx.HTTPError, OSError):
        raise HTTPException(502, "File storage unavailable") from None
    if not head.exists:
        raise HTTPException(status_code=400, detail="Uploaded object not found in storage")

    actual_size = head.content_length if head.content_length is not None else claimed_size
    if settings.max_upload_bytes is not None and actual_size > settings.max_upload_bytes:
        with suppress(Exception):
            await delete_storage_object(settings, object_key, provider=provider)
        raise HTTPException(413, "Upload exceeds the configured per-file size limit")

    sha256_value = (body.sha256 or claims.get("sha256") or "").lower()
    await acquire_user_sync_lock(session, user.id)
    existing = await session.scalar(
        select(Attachment).where(
            Attachment.id == file_id,
            Attachment.user_id == user.id,
            Attachment.deleted_at.is_(None),
        )
    )
    if existing is not None:
        return _attachment_json(existing)

    try:
        await _check_user_storage_limit(session, settings, user.id, actual_size)
    except HTTPException:
        with suppress(Exception):
            await delete_storage_object(settings, object_key, provider=provider)
        raise

    attachment = Attachment(
        id=file_id,
        user_id=user.id,
        task_id=task_id,
        filename=filename,
        mime_type=mime_type,
        size_bytes=actual_size,
        sha256=sha256_value,
        storage_path=storage_path,
    )
    try:
        session.add(attachment)
        await commit_entity(session, attachment)
    except Exception:
        with suppress(Exception):
            await delete_storage_object(settings, object_key, provider=provider)
        raise
    return _attachment_json(attachment)


@router.post("/upload")
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    task_id: UUID | None = Form(None),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    max_upload_bytes = request.app.state.settings.max_upload_bytes
    content_length = request.headers.get("content-length")
    if max_upload_bytes is not None and content_length:
        try:
            if int(content_length) > max_upload_bytes + _UPLOAD_MULTIPART_OVERHEAD_BYTES:
                raise HTTPException(413, "Upload exceeds the configured per-file size limit")
        except ValueError:
            raise HTTPException(400, "Invalid Content-Length") from None
    attachment = await _save_upload(request, file, user, session, task_id)
    try:
        await acquire_user_sync_lock(session, user.id)
        session.add(attachment)
        await commit_entity(session, attachment)
    except Exception:
        with suppress(Exception):
            await _delete_stored_object(request.app.state.settings, attachment.storage_path)
        raise
    return _attachment_json(attachment)


@router.get("/{file_id}")
async def download_file(
    file_id: UUID,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    attachment = await session.scalar(
        select(Attachment).where(Attachment.id == file_id, Attachment.user_id == user.id, Attachment.deleted_at.is_(None))
    )
    if attachment is None:
        raise HTTPException(status_code=404, detail="File not found")
    settings: Settings = request.app.state.settings
    if attachment.storage_path.startswith("oss:"):
        url = avatar_cdn_url(settings, attachment.storage_path)
        if url is None:
            raise HTTPException(502, "Avatar CDN unavailable")
        return RedirectResponse(
            url, status_code=302, headers={"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"},
        )
    parsed = parse_storage_path(attachment.storage_path)
    if parsed is not None:
        provider, object_key = parsed
        is_avatar = user.avatar_file_id == attachment.id and attachment.mime_type in AVATAR_EXTENSIONS
        cdn_url = object_cdn_url(settings, attachment.storage_path) if is_avatar else None
        if cdn_url is not None:
            url = cdn_url
        else:
            if not settings.files_storage_enabled:
                raise HTTPException(502, "File storage unavailable")
            url = presign_get_url(
                settings,
                object_key,
                provider=provider,
                filename=attachment.filename,
                content_type=attachment.mime_type,
                avatar=is_avatar,
            )
        return RedirectResponse(
            url, status_code=302, headers={"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"},
        )
    headers = {"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"}
    extension = AVATAR_EXTENSIONS.get(attachment.mime_type)
    if extension and attachment.storage_path == _local_avatar_path(user.id, file_id, extension):
        headers["Content-Disposition"] = avatar_disposition(attachment.mime_type)
    path = _safe_storage_path(settings.files_root, attachment.storage_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(
        path, media_type=attachment.mime_type,
        filename=None if "Content-Disposition" in headers else attachment.filename,
        headers=headers,
    )


avatar_router = APIRouter(prefix="/me", tags=["profile"])


@avatar_router.post("/avatar/presign")
async def presign_avatar_upload(
    body: AvatarPresignRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    settings: Settings = request.app.state.settings
    if not (settings.avatar_oss_enabled or settings.files_storage_enabled):
        raise HTTPException(status_code=501, detail="Direct object storage upload is not configured")
    mime_type = body.mime_type.split(";", 1)[0].strip().lower()
    if mime_type not in AVATAR_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Avatar must be a valid PNG, JPEG, or WebP image")
    if body.size_bytes > AVATAR_MAX_BYTES:
        raise HTTPException(413, _AVATAR_TOO_LARGE)
    if settings.max_upload_bytes is not None and body.size_bytes > settings.max_upload_bytes:
        raise HTTPException(413, "Upload exceeds the configured per-file size limit")
    await _check_user_storage_limit(session, settings, user.id, body.size_bytes)

    file_id = uuid4()
    if settings.avatar_oss_enabled:
        object_key = avatar_object_key(settings, user.id, file_id, mime_type)
        storage_path = f"oss:{object_key}"
        upload_url, headers, expires_in = presign_avatar_put_url(settings, object_key, mime_type)
    else:
        object_key = storage_avatar_object_key(settings, user.id, file_id, mime_type)
        storage_path = encode_storage_path(settings.files_storage_provider, object_key)
        presigned = presign_put_url(settings, object_key, content_type=mime_type, avatar=True)
        upload_url, headers, expires_in = presigned.url, presigned.headers, presigned.expires_in

    upload_token = _encode_upload_token(
        settings,
        {
            "purpose": _AVATAR_PRESIGN_PURPOSE,
            "sub": str(user.id),
            "file_id": str(file_id),
            "storage_path": storage_path,
            "filename": f"avatar.{AVATAR_EXTENSIONS[mime_type]}",
            "mime_type": mime_type,
            "size_bytes": body.size_bytes,
            "sha256": body.sha256.lower() if body.sha256 else "",
        },
        expires_in,
    )
    return {
        "file_id": str(file_id),
        "upload_url": upload_url,
        "method": "PUT",
        "headers": headers,
        "expires_in": expires_in,
        "upload_token": upload_token,
    }


@avatar_router.post("/avatar/confirm")
async def confirm_avatar_upload(
    body: AvatarConfirmRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    settings: Settings = request.app.state.settings
    if not (settings.avatar_oss_enabled or settings.files_storage_enabled):
        raise HTTPException(status_code=501, detail="Direct object storage upload is not configured")
    claims = _decode_upload_token(settings, body.upload_token, _AVATAR_PRESIGN_PURPOSE, user.id)
    try:
        file_id = UUID(claims["file_id"])
        storage_path = str(claims["storage_path"])
        filename = str(claims["filename"])
        mime_type = str(claims["mime_type"])
        claimed_size = int(claims["size_bytes"])
    except (KeyError, ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Malformed upload token") from None

    if mime_type not in AVATAR_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Avatar must be a valid PNG, JPEG, or WebP image")

    try:
        if storage_path.startswith("oss:"):
            exists, head_size = await head_avatar_object(settings, storage_path.removeprefix("oss:"))
        else:
            parsed = parse_storage_path(storage_path)
            if parsed is None:
                raise HTTPException(status_code=400, detail="Invalid upload storage target")
            head = await head_storage_object(settings, parsed[1], provider=parsed[0])
            exists, head_size = head.exists, head.content_length
    except HTTPException:
        raise
    except (httpx.HTTPError, OSError):
        raise HTTPException(502, "File storage unavailable") from None

    if not exists:
        raise HTTPException(status_code=400, detail="Uploaded object not found in storage")

    actual_size = head_size if head_size is not None else claimed_size
    if actual_size > AVATAR_MAX_BYTES:
        with suppress(Exception):
            await _delete_stored_object(settings, storage_path)
        raise HTTPException(413, _AVATAR_TOO_LARGE)
    if settings.max_upload_bytes is not None and actual_size > settings.max_upload_bytes:
        with suppress(Exception):
            await _delete_stored_object(settings, storage_path)
        raise HTTPException(413, "Upload exceeds the configured per-file size limit")

    sha256_value = (body.sha256 or claims.get("sha256") or "").lower()
    avatar_url = _resolved_avatar_url(settings, storage_path)
    attachment = Attachment(
        id=file_id,
        user_id=user.id,
        task_id=None,
        filename=filename,
        mime_type=mime_type,
        size_bytes=actual_size,
        sha256=sha256_value,
        storage_path=storage_path,
    )
    old_path: str | None = None
    try:
        await acquire_user_sync_lock(session, user.id)
        await _check_user_storage_limit(session, settings, user.id, actual_size)
        await session.refresh(user)
        old_path = await avatar_storage_path(session, user)
        session.add(attachment)
        await session.flush()
        user.avatar_file_id = attachment.id
        user.version += 1
        await commit_profile(session, user, avatar_url=avatar_url)
    except Exception:
        if session.in_transaction() or attachment not in session:
            with suppress(Exception):
                await _delete_stored_object(settings, storage_path)
        raise

    if old_path and (old_path.startswith("oss:") or parse_storage_path(old_path) is not None) and old_path != storage_path:
        with suppress(Exception):
            await _delete_stored_object(settings, old_path)

    result = {"avatar_file_id": str(attachment.id)}
    if avatar_url is not None:
        result["avatar_url"] = avatar_url
    return result


@avatar_router.post(
    "/avatar",
    openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
        "type": "object", "required": ["file"], "properties": {"file": {"type": "string", "format": "binary"}},
    }}}}},
)
async def upload_avatar(
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    settings: Settings = request.app.state.settings
    use_remote = settings.avatar_oss_enabled or settings.files_storage_enabled
    file = await _read_avatar(request)
    try:
        attachment = await _save_upload(request, file, user, session, None, avatar=True)
    finally:
        await file.close()
    path = attachment.storage_path
    avatar_url = _resolved_avatar_url(settings, path)
    try:
        await acquire_user_sync_lock(session, user.id)
        await session.refresh(user)
        old_path = await avatar_storage_path(session, user) if use_remote else None
        session.add(attachment)
        await session.flush()
        user.avatar_file_id = attachment.id
        user.version += 1
        await commit_profile(session, user, avatar_url=avatar_url)
    except Exception:
        if use_remote:
            if session.in_transaction() or attachment not in session:
                with suppress(Exception):
                    await _delete_stored_object(settings, path)
        else:
            with suppress(httpx.HTTPError, OSError):
                await _remove_file(settings, path)
        raise
    if old_path and (old_path.startswith("oss:") or parse_storage_path(old_path) is not None) and old_path != path:
        with suppress(Exception):
            await _delete_stored_object(settings, old_path)
    result = {"avatar_file_id": str(attachment.id)}
    if avatar_url is not None:
        result["avatar_url"] = avatar_url
    return result
