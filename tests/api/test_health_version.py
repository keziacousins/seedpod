"""DR-0060 decision 1: the health endpoint reports the package version, not a copy of it."""

from __future__ import annotations

import tomllib
from pathlib import Path

PYPROJECT = Path(__file__).resolve().parents[2] / "pyproject.toml"


async def test_health_reports_the_pyproject_version(client):
    expected = tomllib.loads(PYPROJECT.read_text())["project"]["version"]
    assert (await client.get("/api/health")).json()["version"] == expected
