"""C-28 (DR-0074): ``KubeFollowPodLogs``, faults at the transport seam."""

from __future__ import annotations

import asyncio

import pytest

from seedpod.core.errors import ErrorCode, InfrastructureUnreachableError, PermanentError
from seedpod.providers.contract import (
    LOG_FOLLOW_LINE,
    LOG_FOLLOW_STARTED,
    LOG_LINE_CUT,
    MAX_LOG_LINE_BYTES,
    KubeFollowPodLogs,
    KubeGetPodDetails,
    KubeGetPodLogs,
    LogFollowEnded,
    Progress,
    Result,
)
from tests.conformance._support import drain
from tests.conformance.harness import Fault
from tests.conformance.kubectl_harness import FAKE_KUBECONFIG, NAMESPACE, SEEDED_POD, KubectlHarness

pytestmark = pytest.mark.asyncio


def _command(**changes) -> KubeFollowPodLogs:
    return KubeFollowPodLogs(**{"kubeconfig": FAKE_KUBECONFIG, "pod_name": SEEDED_POD, "namespace": NAMESPACE, **changes})


def _lines(events) -> list[str]:
    return [event.data["line"] for event in events if isinstance(event, Progress) and event.phase == LOG_FOLLOW_LINE]


async def test_started_then_each_line_then_the_reason_and_the_command_line():
    harness = KubectlHarness()
    harness.backend.log_lines = [b"2026-12-22T09:00:00.1Z one\n", b"2026-12-22T09:00:00.2Z two\r\n"]

    events = await drain(harness.provider(), _command(container="web", tail_lines=7))

    assert events[0] == Progress(phase=LOG_FOLLOW_STARTED)
    assert _lines(events) == ["2026-12-22T09:00:00.1Z one", "2026-12-22T09:00:00.2Z two"]
    assert events[-1] == Result(LogFollowEnded(reason="stream_closed"))  # the pod's container runs
    check, follow, why = harness.backend.call_log
    target = f"pod/{SEEDED_POD}"
    assert check == ("kubectl", "logs", target, "-n", NAMESPACE, "-c", "web", "--tail=0")
    assert follow == ("kubectl", "logs", target, "-n", NAMESPACE, "-c", "web", "-f", "--timestamps", "--tail=7")
    assert why == ("kubectl", "get", target, "-n", NAMESPACE, "-o", "json")


async def test_a_line_over_the_limit_is_cut_and_marked():
    harness = KubectlHarness()
    harness.backend.log_lines = [b"x" * (MAX_LOG_LINE_BYTES * 3) + b"\n", b"y" * MAX_LOG_LINE_BYTES + b"\n"]

    long, exact = _lines(await drain(harness.provider(), _command()))

    assert long == "x" * MAX_LOG_LINE_BYTES + LOG_LINE_CUT
    assert exact == "y" * MAX_LOG_LINE_BYTES
    assert harness.backend.log_line_limits == [MAX_LOG_LINE_BYTES]  # the transport is told to hold no more


async def test_the_time_limit_ends_a_quiet_follow_and_the_child():
    harness = KubectlHarness()
    harness.backend.log_hold = True

    events = await drain(harness.provider(), _command(timeout_s=0.05))

    assert events[-1] == Result(LogFollowEnded(reason="timeout"))
    assert harness.backend.log_open == 0


@pytest.mark.parametrize(
    ("fault", "error", "code"),
    [
        (Fault.UNREACHABLE, InfrastructureUnreachableError, ErrorCode.ENDPOINT_UNREACHABLE),
        (Fault.AUTH, PermanentError, ErrorCode.AUTH),
    ],
)
async def test_a_follow_that_cannot_start_raises_before_started(fault, error, code):
    harness = KubectlHarness()
    events = []

    with pytest.raises(error) as raised:
        async for event in harness.provider(fault).execute(_command()):
            events.append(event)

    assert events == [] and raised.value.code == code
    assert harness.backend.attempt_count == 1


async def test_a_pod_that_is_not_there_raises_as_the_logs_read_does():
    harness = KubectlHarness()
    with pytest.raises(PermanentError) as raised:
        await drain(harness.provider(), _command(pod_name="gone"))
    assert raised.value.code == ErrorCode.SCRIPT_FAILED


@pytest.mark.parametrize("written", [[], [b"2026-12-22T09:00:00.1Z one\n"]])
async def test_a_lost_connection_is_never_the_end_of_the_log(written):
    harness = KubectlHarness()
    harness.backend.log_lines = written
    harness.backend.log_exit = 1
    harness.backend.log_stderr = b"error: unexpected EOF" if written else b"Unable to connect: connection refused"
    events = []

    with pytest.raises(InfrastructureUnreachableError):
        async for event in harness.provider().execute(_command()):
            events.append(event)

    assert not any(isinstance(event, Result) for event in events)
    assert len(_lines(events)) == len(written)


async def test_cancelling_ends_the_child_and_removes_the_kubeconfig(tmp_path):
    harness = KubectlHarness()
    harness.backend.log_hold = True
    provider = harness.provider()
    provider._tempfiles.root = tmp_path / "kubeconfigs"  # its own, so that no other test's file is seen
    task = asyncio.ensure_future(drain(provider, _command()))
    while not harness.backend.log_open:
        await asyncio.sleep(0.01)

    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert harness.backend.log_open == 0
    assert list(provider._tempfiles.root.iterdir()) == []


_EXIT_0 = {"terminated": {"reason": "Completed", "exitCode": 0}}
_EXIT_1 = {"terminated": {"reason": "Error", "exitCode": 1}}
_RUNNING = {"running": {}}
_BACKOFF = {"waiting": {"reason": "CrashLoopBackOff"}}


def _pod(state, *, policy="Always", phase="Running", kind="containers", deleting=False, sidecar=False) -> dict:
    spec = {"containers": [{"name": "web"}], "restartPolicy": policy}
    status = {"phase": phase, "containerStatuses": [{"name": "web", "state": _RUNNING}]}
    entry = {"name": "it", **({"restartPolicy": "Always"} if sidecar else {})}
    spec[kind] = [entry] if kind != "containers" else spec["containers"]
    name = "web" if kind == "containers" else "it"
    status[f"{kind[:-1]}Statuses"] = [{"name": name, "state": state}]
    return {"metadata": {"deletionTimestamp": "2026-12-22T09:00:00Z"} if deleting else {}, "spec": spec, "status": status}


@pytest.mark.parametrize(
    ("pod", "container", "reason"),
    [
        (_pod(_RUNNING), None, "stream_closed"),
        (_pod(_BACKOFF), None, "stream_closed"),
        (_pod(_EXIT_1), None, "stream_closed"),  # it restarts
        (_pod(_EXIT_0), None, "stream_closed"),
        (_pod(_EXIT_1, policy="Never"), None, "container_ended"),
        (_pod(_EXIT_0, policy="OnFailure"), None, "container_ended"),
        (_pod(_EXIT_1, policy="OnFailure"), None, "stream_closed"),
        (_pod(_EXIT_1, phase="Failed"), None, "container_ended"),
        (_pod(_EXIT_1, deleting=True), None, "container_ended"),
        (_pod(_RUNNING, deleting=True), None, "stream_closed"),
        (_pod(_EXIT_0, kind="initContainers"), "it", "container_ended"),
        (_pod(_EXIT_1, kind="initContainers"), "it", "stream_closed"),
        (_pod(_EXIT_1, kind="initContainers", policy="Never"), "it", "container_ended"),
        (_pod(_EXIT_0, kind="initContainers", sidecar=True), "it", "stream_closed"),
        (_pod(_EXIT_1, kind="ephemeralContainers"), "it", "container_ended"),
        (_pod(_EXIT_0, policy="Never"), "nope", "stream_closed"),
        ({"spec": {}}, None, "stream_closed"),
    ],
)
async def test_only_a_container_that_will_not_start_again_has_ended(pod, container, reason):
    harness = KubectlHarness()
    harness.backend.pods[(NAMESPACE, SEEDED_POD)] = pod

    events = await drain(harness.provider(), _command(container=container))

    assert events[-1] == Result(LogFollowEnded(reason=reason))


@pytest.mark.parametrize(
    ("stderr", "reason"),
    [
        (f'Error from server (NotFound): pods "{SEEDED_POD}" not found'.encode(), "pod_gone"),
        (b"Unable to connect to the server: connection refused", "stream_closed"),
    ],
)
async def test_a_pod_that_is_gone_is_said_and_a_read_that_fails_ends_nothing(stderr, reason):
    harness = KubectlHarness()
    harness.backend.pod_read_stderr = stderr

    events = await drain(harness.provider(), _command())

    assert events[-1] == Result(LogFollowEnded(reason=reason))
    assert harness.backend.attempt_count == 3  # one read, no loop


@pytest.mark.parametrize("name", ["-lapp=web", "--all-containers", "a b", "../x", "Web", ""])
async def test_a_name_that_is_no_pod_name_never_reaches_kubectl(name):
    harness = KubectlHarness()
    for command in (
        _command(pod_name=name),
        KubeGetPodLogs(kubeconfig=FAKE_KUBECONFIG, pod_name=name, namespace=NAMESPACE),
        KubeGetPodDetails(kubeconfig=FAKE_KUBECONFIG, pod_name=name, namespace=NAMESPACE),
    ):
        with pytest.raises(PermanentError) as raised:
            await drain(harness.provider(), command)
        assert raised.value.code == ErrorCode.INVALID_INPUT
    assert harness.backend.attempt_count == 0
