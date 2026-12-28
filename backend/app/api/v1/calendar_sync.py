import asyncio
import logging
import re
import secrets
from collections import deque
from dataclasses import asdict
from datetime import UTC, datetime
from email.utils import format_datetime, parsedate_to_datetime
from hashlib import sha256
from itertools import batched
from math import ceil
from time import monotonic
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.security import as_utc
from app.db.models import CalendarFeedToken, Task, User
from app.db.session import get_session
from app.services.ical_service import parse_vcalendar, tasks_to_vcalendar
from app.services.sync_engine import acquire_user_sync_lock, commit_changes, record_change

router = APIRouter(prefix="/calendar", tags=["calendar"])
MAX_ICS_BYTES = 5 * 1024 * 1024
FEED_TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}")
FEED_PATH_PREFIX = "/api/v1/calendar/feed/"
FEED_TOKEN_RATE_LIMIT = 30
FEED_INVALID_IP_RATE_LIMIT = 20
FEED_RATE_WINDOW_SECONDS = 60
_EPOCH_UTC = datetime(1970, 1, 1, tzinfo=UTC)


class CalendarFeedRateLimiter:
    """In-process sliding-window rate limiter keyed by hashed token or client IP."""

    def __init__(
        self,
        *,
        token_limit: int = FEED_TOKEN_RATE_LIMIT,
        invalid_ip_limit: int = FEED_INVALID_IP_RATE_LIMIT,
        window_seconds: int = FEED_RATE_WINDOW_SECONDS,
    ) -> None:
        self._token_limit = token_limit
        self._invalid_ip_limit = invalid_ip_limit
        self._window_seconds = window_seconds
        self._buckets: dict[tuple[str, str], deque[float]] = {}
        self._next_cleanup = 0.0

    def _discard_expired(self, bucket: deque[float], now: float) -> None:
        while bucket and bucket[0] + self._window_seconds <= now:
            bucket.popleft()

    def _cleanup(self, now: float) -> None:
        if now < self._next_cleanup:
            return
        for key, bucket in list(self._buckets.items()):
            self._discard_expired(bucket, now)
            if not bucket:
                del self._buckets[key]
        self._next_cleanup = now + 60

    def _raise_if_limited(self, bucket: deque[float], limit: int, now: float) -> None:
        self._discard_expired(bucket, now)
        if len(bucket) >= limit:
            retry = max(1, ceil(bucket[0] + self._window_seconds - now))
            raise HTTPException(
                429,
                "Too many calendar feed requests",
                headers={"Retry-After": str(retry)},
            )

    def check_token(self, token_hash: str) -> None:
        now = monotonic()
        self._cleanup(now)
        bucket = self._buckets.get(("token", token_hash))
        if bucket is not None:
            self._raise_if_limited(bucket, self._token_limit, now)

    def consume_token(self, token_hash: str) -> None:
        self._consume(("token", token_hash), self._token_limit)

    def consume_invalid_ip(self, ip: str) -> None:
        self._consume(("invalid_ip", ip), self._invalid_ip_limit)

    def _consume(self, key: tuple[str, str], limit: int) -> None:
        now = monotonic()
        self._cleanup(now)
        bucket = self._buckets.get(key)
        if bucket is None:
            bucket = deque()
            self._buckets[key] = bucket
        self._raise_if_limited(bucket, limit, now)
        bucket.append(now)


def _get_feed_limiter(request: Request) -> CalendarFeedRateLimiter:
    limiter = getattr(request.app.state, "calendar_feed_limiter", None)
    if limiter is None:
        limiter = CalendarFeedRateLimiter()
        request.app.state.calendar_feed_limiter = limiter
    return limiter


def _normalize_etag(tag: str) -> str:
    cleaned = tag.strip()
    if cleaned == "*":
        return cleaned
    if cleaned.startswith("W/"):
        cleaned = cleaned[2:].strip()
    if len(cleaned) >= 2 and cleaned.startswith('"') and cleaned.endswith('"'):
        inner = cleaned[1:-1]
        for suffix in ("--gzip", "-gzip"):
            if inner.endswith(suffix):
                inner = inner[: -len(suffix)]
                break
        return f'"{inner}"'
    return cleaned


def _if_none_match_matches(header_value: str, etag: str) -> bool:
    for raw_tag in header_value.split(","):
        if not raw_tag.strip():
            continue
        normalized = _normalize_etag(raw_tag)
        if normalized == "*" or normalized == etag:
            return True
    return False


def _parse_http_datetime(value: str) -> datetime | None:
    try:
        parsed = parsedate_to_datetime(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if parsed is None:
        return None
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)


async def _calendar_last_modified(db: AsyncSession, user_id: UUID) -> datetime:
    max_updated, max_deleted = (await db.execute(
        select(func.max(Task.updated_at), func.max(Task.deleted_at))
        .where(Task.user_id == user_id)
    )).one()
    candidates = [as_utc(ts) for ts in (max_updated, max_deleted) if ts is not None]
    latest = max(candidates) if candidates else _EPOCH_UTC
    return latest.replace(microsecond=0)


def _redact_feed_access_log(record: logging.LogRecord) -> bool:
    args = record.args
    if isinstance(args, tuple) and len(args) == 5:
        path = args[2]
        if isinstance(path, str) and path.startswith(FEED_PATH_PREFIX):
            record.args = (*args[:2], f"{FEED_PATH_PREFIX}[redacted].ics", *args[3:])
    return True


def install_feed_access_log_filter() -> None:
    logging.getLogger("uvicorn.access").addFilter(_redact_feed_access_log)


def _native_task_id(uid: str) -> UUID | None:
    value, separator, domain = uid.partition("@")
    if not separator or domain != "dailyos":
        return None
    try:
        task_id = UUID(value)
    except ValueError:
        return None
    return task_id if str(task_id) == value else None


@router.post("/import-ics")
async def import_ics(
    file: UploadFile,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
):
    try:
        if not (file.filename or "").lower().endswith(".ics"):
            raise HTTPException(422, "Upload an .ics file")
        if file.size is not None and file.size > MAX_ICS_BYTES:
            raise HTTPException(413, "ICS file exceeds the 5 MB limit")
        contents = await file.read(MAX_ICS_BYTES + 1)
    finally:
        await file.close()
    if len(contents) > MAX_ICS_BYTES:
        raise HTTPException(413, "ICS file exceeds the 5 MB limit")
    try:
        result = await asyncio.to_thread(parse_vcalendar, contents)
    except ValueError as exc:
        raise HTTPException(422, "Invalid iCalendar file") from exc

    created = updated = 0
    if result.items:
        await acquire_user_sync_lock(db, user.id)
        existing_by_uid: dict[str, Task] = {}
        native_by_id: dict[UUID, Task] = {}
        # Limit bind parameters on SQLite, including the generated UID fallback.
        for uids in batched(dict.fromkeys(item.ical_uid for item in result.items), 400):
            native_ids = [task_id for uid in uids if (task_id := _native_task_id(uid)) is not None]
            rows = await db.scalars(select(Task).where(
                Task.user_id == user.id,
                or_(Task.ical_uid.in_(uids), Task.ical_uid.is_(None) & Task.id.in_(native_ids)),
            ))
            for task in rows:
                if task.ical_uid is None:
                    native_by_id[task.id] = task
                else:
                    existing_by_uid[task.ical_uid] = task

        now = datetime.now(UTC)
        changed_tasks = []
        for item in result.items:
            task = existing_by_uid.get(item.ical_uid)
            if task is None:
                task = native_by_id.get(_native_task_id(item.ical_uid))
            values = asdict(item)
            if item.is_pinned is None:
                del values["is_pinned"]
            if task is None:
                task = Task(user_id=user.id, **values)
                db.add(task)
                created += 1
            else:
                for field, value in values.items():
                    setattr(task, field, value)
                task.deleted_at = None
                task.version += 1
                task.updated_at = now
                updated += 1
            changed_tasks.append(task)

        await db.flush()
        changes = [record_change(db, "task", task) for task in changed_tasks]
        await commit_changes(db, changes)

    return {"created": created, "updated": updated, "skipped": result.skipped, "warnings": result.warnings}


async def _calendar_response(
    request: Request, db: AsyncSession, user_id: UUID, headers: dict[str, str],
) -> Response:
    tasks = (await db.scalars(
        select(Task).where(Task.user_id == user_id, Task.deleted_at.is_(None))
        .order_by(Task.created_at, Task.id)
    )).all()
    last_modified = await _calendar_last_modified(db, user_id)
    calendar = await asyncio.to_thread(tasks_to_vcalendar, tasks)
    etag = f'"{sha256(calendar).hexdigest()}"'
    last_modified_header = format_datetime(last_modified, usegmt=True)

    response_headers = {
        **headers,
        "ETag": etag,
        "Last-Modified": last_modified_header,
        "Vary": "Accept-Encoding",
    }

    if_none_match = request.headers.get("if-none-match")
    not_modified = False
    if if_none_match is not None and if_none_match.strip():
        not_modified = _if_none_match_matches(if_none_match, etag)
    elif (if_modified_since := request.headers.get("if-modified-since")):
        parsed_ims = _parse_http_datetime(if_modified_since)
        if parsed_ims is not None and last_modified <= parsed_ims:
            not_modified = True

    if not_modified:
        not_modified_headers = {
            "ETag": etag,
            "Last-Modified": last_modified_header,
            "Vary": "Accept-Encoding",
        }
        if "Cache-Control" in headers:
            not_modified_headers["Cache-Control"] = headers["Cache-Control"]
        return Response(status_code=304, headers=not_modified_headers)

    return Response(calendar, media_type="text/calendar; charset=utf-8", headers=response_headers)


@router.get("/export.ics")
async def export_ics(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
):
    return await _calendar_response(request, db, user.id, {
        "Content-Disposition": 'attachment; filename="dailyos.ics"',
        "Cache-Control": "no-store",
    })


def _hash_token(token: str) -> str:
    return sha256(token.encode("ascii")).hexdigest()


def _token_timestamp(value: datetime | None) -> str | None:
    return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC).isoformat() if value else None


@router.get("/feed-token")
async def get_feed_token_status(
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
):
    created_at = await db.scalar(select(CalendarFeedToken.created_at).where(
        CalendarFeedToken.user_id == user.id, CalendarFeedToken.revoked_at.is_(None),
    ))
    response.headers["Cache-Control"] = "no-store"
    return {"active": created_at is not None, "created_at": _token_timestamp(created_at)}


async def _revoke_active_feed(db: AsyncSession, user_id: UUID, now: datetime) -> None:
    await db.execute(update(CalendarFeedToken).where(
        CalendarFeedToken.user_id == user_id, CalendarFeedToken.revoked_at.is_(None),
    ).values(revoked_at=now))


@router.post("/feed-token")
async def rotate_feed_token(
    response: Response, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_session),
):
    await acquire_user_sync_lock(db, user.id)
    now = datetime.now(UTC)
    await _revoke_active_feed(db, user.id, now)
    token = secrets.token_urlsafe(32)
    db.add(CalendarFeedToken(user_id=user.id, token_hash=_hash_token(token), created_at=now))
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {
        "token": token,
        "feed_path": f"{FEED_PATH_PREFIX}{token}.ics",
        "created_at": now.isoformat(),
    }


@router.delete("/feed-token", status_code=204)
async def revoke_feed_token(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_session),
) -> Response:
    await acquire_user_sync_lock(db, user.id)
    await _revoke_active_feed(db, user.id, datetime.now(UTC))
    await db.commit()
    return Response(status_code=204)


@router.get("/feed/{token}.ics")
async def read_feed(token: str, request: Request, db: AsyncSession = Depends(get_session)):
    limiter = _get_feed_limiter(request)
    client_ip = request.client.host if request.client else ""
    if FEED_TOKEN_PATTERN.fullmatch(token) is None:
        limiter.consume_invalid_ip(client_ip)
        raise HTTPException(404, "Calendar feed not found")
    token_hash = _hash_token(token)
    limiter.check_token(token_hash)
    user_id = await db.scalar(
        select(CalendarFeedToken.user_id)
        .join(User, CalendarFeedToken.user_id == User.id)
        .where(
            CalendarFeedToken.token_hash == token_hash,
            CalendarFeedToken.revoked_at.is_(None),
            User.is_active.is_(True),
        )
    )
    if user_id is None:
        limiter.consume_invalid_ip(client_ip)
        raise HTTPException(404, "Calendar feed not found")
    limiter.consume_token(token_hash)
    return await _calendar_response(request, db, user_id, {"Cache-Control": "no-cache"})
