from collections.abc import Iterable, Iterator, Mapping
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any, TypeVar
from urllib.parse import quote
from uuid import UUID

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import as_utc
from app.db.models import SyncChangelog, Task
from app.services.ical_service import task_to_vcalendar

COMPONENTS = {"events": "VEVENT", "tasks": "VTODO"}
ROOT = "/caldav/"
ICAL_TYPE = "text/calendar; charset=utf-8"
SQL_IN_CHUNK_SIZE = 300
_MIN_UTC = datetime.min.replace(tzinfo=UTC)
_MAX_UTC = datetime.max.replace(tzinfo=UTC)
_T = TypeVar("_T")


def principal_href(user_id: UUID) -> str:
    return f"{ROOT}principals/{user_id}/"


def home_href(user_id: UUID) -> str:
    return f"{ROOT}calendars/{user_id}/"


def collection_href(user_id: UUID, collection: str) -> str:
    return f"{home_href(user_id)}{collection}/"


def valid_name(name: str) -> bool:
    return 0 < len(name) <= 255 and not any(
        char in "/\\" or ord(char) < 32 or ord(char) == 127 for char in name
    )


def name_for(task_id: UUID, uid: str | None, resource_name: str | None) -> str:
    if resource_name:
        return resource_name
    return uid if uid and valid_name(uid) else f"{task_id}@dailyos"


def item_href(user_id: UUID, collection: str, name: str) -> str:
    return f"{collection_href(user_id, collection)}{quote(name, safe='@')}.ics"


def collection_for(component: str | None, start: Any) -> str:
    return "events" if start is not None and component in (None, "VEVENT") else "tasks"


def task_name(task: Task) -> str:
    return name_for(task.id, task.ical_uid, task.caldav_resource_name)


def task_href(task: Task) -> str:
    return item_href(task.user_id, collection_for(task.ical_component, task.start_at), task_name(task))


def representation(task: Task) -> tuple[bytes, str]:
    body = task_to_vcalendar(task)
    return body, f'"{sha256(body).hexdigest()}"'


def native_id(name: str) -> UUID | None:
    if name.endswith("@dailyos"):
        try:
            value = UUID(name.removesuffix("@dailyos"))
        except ValueError:
            return None
        if f"{value}@dailyos" == name:
            return value
    return None


async def find_item(db: AsyncSession, user_id: UUID, collection: str, name: str) -> Task | None:
    by_name = or_(Task.caldav_resource_name == name, Task.ical_uid == name)
    if (task_id := native_id(name)) is not None:
        by_name = or_(by_name, Task.id == task_id)
    rows = await db.scalars(select(Task).where(Task.user_id == user_id, by_name))
    matches = [
        task for task in rows
        if collection_for(task.ical_component, task.start_at) == collection and task_name(task) == name
    ]
    return min(matches, key=lambda task: (task.deleted_at is not None, task.caldav_resource_name is None), default=None)


def _chunks(values: Iterable[_T], size: int = SQL_IN_CHUNK_SIZE) -> Iterator[list[_T]]:
    batch: list[_T] = []
    for value in values:
        batch.append(value)
        if len(batch) >= size:
            yield batch
            batch = []
    if batch:
        yield batch


def _collection_filter(collection: str) -> ColumnElement[bool]:
    is_event = Task.start_at.is_not(None) & or_(Task.ical_component.is_(None), Task.ical_component == "VEVENT")
    return is_event if collection == "events" else ~is_event


def _live_query(user_id: UUID, collection: str):
    return select(Task).where(
        Task.user_id == user_id,
        Task.deleted_at.is_(None),
        _collection_filter(collection),
    )


async def live_tasks(db: AsyncSession, user_id: UUID, collection: str) -> list[Task]:
    return list(await db.scalars(_live_query(user_id, collection).order_by(Task.id)))


async def live_tasks_by_ids(
    db: AsyncSession, user_id: UUID, collection: str, task_ids: Iterable[UUID],
) -> list[Task]:
    unique_ids = sorted(set(task_ids))
    if not unique_ids:
        return []
    rows: list[Task] = []
    base = _live_query(user_id, collection)
    for chunk in _chunks(unique_ids):
        rows.extend(await db.scalars(base.where(Task.id.in_(chunk)).order_by(Task.id)))
    return rows


async def tasks_by_names(
    db: AsyncSession, user_id: UUID, collection: str, names: Iterable[str],
) -> list[Task]:
    unique_names = sorted(set(names))
    if not unique_names:
        return []
    rows: list[Task] = []
    base = _live_query(user_id, collection)
    for chunk in _chunks(unique_names):
        predicates: list[ColumnElement[bool]] = [
            Task.caldav_resource_name.in_(chunk),
            Task.ical_uid.in_(chunk),
        ]
        native_ids = [task_id for name in chunk if (task_id := native_id(name)) is not None]
        if native_ids:
            predicates.append(Task.id.in_(native_ids))
        rows.extend(await db.scalars(base.where(or_(*predicates)).order_by(Task.id)))
    return rows


def _time_range_filter(collection: str, lower: datetime, upper: datetime) -> ColumnElement[bool] | None:
    has_lower = lower > _MIN_UTC
    has_upper = upper < _MAX_UTC
    if not has_lower and not has_upper:
        return None

    if collection == "events":
        clauses: list[ColumnElement[bool]] = []
        if has_upper:
            clauses.append(Task.start_at < upper)
        if has_lower:
            lower_clauses: list[ColumnElement[bool]] = [
                Task.start_at >= lower,
                Task.end_at > lower,
            ]
            if lower > _MIN_UTC + timedelta(days=1):
                all_day_lower = lower - timedelta(days=1)
                lower_clauses.append(and_(
                    Task.is_all_day.is_(True),
                    or_(Task.start_at > all_day_lower, Task.end_at > all_day_lower),
                ))
            else:
                lower_clauses.append(Task.is_all_day.is_(True))
            clauses.append(or_(*lower_clauses))
        return and_(*clauses)

    # VTODO branches matching overlaps() in SQL:
    # 1. start_at & due_at: start < upper and due >= lower
    # 2. start_at only:     lower <= start < upper
    # 3. due_at only:       lower <= due < upper
    # 4. completed_at only: created_at < upper and completed_at >= lower
    # 5. undated/open:      always matches
    start_and_due: list[ColumnElement[bool]] = [Task.start_at.is_not(None), Task.due_at.is_not(None)]
    start_only: list[ColumnElement[bool]] = [Task.start_at.is_not(None), Task.due_at.is_(None)]
    due_only: list[ColumnElement[bool]] = [Task.start_at.is_(None), Task.due_at.is_not(None)]
    completed_only: list[ColumnElement[bool]] = [
        Task.start_at.is_(None), Task.due_at.is_(None), Task.completed_at.is_not(None),
    ]
    if has_upper:
        start_and_due.append(Task.start_at < upper)
        start_only.append(Task.start_at < upper)
        due_only.append(Task.due_at < upper)
        completed_only.append(Task.created_at < upper)
    if has_lower:
        start_and_due.append(Task.due_at >= lower)
        start_only.append(Task.start_at >= lower)
        due_only.append(Task.due_at >= lower)
        completed_only.append(Task.completed_at >= lower)
    undated_open = and_(Task.start_at.is_(None), Task.due_at.is_(None), Task.completed_at.is_(None))
    return or_(
        and_(*start_and_due),
        and_(*start_only),
        and_(*due_only),
        and_(*completed_only),
        undated_open,
    )


async def query_tasks(
    db: AsyncSession, user_id: UUID, collection: str, bounds: tuple[datetime, datetime] | None,
) -> list[Task]:
    stmt = _live_query(user_id, collection)
    if bounds is not None:
        predicate = _time_range_filter(collection, *bounds)
        if predicate is not None:
            stmt = stmt.where(predicate)
    return list(await db.scalars(stmt.order_by(Task.id)))


async def latest_seq(db: AsyncSession, user_id: UUID) -> int:
    return await db.scalar(select(func.max(SyncChangelog.seq)).where(SyncChangelog.user_id == user_id)) or 0


def sync_token(user_id: UUID, collection: str, seq: int) -> str:
    return f"urn:dailyos:caldav:{user_id}:{collection}:{seq}"


def _change_href(user_id: UUID, task_id: UUID, payload: Mapping[str, Any]) -> str | None:
    if not payload:
        return None
    return item_href(
        user_id,
        collection_for(payload.get("ical_component"), payload.get("start_at")),
        name_for(task_id, payload.get("ical_uid"), payload.get("caldav_resource_name")),
    )


async def _changed_records(db: AsyncSession, user_id: UUID, since: int, latest: int) -> list[SyncChangelog]:
    if since >= latest:
        return []
    base = select(SyncChangelog).where(
        SyncChangelog.user_id == user_id, SyncChangelog.entity_type.in_(("task", "tasks"))
    )
    changes = list(await db.scalars(base.where(
        SyncChangelog.seq > since, SyncChangelog.seq <= latest,
    ).order_by(SyncChangelog.seq)))
    if not changes:
        return []

    previous: dict[UUID, SyncChangelog] = {}
    if since:
        rows = await db.scalars(base.where(SyncChangelog.seq.in_(
            select(func.max(SyncChangelog.seq)).where(
                SyncChangelog.user_id == user_id,
                SyncChangelog.entity_type.in_(("task", "tasks")),
                SyncChangelog.seq <= since,
                SyncChangelog.entity_id.in_(select(SyncChangelog.entity_id).where(
                    SyncChangelog.user_id == user_id,
                    SyncChangelog.entity_type.in_(("task", "tasks")),
                    SyncChangelog.seq > since,
                    SyncChangelog.seq <= latest,
                )),
            ).group_by(SyncChangelog.entity_id)
        )))
        previous = {row.entity_id: row for row in rows if row.op == "upsert"}

    # The old href needs a tombstone when a native task changes collections.
    return [*previous.values(), *changes]


async def changed_hrefs(db: AsyncSession, user_id: UUID, since: int, latest: int) -> set[str]:
    records = await _changed_records(db, user_id, since, latest)
    return {
        href for change in records
        if (href := _change_href(user_id, change.entity_id, change.payload_json)) is not None
    }


async def changed_collection_hrefs(
    db: AsyncSession, user_id: UUID, collection: str, since: int, latest: int,
) -> tuple[set[str], set[UUID]]:
    records = await _changed_records(db, user_id, since, latest)
    prefix = collection_href(user_id, collection)
    hrefs: set[str] = set()
    entity_ids: set[UUID] = set()
    for change in records:
        href = _change_href(user_id, change.entity_id, change.payload_json)
        if href is not None and href.startswith(prefix):
            hrefs.add(href)
            entity_ids.add(change.entity_id)
    return hrefs, entity_ids


def overlaps(task: Task, lower: datetime, upper: datetime, collection: str) -> bool:
    start = as_utc(task.start_at) if task.start_at is not None else None
    if collection == "events":
        end = as_utc(task.end_at) if task.end_at is not None else start
        if task.is_all_day:
            end += timedelta(days=1)
        return start < upper and (end > lower or lower <= start)

    due = as_utc(task.due_at) if task.due_at is not None else None
    if start is not None and due is not None:
        return start < upper and due >= lower
    if (point := start or due) is not None:
        return lower <= point < upper
    if task.completed_at is not None:
        return as_utc(task.created_at) < upper and as_utc(task.completed_at) >= lower
    return True
