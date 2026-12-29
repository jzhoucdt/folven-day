from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from urllib.parse import unquote
from uuid import UUID, uuid4
from xml.etree import ElementTree as ET

import pytest
from icalendar import Calendar
from sqlalchemy import event, select, text

from app.api.caldav import reports
from app.api.caldav.resources import SQL_IN_CHUNK_SIZE
from app.db.models import Task, User
from app.services.sync_engine import commit_entity
from app.ws.hub import hub
from test_api_core import _auth, _client


NS = {"d": "DAV:", "c": "urn:ietf:params:xml:ns:caldav", "cs": "http://calendarserver.org/ns/"}
XML_NAMESPACES = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/"'
DAV_ROOT = "/caldav/"
CHALLENGE = 'Basic realm="DailyOS CalDAV"'


def _create_pat(client, headers, **settings):
    response = client.post("/api/v1/auth/pats", headers=headers, json={
        "name": "CalDAV client", "scopes": ["read", "write"], **settings,
    })
    assert response.status_code == 201, response.text
    return response.json()


async def _seed_identifiers(session_factory, owner_id, foreign_id):
    async with session_factory.begin() as session:
        owner = await session.get(User, owner_id)
        owner.email = "owner@example.test"
        session.add(User(id=foreign_id, email="foreign@example.test"))


@pytest.fixture
def caldav(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        response = client.get("/api/v1/me", headers=headers)
        assert response.status_code == 200, response.text
        profile = response.json()
        owner_id = UUID(profile["id"])
        foreign_id = uuid4()
        client.portal.call(_seed_identifiers, client.app.state.session_factory, owner_id, foreign_id)
        pat = _create_pat(client, headers)
        yield client, headers, (str(owner_id), pat["token"]), foreign_id, profile


def _path(auth, collection=""):
    home = f"{DAV_ROOT}calendars/{auth[0]}/"
    return f"{home}{collection}/" if collection else home


def _multistatus(response):
    assert response.status_code == 207, response.text
    assert response.headers["content-type"].lower() == "application/xml; charset=utf-8"
    root = ET.fromstring(response.content)
    assert root.tag == "{DAV:}multistatus"
    return root, {
        unquote(entry.findtext("d:href", namespaces=NS)): entry
        for entry in root.findall("d:response", NS)
    }


def _props(entry):
    properties = {}
    for status in entry.findall("d:propstat", NS):
        if " 200 " in status.findtext("d:status", namespaces=NS):
            properties.update((prop.tag, prop) for prop in status.find("d:prop", NS))
    return properties


def _propfind(client, url, auth, properties, *, depth="0", user_agent="pytest"):
    response = client.request(
        "PROPFIND", url, auth=auth,
        headers={"Depth": depth, "User-Agent": user_agent},
        content=f"<d:propfind {XML_NAMESPACES}><d:prop>{properties}</d:prop></d:propfind>",
    )
    return _multistatus(response)[1]


def _report(client, url, auth, report, body):
    return _multistatus(client.request(
        "REPORT", url, auth=auth, headers={"Depth": "1"},
        content=f"<{report} {XML_NAMESPACES}>{body}</{report}>",
    ))


def _sync(client, url, auth, token="", properties="<d:getetag/>"):
    root, entries = _report(
        client, url, auth, "d:sync-collection",
        f"<d:sync-token>{token}</d:sync-token><d:sync-level>1</d:sync-level>"
        f"<d:prop>{properties}</d:prop>",
    )
    next_token = root.findtext("d:sync-token", namespaces=NS)
    assert next_token
    return next_token, entries


def _ics(uid, summary, *, component="VEVENT", dates=None):
    if dates is None:
        dates = "DTSTART:20260713T090000Z\r\nDTEND:20260713T100000Z"
    return (
        f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//DailyOS Test//CalDAV//EN\r\n"
        f"BEGIN:{component}\r\nUID:{uid}\r\nDTSTAMP:20260701T000000Z\r\n{dates}\r\n"
        f"SUMMARY:{summary}\r\nEND:{component}\r\nEND:VCALENDAR\r\n"
    )


def _put(client, url, auth, data, **headers):
    return client.put(url, auth=auth, content=data, headers={"Content-Type": "text/calendar", **headers})


def _pull(client, headers, since=0):
    response = client.get("/api/v1/sync/pull", headers=headers, params={"since_seq": since})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("user_agent", ["macOS Calendar", "DAVx5", "Thunderbird"])
def test_caldav_discovery(caldav, user_agent):
    client, _, auth, _, _ = caldav
    principal = f"{DAV_ROOT}principals/{auth[0]}/"
    home = _path(auth)
    for method in ("GET", "HEAD", "OPTIONS", "PROPFIND"):
        response = client.request(method, "/.well-known/caldav", follow_redirects=False)
        assert response.status_code == 301
        assert response.headers["location"] == DAV_ROOT

    options = client.options(DAV_ROOT, auth=auth, headers={"User-Agent": user_agent})
    assert options.status_code == 200
    assert options.headers["dav"].split(", ") == ["1", "2", "3", "calendar-access"]
    assert set(options.headers["allow"].split(", ")) == {"OPTIONS", "PROPFIND", "REPORT", "GET", "HEAD", "PUT", "DELETE"}

    root_props = _props(_propfind(client, DAV_ROOT, auth, "<d:current-user-principal/>", user_agent=user_agent)[DAV_ROOT])
    assert root_props["{DAV:}current-user-principal"].findtext("d:href", namespaces=NS) == principal
    principal_props = _props(_propfind(
        client, principal, auth, "<d:principal-URL/><c:calendar-home-set/><d:resourcetype/>", user_agent=user_agent,
    )[principal])
    assert principal_props["{DAV:}principal-URL"].findtext("d:href", namespaces=NS) == principal
    assert principal_props[f"{{{NS['c']}}}calendar-home-set"].findtext("d:href", namespaces=NS) == home
    assert principal_props["{DAV:}resourcetype"].find("d:principal", NS) is not None

    collections = {"events": "VEVENT", "tasks": "VTODO"}
    requested = "<d:displayname/><d:resourcetype/><c:supported-calendar-component-set/><cs:getctag/>"
    homes = _propfind(client, home, auth, requested, depth="1", user_agent=user_agent)
    assert set(homes) == {home, *(_path(auth, name) for name in collections)}
    for name, component in collections.items():
        url = _path(auth, name)
        props = _props(_propfind(
            client, url, auth, requested + "<d:sync-token/><d:current-user-privilege-set/>", user_agent=user_agent,
        )[url])
        assert props["{DAV:}displayname"].text
        assert props["{DAV:}resourcetype"].find("d:collection", NS) is not None
        assert props["{DAV:}resourcetype"].find("c:calendar", NS) is not None
        assert [node.get("name") for node in props[f"{{{NS['c']}}}supported-calendar-component-set"]] == [component]
        assert props[f"{{{NS['cs']}}}getctag"].text
        assert props["{DAV:}sync-token"].text
        privileges = props["{DAV:}current-user-privilege-set"]
        assert privileges.find("d:privilege/d:read", NS) is not None
        assert privileges.find("d:privilege/d:write", NS) is not None


def test_caldav_authentication_and_owner_isolation(caldav):
    client, headers, auth, foreign_id, profile = caldav
    pat = auth[1]
    valid_names = [auth[0], "OWNER@EXAMPLE.TEST", profile["phone_e164"]]
    if profile.get("username"):
        valid_names.append(profile["username"].upper())
    for identifier in valid_names:
        assert client.options(DAV_ROOT, auth=(identifier, pat)).status_code == 200

    revoked = _create_pat(client, headers)
    assert client.delete(f"/api/v1/auth/pats/{revoked['id']}", headers=headers).status_code == 204
    expired = _create_pat(client, headers, expires_at=datetime(2000, 1, 1, tzinfo=UTC).isoformat())
    wrong = pat[:-1] + ("A" if pat[-1] != "A" else "B")
    for credentials in (None, (auth[0], wrong), (auth[0], revoked["token"]), (auth[0], expired["token"]), ("foreign@example.test", pat)):
        response = client.request("PROPFIND", DAV_ROOT, auth=credentials, headers={"Depth": "0"})
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == CHALLENGE

    for url in (
        f"{DAV_ROOT}principals/{foreign_id}/",
        f"{DAV_ROOT}calendars/{foreign_id}/",
        f"{DAV_ROOT}calendars/{foreign_id}/events/",
        f"{DAV_ROOT}calendars/{foreign_id}/tasks/foreign.ics",
    ):
        assert client.request("PROPFIND", url, auth=auth, headers={"Depth": "0"}).status_code == 403


def test_caldav_writes_publish_sync_and_honor_preconditions(caldav, monkeypatch):
    client, headers, auth, _, _ = caldav
    broadcast = AsyncMock()
    monkeypatch.setattr(hub, "broadcast", broadcast)
    start_seq = _pull(client, headers)["latest_seq"]
    collection = _path(auth, "events")
    url = collection + "client-filename.ics"
    first = _ics("stable-calendar-uid", "Created in CalDAV")
    second = _ics("stable-calendar-uid", "Updated in CalDAV")

    assert _put(client, url, auth, first, **{"If-Match": "*"}).status_code == 412
    created = _put(client, url, auth, first, **{"If-None-Match": "*"})
    assert created.status_code == 201, created.text
    etag = created.headers["etag"]
    assert etag.startswith('"') and etag.endswith('"')
    assert _put(client, url, auth, first, **{"If-None-Match": "*"}).status_code == 412
    assert _put(client, url, auth, second, **{"If-Match": '"stale"'}).status_code == 412
    assert _put(client, url, auth, second, **{"If-Match": f"W/{etag}"}).status_code == 412
    assert client.delete(url, auth=auth, headers={"If-Match": '"stale"'}).status_code == 412

    fetched = client.get(url, auth=auth)
    assert fetched.status_code == 200
    assert fetched.headers["content-type"].lower() == "text/calendar; charset=utf-8"
    assert fetched.headers["etag"] == etag
    event = Calendar.from_ical(fetched.content).walk("VEVENT")[0]
    assert str(event["UID"]) == "stable-calendar-uid"
    assert str(event["SUMMARY"]) == "Created in CalDAV"
    head = client.head(url, auth=auth)
    assert head.status_code == 200 and head.content == b""
    assert head.headers["etag"] == etag
    item = _props(_propfind(client, collection, auth, "<d:getetag/><d:getcontenttype/>", depth="1")[url])
    assert item["{DAV:}getetag"].text == etag
    assert item["{DAV:}getcontenttype"].text.startswith("text/calendar")

    created_sync = _pull(client, headers, start_seq)
    change, = created_sync["changes"]
    assert change["op"] == "upsert" and change["entity_type"] == "task"
    assert change["payload"]["ical_uid"] == "stable-calendar-uid"
    assert change["payload"]["ical_component"] == "VEVENT"
    task_id = change["entity_id"]
    assert created_sync["latest_seq"] > start_seq

    updated = _put(client, url, auth, second, **{"If-Match": etag})
    assert updated.status_code == 204, updated.text
    new_etag = updated.headers["etag"]
    assert new_etag != etag
    updated_sync = _pull(client, headers, created_sync["latest_seq"])
    change, = updated_sync["changes"]
    assert change["op"] == "upsert" and change["entity_id"] == task_id
    assert change["payload"]["title"] == "Updated in CalDAV"
    assert updated_sync["latest_seq"] > created_sync["latest_seq"]

    assert client.delete(url, auth=auth, headers={"If-Match": new_etag}).status_code == 204
    assert client.delete(url, auth=auth).status_code == 404
    assert client.get(url, auth=auth).status_code == 404
    deleted_sync = _pull(client, headers, updated_sync["latest_seq"])
    change, = deleted_sync["changes"]
    assert change["op"] == "delete" and change["entity_id"] == task_id
    assert change["payload"]["deleted_at"]
    assert deleted_sync["latest_seq"] > updated_sync["latest_seq"]
    assert [call.args[:2] for call in broadcast.await_args_list] == [(UUID(auth[0]), "sync_available")] * 3
    assert [call.args[2]["latest_seq"] for call in broadcast.await_args_list] == [
        created_sync["latest_seq"], updated_sync["latest_seq"], deleted_sync["latest_seq"],
    ]


def test_caldav_multiget_and_query(caldav):
    client, _, auth, foreign_id, _ = caldav
    events = _path(auth, "events")
    tasks = _path(auth, "tasks")
    event = events + "event.ics"
    missing = events + "missing.ics"
    foreign = f"{DAV_ROOT}calendars/{foreign_id}/events/event.ics"
    todo = tasks + "todo.ics"
    created = _put(client, event, auth, _ics("event", "Morning meeting"))
    assert created.status_code == 201, created.text
    assert _put(client, todo, auth, _ics(
        "todo", "Timed task", component="VTODO", dates="DTSTART:20260713T103000Z\r\nDUE:20260713T110000Z",
    )).status_code == 201

    _, entries = _report(
        client, events, auth, "c:calendar-multiget",
        "<d:prop><d:getetag/><c:calendar-data/></d:prop>"
        + "".join(f"<d:href>{href}</d:href>" for href in (event, missing, foreign)),
    )
    assert set(entries) == {event, missing, foreign}
    for href in (missing, foreign):
        assert " 404 " in entries[href].findtext("d:status", namespaces=NS)
    props = _props(entries[event])
    assert props["{DAV:}getetag"].text == created.headers["etag"]
    assert "SUMMARY:Morning meeting" in props[f"{{{NS['c']}}}calendar-data"].text

    for collection, component, window, expected in (
        (events, "VEVENT", ('20260713T093000Z', '20260713T100000Z'), {event}),
        (events, "VEVENT", ('20260713T100000Z', '20260713T103000Z'), set()),
        (events, "VTODO", ('20260713T080000Z', '20260713T120000Z'), set()),
        (tasks, "VTODO", ('20260713T103000Z', '20260713T120000Z'), {todo}),
        (tasks, "VEVENT", ('20260713T080000Z', '20260713T120000Z'), set()),
    ):
        _, entries = _report(
            client, collection, auth, "c:calendar-query",
            "<d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name='VCALENDAR'>"
            f"<c:comp-filter name='{component}'><c:time-range start='{window[0]}' end='{window[1]}'/>"
            "</c:comp-filter></c:comp-filter></c:filter>",
        )
        assert set(entries) == expected
        for resource in entries.values():
            assert f"BEGIN:{component}" in _props(resource)[f"{{{NS['c']}}}calendar-data"].text


def test_caldav_sync_collection_initial_incremental_and_deleted(caldav):
    client, headers, auth, _, _ = caldav
    events = _path(auth, "events")
    tasks = _path(auth, "tasks")
    deleted_url = events + "deleted.ics"
    deleted = _put(client, deleted_url, auth, _ics("deleted", "Event to delete"))
    assert deleted.status_code == 201
    created = client.post("/api/v1/tasks", headers=headers, json={"title": "Native task"})
    assert created.status_code == 201, created.text
    task_id = created.json()["id"]
    native_name = f"{task_id}@dailyos.ics"
    event_token, entries = _sync(client, events, auth)
    assert set(entries) == {deleted_url}
    assert _props(entries[deleted_url])["{DAV:}getetag"].text == deleted.headers["etag"]
    assert f"{{{NS['c']}}}calendar-data" not in _props(entries[deleted_url])
    task_token, entries = _sync(client, tasks, auth)
    assert set(entries) == {tasks + native_name}

    patched = client.patch(f"/api/v1/tasks/{task_id}", headers=headers, json={
        "title": "Moved to Calendar", "start_at": "2026-07-13T09:00:00Z",
    })
    assert patched.status_code == 200, patched.text
    assert client.delete(deleted_url, auth=auth).status_code == 204
    next_event_token, entries = _sync(client, events, auth, event_token, "<d:getetag/><c:calendar-data/>")
    assert next_event_token != event_token
    assert set(entries) == {events + native_name, deleted_url}
    assert " 404 " in entries[deleted_url].findtext("d:status", namespaces=NS)
    moved = _props(entries[events + native_name])
    assert moved["{DAV:}getetag"].text
    assert "SUMMARY:Moved to Calendar" in moved[f"{{{NS['c']}}}calendar-data"].text
    next_task_token, entries = _sync(client, tasks, auth, task_token)
    assert next_task_token != task_token
    assert set(entries) == {tasks + native_name}
    assert " 404 " in entries[tasks + native_name].findtext("d:status", namespaces=NS)
    assert _sync(client, events, auth, next_event_token) == (next_event_token, {})
    assert set(_sync(client, events, auth)[1]) == {events + native_name}


def test_caldav_rejects_unsafe_and_oversized_xml(caldav):
    client, _, auth, _, _ = caldav
    payload = (
        '<!DOCTYPE d:propfind [<!ENTITY example "expanded">]>'
        '<d:propfind xmlns:d="DAV:"><d:prop><d:displayname>&example;</d:displayname></d:prop></d:propfind>'
    )
    for content in (payload.encode(), payload.encode("utf-16"), b'<propfind xmlns="DAV:">'):
        response = client.request("PROPFIND", DAV_ROOT, auth=auth, content=content, headers={"Depth": "0"})
        assert response.status_code == 400
    response = client.request("PROPFIND", DAV_ROOT, auth=auth, content=b" " * (2 * 1024 * 1024), headers={"Depth": "0"})
    assert response.status_code == 413


@contextmanager
def _capture_db_activity(client):
    statements: list[str] = []
    hydrated_tasks = [0]
    engine = client.app.state.session_factory.kw["bind"].sync_engine

    def _on_sql(_conn, _cursor, statement, _parameters, _context, _executemany):
        statements.append(statement)

    def _on_task_load(_target, _context):
        hydrated_tasks[0] += 1

    event.listen(engine, "before_cursor_execute", _on_sql)
    event.listen(Task, "load", _on_task_load)
    try:
        yield statements, hydrated_tasks
    finally:
        event.remove(engine, "before_cursor_execute", _on_sql)
        event.remove(Task, "load", _on_task_load)


async def _seed_bulk_tasks(session_factory, rows: list[Task]):
    async with session_factory.begin() as session:
        session.add_all(rows)


def _calendar_query(client, collection, auth, component, *, start=None, end=None):
    attrs = ""
    if start is not None:
        attrs += f" start='{start}'"
    if end is not None:
        attrs += f" end='{end}'"
    time_range = f"<c:time-range{attrs}/>" if attrs else ""
    return _report(
        client, collection, auth, "c:calendar-query",
        "<d:prop><d:getetag/></d:prop><c:filter><c:comp-filter name='VCALENDAR'>"
        f"<c:comp-filter name='{component}'>{time_range}"
        "</c:comp-filter></c:comp-filter></c:filter>",
    )


def test_caldav_sync_collection_no_write_lock_and_targeted_hydration(caldav):
    client, headers, auth, _, _ = caldav
    owner_id = UUID(auth[0])
    events = _path(auth, "events")
    tasks = _path(auth, "tasks")
    base = datetime(2026, 7, 1, 9, 0, tzinfo=UTC)

    seeded_tasks = [
        Task(
            id=uuid4(),
            user_id=owner_id,
            title=f"Bulk event {i}",
            start_at=base + timedelta(days=i),
            end_at=base + timedelta(days=i, hours=1),
            ical_component="VEVENT",
            ical_uid=f"bulk-event-{i}@test",
            caldav_resource_name=f"bulk-event-{i}",
        )
        for i in range(60)
    ]
    client.portal.call(_seed_bulk_tasks, client.app.state.session_factory, seeded_tasks)

    # Initial sync hydrates all active events and returns a sync token.
    event_token, initial_entries = _sync(client, events, auth)
    assert len(initial_entries) == 60
    task_token, _ = _sync(client, tasks, auth)

    # Zero-change sync-collection must hydrate 0 Task rows and run no write-lock SQL.
    with _capture_db_activity(client) as (statements, hydrated):
        same_token, entries = _sync(client, events, auth, event_token)
    assert same_token == event_token
    assert entries == {}
    assert hydrated[0] == 0
    assert not any("UPDATE users" in sql or "pg_advisory_xact_lock" in sql for sql in statements)
    assert not any("FROM tasks" in sql for sql in statements)

    # Mutating PUT still acquires the SQLite write-lock statement.
    created_url = events + "live-write.ics"
    with _capture_db_activity(client) as (put_statements, _):
        created = _put(client, created_url, auth, _ics("live-write", "Live write"))
    assert created.status_code == 201
    assert any("UPDATE users SET id = id WHERE 0" in sql or "pg_advisory_xact_lock" in sql for sql in put_statements)

    # Incremental sync hydrates only the single changed Task row, without write locking.
    with _capture_db_activity(client) as (inc_statements, inc_hydrated):
        next_token, inc_entries = _sync(client, events, auth, event_token)
    assert next_token != event_token
    assert set(inc_entries) == {created_url}
    assert inc_hydrated[0] == 1
    assert not any("UPDATE users" in sql or "pg_advisory_xact_lock" in sql for sql in inc_statements)

    # A change in the tasks collection hydrates 0 Task rows when syncing events.
    native_resp = client.post("/api/v1/tasks", headers=headers, json={"title": "Todo only"})
    assert native_resp.status_code == 201
    native_id = native_resp.json()["id"]
    with _capture_db_activity(client) as (_, cross_hydrated):
        after_todo_token, cross_entries = _sync(client, events, auth, next_token)
    assert cross_entries == {}
    assert cross_hydrated[0] == 0

    # Syncing tasks picks up the new native task; moving it to events emits a 404 tombstone in tasks
    # without hydrating any Task rows in tasks, and hydrates only that 1 row in events.
    task_token, task_entries = _sync(client, tasks, auth, task_token)
    native_name = f"{native_id}@dailyos.ics"
    assert set(task_entries) == {tasks + native_name}

    moved = client.patch(
        f"/api/v1/tasks/{native_id}", headers=headers,
        json={"title": "Moved event", "start_at": "2026-07-15T10:00:00Z"},
    )
    assert moved.status_code == 200
    assert client.delete(created_url, auth=auth).status_code == 204

    with _capture_db_activity(client) as (_, moved_task_hydrated):
        _, moved_task_entries = _sync(client, tasks, auth, task_token)
    assert set(moved_task_entries) == {tasks + native_name}
    assert " 404 " in moved_task_entries[tasks + native_name].findtext("d:status", namespaces=NS)
    assert moved_task_hydrated[0] == 0

    with _capture_db_activity(client) as (_, moved_event_hydrated):
        _, moved_event_entries = _sync(client, events, auth, after_todo_token)
    assert set(moved_event_entries) == {events + native_name, created_url}
    assert " 404 " in moved_event_entries[created_url].findtext("d:status", namespaces=NS)
    assert _props(moved_event_entries[events + native_name])["{DAV:}getetag"].text
    assert moved_event_hydrated[0] == 1


def test_caldav_sync_collection_reads_the_cursor_and_resources_in_one_snapshot(caldav, monkeypatch):
    client, _, auth, _, _ = caldav
    events = _path(auth, "events")
    resource = events + "concurrent.ics"
    session_factory = client.app.state.session_factory

    async def enable_wal():
        async with session_factory() as session:
            assert await session.scalar(text("PRAGMA journal_mode=WAL")) == "wal"

    if session_factory.kw["bind"].dialect.name == "sqlite":
        client.portal.call(enable_wal)
    initial_token, _ = _sync(client, events, auth)
    assert _put(client, resource, auth, _ics("concurrent", "Before concurrent write")).status_code == 201

    original_latest_seq = reports.latest_seq

    async def latest_seq_with_concurrent_write(db, user_id):
        latest = await original_latest_seq(db, user_id)
        async with session_factory() as writer:
            task = (await writer.scalars(select(Task).where(Task.user_id == user_id))).one()
            task.title = "After concurrent write"
            task.version += 1
            await commit_entity(writer, task)
        return latest

    properties = "<d:displayname/>"
    with monkeypatch.context() as patch:
        patch.setattr(reports, "latest_seq", latest_seq_with_concurrent_write)
        previous_token, before = _sync(client, events, auth, initial_token, properties)
    assert _props(before[resource])["{DAV:}displayname"].text == "Before concurrent write"

    newest_token, after = _sync(client, events, auth, previous_token, properties)
    assert newest_token != previous_token
    assert _props(after[resource])["{DAV:}displayname"].text == "After concurrent write"


def test_caldav_sync_collection_resolves_an_unchanged_resource_at_a_changed_href(caldav):
    client, headers, auth, _, _ = caldav
    tasks = _path(auth, "tasks")
    owner_id = UUID(auth[0])
    moved = Task(
        id=UUID(int=1), user_id=owner_id, title="Moved resource", ical_component="VEVENT",
        ical_uid="moved", caldav_resource_name="shared", start_at=datetime(2026, 7, 1, tzinfo=UTC),
    )
    unchanged = Task(
        id=UUID(int=2), user_id=owner_id, title="Unchanged resource", ical_component="VTODO",
        ical_uid="unchanged", caldav_resource_name="shared",
    )
    client.portal.call(_seed_bulk_tasks, client.app.state.session_factory, [moved, unchanged])
    initial_token, _ = _sync(client, tasks, auth)

    response = client.patch(f"/api/v1/tasks/{moved.id}", headers=headers, json={"start_at": None})
    assert response.status_code == 200
    _, entries = _sync(client, tasks, auth, initial_token, "<d:displayname/>")
    assert _props(entries[tasks + "shared.ics"])["{DAV:}displayname"].text == "Unchanged resource"


def test_caldav_multiget_targeted_hydration_and_chunking(caldav):
    client, _, auth, foreign_id, _ = caldav
    owner_id = UUID(auth[0])
    events = _path(auth, "events")
    tasks = _path(auth, "tasks")
    base = datetime(2026, 7, 1, 9, 0, tzinfo=UTC)

    native_task_id = uuid4()
    uid_only_id = uuid4()
    seeded = [
        Task(
            id=uuid4(),
            user_id=owner_id,
            title=f"Event {i}",
            start_at=base + timedelta(days=i),
            end_at=base + timedelta(days=i, hours=1),
            ical_component="VEVENT",
            ical_uid=f"mg-uid-{i}@test",
            caldav_resource_name=f"mg-res-{i}",
        )
        for i in range(60)
    ]
    seeded.append(Task(
        id=uid_only_id,
        user_id=owner_id,
        title="UID only event",
        start_at=base,
        end_at=base + timedelta(hours=1),
        ical_component="VEVENT",
        ical_uid="uid-only-event@test",
        caldav_resource_name=None,
    ))
    seeded.append(Task(
        id=native_task_id,
        user_id=owner_id,
        title="Native event",
        start_at=base,
        end_at=base + timedelta(hours=1),
        ical_component="VEVENT",
        ical_uid=None,
        caldav_resource_name=None,
    ))
    client.portal.call(_seed_bulk_tasks, client.app.state.session_factory, seeded)

    res_href = events + "mg-res-5.ics"
    uid_href = events + "uid-only-event@test.ics"
    native_href = events + f"{native_task_id}@dailyos.ics"
    missing_href = events + "does-not-exist.ics"
    foreign_href = f"{DAV_ROOT}calendars/{foreign_id}/events/mg-res-5.ics"
    other_collection_href = tasks + "mg-res-5.ics"
    query_href = res_href + "?foo=bar"
    nul_href = events + "invalid%00name.ics"

    # Requesting 3 valid hrefs (by resource_name, ical_uid, and native UUID) plus invalid/missing hrefs
    # hydrates at most 3 Task rows instead of all 62.
    requested_hrefs = [
        res_href, uid_href, native_href, missing_href, foreign_href, other_collection_href, query_href, nul_href,
    ]
    with _capture_db_activity(client) as (_, hydrated):
        _, entries = _report(
            client, events, auth, "c:calendar-multiget",
            "<d:prop><d:getetag/></d:prop>" + "".join(f"<d:href>{h}</d:href>" for h in requested_hrefs),
        )
    assert hydrated[0] <= 3
    assert set(entries) == {unquote(href) for href in requested_hrefs}
    for valid_href in (res_href, uid_href, native_href):
        assert _props(entries[valid_href])["{DAV:}getetag"].text
    for invalid_href in (missing_href, foreign_href, other_collection_href, query_href, unquote(nul_href)):
        assert " 404 " in entries[invalid_href].findtext("d:status", namespaces=NS)

    # Requesting only non-collection / foreign / query-string hrefs skips querying tasks altogether.
    with _capture_db_activity(client) as (skip_statements, skip_hydrated):
        _, skip_entries = _report(
            client, events, auth, "c:calendar-multiget",
            "<d:prop><d:getetag/></d:prop>"
            + "".join(f"<d:href>{h}</d:href>" for h in (foreign_href, other_collection_href, query_href)),
        )
    assert skip_hydrated[0] == 0
    assert not any("FROM tasks" in sql for sql in skip_statements)
    assert set(skip_entries) == {foreign_href, other_collection_href, query_href}

    # Large multiget batch exceeding SQL_IN_CHUNK_SIZE succeeds via chunked IN queries.
    batch_size = SQL_IN_CHUNK_SIZE + 40
    batch_hrefs = [events + f"mg-res-{i}.ics" for i in range(60)] + [
        events + f"missing-batch-{i}.ics" for i in range(batch_size - 60)
    ]
    _, batch_entries = _report(
        client, events, auth, "c:calendar-multiget",
        "<d:prop><d:getetag/></d:prop>" + "".join(f"<d:href>{h}</d:href>" for h in batch_hrefs),
    )
    assert len(batch_entries) == batch_size
    for i in range(60):
        assert _props(batch_entries[events + f"mg-res-{i}.ics"])["{DAV:}getetag"].text
    for i in range(batch_size - 60):
        assert " 404 " in batch_entries[events + f"missing-batch-{i}.ics"].findtext("d:status", namespaces=NS)


def test_caldav_calendar_query_sql_pushdown_and_boundaries(caldav):
    client, _, auth, _, _ = caldav
    owner_id = UUID(auth[0])
    events = _path(auth, "events")
    tasks = _path(auth, "tasks")
    base = datetime(2026, 5, 1, 9, 0, tzinfo=UTC)

    seeded_events = [
        Task(
            id=uuid4(),
            user_id=owner_id,
            title=f"Daily {i}",
            start_at=base + timedelta(days=i),
            end_at=base + timedelta(days=i, hours=1),
            ical_component="VEVENT",
            ical_uid=f"daily-{i}@test",
            caldav_resource_name=f"daily-{i}",
        )
        for i in range(120)
    ]
    # Add boundary & all-day events around 2026-07-10 .. 2026-07-17.
    seeded_events.extend([
        Task(
            id=uuid4(), user_id=owner_id, title="All-day Jul 9", is_all_day=True,
            start_at=datetime(2026, 7, 9, 0, 0, tzinfo=UTC),
            end_at=datetime(2026, 7, 9, 0, 0, tzinfo=UTC),
            ical_component="VEVENT", ical_uid="allday-jul9@test", caldav_resource_name="allday-jul9",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="All-day Jul 10", is_all_day=True,
            start_at=datetime(2026, 7, 10, 0, 0, tzinfo=UTC),
            end_at=datetime(2026, 7, 10, 0, 0, tzinfo=UTC),
            ical_component="VEVENT", ical_uid="allday-jul10@test", caldav_resource_name="allday-jul10",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="Multi all-day Jul 8-10", is_all_day=True,
            start_at=datetime(2026, 7, 8, 0, 0, tzinfo=UTC),
            end_at=datetime(2026, 7, 10, 0, 0, tzinfo=UTC),
            ical_component="VEVENT", ical_uid="allday-jul8-10@test", caldav_resource_name="allday-jul8-10",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="Spanning Jul 1-20", is_all_day=False,
            start_at=datetime(2026, 7, 1, 0, 0, tzinfo=UTC),
            end_at=datetime(2026, 7, 20, 0, 0, tzinfo=UTC),
            ical_component="VEVENT", ical_uid="span-jul1-20@test", caldav_resource_name="span-jul1-20",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="Instant Jul 10 00:00", is_all_day=False,
            start_at=datetime(2026, 7, 10, 0, 0, tzinfo=UTC),
            end_at=None,
            ical_component="VEVENT", ical_uid="instant-jul10@test", caldav_resource_name="instant-jul10",
        ),
    ])

    seeded_todos = [
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO start+due in",
            start_at=datetime(2026, 7, 12, 8, 0, tzinfo=UTC),
            due_at=datetime(2026, 7, 12, 12, 0, tzinfo=UTC),
            ical_component="VTODO", ical_uid="vtodo-sd-in@test", caldav_resource_name="vtodo-sd-in",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO start+due out",
            start_at=datetime(2026, 5, 1, 8, 0, tzinfo=UTC),
            due_at=datetime(2026, 5, 1, 12, 0, tzinfo=UTC),
            ical_component="VTODO", ical_uid="vtodo-sd-out@test", caldav_resource_name="vtodo-sd-out",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO start only in",
            start_at=datetime(2026, 7, 13, 8, 0, tzinfo=UTC),
            due_at=None,
            ical_component="VTODO", ical_uid="vtodo-s-in@test", caldav_resource_name="vtodo-s-in",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO due only in",
            start_at=None,
            due_at=datetime(2026, 7, 14, 8, 0, tzinfo=UTC),
            ical_component="VTODO", ical_uid="vtodo-d-in@test", caldav_resource_name="vtodo-d-in",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO due only out",
            start_at=None,
            due_at=datetime(2026, 9, 1, 8, 0, tzinfo=UTC),
            ical_component="VTODO", ical_uid="vtodo-d-out@test", caldav_resource_name="vtodo-d-out",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO completed in",
            status="completed",
            created_at=datetime(2026, 7, 1, 0, 0, tzinfo=UTC),
            completed_at=datetime(2026, 7, 12, 0, 0, tzinfo=UTC),
            ical_component="VTODO", ical_uid="vtodo-c-in@test", caldav_resource_name="vtodo-c-in",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO completed out",
            status="completed",
            created_at=datetime(2026, 5, 1, 0, 0, tzinfo=UTC),
            completed_at=datetime(2026, 5, 2, 0, 0, tzinfo=UTC),
            ical_component="VTODO", ical_uid="vtodo-c-out@test", caldav_resource_name="vtodo-c-out",
        ),
        Task(
            id=uuid4(), user_id=owner_id, title="VTODO undated open",
            ical_component="VTODO", ical_uid="vtodo-undated@test", caldav_resource_name="vtodo-undated",
        ),
    ]
    client.portal.call(_seed_bulk_tasks, client.app.state.session_factory, [*seeded_events, *seeded_todos])

    # 7-day window starting midday Jul 10: must include Jul 10 all-day & Jul 8-10 multi-day all-day,
    # exclude Jul 9 all-day, include spanning Jul 1-20, and hydrate far fewer than 125 rows.
    with _capture_db_activity(client) as (_, event_hydrated):
        _, entries = _calendar_query(client, events, auth, "VEVENT", start="20260710T120000Z", end="20260717T120000Z")
    assert event_hydrated[0] <= 15
    assert events + "allday-jul10.ics" in entries
    assert events + "allday-jul8-10.ics" in entries
    assert events + "span-jul1-20.ics" in entries
    assert events + "allday-jul9.ics" not in entries
    assert events + "instant-jul10.ics" not in entries
    # Jul 11..17 daily events are indices 71..77 (May=31, Jun=30 -> Jul 1 is index 61).
    for i in range(71, 78):
        assert events + f"daily-{i}.ics" in entries

    # Exact midnight boundary on Jul 10: Jul 9 all-day ends at Jul 10 00:00Z (excluded), instant at 00:00Z included.
    _, boundary_entries = _calendar_query(client, events, auth, "VEVENT", start="20260710T000000Z", end="20260711T000000Z")
    assert events + "allday-jul9.ics" not in boundary_entries
    assert events + "allday-jul10.ics" in boundary_entries
    assert events + "instant-jul10.ics" in boundary_entries

    # Open-ended time ranges (start-only and end-only) must not raise OverflowError.
    _, end_only_entries = _calendar_query(client, events, auth, "VEVENT", end="20260503T000000Z")
    assert set(end_only_entries) == {events + "daily-0.ics", events + "daily-1.ics"}
    _, start_only_entries = _calendar_query(client, events, auth, "VEVENT", start="20260828T000000Z")
    assert set(start_only_entries) == {events + "daily-119.ics"}

    # VTODO query hydrates only matching/undated VTODOs and preserves all 5 overlaps() branches.
    with _capture_db_activity(client) as (_, todo_hydrated):
        _, todo_entries = _calendar_query(client, tasks, auth, "VTODO", start="20260710T000000Z", end="20260717T000000Z")
    assert set(todo_entries) == {
        tasks + "vtodo-sd-in.ics",
        tasks + "vtodo-s-in.ics",
        tasks + "vtodo-d-in.ics",
        tasks + "vtodo-c-in.ics",
        tasks + "vtodo-undated.ics",
    }
    assert todo_hydrated[0] == 5


def test_caldav_calendar_query_preserves_timezone_and_recurrence_matching(caldav):
    client, _, auth, _, _ = caldav
    events = _path(auth, "events")
    href = events + "recurring.ics"
    dates = "DTSTART;TZID=America/New_York:20260713T090000\r\nRRULE:FREQ=DAILY;COUNT=3"
    assert _put(client, href, auth, _ics("recurring", "Recurring event", dates=dates)).status_code == 201

    _, base = _calendar_query(client, events, auth, "VEVENT", start="20260713T130000Z", end="20260713T140000Z")
    assert set(base) == {href}
    _, later = _calendar_query(client, events, auth, "VEVENT", start="20260714T130000Z", end="20260714T140000Z")
    assert later == {}
