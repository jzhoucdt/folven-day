from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import owned
from app.api.deps import get_current_user, get_ws_hub
from app.core.config import Settings
from app.core.security import as_utc
from app.db.models import Attachment, SyncChangelog, User, UserPreference
from app.db.session import get_session
from app.schemas.preferences import UserPreferencesResponse, UserProfileResponse
from app.services.object_storage import remote_avatar_url
from app.services.sync_engine import acquire_user_sync_lock, commit_changes
from app.services.time_preferences import validate_time_preferences
from app.ws.hub import WebSocketHub

router = APIRouter(tags=["profile"])


async def avatar_storage_path(db: AsyncSession, user: User) -> str | None:
    if user.avatar_file_id is None:
        return None
    return await db.scalar(select(Attachment.storage_path).where(
        Attachment.id == user.avatar_file_id,
        Attachment.user_id == user.id,
        Attachment.deleted_at.is_(None),
    ))


async def resolve_avatar_url(db: AsyncSession, user: User, settings: Settings | None) -> str | None:
    if settings is None or user.avatar_file_id is None or not (
        settings.avatar_cdn_base_url.strip() or settings.files_storage_cdn_base_url.strip()
    ):
        return None
    path = await avatar_storage_path(db, user)
    return remote_avatar_url(settings, path, user.id, user.avatar_file_id) if path else None


def profile_payload(user: User, avatar_url: str | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "id": str(user.id),
        "phone_e164": user.phone_e164,
        "username": user.username,
        "email": user.email,
        "is_admin": user.is_admin,
        "is_active": user.is_active,
        "invited_by_code_id": str(user.invited_by_code_id) if user.invited_by_code_id is not None else None,
        "nickname": user.nickname,
        "bio": user.bio,
        "avatar_file_id": str(user.avatar_file_id) if user.avatar_file_id is not None else None,
        "custom_theme": user.custom_theme,
        "custom_theme_updated_at": (
            as_utc(user.custom_theme_updated_at).isoformat()
            if user.custom_theme_updated_at is not None
            else None
        ),
        "version": user.version,
        "created_at": user.created_at.isoformat() if user.created_at is not None else None,
        "updated_at": user.updated_at.isoformat() if user.updated_at is not None else None,
        "deleted_at": None,
    }
    if avatar_url is not None:
        payload["avatar_url"] = avatar_url
    return payload


async def commit_profile(
    db: AsyncSession,
    user: User,
    avatar_url: str | None = None,
    *,
    ws_hub: WebSocketHub | None = None,
) -> dict[str, Any]:
    await db.flush()
    await db.refresh(user)
    payload = profile_payload(user, avatar_url)
    change = SyncChangelog(
        user_id=user.id, entity_type="user_profile", entity_id=user.id,
        op="upsert", version=user.version, payload_json=payload,
    )
    db.add(change)
    await commit_changes(db, [change], ws_hub=ws_hub)
    if ws_hub is not None:
        await ws_hub.broadcast(user.id, "preferences_updated", {"profile": payload})
    return payload


@router.get("/me", response_model=UserProfileResponse, response_model_exclude_unset=True)
async def get_me(request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    avatar_url = await resolve_avatar_url(db, user, getattr(request.app.state, "settings", None))
    return profile_payload(user, avatar_url)


@router.patch("/me", response_model=UserProfileResponse, response_model_exclude_unset=True)
async def patch_me(
    data: dict[str, Any],
    request: Request,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    await acquire_user_sync_lock(db, user.id)
    await db.refresh(user)
    for key in ("nickname", "bio", "avatar_file_id"):
        if key in data:
            value = data[key]
            if key == "avatar_file_id" and value:
                try:
                    value = UUID(value)
                except (ValueError, TypeError, AttributeError):
                    raise HTTPException(422, "avatar_file_id must be a UUID") from None
                await owned(db, Attachment, user.id, value)
            setattr(user, key, value)
    user.version += 1
    avatar_url = await resolve_avatar_url(db, user, getattr(request.app.state, "settings", None))
    return await commit_profile(db, user, avatar_url=avatar_url, ws_hub=ws_hub)


@router.get("/preferences", response_model=UserPreferencesResponse)
async def get_preferences(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    pref = await db.get(UserPreference, user.id)
    return {"prefs_json": pref.prefs_json if pref else {}, "version": pref.version if pref else 0}


def language_revision(value: Any) -> datetime | None:
    try:
        return as_utc(datetime.fromisoformat(value))
    except (TypeError, ValueError, OverflowError):
        return None


@router.patch("/preferences", response_model=UserPreferencesResponse)
async def patch_preferences(
    data: dict[str, Any],
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
    ws_hub: WebSocketHub = Depends(get_ws_hub),
):
    incoming = data.get("prefs_json", data)
    if not isinstance(incoming, dict):
        raise HTTPException(422, "prefs_json must be an object")
    if "language" in incoming and incoming["language"] not in ("system", "zh-CN", "en-US"):
        raise HTTPException(422, "language must be system, zh-CN, or en-US")
    timestamp = incoming.get("language_updated_at")
    revision = language_revision(timestamp)
    if timestamp is not None and revision is None:
        raise HTTPException(422, "language_updated_at must be an ISO timestamp or null")

    await acquire_user_sync_lock(db, user.id)
    pref = await db.get(UserPreference, user.id)
    try:
        validate_time_preferences(pref.prefs_json if pref else {}, incoming)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    if pref is None:
        pref = UserPreference(user_id=user.id, prefs_json={}, version=0)
        db.add(pref)
    elif "language" in incoming and revision is not None:
        current = language_revision(pref.prefs_json.get("language_updated_at"))
        if current is not None and revision < current:
            # A device may finish an older write after another device has already saved a newer one.
            incoming = {key: value for key, value in incoming.items() if key not in ("language", "language_updated_at")}
            if not incoming:
                return {"prefs_json": pref.prefs_json, "version": pref.version}
    pref.prefs_json = {**pref.prefs_json, **incoming}
    pref.version += 1
    await db.commit()
    await db.refresh(pref)
    await ws_hub.broadcast(user.id, "preferences_updated", {"prefs_json": pref.prefs_json, "version": pref.version})
    return {"prefs_json": pref.prefs_json, "version": pref.version}
