import csv
import io

import pytest
from test_api_core import _auth, _client

from app.api.v1 import import_ticktick
from app.api.v1.import_ticktick import _content, _pick, _reminder_offsets, _repeat, _status


def _csv(*rows):
    stream = io.StringIO(newline="")
    stream.write("# Synthetic backup\r\n")
    writer = csv.DictWriter(stream, fieldnames=list(dict.fromkeys(key for row in rows for key in row)))
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue().encode("utf-8-sig")


def test_import_schedule_status_checklist_and_sync(tmp_path):
    start = "2032-04-12T08:30:00+0200"
    end = "2032-04-12T12:00:00+0200"
    data = _csv(
        {
            "taskId": "block", "Title": "Workshop", "Status": "0", "Start Date": start, "Due Date": end,
            "Reminder": "-PT30M,-PT60M\n-PT20M,PT0S,-P1D,TRIGGER:-PT15M,-PT30M",
            "Repeat": "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=5",
            "Kind": "CHECKLIST", "Content": "Overview\r\n▫First\r▪ Second\r\n▫First\rFooter",
        },
        {
            "taskId": "cancelled", "Title": "Cancelled", "Status": "-1", "Completed Time": end,
            "Start Date": start, "Due Date": start, "Repeat": "ERULE:NAME=CUSTOM;BYDATE=20320101,20320105",
        },
        {
            "Title": "Finished", "Status": "2", "Completed Time": end, "Due Date": end,
            "Content": "one\r\ntwo\rthree", "Repeat": "FREQ=DAILY",
        },
        {"Title": "Backwards", "Start Date": end, "Due Date": start},
        {"Title": "Span", "Is All Day": "true", "Start Date": "2032-04-12", "Due Date": "2032-04-15"},
        {"Title": "Steps", "Is Check list": "Y", "Content": "▫Prepare\r", "Reminder": ";RELATED=END:PT0S"},
        {"Title": "Child", "taskId": "child", "parentId": "block", "Status": "-1", "Completed Time": end},
    )
    with _client(tmp_path) as client:
        headers = _auth(client)
        for expected in ({"imported": 7, "skipped": 0}, {"imported": 0, "skipped": 7}):
            response = client.post(
                "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("synthetic.csv", data, "text/csv")},
            )
            assert response.status_code == 200, response.text
            assert response.json() == expected
        tasks = client.get("/api/v1/tasks?include_completed=true", headers=headers).json()
        assert len(tasks) == 6
        by_title = {task["title"]: task for task in tasks}
        block = by_title["Workshop"]
        assert block["status"] == "todo"
        assert block["start_at"].startswith("2032-04-12T06:30:00")
        assert block["due_at"].startswith("2032-04-12T10:00:00")
        assert block["end_at"] == block["due_at"]
        assert block["reminder_offsets_json"] == [0, 15, 20, 30, 60, 1440]
        assert block["rrule_json"] == {
            "freq": "weekly", "interval": 2, "byday": ["MO", "FR"], "byweekday": [0, 4], "count": 5,
        }
        assert block["content"] == "Overview\nFooter"
        details = client.get(f"/api/v1/tasks/{block['id']}", headers=headers).json()
        assert [(item["title"], item["is_completed"], item["sort_order"]) for item in details["subtasks"]] == [
            ("First", False, 0), ("Second", True, 1), ("First", False, 2), ("Child", False, 3),
        ]
        cancelled = by_title["Cancelled"]
        assert cancelled["status"] == "abandoned"
        assert cancelled["completed_at"] is cancelled["end_at"] is cancelled["rrule_json"] is None
        finished = by_title["Finished"]
        assert finished["status"] == "completed"
        assert finished["completed_at"].startswith("2032-04-12T10:00:00")
        assert finished["content"] == "one\ntwo\nthree"
        assert finished["rrule_json"] == {"freq": "daily", "interval": 1}
        assert finished["end_at"] is by_title["Backwards"]["end_at"] is None
        assert by_title["Span"]["end_at"].startswith("2032-04-15")
        assert by_title["Steps"]["content"] is None
        assert by_title["Steps"]["reminder_offsets_json"] == [9_999_002]
        changes = client.get("/api/v1/sync/pull?since_seq=0", headers=headers).json()["changes"]
        assert sum(change["entity_type"] == "task" for change in changes) == 6
        assert sum(change["entity_type"] == "subtask" for change in changes) == 5


@pytest.mark.parametrize("status", ["-1", "ABANDONED", "已放弃"])
def test_abandonment_takes_precedence(status):
    assert _status({"Status": status, "Completed Time": "2031-01-02"}) == "abandoned"


@pytest.mark.parametrize("status", ["1", "2", "completed", "DONE", "已完成"])
def test_completion_without_timestamp(status):
    assert _status({"Status": status}) == "completed"


def test_completion_fallback():
    assert _status({"Status": "0", "Completed Time": "2031-01-02"}) == "completed"


def test_only_representable_reminder_minutes():
    assert _reminder_offsets("-PT1H30M\r-P1DT2H,TRIGGER:-PT90M,-PT60S,-P1W") == [1, 90, 1560, 10080]
    assert _reminder_offsets("PT30M,-PT15S,-P8D,invalid,-PT,PT0S") == [0]


@pytest.mark.parametrize("flag", ["Y", "true", "1"])
def test_checklist_flags_and_plain_text(flag):
    content = "- [x] Packed\r\n[ ] Deliver\rNotes"
    assert _content({"Is Check list": flag, "Content": content}) == ("Notes", [("Packed", True), ("Deliver", False)])
    assert _content({"Content": content}) == ("- [x] Packed\n[ ] Deliver\nNotes", [])


def test_monthly_and_yearly_repeat():
    assert _repeat("FREQ=MONTHLY;BYMONTHDAY=12;UNTIL=20320501") == {
        "freq": "monthly", "interval": 1, "bymonthday": 12, "until": "2032-05-01",
    }
    assert _repeat("FREQ=YEARLY;INTERVAL=2") == {"freq": "yearly", "interval": 2}


@pytest.mark.parametrize("rule", [
    "FREQ=HOURLY", "FREQ=DAILY;INTERVAL=0", "FREQ=WEEKLY;BYDAY=BAD", "FREQ=MONTHLY;BYMONTHDAY=1,5",
    "FREQ=DAILY;UNTIL=invalid", "FREQ=MONTHLY;BYDAY=-1MO", "FREQ=DAILY;UNSUPPORTED=1", "not a rule",
])
def test_invalid_or_unsupported_rules_are_not_approximated(rule):
    assert _repeat(rule) is None


def test_pick_accepts_raw_unnormalized_dict():
    row = {"\ufeff  Task   Name ": "  Ship release  ", "Status": " 2 ", "Empty": "   "}
    assert _pick(row, "Title", "Task Name") == "Ship release"
    assert _pick(row, "status") == "2"
    assert _pick(row, "Empty", "Missing") == ""


def test_batch_import_query_and_flush_counts(tmp_path):
    from sqlalchemy import event
    from sqlalchemy.engine import Engine
    from sqlalchemy.orm import Session

    rows = []
    num_parents = 550
    num_children = 150
    for index in range(num_parents):
        has_checklist = index % 5 == 0
        rows.append({
            "Folder Name": f"Folder {index % 3}",
            "List Name": f"List {index % 6}",
            "Title": f"Task {index}",
            "Tags": f"tag{index % 8}, tag{(index + 1) % 8}",
            "Content": "Intro\n▫Step A\n▪Step B" if has_checklist else f"Body {index}",
            "Is Check list": "Y" if has_checklist else "N",
            "Due Date": "2032-05-01T10:00:00+0000",
            "Task ID": f"p-{index}" if index < 520 else "",
            "Parent ID": "0",
            "Notes": f"Note {index}" if index % 4 == 0 else "",
        })
    for index in range(num_children):
        rows.append({
            "Title": f"Child {index}",
            "Task ID": f"c-{index}",
            "Parent ID": f"p-{index}",
            "Status": "2" if index % 2 == 0 else "0",
        })
    data = _csv(*rows)

    with _client(tmp_path) as client:
        headers = _auth(client)

        def run_counted_import():
            select_count = 0
            entity_insert_count = 0
            total_sql_count = 0
            flush_count = 0

            def on_cursor(conn, cursor, statement, parameters, context, executemany):
                nonlocal select_count, entity_insert_count, total_sql_count
                total_sql_count += 1
                sql = statement.lstrip().upper()
                if sql.startswith("SELECT"):
                    select_count += 1
                elif sql.startswith("INSERT INTO ") and not sql.startswith("INSERT INTO SYNC_CHANGELOG"):
                    entity_insert_count += 1

            def on_flush(session, flush_context, instances):
                nonlocal flush_count
                flush_count += 1

            event.listen(Engine, "before_cursor_execute", on_cursor)
            event.listen(Session, "before_flush", on_flush)
            try:
                response = client.post(
                    "/api/v1/import/ticktick-csv",
                    headers=headers,
                    files={"file": ("batch.csv", data, "text/csv")},
                )
            finally:
                event.remove(Engine, "before_cursor_execute", on_cursor)
                event.remove(Session, "before_flush", on_flush)
            assert response.status_code == 200, response.text
            return response.json(), select_count, entity_insert_count, total_sql_count, flush_count

        first_body, first_selects, first_inserts, _, first_flushes = run_counted_import()
        assert first_body == {"imported": num_parents + num_children, "skipped": 0}
        # 550 parents + 150 children must stay bounded to batched queries and phase flushes.
        assert first_selects <= 15
        assert first_inserts <= 20
        assert first_flushes <= 15

        second_body, second_selects, second_inserts, second_total_sql, second_flushes = run_counted_import()
        assert second_body == {"imported": 0, "skipped": num_parents + num_children}
        assert second_selects <= 12
        assert second_inserts == 0
        assert second_total_sql <= 15
        assert second_flushes <= 1

        tasks = client.get("/api/v1/tasks?include_completed=true", headers=headers).json()
        assert len(tasks) == num_parents
        projects = client.get("/api/v1/projects", headers=headers).json()
        imported_projects = [p for p in projects if p["name"].startswith(("Folder ", "List "))]
        assert len(imported_projects) == 9  # 3 folders + 6 lists
        tags = client.get("/api/v1/tags", headers=headers).json()
        assert len(tags) == 8


def test_duplicate_rows_in_same_csv_and_sourceless_dedup(tmp_path):
    due = "2032-06-15T14:30:00+0200"
    data = _csv(
        {"Folder Name": "Work", "List Name": "Sprint", "Task ID": "dup-p", "Title": "First Parent", "Tags": "alpha", "Is Check list": "Y", "Content": "▫Item 1\n▪Item 2"},
        {"Folder Name": "Work", "List Name": "Sprint", "Task ID": "dup-p", "Title": "Duplicate Parent", "Tags": "skipped-only-tag"},
        {"Task ID": "dup-c", "Parent ID": "dup-p", "Title": "Child Once"},
        {"Task ID": "dup-c", "Parent ID": "dup-p", "Title": "Child Duplicate"},
        {"Folder Name": "Work", "List Name": "Sprint", "Title": "No ID Task", "Due Date": due},
        {"Folder Name": "Work", "List Name": "Sprint", "Title": "No ID Task", "Due Date": due},
        {"Folder Name": "Work", "List Name": "Sprint", "Title": "No ID Task", "Due Date": "2032-06-16T14:30:00+0200"},
        {"Folder Name": "Work", "Title": ""},
    )
    with _client(tmp_path) as client:
        headers = _auth(client)
        first = client.post(
            "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("dups.csv", data, "text/csv")},
        )
        assert first.status_code == 200, first.text
        assert first.json() == {"imported": 4, "skipped": 4}

        # Re-importing the exact same CSV skips everything, including source-less tasks with UTC due dates.
        second = client.post(
            "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("dups.csv", data, "text/csv")},
        )
        assert second.status_code == 200, second.text
        assert second.json() == {"imported": 0, "skipped": 8}

        # Tags referenced only by skipped duplicate rows should not be created.
        tag_names = {tag["name"] for tag in client.get("/api/v1/tags", headers=headers).json()}
        assert tag_names == {"alpha"}

        tasks = client.get("/api/v1/tasks?include_completed=true", headers=headers).json()
        assert len(tasks) == 3
        parent = next(task for task in tasks if task["title"] == "First Parent")
        details = client.get(f"/api/v1/tasks/{parent['id']}", headers=headers).json()
        assert [(item["title"], item["sort_order"]) for item in details["subtasks"]] == [
            ("Item 1", 0), ("Item 2", 1), ("Child Once", 2),
        ]


def test_sourceless_row_matches_earlier_id_row_in_same_csv(tmp_path):
    data = _csv(
        {"Task ID": "known", "Title": "Same task", "Due Date": "2032-06-15T14:30:00+02:00"},
        {"Title": "Same task", "Due Date": "2032-06-15T12:30:00Z"},
    )
    with _client(tmp_path) as client:
        response = client.post(
            "/api/v1/import/ticktick-csv", headers=_auth(client), files={"file": ("mixed.csv", data, "text/csv")},
        )
        assert response.status_code == 200, response.text
        assert response.json() == {"imported": 1, "skipped": 1}


def test_preparsed_headers_preserve_duplicate_column_precedence():
    rows = import_ticktick._read_rows(b"Title,title,Title\nfirst,second,third\n")
    assert rows == [{"title": "second"}]


def test_soft_deleted_parent_and_earlier_import_parent_lookup(tmp_path):
    initial = _csv(
        {"Task ID": "keep-parent", "Title": "Keep Parent"},
        {"Task ID": "delete-parent", "Title": "Delete Parent"},
    )
    followup = _csv(
        {"Task ID": "delete-parent", "Title": "Resurrect Attempt"},
        {"Task ID": "child-for-deleted", "Parent ID": "delete-parent", "Title": "Orphan Child"},
        {"Task ID": "child-for-kept", "Parent ID": "keep-parent", "Title": "Attached Child"},
    )
    with _client(tmp_path) as client:
        headers = _auth(client)
        r1 = client.post(
            "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("init.csv", initial, "text/csv")},
        )
        assert r1.status_code == 200 and r1.json() == {"imported": 2, "skipped": 0}

        tasks = client.get("/api/v1/tasks?include_completed=true", headers=headers).json()
        by_title = {task["title"]: task for task in tasks}
        del_resp = client.delete(f"/api/v1/tasks/{by_title['Delete Parent']['id']}", headers=headers)
        assert del_resp.status_code == 204

        r2 = client.post(
            "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("follow.csv", followup, "text/csv")},
        )
        assert r2.status_code == 200, r2.text
        assert r2.json() == {"imported": 1, "skipped": 2}

        kept_details = client.get(f"/api/v1/tasks/{by_title['Keep Parent']['id']}", headers=headers).json()
        assert [item["title"] for item in kept_details["subtasks"]] == ["Attached Child"]


def test_checklist_limit_counts_only_imported_parents(tmp_path, monkeypatch):
    monkeypatch.setattr(import_ticktick, "MAX_TICKTICK_CSV_ROWS", 3)
    first_csv = _csv(
        {"Task ID": "c-1", "Title": "First", "Is Check list": "Y", "Content": "▫A\n▫B"},
    )
    # Re-importing c-1 (2 checklist items, skipped) plus c-2 (2 checklist items, imported) = 2 <= 3.
    second_csv = _csv(
        {"Task ID": "c-1", "Title": "First", "Is Check list": "Y", "Content": "▫A\n▫B"},
        {"Task ID": "c-2", "Title": "Second", "Is Check list": "Y", "Content": "▫C\n▫D"},
    )
    # Importing c-3 (2 items) + c-4 (2 items) = 4 > 3 must fail with 413 and roll back.
    overflow_csv = _csv(
        {"Task ID": "c-3", "Title": "Third", "Is Check list": "Y", "Content": "▫E\n▫F"},
        {"Task ID": "c-4", "Title": "Fourth", "Is Check list": "Y", "Content": "▫G\n▫H"},
    )
    with _client(tmp_path) as client:
        headers = _auth(client)
        r1 = client.post(
            "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("1.csv", first_csv, "text/csv")},
        )
        assert r1.status_code == 200 and r1.json() == {"imported": 1, "skipped": 0}

        r2 = client.post(
            "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("2.csv", second_csv, "text/csv")},
        )
        assert r2.status_code == 200 and r2.json() == {"imported": 1, "skipped": 1}

        r3 = client.post(
            "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("3.csv", overflow_csv, "text/csv")},
        )
        assert r3.status_code == 413
        assert "checklist" in r3.json()["detail"].lower()

        tasks = client.get("/api/v1/tasks?include_completed=true", headers=headers).json()
        assert {task["title"] for task in tasks} == {"First", "Second"}
