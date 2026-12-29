import sqlite3
from contextlib import closing
from pathlib import Path

from alembic import command
from alembic.config import Config


def test_sync_compaction_state_migration_upgrade_and_downgrade(tmp_path, monkeypatch, capsys):
    db_file = tmp_path / "migration-0015.sqlite3"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_file.as_posix()}")
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    command.upgrade(cfg, "0014")

    command.upgrade(cfg, "0015")
    with closing(sqlite3.connect(db_file)) as conn, conn:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(sync_compaction_state)")}
        assert columns == {"id", "compaction_floor", "updated_at"}
        conn.execute("INSERT INTO sync_compaction_state (id, compaction_floor) VALUES (1, 42)")
        assert conn.execute("SELECT compaction_floor FROM sync_compaction_state WHERE id = 1").fetchone() == (42,)

    command.downgrade(cfg, "0014")
    with closing(sqlite3.connect(db_file)) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "sync_compaction_state" not in tables
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []

    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://user:pass@localhost:5432/dailyos")
    capsys.readouterr()
    command.upgrade(cfg, "0014:0015", sql=True)
    assert "CREATE TABLE sync_compaction_state" in capsys.readouterr().out
    command.downgrade(cfg, "0015:0014", sql=True)
    assert "DROP TABLE sync_compaction_state" in capsys.readouterr().out
