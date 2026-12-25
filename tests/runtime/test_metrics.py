"""``seedpod/runtime/metrics.py`` -- ``MetricsCollector`` (DR-0063). Real tmp SQLite and the real ssh-k3s and
kubectl providers over their fake transports (``tests/conformance/``): fault injection is at the transport seam,
no Mock and no patch. A hand-built fake provider stands in where a test needs a call that hangs or counts.

Covers: what is read (an ``active`` instance and cluster, and only those); that a failed, timed-out, garbage or
unreadable read is a "no data" point and changes no state (no row, audit, outbox or timer written, nothing
dispatched); that an instance with nothing to read it with is read by nobody; bounded concurrency; no
transaction open during IO (DR-0008); the hour of history, and that a thing that is gone is dropped; the loop
starts, runs and stops cleanly; and that an interval of 0 starts nothing.
"""

from __future__ import annotations

import asyncio
import copy
from datetime import timedelta

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import text

from seedpod.core.errors import ErrorCode, PermanentError
from seedpod.core.instance_template import InstanceSize, InstanceTemplate
from seedpod.core.metrics import MachineFigures, WorkloadFigures
from seedpod.core.resources import ResourceAmounts
from seedpod.engine.steps.cluster import SshIdentity
from seedpod.providers.contract import ReadInstanceStats, ReadNodeStats, Result
from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from seedpod.providers.ssh_k3s import SshK3sConfig, SshK3sProvider
from seedpod.runtime.metrics import MetricsCollector, machine_columns, workload_columns
from seedpod.services.crypto import CryptoService
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport
from tests.conformance.fake_sshd import STATS_SAMPLE, FakeSshdBackend, FakeSshTransport
from tests.conformance.harness import Fault
from tests.runtime.conftest import make_cluster_row, make_instance_row, make_owner_key

_HOSTS = "10.0.0.5 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI1\n"
_TEMPLATES = {
    "ubuntu": InstanceTemplate(
        provider="fake", image="img", ssh_user="admin", entrypoint="/opt/boot", lease_seconds=3600,
        max_lifetime_seconds=7200, sizes={"small": InstanceSize(vcpu=2, memory_mb=2048, hourly_price=0.5)},
    )
}
_IDENTITIES = {"fake": SshIdentity(user="admin", private_key_path="/tmp/fake-key")}
_INTERVAL = 15.0


@pytest.fixture
def crypto() -> CryptoService:
    return CryptoService(dev_key=Fernet.generate_key(), prod_key=Fernet.generate_key())


class Hangs:
    """A hand-built provider whose command never ends: the read's own timeout is what ends it."""

    name = "hangs"
    supported = frozenset({ReadInstanceStats, ReadNodeStats})

    async def check_ready(self) -> None: ...

    async def execute(self, cmd):
        await asyncio.sleep(3600)
        yield Result(None)


class Counting:
    """Wraps a provider and records how many of its commands run at once, and whether a transaction was open."""

    def __init__(self, inner, uow=None, delay=0.0) -> None:
        self.inner, self.uow, self.delay = inner, uow, delay
        self.name, self.supported = inner.name, inner.supported
        self.running = self.peak = self.calls = 0
        self.tx_open_during_io = False

    async def check_ready(self) -> None: ...

    async def execute(self, cmd):
        self.calls += 1
        self.running += 1
        self.peak = max(self.peak, self.running)
        if self.uow is not None and self.uow._lock.locked():
            self.tx_open_during_io = True
        try:
            if self.delay:
                await asyncio.sleep(self.delay)
            async for event in self.inner.execute(cmd):
                yield event
        finally:
            self.running -= 1


class Fixture:
    def __init__(self, uow, repos, clock, crypto, ssh_backend, kubectl_backend, **kw) -> None:
        self.uow, self.repos, self.clock, self.crypto = uow, repos, clock, crypto
        self.ssh_backend, self.kubectl_backend = ssh_backend, kubectl_backend
        self.ssh = kw.pop("ssh", None) or SshK3sProvider(SshK3sConfig(), FakeSshTransport(ssh_backend, frozenset()))
        self.kubectl = kw.pop("kubectl", None) or KubectlProvider(KubectlConfig(), FakeKubectlTransport(kubectl_backend, frozenset()))
        self.collector = MetricsCollector(
            uow, repos, self.ssh, self.kubectl, crypto, _TEMPLATES, _IDENTITIES, clock, interval=_INTERVAL, **kw
        )

    async def instance(self, instance_id="i1", slug="box", *, status="active", **over):
        over.setdefault("address", "10.0.0.5")
        over.setdefault("known_hosts", _HOSTS)
        async with self.uow() as tx:
            owner = make_owner_key(tx)
            self.repos.instances.insert(tx, make_instance_row(instance_id, slug, owner, status=status, **over))

    async def cluster(self, cluster_id="c1", slug="demo", *, status="active", **over):
        over.setdefault("encrypted_kubeconfig", self.crypto.encrypt(_KUBECONFIG, "DEV"))
        over.setdefault("kubeconfig_key_class", "DEV")
        async with self.uow() as tx:
            self.repos.clusters.insert(tx, make_cluster_row(cluster_id, slug, status=status, **over))

    async def tables(self) -> dict[str, list]:
        """Every row that a state change would have written."""
        out = {}
        for table in ("instances", "clusters", "instance_state_audits", "cluster_state_audits", "workflow_runs", "timers", "effects_outbox"):
            async with self.uow() as tx:
                out[table] = tx.execute(text(f"SELECT * FROM {table}")).all()
        return out

    def now(self) -> float:
        return self.clock.now().timestamp()


_KUBECONFIG = """\
apiVersion: v1
kind: Config
clusters:
- name: fake
  cluster:
    server: https://10.96.0.1:6443
contexts:
- name: fake
  context: {cluster: fake, user: fake}
current-context: fake
users:
- name: fake
  user: {token: fake-token}
"""


@pytest.fixture
def fx(uow, repos, clock, crypto):
    return Fixture(uow, repos, clock, crypto, FakeSshdBackend(), FakeKubectlBackend())


def _figures(fx_, key):
    current, sampled_at = fx_.collector.current(key, fx_.now())
    return current, sampled_at


# ---------------------------------------------------------------------------
# What is read
# ---------------------------------------------------------------------------


async def test_an_active_instance_is_read_and_its_figures_kept(fx):
    await fx.instance()
    await fx.collector.tick()
    current, sampled_at = _figures(fx, ("instance", "i1"))
    assert isinstance(current, MachineFigures) and current.memory_percent == 50.0 and sampled_at == fx.now()
    assert len(fx.ssh_backend.stats_calls) == 1


async def test_an_active_cluster_is_read_with_its_nodes_pods_and_containers(fx):
    await fx.cluster()
    await fx.collector.tick()
    aggregate, _ = _figures(fx, ("cluster", "c1"))
    node, _ = _figures(fx, ("node", "c1", "node-1"))
    pod, _ = _figures(fx, ("pod", "c1", "default", "web-abc123"))
    container, _ = _figures(fx, ("container", "c1", "default", "web-abc123", "web"))
    assert aggregate.cpu_percent == node.cpu_percent == 25.0
    assert isinstance(pod, WorkloadFigures) and pod.cpu_millicores == 250.0 and container.memory_bytes == 100 * 1024**2
    assert fx.collector.node_names("c1") == ["node-1"]
    assert fx.collector.pod_keys("c1") == [("default", "web-abc123")]
    assert fx.collector.container_names("c1", "default", "web-abc123") == ["web"]


@pytest.mark.parametrize("status", ["new", "provisioning", "failed", "destroying", "destroyed", "zombie", "destroy-failed"])
async def test_an_instance_that_is_not_active_is_not_read(fx, status):
    await fx.instance(status=status)
    await fx.cluster(status="provisioning" if status != "destroyed" else "destroyed")
    await fx.collector.tick()
    assert fx.ssh_backend.attempt_count == 0 and fx.kubectl_backend.attempt_count == 0
    assert fx.collector.points(("instance", "i1")) == [] and fx.collector.points(("cluster", "c1")) == []


@pytest.mark.parametrize(
    "over",
    [{"address": None}, {"known_hosts": None}, {"known_hosts": ""}, {"template": "gone"}, {"provider": "other"},
     {"address": "-oProxyCommand=x"}, {"address": "a b"}, {"address": "user@host"}, {"address": "10.0.0.5; id"},
     {"address": "fe80::1%x@evil.example"}, {"address": "fe80::1%eth0"}, {"address": "fe80::1%"}, {"address": "10.0.0.5%x"},
     {"address": "evil.example%x"}],
)
async def test_an_instance_with_nothing_to_read_it_with_is_no_data_and_no_ssh_call(fx, over):
    await fx.instance(**over)
    await fx.collector.tick()
    assert fx.ssh_backend.attempt_count == 0
    assert [p.figures for p in fx.collector.points(("instance", "i1"))] == [None]
    assert _figures(fx, ("instance", "i1"))[0] is None


async def test_the_ssh_identity_is_the_providers_and_the_user_the_templates(fx):
    await fx.instance()
    await fx.collector.tick()
    (argv,) = fx.ssh_backend.stats_calls
    assert argv[argv.index("-i") + 1] == "/tmp/fake-key" and argv[-2] == "admin@10.0.0.5"
    assert "StrictHostKeyChecking=yes" in argv
    assert "ConnectTimeout=5" in argv


async def test_a_cluster_with_no_kubeconfig_is_no_data(fx):
    await fx.cluster(encrypted_kubeconfig=None, kubeconfig_key_class=None)
    await fx.collector.tick()
    assert fx.kubectl_backend.attempt_count == 0
    assert [p.figures for p in fx.collector.points(("cluster", "c1"))] == [None]


async def test_a_kubeconfig_that_cannot_be_decrypted_is_no_data_and_does_not_stop_the_pass(fx):
    await fx.cluster("c1", "one", encrypted_kubeconfig="not-a-token")
    await fx.cluster("c2", "two")
    await fx.instance()
    await fx.collector.tick()
    assert _figures(fx, ("cluster", "c1"))[0] is None
    assert _figures(fx, ("cluster", "c2"))[0] is not None and _figures(fx, ("instance", "i1"))[0] is not None


# ---------------------------------------------------------------------------
# A read that fails is "no data", and nothing else
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("fault", [Fault.UNREACHABLE, Fault.AUTH])
async def test_a_failed_read_is_a_no_data_point_and_changes_no_state(uow, repos, clock, crypto, fault):
    ssh = SshK3sProvider(SshK3sConfig(), FakeSshTransport(FakeSshdBackend(), frozenset({fault})))
    kubectl = KubectlProvider(KubectlConfig(), FakeKubectlTransport(FakeKubectlBackend(), frozenset({fault})))
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), FakeKubectlBackend(), ssh=ssh, kubectl=kubectl)
    await fx.instance()
    await fx.cluster()
    before = await fx.tables()
    await fx.collector.tick()
    assert [p.figures for p in fx.collector.points(("instance", "i1"))] == [None]
    assert [p.figures for p in fx.collector.points(("cluster", "c1"))] == [None]
    assert await fx.tables() == before  # no row, audit, timer or outbox row: nothing was dispatched
    async with uow() as tx:
        assert repos.instances.get(tx, "i1").status == "active" and repos.clusters.get(tx, "c1").status == "active"


async def test_a_read_that_raises_something_unexpected_is_still_only_no_data(fx):
    class Broken:
        name, supported = "broken", frozenset({ReadInstanceStats})

        async def check_ready(self) -> None: ...

        async def execute(self, cmd):
            raise RuntimeError("a bug in a provider")
            yield  # pragma: no cover

    fx.collector._ssh = Broken()
    await fx.instance("i1", "one")
    await fx.instance("i2", "two")
    await fx.cluster()
    await fx.collector.tick()
    assert _figures(fx, ("instance", "i1"))[0] is None and _figures(fx, ("instance", "i2"))[0] is None
    assert _figures(fx, ("cluster", "c1"))[0] is not None  # the pass went on to the cluster


async def test_a_read_that_hangs_is_cut_off_and_is_no_data(uow, repos, clock, crypto):
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), FakeKubectlBackend(), ssh=Hangs(), kubectl=Hangs(), instance_timeout=0.05, cluster_timeout=0.05)
    await fx.instance()
    await fx.cluster()
    await asyncio.wait_for(fx.collector.tick(), 5)
    assert _figures(fx, ("instance", "i1"))[0] is None and _figures(fx, ("cluster", "c1"))[0] is None
    assert [p.figures for p in fx.collector.points(("instance", "i1"))] == [None]


async def test_garbage_from_the_vm_is_no_data_and_the_pass_continues(fx):
    await fx.instance("i1", "one")
    await fx.cluster()
    fx.ssh_backend.stats_stdout = b"not what the script prints"
    fx.kubectl_backend.node_summaries["node-1"] = b"\xff\xfe"
    await fx.collector.tick()
    assert _figures(fx, ("instance", "i1"))[0] is None
    assert _figures(fx, ("cluster", "c1"))[0] is None  # no node answered: no cluster figure
    assert _figures(fx, ("node", "c1", "node-1"))[0] is None
    assert fx.collector.pod_keys("c1") == []


async def test_a_node_list_that_cannot_be_read_blanks_the_cluster_and_the_nodes_it_had(fx):
    await fx.cluster()
    await fx.collector.tick()
    assert _figures(fx, ("node", "c1", "node-1"))[0] is not None
    fx.clock.advance(timedelta(seconds=15))
    fx.kubectl_backend.node_list_raw_override = b"garbage"
    await fx.collector.tick()
    assert _figures(fx, ("cluster", "c1"))[0] is None and _figures(fx, ("node", "c1", "node-1"))[0] is None
    # and it is a gap in the history, not an absence of it:
    assert [p.figures is not None for p in fx.collector.points(("cluster", "c1"))] == [True, False]


async def test_a_node_that_goes_silent_is_no_data_while_the_rest_still_answer(uow, repos, clock, crypto):
    two = [
        {"metadata": {"name": n, "creationTimestamp": "2026-01-01T00:00:00Z", "labels": {}},
         "status": {"conditions": [], "nodeInfo": {"kubeletVersion": "v1"}, "capacity": {"cpu": "4", "memory": "8Gi"}}}
        for n in ("node-1", "node-2")
    ]
    backend = FakeKubectlBackend(nodes=two)
    backend.node_summaries["node-2"] = backend.node_summaries["node-1"]
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), backend)
    await fx.cluster()
    await fx.collector.tick()
    assert fx.collector.node_names("c1") == ["node-1", "node-2"]
    clock.advance(timedelta(seconds=15))
    del backend.node_summaries["node-2"]
    await fx.collector.tick()
    assert _figures(fx, ("node", "c1", "node-1"))[0] is not None
    assert _figures(fx, ("node", "c1", "node-2"))[0] is None
    assert _figures(fx, ("cluster", "c1"))[0] is not None  # the cluster is read from the node that answers


async def test_what_the_nodes_can_give_outlives_a_failed_pass_and_follows_the_node_list(fx):
    await fx.cluster()
    assert fx.collector.allocatable("c1") is None
    await fx.collector.tick()
    one = ResourceAmounts(3800, 7 * 1024**3)
    assert fx.collector.allocatable("c1") == one

    fx.clock.advance(timedelta(seconds=15))
    fx.kubectl_backend.node_list_raw_override = b"garbage"
    await fx.collector.tick()
    assert fx.collector.allocatable("c1") == one

    # A node that joins counts at once. One that left does not, though its hour of readings is still held.
    fx.kubectl_backend.node_list_raw_override = None
    second = copy.deepcopy(fx.kubectl_backend.nodes[0])
    second["metadata"]["name"] = "node-2"
    fx.kubectl_backend.nodes.append(second)
    fx.clock.advance(timedelta(seconds=15))
    await fx.collector.tick()
    assert fx.collector.allocatable("c1") == ResourceAmounts(7600, 14 * 1024**3)
    fx.kubectl_backend.nodes.pop()
    fx.clock.advance(timedelta(seconds=15))
    await fx.collector.tick()
    assert fx.collector.allocatable("c1") == one and fx.collector.node_names("c1") == ["node-1", "node-2"]


async def test_an_instance_that_answers_again_after_a_failure_has_figures_again(fx):
    await fx.instance()
    fx.ssh_backend.stats_stdout = b"nope"
    await fx.collector.tick()
    assert _figures(fx, ("instance", "i1"))[0] is None
    fx.ssh_backend.stats_stdout = STATS_SAMPLE.encode()
    fx.clock.advance(timedelta(seconds=15))
    await fx.collector.tick()
    assert _figures(fx, ("instance", "i1"))[0] is not None
    assert [p.figures is not None for p in fx.collector.points(("instance", "i1"))] == [False, True]


async def test_a_series_that_has_stopped_getting_points_is_not_a_current_reading(fx):
    await fx.instance()
    await fx.collector.tick()
    assert _figures(fx, ("instance", "i1"))[0] is not None
    later = fx.now() + 2 * _INTERVAL + 40.0 + 1
    current, sampled_at = fx.collector.current(("instance", "i1"), later)
    assert current is None and sampled_at == fx.now()  # old, so no data; when it was taken is still said
    assert fx.collector.current(("instance", "never"), later) == (None, None)


# ---------------------------------------------------------------------------
# DR-0008, concurrency, memory
# ---------------------------------------------------------------------------


async def test_no_transaction_is_open_while_the_io_runs(uow, repos, clock, crypto):
    ssh_backend, kubectl_backend = FakeSshdBackend(), FakeKubectlBackend()
    ssh = Counting(SshK3sProvider(SshK3sConfig(), FakeSshTransport(ssh_backend, frozenset())), uow)
    kubectl = Counting(KubectlProvider(KubectlConfig(), FakeKubectlTransport(kubectl_backend, frozenset())), uow)
    fx = Fixture(uow, repos, clock, crypto, ssh_backend, kubectl_backend, ssh=ssh, kubectl=kubectl)
    await fx.instance()
    await fx.cluster()
    await fx.collector.tick()
    assert ssh.calls == 1 and kubectl.calls == 1
    assert not ssh.tx_open_during_io and not kubectl.tx_open_during_io


async def test_reads_run_a_few_at_a_time_and_not_all_at_once(uow, repos, clock, crypto):
    backend = FakeSshdBackend()
    ssh = Counting(SshK3sProvider(SshK3sConfig(), FakeSshTransport(backend, frozenset())), delay=0.02)
    fx = Fixture(uow, repos, clock, crypto, backend, FakeKubectlBackend(), ssh=ssh, concurrency=2)
    for i in range(6):
        await fx.instance(f"i{i}", f"box-{i}")
    await fx.collector.tick()
    assert ssh.calls == 6 and ssh.peak == 2
    assert all(_figures(fx, ("instance", f"i{i}"))[0] is not None for i in range(6))


async def test_the_hour_is_kept_and_the_rest_is_dropped(fx):
    await fx.instance()
    for _ in range(300):  # 300 passes 15 s apart: 75 minutes
        await fx.collector.tick()
        fx.clock.advance(timedelta(seconds=15))
    points = fx.collector.points(("instance", "i1"))
    assert 240 <= len(points) <= 242
    assert points[-1].t - points[0].t <= 3600
    assert points[0].t >= fx.now() - 15 - 3600 - 15


async def test_the_memory_held_is_capped(uow, repos, clock, crypto):
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), FakeKubectlBackend(), max_series=3)
    for i in range(5):
        await fx.instance(f"i{i}", f"box-{i}")
    await fx.collector.tick()
    assert len(fx.collector._series) == 3


async def test_an_instance_that_leaves_active_is_dropped_at_once(fx):
    await fx.instance()
    await fx.cluster()
    await fx.collector.tick()
    async with fx.uow() as tx:
        tx.execute(text("UPDATE instances SET status = 'destroying'"))
        tx.execute(text("UPDATE clusters SET status = 'destroying'"))
    await fx.collector.tick()
    assert fx.collector._series == {} and fx.collector._failing == {}


async def test_a_pod_that_is_gone_stops_being_current_and_leaves_with_its_last_point(fx):
    await fx.cluster()
    await fx.collector.tick()
    fx.kubectl_backend.node_summaries["node-1"] = fx.kubectl_backend.node_summaries["node-1"].replace(b"web-abc123", b"web-zzz999")
    fx.clock.advance(timedelta(seconds=15))
    await fx.collector.tick()
    assert fx.collector.pod_keys("c1") == [("default", "web-abc123"), ("default", "web-zzz999")]
    fx.clock.advance(timedelta(seconds=3600))
    await fx.collector.tick()
    assert fx.collector.pod_keys("c1") == [("default", "web-zzz999")]
    assert fx.collector.container_names("c1", "default", "web-abc123") == []


# ---------------------------------------------------------------------------
# Series columns
# ---------------------------------------------------------------------------


async def test_the_series_columns_line_up_with_one_value_per_point(fx):
    await fx.instance()
    await fx.cluster()
    await fx.collector.tick()
    fx.ssh_backend.stats_stdout = b"nope"
    fx.clock.advance(timedelta(seconds=15))
    await fx.collector.tick()
    cols = machine_columns(fx.collector.points(("instance", "i1")))
    assert set(cols) == {"t", "cpu_percent", "memory_percent", "swap_percent", "pressure_percent", "load1", "disk_percent"}
    assert len({len(v) for v in cols.values()}) == 1 and len(cols["t"]) == 2
    assert cols["memory_percent"] == [50.0, None] and cols["t"][1] - cols["t"][0] == 15.0
    pod_cols = workload_columns(fx.collector.points(("pod", "c1", "default", "web-abc123")))
    assert pod_cols["cpu_millicores"] == [250.0, 250.0] and pod_cols["memory_bytes"] == [100 * 1024**2] * 2
    assert pod_cols["swap_bytes"] == [None, None]


async def test_no_figure_means_every_column_is_none_never_zero(fx):
    await fx.instance(address=None)
    await fx.collector.tick()
    cols = machine_columns(fx.collector.points(("instance", "i1")))
    assert all(v == [None] for name, v in cols.items() if name != "t")


# ---------------------------------------------------------------------------
# The loop
# ---------------------------------------------------------------------------


async def test_the_loop_starts_reads_and_stops_cleanly(uow, repos, clock, crypto):
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), FakeKubectlBackend())
    fx.collector.interval = 0.02
    await fx.instance()
    assert not fx.collector.running
    await fx.collector.start()
    await fx.collector.start()  # idempotent
    assert fx.collector.running
    for _ in range(100):
        if fx.collector.points(("instance", "i1")):
            break
        await asyncio.sleep(0.02)
    assert fx.collector.points(("instance", "i1"))
    await fx.collector.stop()
    await fx.collector.stop()  # idempotent
    assert not fx.collector.running


async def test_stop_cancels_a_pass_in_progress(uow, repos, clock, crypto):
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), FakeKubectlBackend(), ssh=Hangs(), instance_timeout=3600)
    await fx.instance()
    await fx.collector.start()
    await asyncio.sleep(0.05)
    await asyncio.wait_for(fx.collector.stop(), 5)
    assert not fx.collector.running


async def test_a_pass_that_fails_as_a_whole_does_not_kill_the_loop(uow, repos, clock, crypto, caplog):
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), FakeKubectlBackend())
    fx.collector.interval = 0.02
    calls = 0
    real_tick = fx.collector.tick

    async def flaky():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("the database went away")
        await real_tick()

    fx.collector.tick = flaky
    await fx.instance()
    await fx.collector.start()
    for _ in range(100):
        if calls >= 3:
            break
        await asyncio.sleep(0.02)
    await fx.collector.stop()
    assert calls >= 3 and "metrics pass failed" in caplog.text


async def test_an_interval_of_zero_starts_nothing(uow, repos, clock, crypto):
    collector = MetricsCollector(uow, repos, Hangs(), Hangs(), crypto, _TEMPLATES, _IDENTITIES, clock, interval=0)
    assert not collector.enabled
    await collector.start()
    assert not collector.running
    await collector.stop()


async def test_a_failure_is_logged_once_and_so_is_the_recovery(fx, caplog):
    await fx.instance()
    fx.ssh_backend.stats_stdout = b"nope"
    with caplog.at_level("INFO", logger="seedpod.runtime.metrics"):
        for _ in range(3):
            await fx.collector.tick()
        assert caplog.text.count("no data") == 1
        fx.ssh_backend.stats_stdout = STATS_SAMPLE.encode()
        await fx.collector.tick()
    assert caplog.text.count("answers again") == 1


async def test_a_provider_error_is_named_by_its_code_and_never_its_text(fx, caplog):
    class Refuses:
        name, supported = "refuses", frozenset({ReadInstanceStats})

        async def check_ready(self) -> None: ...

        async def execute(self, cmd):
            raise PermanentError("secret-looking stderr: token=abc123", code=ErrorCode.AUTH)
            yield  # pragma: no cover

    fx.collector._ssh = Refuses()
    await fx.instance()
    with caplog.at_level("INFO", logger="seedpod.runtime.metrics"):
        await fx.collector.tick()
    assert "PermanentError (auth)" in caplog.text and "abc123" not in caplog.text


# ---------------------------------------------------------------------------
# One cluster cannot take the room of the rest
# ---------------------------------------------------------------------------


def _many_pods(count: int, *, prefix: str = "web", containers: int = 1) -> bytes:
    import json

    return json.dumps({
        "node": {"cpu": {"usageNanoCores": 10**9}, "memory": {"workingSetBytes": 1024}},
        "pods": [
            {
                "podRef": {"name": f"{prefix}-{i}", "namespace": "default"},
                "cpu": {"usageNanoCores": 1_000_000},
                "containers": [{"name": f"c{j}", "cpu": {"usageNanoCores": 1_000_000}} for j in range(containers)],
            }
            for i in range(count)
        ],
    }).encode()


async def test_a_cluster_with_many_pods_does_not_starve_a_slow_instance(uow, repos, clock, crypto):
    """The probe that failed: max_series=1000, 500 one-container pods (1000 series), and an instance whose read
    is slow, so that it records after the cluster."""
    ssh_backend, kubectl_backend = FakeSshdBackend(), FakeKubectlBackend()
    kubectl_backend.node_summaries["node-1"] = _many_pods(500)
    slow = Counting(SshK3sProvider(SshK3sConfig(), FakeSshTransport(ssh_backend, frozenset())), delay=0.1)
    fx = Fixture(uow, repos, clock, crypto, ssh_backend, kubectl_backend, ssh=slow, max_series=1000)
    await fx.cluster()
    await fx.instance()
    await fx.instance("i2", "box-2")
    await fx.collector.tick()
    assert _figures(fx, ("instance", "i1"))[0] is not None and _figures(fx, ("instance", "i2"))[0] is not None
    assert _figures(fx, ("cluster", "c1"))[0] is not None and _figures(fx, ("node", "c1", "node-1"))[0] is not None
    workload = [k for k in fx.collector._series if k[0] in ("pod", "container")]
    assert 0 < len(workload) <= 250  # a quarter of max_series for one cluster
    assert len(fx.collector._series) <= 1000
    assert fx.collector._workload_total == len(workload) and fx.collector._workload_count == {"c1": len(workload)}
    # a container is kept only with its pod
    for key in workload:
        if key[0] == "container":
            assert ("pod", *key[1:4]) in fx.collector._series


async def test_the_workload_share_is_half_in_all_even_across_clusters(uow, repos, clock, crypto):
    kubectl_backend = FakeKubectlBackend()
    kubectl_backend.node_summaries["node-1"] = _many_pods(500)
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), kubectl_backend, max_series=400)
    for i in range(4):
        await fx.cluster(f"c{i}", f"demo-{i}")
    await fx.instance()
    await fx.collector.tick()
    workload = [k for k in fx.collector._series if k[0] in ("pod", "container")]
    assert len(workload) <= 200 and fx.collector._workload_total == len(workload)
    assert all(_figures(fx, ("cluster", f"c{i}"))[0] is not None for i in range(4))
    assert all(_figures(fx, ("node", f"c{i}", "node-1"))[0] is not None for i in range(4))
    assert _figures(fx, ("instance", "i1"))[0] is not None


async def test_pods_that_are_gone_are_dropped_first_when_a_cluster_is_full(uow, repos, clock, crypto):
    """Jobs make new pod names all day. Series of pods that are gone make room for the ones that are there."""
    kubectl_backend = FakeKubectlBackend()
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), kubectl_backend, max_series=80)  # 20 for one cluster
    await fx.cluster()
    for generation in range(6):
        kubectl_backend.node_summaries["node-1"] = _many_pods(8, prefix=f"job{generation}")
        await fx.collector.tick()
        fx.clock.advance(timedelta(seconds=15))
        workload = [k for k in fx.collector._series if k[0] in ("pod", "container")]
        assert len(workload) <= 20 and fx.collector._workload_total == len(workload)
        # this generation's pods are all there: they were not dropped for older ones
        assert {(k[2], k[3]) for k in workload if k[0] == "pod"} >= {("default", f"job{generation}-{i}") for i in range(8)}
        assert _figures(fx, ("cluster", "c1"))[0] is not None
    assert _figures(fx, ("pod", "c1", "default", "job5-0"))[0] is not None


async def test_a_current_pod_is_never_dropped_for_another(uow, repos, clock, crypto):
    kubectl_backend = FakeKubectlBackend()
    kubectl_backend.node_summaries["node-1"] = _many_pods(30, containers=0)
    fx = Fixture(uow, repos, clock, crypto, FakeSshdBackend(), kubectl_backend, max_series=40, max_workload_series_per_cluster=10)
    await fx.cluster()
    await fx.collector.tick()
    first = set(fx.collector.pod_keys("c1"))
    assert len(first) == 10
    fx.clock.advance(timedelta(seconds=15))
    await fx.collector.tick()
    assert set(fx.collector.pod_keys("c1")) == first  # the same ten: none was dropped for a name that is also current


async def test_the_counts_stay_true_when_series_expire_and_clusters_leave(fx):
    await fx.cluster()
    await fx.collector.tick()
    assert fx.collector._workload_total == 2 and fx.collector._workload_count == {"c1": 2}
    async with fx.uow() as tx:
        tx.execute(text("UPDATE clusters SET status = 'destroying'"))
    await fx.collector.tick()
    assert fx.collector._workload_total == 0 and fx.collector._workload_count == {}
