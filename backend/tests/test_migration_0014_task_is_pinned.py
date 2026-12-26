import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config


def test_task_pin_migration_upgrade_and_downgrade(tmp_path, monkeypatch, capsys):
    db_file = tmp_path / "migration-0014.sqlite3"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_file.as_posix()}")
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    command.upgrade(cfg, "0013")

    user_id, task_id = uuid4().hex, uuid4().hex
    with closing(sqlite3.connect(db_file)) as conn, conn:
        conn.execute("INSERT INTO users (id, username) VALUES (?, 'pin-test-user')", (user_id,))
        conn.execute("INSERT INTO tasks (id, user_id, title) VALUES (?, ?, 'Legacy task')", (task_id, user_id))

    command.upgrade(cfg, "0014")
    with closing(sqlite3.connect(db_file)) as conn, conn:
        assert conn.execute("SELECT title, is_pinned FROM tasks").fetchall() == [("Legacy task", 0)]
        conn.execute("UPDATE tasks SET is_pinned = true WHERE id = ?", (task_id,))
        assert conn.execute("SELECT is_pinned FROM tasks").fetchone() == (1,)

    command.downgrade(cfg, "0013")
    with closing(sqlite3.connect(db_file)) as conn:
        assert "is_pinned" not in {row[1] for row in conn.execute("PRAGMA table_info(tasks)")}
        assert conn.execute("SELECT title FROM tasks WHERE id = ?", (task_id,)).fetchone() == ("Legacy task",)
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []

    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://user:pass@localhost:5432/dailyos")
    capsys.readouterr()
    command.upgrade(cfg, "0013:0014", sql=True)
    assert "ALTER TABLE tasks ADD COLUMN is_pinned BOOLEAN DEFAULT false NOT NULL" in capsys.readouterr().out
    command.downgrade(cfg, "0014:0013", sql=True)
    assert "ALTER TABLE tasks DROP COLUMN is_pinned" in capsys.readouterr().out
