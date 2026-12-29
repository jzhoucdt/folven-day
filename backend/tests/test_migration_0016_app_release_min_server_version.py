import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config


def test_app_release_min_server_version_migration_upgrade_and_downgrade(tmp_path, monkeypatch, capsys):
    db_file = tmp_path / "migration-0016.sqlite3"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_file.as_posix()}")
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    command.upgrade(cfg, "0015")

    release_id = uuid4().hex
    with closing(sqlite3.connect(db_file)) as conn, conn:
        conn.execute(
            """
            INSERT INTO app_releases (id, platform, version_name, version_code, changelog, download_url, sha256, signature)
            VALUES (?, 'windows', '1.0.3', 103, 'Legacy release', 'https://dl.folven.cn/folven-day/app.exe', ?, 'sig')
            """,
            (release_id, "a" * 64),
        )

    command.upgrade(cfg, "0016")
    with closing(sqlite3.connect(db_file)) as conn, conn:
        assert conn.execute("SELECT version_name, min_server_version FROM app_releases").fetchall() == [
            ("1.0.3", None)
        ]
        conn.execute("UPDATE app_releases SET min_server_version = '1.0.0' WHERE id = ?", (release_id,))
        assert conn.execute("SELECT min_server_version FROM app_releases").fetchone() == ("1.0.0",)

    command.downgrade(cfg, "0015")
    with closing(sqlite3.connect(db_file)) as conn:
        assert "min_server_version" not in {row[1] for row in conn.execute("PRAGMA table_info(app_releases)")}
        assert conn.execute("SELECT version_name FROM app_releases WHERE id = ?", (release_id,)).fetchone() == (
            "1.0.3",
        )
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []

    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://user:pass@localhost:5432/dailyos")
    capsys.readouterr()
    command.upgrade(cfg, "0015:0016", sql=True)
    assert "ALTER TABLE app_releases ADD COLUMN min_server_version TEXT" in capsys.readouterr().out
    command.downgrade(cfg, "0016:0015", sql=True)
    assert "ALTER TABLE app_releases DROP COLUMN min_server_version" in capsys.readouterr().out
