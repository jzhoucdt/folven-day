from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from uuid import uuid4

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

from app.db.models import Habit, Project, SmartFilter, Subtask, Tag, Task

MILLIS_SORT_ORDER = 1795967980984
TABLES_WITH_SORT_ORDER = (
    "projects",
    "tags",
    "tasks",
    "subtasks",
    "smart_filters",
    "habits",
)


def test_models_define_sort_order_as_bigint() -> None:
    for model in (Project, Tag, Task, Subtask, SmartFilter, Habit):
        col = model.__table__.c["sort_order"]
        assert isinstance(col.type, sa.BigInteger), (
            f"{model.__tablename__}.sort_order expected BigInteger, got {col.type!r}"
        )


def test_migration_0013_widens_sort_order_sqlite_and_generates_pg_sql(
    tmp_path: Path, monkeypatch, capsys
) -> None:
    backend_dir = Path(__file__).resolve().parents[1]
    script_location = str(backend_dir / "alembic")
    db_file = tmp_path / "migration-0013.sqlite3"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_file.as_posix()}")

    cfg = Config()
    cfg.set_main_option("script_location", script_location)
    command.upgrade(cfg, "0012")

    user_id = uuid4().hex
    project_id = uuid4().hex
    tag_id = uuid4().hex
    task_id = uuid4().hex
    subtask_id = uuid4().hex
    filter_id = uuid4().hex
    habit_id = uuid4().hex

    conn = sqlite3.connect(db_file)
    try:
        conn.execute(
            "INSERT INTO users (id, username, is_admin, is_active, version) VALUES (?, ?, 0, 1, 1)",
            (user_id, "bigint-test-user"),
        )
        conn.execute(
            "INSERT INTO projects (id, user_id, name, sort_order, is_folder, version) VALUES (?, ?, 'Inbox', 10, 0, 1)",
            (project_id, user_id),
        )
        conn.execute(
            "INSERT INTO tags (id, user_id, name, color_hex, opacity, sort_order, version) VALUES (?, ?, 'Work', '#000000', 0.85, 20, 1)",
            (tag_id, user_id),
        )
        conn.execute(
            "INSERT INTO tasks (id, user_id, project_id, title, status, priority, is_all_day, sort_order, version) "
            "VALUES (?, ?, ?, 'Seed Task', 'todo', 0, 0, 30, 1)",
            (task_id, user_id, project_id),
        )
        conn.execute(
            "INSERT INTO subtasks (id, user_id, task_id, title, is_completed, sort_order, version) "
            "VALUES (?, ?, ?, 'Seed Subtask', 0, 40, 1)",
            (subtask_id, user_id, task_id),
        )
        conn.execute(
            "INSERT INTO smart_filters (id, user_id, name, query_json, sort_order, version) "
            "VALUES (?, ?, 'Today', ?, 50, 1)",
            (filter_id, user_id, json.dumps({"status": "todo"})),
        )
        conn.execute(
            "INSERT INTO habits (id, user_id, name, frequency_json, target_count, sort_order, version) "
            "VALUES (?, ?, 'Hydrate', ?, 1, 60, 1)",
            (habit_id, user_id, json.dumps({"type": "daily"})),
        )
        conn.commit()
    finally:
        conn.close()

    command.upgrade(cfg, "0013")

    conn = sqlite3.connect(db_file)
    try:
        # Verify foreign keys remain clean and smart_filters index is preserved.
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        sf_indexes = {
            row[1] for row in conn.execute("PRAGMA index_list('smart_filters')").fetchall()
        }
        assert "ix_smart_filters_user_id_sort_order" in sf_indexes

        # Verify column type is BIGINT and existing rows survived untouched.
        expected_seed = {
            "projects": (project_id, 10),
            "tags": (tag_id, 20),
            "tasks": (task_id, 30),
            "subtasks": (subtask_id, 40),
            "smart_filters": (filter_id, 50),
            "habits": (habit_id, 60),
        }
        for table, (row_id, seed_order) in expected_seed.items():
            cols = {
                row[1]: row[2].upper()
                for row in conn.execute(f"PRAGMA table_info('{table}')").fetchall()
            }
            assert cols["sort_order"] == "BIGINT", (
                f"{table}.sort_order expected BIGINT in SQLite, got {cols['sort_order']!r}"
            )
            current = conn.execute(
                f"SELECT sort_order FROM {table} WHERE id = ?", (row_id,)
            ).fetchone()[0]
            assert current == seed_order

            # Update to millisecond timestamp (> 2^31 - 1) and read back.
            conn.execute(
                f"UPDATE {table} SET sort_order = ? WHERE id = ?",
                (MILLIS_SORT_ORDER, row_id),
            )
            updated = conn.execute(
                f"SELECT sort_order FROM {table} WHERE id = ?", (row_id,)
            ).fetchone()[0]
            assert updated == MILLIS_SORT_ORDER

        conn.commit()
    finally:
        conn.close()

    # Verify PostgreSQL offline SQL emits ALTER COLUMN sort_order TYPE BIGINT for all 6 tables.
    capsys.readouterr()
    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://user:pass@localhost:5432/dailyos")
    pg_cfg = Config()
    pg_cfg.set_main_option("script_location", script_location)
    command.upgrade(pg_cfg, "0012:0013", sql=True)
    rendered = capsys.readouterr().out
    for table in TABLES_WITH_SORT_ORDER:
        assert f"ALTER TABLE {table} ALTER COLUMN sort_order TYPE BIGINT" in rendered
