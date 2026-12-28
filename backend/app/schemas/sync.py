from __future__ import annotations

from typing import Any

from pydantic import JsonValue

from app.schemas.common import ApiResponseModel


class SyncMutationResult(ApiResponseModel):
    client_mutation_id: str
    status: str
    seq: int | None = None
    version: int | None = None
    entity: dict[str, Any] | None = None
    reason: str | None = None
    error: str | None = None
    canonical_entity_id: str | None = None
    deleted_at: str | None = None


class SyncPushResponse(ApiResponseModel):
    results: list[SyncMutationResult]


class SyncChangeItem(ApiResponseModel):
    seq: int
    entity_type: str
    entity_id: str
    op: str
    version: int
    payload: JsonValue
    created_at: str
    deleted_at: str | None = None


class SyncPullResponse(ApiResponseModel):
    changes: list[SyncChangeItem]
    latest_seq: int
    has_more: bool


class SyncSnapshotResponse(ApiResponseModel):
    entities: dict[str, list[dict[str, Any]]]
    latest_seq: int
