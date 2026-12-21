from __future__ import annotations

from typing import Any

from app.schemas.common import SyncEntityResponse


class ProjectResponse(SyncEntityResponse):
    parent_id: str | None = None
    name: str
    color_hex: str | None = None
    icon: str | None = None
    sort_order: int
    is_folder: bool


class SmartFilterResponse(SyncEntityResponse):
    name: str
    icon: str | None = None
    color_hex: str | None = None
    query_json: dict[str, Any]
    sort_order: int
