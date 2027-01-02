from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model
from app.api.v1.admin import require_admin
from app.core.release_policy import is_trusted_release_url, manifest_field_aliases, parse_semver
from app.db.models import AppRelease
from app.db.session import get_session

router = APIRouter(prefix="/releases", tags=["releases"])


def _trusted_download_url(value: Any, allowed_hosts: list[str]) -> bool:
    return is_trusted_release_url(value, allowed_hosts=allowed_hosts)


def _extract_min_server_version(data: dict[str, Any]) -> str | None:
    for key in manifest_field_aliases("min_server_version"):
        if key not in data:
            continue
        raw = data[key]
        if raw is None:
            return None
        if not isinstance(raw, str):
            raise HTTPException(422, "min_server_version must be a valid semantic version")
        trimmed = raw.strip()
        if not trimmed:
            return None
        if parse_semver(trimmed) is None:
            raise HTTPException(422, "min_server_version must be a valid semantic version")
        return trimmed
    return None


@router.get("/latest")
async def latest_release(platform: Literal["windows", "android"] = Query(...), db: AsyncSession = Depends(get_session)):
    release = await db.scalar(select(AppRelease).where(AppRelease.platform == platform).order_by(AppRelease.version_code.desc()))
    if release is None:
        raise HTTPException(404, "No release published")
    return dump_model(release)


@router.post("", status_code=201, dependencies=[Depends(require_admin)])
async def publish_release(data: dict[str, Any], request: Request, db: AsyncSession = Depends(get_session)):
    required = {"platform", "version_name", "version_code", "changelog", "download_url", "sha256", "signature"}
    missing = required - data.keys()
    if missing:
        raise HTTPException(422, f"Missing fields: {', '.join(sorted(missing))}")
    if data["platform"] not in ("windows", "android"):
        raise HTTPException(422, "Invalid platform")
    if not _trusted_download_url(data["download_url"], request.app.state.settings.release_download_hosts):
        raise HTTPException(422, "download_url must be an HTTPS URL on a trusted release host and path")
    min_server_version = _extract_min_server_version(data)
    payload: dict[str, Any] = {key: data[key] for key in required | ({"is_mandatory"} if "is_mandatory" in data else set())}
    if min_server_version is not None:
        payload["min_server_version"] = min_server_version
    release = AppRelease(**payload)
    db.add(release)
    await db.commit()
    await db.refresh(release)
    return dump_model(release)
