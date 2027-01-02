import asyncio
import hashlib
import re
import shutil
from collections.abc import Coroutine
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any, Literal
from uuid import UUID, uuid4

import httpx
import jwt
from anyio import CancelScope
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import FormData, Headers, UploadFile as MultipartUploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.api.deps import get_current_user, get_ws_hub
from app.api.v1.preferences import avatar_storage_path, commit_profile
from app.core.config import Settings
from app.db.models import Attachment, DeviceSession, Task, User
from app.db.session import get_session
from app.schemas.common import ApiResponseModel
from app.services.avatar_image import (
    AVATAR_INPUT_MIME_TYPES,
    AVATAR_MAX_BYTES,
    AVATAR_OUTPUT_MIME,
    sanitize_avatar,
    sanitize_avatar_with_source,
)
from app.services.avatar_oss import (
    AVATAR_EXTENSIONS,
    avatar_cdn_url,
    avatar_disposition,
    avatar_object_key,
    delete_avatar_object,
    head_avatar_object,
    presign_avatar_url,
    upload_avatar_object,
)
from app.services.object_storage import (
    MAX_DIRECT_ATTACHMENT_BYTES,
    ObjectHead,
    attachment_object_key,
    copy_uploaded_attachment,
    delete_storage_object,
    encode_storage_path,
    head_storage_object,
    is_remote_avatar_path,
    object_head,
    parse_storage_path,
    presign_get_url,
    presign_put_url,
    read_staged_avatar,
    remote_avatar_url,
    storage_avatar_object_key,
    upload_storage_object,
    upload_staging_key,
    validate_attachment_metadata,
)
from app.services.sync_engine import acquire_user_sync_lock, commit_entity
from app.ws.hub import WebSocketHub

router = APIRouter(prefix="/files", tags=["files"])
_SAFE_FILENAME = re.compile(r"[^A-Za-z0-9._-]+")
_CHUNK_SIZE = 1024 * 1024
_UPLOAD_MULTIPART_OVERHEAD_BYTES = 64 * 1024
_AVATAR_BODY_MAX_BYTES = AVATAR_MAX_BYTES + _UPLOAD_MULTIPART_OVERHEAD_BYTES
_AVATAR_TOO_LARGE = "Avatar exceeds the 5 MiB size limit"
_FILE_PRESIGN_PURPOSE = "file_presign_upload"
_AVATAR_PRESIGN_PURPOSE = "avatar_presign_upload"
_UPLOAD_TOKEN_AUDIENCE = "dailyos-object-storage"
_IMMUTABLE_PRIVATE_CACHE = "private, max-age=31536000, immutable"


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    target = etag.removeprefix("W/").strip()
    for candidate in if_none_match.split(","):
        token = candidate.strip()
        if token == "*" or token.removeprefix("W/").strip() == target:
            return True
    return False


class UploadPresignResponse(ApiResponseModel):
    file_id: str
    upload_url: str
    method: Literal["PUT"]
    headers: dict[str, str]
    expires_in: int
    upload_token: str


class AttachmentUploadResponse(ApiResponseModel):
    id: str
    user_id: str
    task_id: str | None = None
    filename: str
    mime_type: str
    size_bytes: int
    sha256: str
    version: int
    created_at: str
    updated_at: str
    deleted_at: str | None = None


class AvatarUploadResponse(ApiResponseModel):
    avatar_file_id: str
    avatar_url: str | None = None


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


class UploadClaims(BaseModel):
    file_id: UUID
    storage_path: str
    filename: str
    mime_type: str
    size_bytes: int = Field(ge=0)
    sha256: str = ""
    task_id: UUID | None = None


def _file_storage_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    if not settings.files_storage_enabled:
        raise HTTPException(501, "Direct object storage upload is not configured")
    return settings


def _avatar_storage_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    if not (settings.avatar_oss_enabled or settings.files_storage_enabled):
        raise HTTPException(501, "Direct object storage upload is not configured")
    return settings


def _encode_upload_token(settings: Settings, payload: dict[str, Any], ttl_seconds: int) -> str:
    now = datetime.now(UTC)
    claims = {
        **payload,
        "aud": _UPLOAD_TOKEN_AUDIENCE,
        "iat": now,
        "exp": now + timedelta(seconds=ttl_seconds + 60),
    }
    return jwt.encode(claims, settings.jwt_secret.get_secret_value(), algorithm="HS256")


def _decode_upload_token(settings: Settings, token: str, expected_purpose: str, user_id: UUID) -> UploadClaims:
    try:
        claims = jwt.decode(
            token, settings.jwt_secret.get_secret_value(), algorithms=["HS256"], audience=_UPLOAD_TOKEN_AUDIENCE,
            options={"require": ["exp", "iat", "sub", "purpose"]},
        )
    except jwt.PyJWTError:
        raise HTTPException(status_code=400, detail="Invalid or expired upload token") from None
    if claims.get("purpose") != expected_purpose:
        raise HTTPException(status_code=400, detail="Invalid upload token purpose")
    if claims.get("sub") != str(user_id):
        raise HTTPException(status_code=403, detail="Upload token does not belong to current user")
    try:
        return UploadClaims.model_validate(claims)
    except ValidationError:
        raise HTTPException(400, "Malformed upload token") from None


def _expected_upload_hash(claims: UploadClaims, confirmed_hash: str | None) -> str:
    if claims.sha256 and confirmed_hash and claims.sha256 != confirmed_hash.lower():
        raise HTTPException(400, "Upload checksum does not match the request")
    return claims.sha256 or (confirmed_hash or "").lower()


def _check_uploaded_metadata(head: ObjectHead, claims: UploadClaims, max_bytes: int, too_large: str) -> None:
    if head.content_length is not None and head.content_length > max_bytes:
        raise HTTPException(413, too_large)
    if head.content_length != claims.size_bytes:
        raise HTTPException(400, "Uploaded object size does not match the request")
    if head.content_type != claims.mime_type:
        raise HTTPException(400, "Uploaded object MIME type does not match the request")


async def _existing_upload(session: AsyncSession, user_id: UUID, claims: UploadClaims) -> Attachment | None:
    existing = await session.get(Attachment, claims.file_id)
    if existing is not None and (
        existing.user_id != user_id or existing.storage_path != claims.storage_path or existing.deleted_at is not None
    ):
        raise HTTPException(409, "Upload was already used")
    return existing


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


async def _discard_stage(settings: Settings, key: str, *, avatar_oss: bool = False) -> None:
    with suppress(httpx.HTTPError, OSError, HTTPException):
        if avatar_oss:
            await delete_avatar_object(settings, key)
        else:
            await delete_storage_object(settings, key)


class _AvatarTooLarge(MultiPartException):
    def __init__(self) -> None:
        super().__init__(_AVATAR_TOO_LARGE)


class _AvatarMultipartParser(MultiPartParser):
    _file_bytes = 0

    async def parse(self) -> FormData:
        try:
            return await super().parse()
        except (Exception, asyncio.CancelledError):
            # Starlette closes these on multipart errors, including the size limit.
            # Also close them on interrupted reads and unexpected parser errors.
            for file in self._files_to_close_on_error:
                with suppress(OSError):
                    file.close()
            raise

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
        with CancelScope(shield=True):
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


async def _finish_upload_write(write: Coroutine[Any, Any, Any]) -> None:
    # Cleanup needs to know whether the worker or database commit finished.
    with CancelScope(shield=True):
        task = asyncio.create_task(write)
        try:
            await asyncio.shield(task)
        except asyncio.CancelledError:
            with suppress(Exception):
                await task
            raise


async def _discard_upload(settings: Settings, storage_path: str) -> None:
    with CancelScope(shield=True), suppress(httpx.HTTPError, OSError, HTTPException):
        await _delete_stored_object(settings, storage_path)


async def _discard_uncommitted_upload(session: AsyncSession, settings: Settings, attachment: Attachment) -> None:
    # The commit helpers also broadcast after commit. Keep the file if that later step failed.
    if not session.in_transaction() and attachment in session:
        return
    storage_path = attachment.storage_path
    with CancelScope(shield=True), suppress(SQLAlchemyError):
        await session.rollback()
    await _discard_upload(settings, storage_path)


async def _record_upload_activity(request: Request, session: AsyncSession) -> None:
    # Ending the auth read transaction also rolls back its pending activity timestamp.
    device_id = getattr(request.state, "current_session_id", None)
    if device_id is not None:
        await session.execute(update(DeviceSession).where(DeviceSession.id == device_id).values(
            last_active_at=datetime.now(UTC),
        ))


async def _save_upload(
    request: Request, file: UploadFile, user_id: UUID, session: AsyncSession, task_id: UUID | None,
    *, avatar: bool = False,
) -> Attachment:
    with session.no_autoflush:
        await _verify_task_ownership(session, user_id, task_id)
    if session.in_transaction():
        await session.rollback()

    settings: Settings = request.app.state.settings
    max_upload_bytes = settings.max_upload_bytes
    digest = hashlib.sha256()
    size = 0
    async for chunk in _chunks(file):
        digest.update(chunk)
        size += len(chunk)
        if max_upload_bytes is not None and size > max_upload_bytes:
            raise HTTPException(413, "Upload exceeds the configured per-file size limit")
    await file.seek(0)
    original = Path(file.filename or "upload").name
    await _check_user_storage_limit(session, settings, user_id, size)
    if session.in_transaction():
        await session.rollback()
    content_type = file.content_type or "application/octet-stream"
    file_id = uuid4()
    storage_path = None
    try:
        if avatar and settings.avatar_oss_enabled:
            object_key = avatar_object_key(settings, user_id, file_id, content_type)
            storage_path = f"oss:{object_key}"
            await upload_avatar_object(settings, object_key, _chunks(file), content_type, size)
        elif settings.files_storage_enabled:
            if avatar:
                object_key = storage_avatar_object_key(settings, user_id, file_id, content_type)
            else:
                object_key = attachment_object_key(settings, user_id, file_id, original)
            storage_path = encode_storage_path(settings.files_storage_provider, object_key)
            await upload_storage_object(
                settings, object_key, _chunks(file), content_type, size,
                filename=original, avatar=avatar,
            )
        else:
            if avatar:
                storage_path = _local_avatar_path(user_id, file_id, AVATAR_EXTENSIONS[content_type])
            else:
                safe_name = _SAFE_FILENAME.sub("_", original).strip("._")[:180] or "upload"
                storage_path = f"{user_id}/{uuid4().hex}_{safe_name}"
            target = _safe_storage_path(settings.files_root, storage_path)
            await _finish_upload_write(run_in_threadpool(_copy_local, file, target))
    except (Exception, asyncio.CancelledError) as exc:
        # A remote PUT can take effect even if its response is lost.
        if storage_path is not None and not isinstance(exc, FileExistsError):
            await _discard_upload(settings, storage_path)
        if isinstance(exc, (httpx.HTTPError, OSError)):
            raise HTTPException(502, "File storage unavailable") from None
        raise
    return Attachment(
        id=file_id,
        user_id=user_id,
        task_id=None if avatar else task_id,
        filename=original,
        mime_type=content_type,
        size_bytes=size,
        sha256=digest.hexdigest(),
        storage_path=storage_path,
    )


def _attachment_json(attachment: Attachment) -> dict[str, Any]:
    return {
        "id": str(attachment.id),
        "user_id": str(attachment.user_id),
        "task_id": str(attachment.task_id) if attachment.task_id is not None else None,
        "filename": attachment.filename,
        "mime_type": attachment.mime_type,
        "size_bytes": attachment.size_bytes,
        "sha256": attachment.sha256,
        "version": attachment.version,
        "created_at": attachment.created_at.isoformat(),
        "updated_at": attachment.updated_at.isoformat(),
        "deleted_at": attachment.deleted_at.isoformat() if attachment.deleted_at is not None else None,
    }


@router.post("/presign", response_model=UploadPresignResponse)
async def presign_file_upload(
    body: AttachmentPresignRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(_file_storage_settings),
):
    await _verify_task_ownership(session, user.id, body.task_id)
    filename, mime_type = validate_attachment_metadata(body.filename, body.mime_type)
    if settings.max_upload_bytes is not None and body.size_bytes > settings.max_upload_bytes:
        raise HTTPException(413, "Upload exceeds the configured per-file size limit")
    if body.size_bytes > MAX_DIRECT_ATTACHMENT_BYTES:
        raise HTTPException(413, "Upload exceeds the direct transfer size limit")
    await _check_user_storage_limit(session, settings, user.id, body.size_bytes)

    file_id = uuid4()
    object_key = attachment_object_key(settings, user.id, file_id, filename)
    storage_path = encode_storage_path(settings.files_storage_provider, object_key)
    presigned = presign_put_url(
        settings, upload_staging_key(user.id, file_id), content_type=mime_type,
        size=body.size_bytes, filename=filename,
    )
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


@router.post("/confirm", response_model=AttachmentUploadResponse)
async def confirm_file_upload(
    body: AttachmentConfirmRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(_file_storage_settings),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    claims = _decode_upload_token(settings, body.upload_token, _FILE_PRESIGN_PURPOSE, user.id)
    parsed = parse_storage_path(claims.storage_path)
    if parsed is None or parsed[0] != settings.files_storage_provider:
        raise HTTPException(status_code=400, detail="Invalid upload storage target")
    _, final_key = parsed
    stage_key = upload_staging_key(user.id, claims.file_id)
    await acquire_user_sync_lock(session, user.id)
    existing = await _existing_upload(session, user.id, claims)
    if existing is not None:
        return _attachment_json(existing)
    await _verify_task_ownership(session, user.id, claims.task_id)
    sha256_value = _expected_upload_hash(claims, body.sha256)
    try:
        head = await head_storage_object(settings, stage_key)
    except (httpx.HTTPError, OSError):
        raise HTTPException(502, "File storage unavailable") from None
    if not head.exists:
        raise HTTPException(400, "Uploaded object not found in storage")

    max_bytes = min(settings.max_upload_bytes, MAX_DIRECT_ATTACHMENT_BYTES) if settings.max_upload_bytes is not None else MAX_DIRECT_ATTACHMENT_BYTES
    try:
        _check_uploaded_metadata(head, claims, max_bytes, "Upload exceeds the configured per-file size limit")
        await _check_user_storage_limit(session, settings, user.id, claims.size_bytes)
    except HTTPException:
        await _discard_stage(settings, stage_key)
        raise
    if not head.etag:
        raise HTTPException(502, "Missing uploaded object ETag")
    try:
        await copy_uploaded_attachment(settings, stage_key, final_key, head.etag, claims.filename, claims.mime_type)
    except (httpx.HTTPError, OSError):
        raise HTTPException(502, "File storage unavailable") from None

    attachment = Attachment(
        id=claims.file_id,
        user_id=user.id,
        task_id=claims.task_id,
        filename=claims.filename,
        mime_type=claims.mime_type,
        size_bytes=claims.size_bytes,
        sha256=sha256_value,
        storage_path=claims.storage_path,
    )
    try:
        session.add(attachment)
        await commit_entity(session, attachment, ws_hub=ws_hub)
    except Exception:
        if session.in_transaction():
            with suppress(httpx.HTTPError, OSError, HTTPException):
                await delete_storage_object(settings, final_key)
        raise
    await _discard_stage(settings, stage_key)
    return _attachment_json(attachment)


@router.post("/upload", response_model=AttachmentUploadResponse)
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    task_id: UUID | None = Form(None),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    max_upload_bytes = request.app.state.settings.max_upload_bytes
    content_length = request.headers.get("content-length")
    if max_upload_bytes is not None and content_length:
        try:
            if int(content_length) > max_upload_bytes + _UPLOAD_MULTIPART_OVERHEAD_BYTES:
                raise HTTPException(413, "Upload exceeds the configured per-file size limit")
        except ValueError:
            raise HTTPException(400, "Invalid Content-Length") from None
    settings: Settings = request.app.state.settings
    user_id = user.id
    attachment = await _save_upload(request, file, user_id, session, task_id)
    try:
        await acquire_user_sync_lock(session, user_id)
        await _verify_task_ownership(session, user_id, task_id)
        await _check_user_storage_limit(session, settings, user_id, attachment.size_bytes)
        await _record_upload_activity(request, session)
        session.add(attachment)
        await _finish_upload_write(commit_entity(session, attachment, ws_hub=ws_hub))
    except (Exception, asyncio.CancelledError):
        await _discard_uncommitted_upload(session, settings, attachment)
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
            url, status_code=302, headers={"Cache-Control": _IMMUTABLE_PRIVATE_CACHE, "X-Content-Type-Options": "nosniff"},
        )
    parsed = parse_storage_path(attachment.storage_path)
    if parsed is not None:
        provider, object_key = parsed
        is_avatar = (
            user.avatar_file_id == attachment.id and attachment.mime_type in AVATAR_EXTENSIONS
            and is_remote_avatar_path(attachment.storage_path, user.id, attachment.id)
        )
        cdn_url = remote_avatar_url(settings, attachment.storage_path, user.id, attachment.id) if is_avatar else None
        if cdn_url is not None:
            url = cdn_url
            cache_control = _IMMUTABLE_PRIVATE_CACHE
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
            cache_control = "private, no-cache"
        return RedirectResponse(
            url, status_code=302, headers={"Cache-Control": cache_control, "X-Content-Type-Options": "nosniff"},
        )
    headers = {"Cache-Control": _IMMUTABLE_PRIVATE_CACHE, "X-Content-Type-Options": "nosniff"}
    etag = f'"{attachment.sha256}"' if attachment.sha256 else None
    if etag is not None:
        headers["ETag"] = etag
    extension = AVATAR_EXTENSIONS.get(attachment.mime_type)
    if extension and attachment.storage_path == _local_avatar_path(user.id, file_id, extension):
        headers["Content-Disposition"] = avatar_disposition(attachment.mime_type)
    path = _safe_storage_path(settings.files_root, attachment.storage_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    if etag is not None and _etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)
    return FileResponse(
        path, media_type=attachment.mime_type,
        filename=None if "Content-Disposition" in headers else attachment.filename,
        headers=headers,
    )


avatar_router = APIRouter(prefix="/me", tags=["profile"])


@avatar_router.post("/avatar/presign", response_model=UploadPresignResponse)
async def presign_avatar_upload(
    body: AvatarPresignRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(_avatar_storage_settings),
):
    mime_type = body.mime_type.split(";", 1)[0].strip().lower()
    if mime_type not in AVATAR_INPUT_MIME_TYPES:
        raise HTTPException(status_code=400, detail="Avatar must be a valid PNG, JPEG, or WebP image")
    if body.size_bytes > AVATAR_MAX_BYTES:
        raise HTTPException(413, _AVATAR_TOO_LARGE)
    if settings.max_upload_bytes is not None and body.size_bytes > settings.max_upload_bytes:
        raise HTTPException(413, "Upload exceeds the configured per-file size limit")
    await _check_user_storage_limit(session, settings, user.id, body.size_bytes)

    file_id = uuid4()
    if settings.avatar_oss_enabled:
        object_key = avatar_object_key(settings, user.id, file_id, AVATAR_OUTPUT_MIME)
        storage_path = f"oss:{object_key}"
        upload_url = presign_avatar_url(settings, "PUT", upload_staging_key(user.id, file_id), mime_type)
        headers = {"Content-Type": mime_type}
        expires_in = settings.files_storage_presign_ttl_seconds
    else:
        object_key = storage_avatar_object_key(settings, user.id, file_id, AVATAR_OUTPUT_MIME)
        storage_path = encode_storage_path(settings.files_storage_provider, object_key)
        presigned = presign_put_url(
            settings, upload_staging_key(user.id, file_id), content_type=mime_type,
            size=body.size_bytes, avatar=True,
        )
        upload_url, headers, expires_in = presigned.url, presigned.headers, presigned.expires_in

    upload_token = _encode_upload_token(
        settings,
        {
            "purpose": _AVATAR_PRESIGN_PURPOSE,
            "sub": str(user.id),
            "file_id": str(file_id),
            "storage_path": storage_path,
            "filename": f"avatar.{AVATAR_EXTENSIONS[AVATAR_OUTPUT_MIME]}",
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


@avatar_router.post("/avatar/confirm", response_model=AvatarUploadResponse, response_model_exclude_unset=True)
async def confirm_avatar_upload(
    body: AvatarConfirmRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(_avatar_storage_settings),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    claims = _decode_upload_token(settings, body.upload_token, _AVATAR_PRESIGN_PURPOSE, user.id)
    if claims.mime_type not in AVATAR_INPUT_MIME_TYPES:
        raise HTTPException(400, "Avatar must be a valid PNG, JPEG, or WebP image")
    parsed = parse_storage_path(claims.storage_path)
    use_avatar_oss = claims.storage_path.startswith("oss:")
    if use_avatar_oss and settings.avatar_oss_enabled:
        final_key = claims.storage_path.removeprefix("oss:")
    elif parsed is not None and parsed[0] == settings.files_storage_provider:
        final_key = parsed[1]
    else:
        raise HTTPException(400, "Invalid upload storage target")
    await acquire_user_sync_lock(session, user.id)
    existing = await _existing_upload(session, user.id, claims)
    if existing is not None:
        if user.avatar_file_id != existing.id:
            raise HTTPException(409, "Avatar upload was already used")
        result = {"avatar_file_id": str(existing.id)}
        url = remote_avatar_url(settings, existing.storage_path, user.id, existing.id)
        if url is not None:
            result["avatar_url"] = url
        return result
    stage_key = upload_staging_key(user.id, claims.file_id)
    _expected_upload_hash(claims, body.sha256)
    try:
        head = object_head(await head_avatar_object(settings, stage_key)) if use_avatar_oss else await head_storage_object(settings, stage_key)
        if not head.exists:
            raise HTTPException(400, "Uploaded object not found in storage")
        max_bytes = min(AVATAR_MAX_BYTES, settings.max_upload_bytes) if settings.max_upload_bytes is not None else AVATAR_MAX_BYTES
        _check_uploaded_metadata(head, claims, max_bytes, _AVATAR_TOO_LARGE)
        url = presign_avatar_url(settings, "GET", stage_key) if use_avatar_oss else presign_get_url(settings, stage_key)
        raw = await read_staged_avatar(url, claims.size_bytes)
        clean, clean_mime, source_mime = await run_in_threadpool(sanitize_avatar_with_source, raw)
        if source_mime != claims.mime_type or not head.etag:
            raise HTTPException(400, "Uploaded avatar metadata is invalid")
        if claims.sha256 and hashlib.sha256(raw).hexdigest() != claims.sha256:
            raise HTTPException(400, "Upload checksum does not match the request")
        async def clean_chunks():
            yield clean
        if use_avatar_oss:
            await upload_avatar_object(settings, final_key, clean_chunks(), clean_mime, len(clean))
        else:
            await upload_storage_object(settings, final_key, clean_chunks(), clean_mime, len(clean), avatar=True)
    except HTTPException:
        await _discard_stage(settings, stage_key, avatar_oss=use_avatar_oss)
        raise
    except (httpx.HTTPError, OSError):
        raise HTTPException(502, "File storage unavailable") from None
    storage_path = claims.storage_path
    file_id = claims.file_id
    avatar_url = remote_avatar_url(settings, storage_path, user.id, file_id)
    attachment = Attachment(id=file_id, user_id=user.id, task_id=None,
        filename=f"avatar.{AVATAR_EXTENSIONS[clean_mime]}", mime_type=clean_mime,
        size_bytes=len(clean), sha256=hashlib.sha256(clean).hexdigest(), storage_path=storage_path)
    old_path: str | None = None
    old_avatar_id: UUID | None = None
    try:
        await _check_user_storage_limit(session, settings, user.id, len(clean))
        await session.refresh(user)
        old_avatar_id = user.avatar_file_id
        old_path = await avatar_storage_path(session, user)
        session.add(attachment)
        await session.flush()
        user.avatar_file_id = attachment.id
        user.version += 1
        await commit_profile(session, user, avatar_url=avatar_url, ws_hub=ws_hub)
    except Exception:
        if session.in_transaction():
            with suppress(Exception):
                await _delete_stored_object(settings, storage_path)
        raise
    await _discard_stage(settings, stage_key, avatar_oss=use_avatar_oss)
    if old_path and old_avatar_id is not None and is_remote_avatar_path(old_path, user.id, old_avatar_id) and old_path != storage_path:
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
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    settings: Settings = request.app.state.settings
    user_id = user.id
    use_remote = settings.avatar_oss_enabled or settings.files_storage_enabled
    if session.in_transaction():
        await session.rollback()
    file = await _read_avatar(request)
    attachment = None
    try:
        try:
            attachment = await _save_upload(request, file, user_id, session, None, avatar=True)
        finally:
            with CancelScope(shield=True):
                await file.close()
        path = attachment.storage_path
        avatar_url = remote_avatar_url(settings, path, user_id, attachment.id)
        await acquire_user_sync_lock(session, user_id)
        await _check_user_storage_limit(session, settings, user_id, attachment.size_bytes)
        await session.refresh(user)
        old_avatar_id = user.avatar_file_id
        old_path = await avatar_storage_path(session, user) if use_remote else None
        await _record_upload_activity(request, session)
        session.add(attachment)
        await session.flush()
        user.avatar_file_id = attachment.id
        user.version += 1
        await _finish_upload_write(commit_profile(session, user, avatar_url=avatar_url, ws_hub=ws_hub))
    except (Exception, asyncio.CancelledError):
        if attachment is not None:
            await _discard_uncommitted_upload(session, settings, attachment)
        raise
    if old_path and old_avatar_id and is_remote_avatar_path(old_path, user_id, old_avatar_id) and old_path != path:
        await _discard_upload(settings, old_path)
    result = {"avatar_file_id": str(attachment.id)}
    if avatar_url is not None:
        result["avatar_url"] = avatar_url
    return result
