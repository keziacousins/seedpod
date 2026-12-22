"""``.claude/skills/run-seedpod/driver.sh`` keeps everything in its own state directory, and stops only its own server.

``uv`` and ``npm`` are stubs, and a server is a ``sleep`` with the server's command line: what is under test is which
process the script picks and what environment it writes.
"""

from __future__ import annotations

import contextlib
import os
import signal
import subprocess
from pathlib import Path

import pytest

DRIVER = Path(__file__).resolve().parents[2] / ".claude/skills/run-seedpod/driver.sh"

UV = """#!/bin/sh
case "$*" in
  *generate-keys*) echo SEEDPOD_SECRET_KEY_DEV=k ;;
  *) exit 1 ;;
esac
"""


@pytest.fixture
def start():
    """Starts a process that looks like ``command``. Not a child of the test, so that it leaves no zombie."""
    pids = []

    def _start(command: str) -> int:
        shell = f'exec -a "{command}" sleep 60 </dev/null >/dev/null 2>&1 & echo $!'
        pids.append(int(subprocess.run(["bash", "-c", shell], capture_output=True, text=True, check=True).stdout))
        return pids[-1]

    yield _start
    for pid in pids:
        with contextlib.suppress(ProcessLookupError):
            os.kill(pid, signal.SIGKILL)


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def drive(state: Path, command: str, **env: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["bash", str(DRIVER), command], env={**os.environ, "SEEDPOD_SMOKE_DIR": str(state), **env},
        capture_output=True, text=True, timeout=30,
    )


def test_down_stops_its_own_server_and_no_other(tmp_path, start):
    mine, launcher, other = start("/x/.venv/bin/python3 start.py"), start("uv run python start.py"), start("python start.py")
    (tmp_path / "seedpod.pid").write_text(f"{mine}\n")
    (tmp_path / "launcher.pid").write_text(f"{launcher}\n")

    result = drive(tmp_path, "down")

    assert result.returncode == 0, result.stderr
    assert not alive(mine)
    assert not alive(launcher)
    assert alive(other)


def test_down_leaves_a_process_that_only_has_the_old_number(tmp_path, start):
    stranger = start("something else")
    (tmp_path / "seedpod.pid").write_text(f"{stranger}\n")

    result = drive(tmp_path, "down")

    assert result.returncode == 0, result.stderr
    assert alive(stranger)


def test_snapshots_go_to_the_state_directory(tmp_path):
    stubs, state = tmp_path / "bin", tmp_path / "state"
    stubs.mkdir()
    for name, text in {"uv": UV, "npm": "#!/bin/sh\n"}.items():
        (stubs / name).write_text(text)
        (stubs / name).chmod(0o755)

    drive(state, "up", PATH=f"{stubs}:{os.environ['PATH']}")  # ends at the migration, which the stub refuses

    assert f'export SEEDPOD_SNAPSHOT_STORAGE_PATH="{state}/snapshots"' in (state / "env.sh").read_text()
