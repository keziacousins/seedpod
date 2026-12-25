"""tests/conformance/test_c27_read_stats.py -- C-27 (DR-0063): ``ReadInstanceStats`` (ssh-k3s) and
``ReadNodeStats`` (kubectl). Success, unreachable, timeout, garbage and oversize, with fault injection at the
transport seam. No Mock, no patch.

An answer that is bad is "no data", never an error and never an absence: ``Result(None)`` for an instance, and
``NodeStats(summary=None)`` for a node. A failure of the connection or of the node list is classified as ever;
``InfrastructureUnreachableError`` stays that, and the ssh plane keeps raising ``Transient`` and not
``Unreachable``, as for every ssh-k3s command.
"""

from __future__ import annotations

import json

import pytest

from seedpod.core.errors import (
    ErrorCode,
    InfrastructureUnreachableError,
    PermanentError,
    TransientError,
)
from seedpod.core.metrics import (
    INSTANCE_STATS_SCRIPT,
    MAX_INSTANCE_OUTPUT_BYTES,
    MAX_NODE_LIST_BYTES,
    MAX_NODES,
    MAX_SUMMARY_BYTES,
    MachineFigures,
    NodeStats,
)
from seedpod.core.resources import ResourceAmounts
from seedpod.providers.contract import (
    KubeGetClusterInfo,
    ProbeK3s,
    ReadInstanceStats,
    ReadNodeStats,
    Result,
    SSHTarget,
    SubprocessResult,
)
from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from seedpod.providers.ssh_k3s import SshK3sConfig, SshK3sProvider
from tests.conformance._support import drain
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport
from tests.conformance.fake_sshd import STATS_SAMPLE, FakeSshdBackend, FakeSshTransport
from tests.conformance.harness import Fault
from tests.conformance.kubectl_harness import FAKE_KUBECONFIG, KubectlHarness
from tests.conformance.ssh_k3s_harness import SshK3sHarness

_HOSTS = "10.42.0.7 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI1\n"
_SSH = SSHTarget(host="10.42.0.7", user="admin", private_key_path="/tmp/fake-key", connection_timeout_s=5, command_timeout_s=10)


async def _value(provider, cmd):
    (result,) = [e for e in await drain(provider, cmd) if isinstance(e, Result)]
    return result.value


class _Scripted:
    """A transport that answers every call with a fixed result: a timeout, a body over the cap."""

    def __init__(self, result: SubprocessResult) -> None:
        self.result, self.calls = result, []

    async def run(self, argv, **kw):
        self.calls.append(tuple(argv))
        return self.result


def _ssh(backend=None, *faults, transport=None) -> SshK3sProvider:
    return SshK3sProvider(SshK3sConfig(), transport or FakeSshTransport(backend or FakeSshdBackend(), frozenset(faults)))


def _kubectl(backend=None, *faults, transport=None) -> KubectlProvider:
    return KubectlProvider(KubectlConfig(), transport or FakeKubectlTransport(backend or FakeKubectlBackend(), frozenset(faults)))


def _read() -> ReadInstanceStats:
    return ReadInstanceStats(ssh=_SSH, known_hosts=_HOSTS)


# ---------------------------------------------------------------------------
# ReadInstanceStats
# ---------------------------------------------------------------------------


async def test_instance_stats_success():
    figures = await _value(_ssh(), _read())
    assert isinstance(figures, MachineFigures)
    assert figures.memory_percent == 50.0 and figures.pressure_percent == 1.5 and figures.cpu_percent is not None


async def test_instance_stats_runs_the_one_fixed_command_over_strict_hardened_ssh():
    backend = FakeSshdBackend()
    await _value(_ssh(backend), _read())
    (argv,) = backend.stats_calls
    assert argv[-1] == INSTANCE_STATS_SCRIPT  # the whole command is the constant: nothing from the command goes into it
    assert argv[-2] == "admin@10.42.0.7"
    options = dict(zip(argv[1:], argv[2:], strict=False))
    joined = " ".join(argv)
    assert "StrictHostKeyChecking=yes" in joined and "StrictHostKeyChecking=no" not in joined
    assert "UserKnownHostsFile=/dev/null" not in joined and "GlobalKnownHostsFile=/dev/null" in joined  # the pinned file, not none
    for option in ("BatchMode=yes", "IdentityAgent=none", "IdentitiesOnly=yes", "ForwardAgent=no", "ForwardX11=no", "ClearAllForwardings=yes"):
        assert option in argv, option
    assert argv[argv.index("-F") + 1] == "/dev/null"  # no ssh config of seedpod's own host applies to this read
    assert "-T" in argv and "-A" not in argv and "-L" not in argv and "-R" not in argv and "-D" not in argv
    assert options["-i"] == "/tmp/fake-key" and options["-p"] == "22"
    assert "ConnectTimeout=5" in argv


async def test_the_ssh_transport_gets_the_commands_own_timeout_and_no_stdin():
    seen = {}

    class Spy(FakeSshTransport):
        async def run(self, argv, *, stdin=None, env=None, timeout=None, cluster_id=None, max_output_bytes=None):
            seen.update(stdin=stdin, timeout=timeout)
            return await super().run(
                argv, stdin=stdin, env=env, timeout=timeout, cluster_id=cluster_id, max_output_bytes=max_output_bytes
            )

    await _value(_ssh(transport=Spy(FakeSshdBackend(), frozenset())), _read())
    assert seen == {"stdin": None, "timeout": 10}


async def test_instance_stats_needs_the_pinned_host_keys_and_makes_no_call_without_them():
    backend = FakeSshdBackend()
    with pytest.raises(PermanentError) as excinfo:
        await drain(_ssh(backend), ReadInstanceStats(ssh=_SSH, known_hosts=""))
    assert excinfo.value.code == ErrorCode.INVALID_INPUT and backend.attempt_count == 0


@pytest.mark.parametrize(
    ("fault", "error", "code"),
    [
        (Fault.UNREACHABLE, TransientError, ErrorCode.ENDPOINT_UNREACHABLE),  # ssh-k3s never raises Unreachable
        (Fault.TRANSIENT_ONCE, TransientError, ErrorCode.ENDPOINT_UNREACHABLE),
        (Fault.AUTH, PermanentError, ErrorCode.SCRIPT_FAILED),
    ],
)
async def test_instance_stats_classifies_a_failed_connection_as_ever(fault, error, code):
    with pytest.raises(error) as excinfo:
        await drain(_ssh(None, fault), _read())
    assert excinfo.value.code == code


async def test_instance_stats_that_time_out_are_a_transient_error_not_an_empty_answer():
    transport = _Scripted(SubprocessResult(returncode=1, stdout=b"", stderr=b"", timed_out=True))
    with pytest.raises(TransientError):
        await drain(_ssh(transport=transport), _read())
    assert len(transport.calls) == 1  # one bounded attempt


async def test_a_host_key_that_does_not_match_is_not_retried_or_ignored():
    transport = _Scripted(SubprocessResult(returncode=255, stdout=b"", stderr=b"Host key verification failed."))
    with pytest.raises(PermanentError):
        await drain(_ssh(transport=transport), _read())
    assert len(transport.calls) == 1


@pytest.mark.parametrize(
    "stdout",
    [b"", b"hello\n", b"\xff\xfe\x00", b"#loadavg\n\n#stat1\n\n", b"x" * 100],
    ids=["empty", "text", "not-utf8", "empty-sections", "no-sections"],
)
async def test_garbage_from_the_vm_is_no_data(stdout):
    backend = FakeSshdBackend(stats_stdout=stdout)
    assert await _value(_ssh(backend), _read()) is None


async def test_an_answer_over_the_cap_is_no_data_even_if_it_starts_well():
    backend = FakeSshdBackend(stats_stdout=STATS_SAMPLE.encode() + b"#x\n" + b"a" * MAX_INSTANCE_OUTPUT_BYTES)
    assert await _value(_ssh(backend), _read()) is None


async def test_a_vm_that_lies_with_numbers_out_of_bounds_gets_no_figure_for_them():
    lie = STATS_SAMPLE.replace("MemAvailable:    1024000 kB", "MemAvailable:    999999999999 kB").replace(
        "avg10=1.50", "avg10=900.00"
    )
    figures = await _value(_ssh(FakeSshdBackend(stats_stdout=lie.encode())), _read())
    assert figures.memory_percent is None and figures.pressure_percent is None
    assert figures.cpu_percent is not None and figures.load1 == 0.52  # the rest still reads


async def test_instance_stats_is_stateless_and_changes_nothing():
    backend = FakeSshdBackend()
    provider = _ssh(backend)
    first, second = await _value(provider, _read()), await _value(provider, _read())
    assert first == second and backend.attempt_count == 2
    assert backend.boot is None and backend.install_flags_seen is None and backend.traefik_manifest is None


async def test_instance_stats_is_not_a_kubectl_command_and_node_stats_is_not_an_ssh_one():
    ssh_backend, kubectl_backend = FakeSshdBackend(), FakeKubectlBackend()
    with pytest.raises(PermanentError) as excinfo:
        _kubectl(kubectl_backend).execute(_read())
    assert excinfo.value.code == ErrorCode.UNSUPPORTED
    with pytest.raises(PermanentError) as excinfo:
        _ssh(ssh_backend).execute(ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert excinfo.value.code == ErrorCode.UNSUPPORTED
    assert ssh_backend.attempt_count == kubectl_backend.attempt_count == 0


def test_the_two_commands_are_in_their_planes_supported_sets():
    assert ReadInstanceStats in SshK3sHarness().provider().supported
    assert ReadNodeStats in KubectlHarness().provider().supported
    assert ReadNodeStats not in SshK3sHarness().provider().supported
    assert ReadInstanceStats not in KubectlHarness().provider().supported
    assert ProbeK3s in SshK3sHarness().provider().supported  # the shared strict-ssh path still serves the rest


# ---------------------------------------------------------------------------
# ReadNodeStats
# ---------------------------------------------------------------------------


def _node(name: str, cpu="4", memory="8Gi") -> dict:
    return {
        "metadata": {"name": name, "creationTimestamp": "2026-01-01T00:00:00Z", "labels": {}},
        "status": {"conditions": [{"type": "Ready", "status": "True"}], "nodeInfo": {"kubeletVersion": "v1.29.0"}, "capacity": {"cpu": cpu, "memory": memory}},
    }


def _two_nodes(summary: bytes | None = None) -> FakeKubectlBackend:
    one = FakeKubectlBackend().node_summaries["node-1"]
    return FakeKubectlBackend(nodes=[_node("node-1"), _node("node-2")], node_summaries={"node-1": one, "node-2": summary} if summary is not None else {"node-1": one})


async def test_node_stats_success():
    nodes = await _value(_kubectl(), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    (node,) = nodes
    assert isinstance(node, NodeStats) and node.name == "node-1" and node.cpu_cores == 4.0
    assert node.summary.node.cpu_percent == 25.0 and node.summary.node.memory_percent == 25.0
    (pod,) = node.summary.pods
    assert (pod.namespace, pod.name, pod.figures.cpu_millicores) == ("default", "web-abc123", 250.0)
    assert [c.name for c in pod.containers] == ["web"]
    assert node.allocatable == ResourceAmounts(3800, 7 * 1024**3)  # DR-0076: from the same node list, no call more


async def test_node_stats_reads_the_node_list_and_then_each_nodes_summary_by_the_apiserver_proxy_path():
    backend = _two_nodes()
    nodes = await _value(_kubectl(backend), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert [n.name for n in nodes] == ["node-1", "node-2"]
    calls = [c[1:] for c in backend.call_log]
    assert calls[0][:4] == ("get", "nodes", "-o", "json")
    raw = sorted(c for c in calls if c[1] == "--raw")
    assert [c[2] for c in raw] == ["/api/v1/nodes/node-1/proxy/stats/summary", "/api/v1/nodes/node-2/proxy/stats/summary"]
    assert all(c[0] == "get" and "--request-timeout=10s" in c for c in raw)
    assert len(calls) == 3  # the list, and one call for each node


async def test_one_node_that_does_not_answer_is_no_data_for_that_node_only():
    nodes = await _value(_kubectl(_two_nodes()), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))  # node-2 has no summary: a 503
    by_name = {n.name: n for n in nodes}
    assert by_name["node-1"].summary is not None
    assert by_name["node-2"].summary is None and by_name["node-2"].cpu_cores == 4.0


@pytest.mark.parametrize(
    "body",
    [b"", b"hello", b"null", b"{}", b'{"node": null}', b"\xff\xfe", b'{"node": {"cpu": {"usageNanoCores": NaN}}}'],
)
async def test_a_summary_that_is_garbage_is_no_data_for_that_node(body):
    nodes = await _value(_kubectl(_two_nodes(body)), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert {n.name: n.summary is None for n in nodes} == {"node-1": False, "node-2": True}


async def test_a_summary_over_the_cap_is_no_data_for_that_node():
    big = json.dumps({"node": {"cpu": {"usageNanoCores": 1}}, "pad": "a" * MAX_SUMMARY_BYTES}).encode()
    nodes = await _value(_kubectl(_two_nodes(big)), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert {n.name: n.summary is None for n in nodes} == {"node-1": False, "node-2": True}


@pytest.mark.parametrize(
    ("fault", "error", "code"),
    [
        (Fault.UNREACHABLE, InfrastructureUnreachableError, ErrorCode.ENDPOINT_UNREACHABLE),
        (Fault.TRANSIENT_ONCE, InfrastructureUnreachableError, ErrorCode.ENDPOINT_UNREACHABLE),
        (Fault.AUTH, PermanentError, ErrorCode.AUTH),
    ],
)
async def test_node_stats_classifies_a_failed_cluster_as_ever(fault, error, code):
    with pytest.raises(error) as excinfo:
        await drain(_kubectl(None, fault), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert excinfo.value.code == code


async def test_a_cluster_that_times_out_is_unreachable_and_not_an_empty_list():
    transport = _Scripted(SubprocessResult(returncode=1, stdout=b"", stderr=b"", timed_out=True))
    with pytest.raises(InfrastructureUnreachableError) as excinfo:
        await drain(_kubectl(transport=transport), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert excinfo.value.code == ErrorCode.API_TIMEOUT
    assert len(transport.calls) == 1  # one bounded attempt, and no summary read after the list failed


async def test_a_kubeconfig_that_kubectl_refuses_is_a_permanent_error():
    with pytest.raises(PermanentError) as excinfo:
        await drain(_kubectl(), ReadNodeStats(kubeconfig="not: a kubeconfig"))
    assert excinfo.value.code == ErrorCode.INVALID_INPUT


@pytest.mark.parametrize(
    "listing",
    [b"", b"hello", b"null", b"[]", b"{}", b'{"items": 5}', b"\xff\xfe", b'{"items": NaN}', b"[" * 50000],
)
async def test_a_node_list_that_is_garbage_is_unreachable_never_no_nodes(listing):
    backend = FakeKubectlBackend(node_list_raw_override=listing)
    with pytest.raises(InfrastructureUnreachableError) as excinfo:
        await drain(_kubectl(backend), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert excinfo.value.code == ErrorCode.MALFORMED_RESPONSE
    assert not any(c[1:2] == ("get",) and c[2:3] == ("--raw",) for c in backend.call_log)  # no summary was read


async def test_a_node_list_over_the_cap_is_unreachable():
    padded = json.dumps({"items": [], "pad": "a" * MAX_NODE_LIST_BYTES}).encode()
    with pytest.raises(InfrastructureUnreachableError) as excinfo:
        await drain(_kubectl(FakeKubectlBackend(node_list_raw_override=padded)), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert excinfo.value.code == ErrorCode.MALFORMED_RESPONSE


async def test_more_nodes_than_the_cap_is_unreachable_and_not_a_shorter_list():
    backend = FakeKubectlBackend(nodes=[_node(f"n{i}") for i in range(MAX_NODES + 1)])
    with pytest.raises(InfrastructureUnreachableError):
        await drain(_kubectl(backend), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))


async def test_a_cluster_with_no_nodes_is_an_empty_answer():
    assert await _value(_kubectl(FakeKubectlBackend(nodes=[])), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG)) == ()


@pytest.mark.parametrize("name", ["../../secrets", "node-1/../../x", "a b", "node?x=1", "NODE", "a/b", "", "-x"])
async def test_a_node_name_that_cannot_go_in_a_path_is_never_put_in_one(name):
    backend = FakeKubectlBackend(nodes=[_node(name), _node("node-1")])
    nodes = await _value(_kubectl(backend), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert [n.name for n in nodes] == ["node-1"]
    paths = [c[3] for c in backend.call_log if c[1:3] == ("get", "--raw")]
    assert paths == ["/api/v1/nodes/node-1/proxy/stats/summary"]


async def test_node_stats_is_stateless_and_writes_nothing():
    backend = FakeKubectlBackend()
    provider = _kubectl(backend)
    first = await _value(provider, ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert first == await _value(provider, ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert backend.applied_manifests == {} and {c[1] for c in backend.call_log} == {"get"}


async def test_the_other_kubectl_commands_still_work_beside_it():
    assert await _value(_kubectl(), KubeGetClusterInfo(kubeconfig=FAKE_KUBECONFIG))


# ---------------------------------------------------------------------------
# The limit on what a child may write (the runner's ``max_output_bytes``)
# ---------------------------------------------------------------------------


class _Recording:
    """Wraps a fake transport and keeps the ``max_output_bytes`` each call was given."""

    def __init__(self, inner) -> None:
        self.inner, self.limits = inner, []

    async def run(self, argv, **kw):
        self.limits.append((argv[0], tuple(argv[1:3]) if argv[0] == "kubectl" else (), kw.get("max_output_bytes")))
        return await self.inner.run(argv, **kw)


async def test_the_instance_read_asks_the_transport_to_stop_a_child_that_writes_more_than_the_cap():
    transport = _Recording(FakeSshTransport(FakeSshdBackend(), frozenset()))
    await _value(_ssh(transport=transport), _read())
    assert transport.limits == [("ssh", (), MAX_INSTANCE_OUTPUT_BYTES)]


async def test_a_transport_that_stopped_the_child_is_no_data_not_an_error_whatever_the_exit_code():
    for code in (0, 1, 255, -9, -15):
        transport = _Scripted(
            SubprocessResult(returncode=code, stdout=STATS_SAMPLE.encode(), stderr=b"", output_limit_exceeded=True)
        )
        assert await _value(_ssh(transport=transport), _read()) is None
    assert await _value(_ssh(FakeSshdBackend(stats_stdout=b"x" * (50 * MAX_INSTANCE_OUTPUT_BYTES))), _read()) is None


async def test_a_flood_on_stderr_is_no_data_too():
    class Noisy(FakeSshTransport):
        async def run(self, argv, **kw):
            if "/proc/loadavg" in argv[-1]:
                from tests.conformance.harness import apply_output_limit

                return apply_output_limit(
                    SubprocessResult(returncode=0, stdout=STATS_SAMPLE.encode(), stderr=b"e" * 100_000), kw.get("max_output_bytes")
                )
            return await super().run(argv, **kw)

    assert await _value(_ssh(transport=Noisy(FakeSshdBackend(), frozenset())), _read()) is None


async def test_node_stats_asks_for_the_list_and_each_summary_with_their_caps():
    transport = _Recording(FakeKubectlTransport(FakeKubectlBackend(), frozenset()))
    await _value(_kubectl(transport=transport), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert transport.limits == [
        ("kubectl", ("get", "nodes"), MAX_NODE_LIST_BYTES),
        ("kubectl", ("get", "--raw"), MAX_SUMMARY_BYTES),
    ]


async def test_a_node_list_the_transport_cut_off_is_unreachable_never_no_nodes():
    big = b'{"items": []' + b" " * (2 * MAX_NODE_LIST_BYTES) + b"}"  # valid JSON, but over the cap
    for transport in (
        _Scripted(SubprocessResult(returncode=-15, stdout=b'{"items": []}', stderr=b"", output_limit_exceeded=True)),
        FakeKubectlTransport(FakeKubectlBackend(node_list_raw_override=big), frozenset()),
    ):
        with pytest.raises(InfrastructureUnreachableError) as excinfo:
            await drain(_kubectl(transport=transport), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
        assert excinfo.value.code == ErrorCode.MALFORMED_RESPONSE


async def test_a_summary_the_transport_cut_off_is_no_data_for_that_node_only():
    valid_but_big = FakeKubectlBackend().node_summaries["node-1"] + b" " * (2 * MAX_SUMMARY_BYTES)
    nodes = await _value(_kubectl(_two_nodes(valid_but_big)), ReadNodeStats(kubeconfig=FAKE_KUBECONFIG))
    assert {n.name: n.summary is None for n in nodes} == {"node-1": False, "node-2": True}


async def test_only_the_two_new_reads_ask_for_a_limit():
    """Every other command reaches the transport exactly as before: no new argument."""
    seen = []

    class Strict(FakeSshTransport):
        async def run(self, argv, *, stdin=None, env=None, timeout=None, cluster_id=None):  # no max_output_bytes
            seen.append(argv[0])
            return await super().run(argv, stdin=stdin, env=env, timeout=timeout, cluster_id=cluster_id)

    provider = _ssh(transport=Strict(FakeSshdBackend(), frozenset()))
    await drain(provider, ProbeK3s(ssh=_SSH, known_hosts=_HOSTS))
    assert seen == ["ssh", "ssh"]


async def test_the_other_ssh_commands_do_not_get_the_instance_reads_options():
    """`-F /dev/null` and the batch-mode options belong to the new read only: the rest are as they were."""
    backend = FakeSshdBackend()
    await drain(_ssh(backend), ProbeK3s(ssh=_SSH, known_hosts=_HOSTS))
    for argv in backend.call_log:
        assert "-F" not in argv and "BatchMode=yes" not in argv and "IdentityAgent=none" not in argv
