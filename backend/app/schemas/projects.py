from __future__ import annotations

from pydantic import JsonValue

from app.schemas.common import SyncEntityResponse


class ProjectResponse(SyncEntityResponse):
    parent_id: str | None
    name: str
    color_hex: str | None
    icon: str | None
    sort_order: int
    is_folder: bool


class SmartFilterResponse(SyncEntityResponse):
    name: str
    icon: str | None
    color_hex: str | None
    query_json: JsonValue
    sort_order: int
