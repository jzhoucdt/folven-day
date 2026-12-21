"""Verify both folven-day and legacy dailyos console scripts are registered."""

from pathlib import Path
import tomllib

PYPROJECT_PATH = Path(__file__).resolve().parents[1] / "pyproject.toml"


def test_cli_exposes_both_folven_day_and_dailyos_scripts() -> None:
    data = tomllib.loads(PYPROJECT_PATH.read_text(encoding="utf-8"))
    scripts = data["project"]["scripts"]
    assert scripts["dailyos"] == "dailyos_cli.main:main"
    assert scripts["folven-day"] == "dailyos_cli.main:main"
