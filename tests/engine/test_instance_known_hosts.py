"""The host keys that `trust_host` captures reach the instance row, and the metrics collector reads the VM with them
(DR-0063, 2.4.1).

2.4.0 had a collector that reads each active instance over ssh against the keys in `instances.known_hosts`, and
nothing wrote that column: the provision workflows passed the keys to `instance.boot` and dropped them. Every
collector test then gave the collector a row that had keys. These tests go the whole way instead: the SHIPPED
provision workflows, the real engine, dispatcher and steps, a fake cloud and a fake sshd, and then the real collector
over the row that the provision left. No Mock.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import text

from seedpod.core.clock import FrozenClock
from seedpod.core.codec import decode_effect, encode
from seedpod.core.effects import Persist
from seedpod.core.events import InstanceDestroyRequested
from seedpod.core.metrics import MachineFigures
from seedpod.core.records import InstanceRecord
from seedpod.engine.config import ConfigError, parse_workflow
from seedpod.engine.steps.cluster import SshIdentity
from seedpod.engine.steps.infra import InfraAwaitInstance
from seedpod.engine.steps.instance import (
    InstanceBoot,
    InstanceCreate,
    InstanceDestroy,
    InstanceLoadInfra,
    InstanceLoadSpec,
)
from seedpod.engine.steps.k3s import K3sAwaitSsh, K3sTrustHostKeys
from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from seedpod.runtime.dispatcher import Dispatcher
from seedpod.runtime.metrics import MetricsCollector
from seedpod.services.crypto import CryptoService
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport
from tests.conformance.fake_sshd import FakeSshTransport
from tests.core.builders import an_instance
from tests.engine.fakes import PauseGate, build_engine, crash_run
from tests.engine.test_instance_lifecycle import instance, runs, settle
from tests.engine.test_instance_rows_from_2_2_0 import _gate
from tests.engine.test_instance_tart_flow import (
    CONFIG,
    DO_TEMPLATE,
    NOW,
    TEMPLATE,
    _birth,
    _repos,
    _stack,
)
from tests.runtime.conftest import make_instance_row, make_owner_key

pytestmark = pytest.mark.parametrize("provider", ["tart", "digitalocean"])

_TEMPLATES = {"tart": TEMPLATE, "digitalocean": DO_TEMPLATE}
_CAPTURED = "host.example ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI1\nhost.example ssh-rsa AAAAB3NzaC1yc2EAAAA1\n"  # the fake sshd's keyscan


def _workflow_text(provider: str) -> str:
    return (CONFIG / "workflows" / f"provision-instance-{provider}.yml").read_text()


def _as_2_4_0(provider: str) -> str:
    """The workflow file of 2.4.0: the same file, without the host keys in the outcome."""
    new = _workflow_text(provider)
    old = re.sub(r",\n\s+known_hosts: \{from: trust_host\.known_hosts\}", "", new)
    assert old != new and "known_hosts: {from: trust_host.known_hosts}}}" not in old  # the boot step keeps its own
    return old


async def _captured_by_trust_host(stack) -> str:
    async with stack.uow() as tx:
        (output,) = tx.execute(text("SELECT output FROM workflow_steps WHERE verb = 'k3s.trust_host_keys'")).scalars().all()
    return json.loads(output)["known_hosts"]


def _collector(stack, provider: str, sshd, template) -> MetricsCollector:
    """The real collector over the stack's own database, the ssh-k3s provider and fake sshd that the provision used."""
    kubectl = KubectlProvider(KubectlConfig(), FakeKubectlTransport(FakeKubectlBackend(), frozenset()))
    crypto = CryptoService(dev_key=Fernet.generate_key(), prod_key=Fernet.generate_key())
    ssh = stack.h.engine._step_services.providers["ssh-k3s"]  # noqa: SLF001
    return MetricsCollector(
        stack.uow, stack.repos, ssh, kubectl, crypto, {"ubuntu": template}, {provider: SshIdentity(private_key_path="/tmp/key")},
        stack.clock, interval=15.0,
    )


async def test_a_provision_records_the_host_keys_trust_host_captured_and_the_collector_reads_the_vm_with_them(tmp_path, provider):
    """The test 2.4.0 lacked."""
    stack, _, sshd = _stack(tmp_path, provider=provider)
    await _birth(stack, provider)
    assert (await instance(stack)).known_hosts is None  # the birth row has no keys, as the API makes it
    await settle(stack)

    row = await instance(stack)
    captured = await _captured_by_trust_host(stack)
    assert row.status == "active" and captured == _CAPTURED
    assert row.known_hosts == captured  # what `trust_host` captured, byte for byte

    collector = _collector(stack, provider, sshd, _TEMPLATES[provider])
    await collector.tick()
    current, sampled_at = collector.current(("instance", "i1"), stack.clock.now().timestamp())
    assert isinstance(current, MachineFigures) and sampled_at is not None  # figures, not "no data"
    (argv,) = sshd.stats_calls
    assert "StrictHostKeyChecking=yes" in argv  # read with the pinned keys, not around them


async def test_an_instance_born_with_no_keys_is_no_data_for_the_collector_and_is_not_read(tmp_path, provider):
    """What every instance looked like in 2.4.0, and what an instance that is still active from before 2.4.1 looks like
    now: nothing is guessed, nothing is read, and the instance is not failed."""
    stack, _, sshd = _stack(tmp_path, provider=provider)
    async with stack.uow() as tx:
        owner = make_owner_key(tx)
        stack.repos.instances.insert(tx, make_instance_row("i1", "box", owner, provider=provider, status="active", address="10.0.0.5", known_hosts=None))
    collector = _collector(stack, provider, sshd, _TEMPLATES[provider])
    await collector.tick()
    assert [p.figures for p in collector.points(("instance", "i1"))] == [None]
    assert sshd.stats_calls == [] and (await instance(stack)).status == "active"


async def test_the_keys_survive_the_destroy_of_the_instance(tmp_path, provider):
    """Later transitions load a record that carries the keys and write them back unchanged."""
    stack, _, _ = _stack(tmp_path, provider=provider)
    await _birth(stack, provider)
    await settle(stack)
    await stack.dispatcher.apply("instance", "i1", InstanceDestroyRequested(at=NOW, actor="api:alice"))
    await settle(stack)
    row = await instance(stack)
    assert (row.status, row.known_hosts) == ("destroyed", _CAPTURED)


# --- upgrade: a run started under the 2.4.0 workflow file, finished by the new code and the new file -------------


async def test_a_run_started_under_the_2_4_0_file_finishes_active_with_the_keys_after_the_files_are_copied(tmp_path, provider):
    """The operator copies the new workflow files and restarts. A run that had made its VM but not yet probed it is
    adopted: `trust_host` has not run, so it runs under the new file, and the outcome carries its keys."""
    gate = PauseGate()
    stack, _, _ = _stack(tmp_path, provider=provider, transports=_gate(provider, at="probe", gate=gate))
    # this process runs the 2.4.0 file: the engine holds a definition without the keys in the outcome
    stack.h.engine._definitions[f"provision-instance-{provider}"] = parse_workflow(_as_2_4_0(provider))  # noqa: SLF001
    await _birth(stack, provider)
    await stack.executor.drain_pending()
    (run,) = await runs(stack)
    await crash_run(stack.h, run.id, gate)  # the VM exists, and the process dies
    assert (await instance(stack)).status == "provisioning"

    stack2, _, _ = _stack(tmp_path, provider=provider, backends=stack.backends)  # the new code, the new files
    await stack2.executor.start()
    await stack2.h.engine.resume_inflight()
    await settle(stack2)
    await stack2.executor.stop()

    row = await instance(stack2)
    assert row.status == "active" and row.known_hosts == _CAPTURED


class _GatedSshBoot(FakeSshTransport):
    """Parks on the gate at the boot command, which is after `trust_host` has succeeded and been stored."""

    gate: PauseGate

    def __init__(self, backend, faults):
        super().__init__(backend, faults)
        self.armed = True

    async def run(self, argv, **kw):
        if self.armed and "/run/seedpod-boot" in argv[-1]:
            self.armed = False
            await self.gate.wait()
        return await super().run(argv, **kw)


async def test_a_run_that_had_stored_the_keys_under_the_2_4_0_file_records_them_from_the_stored_step(tmp_path, provider):
    """The crash is between `trust_host` (stored) and `boot` (not yet started: its row is removed here, as for a crash
    just before it). The new process rebuilds the scope from the stored `trust_host` output and the outcome uses it."""
    gate = PauseGate()
    transport = type("G", (_GatedSshBoot,), {"gate": gate})
    stack, _, _ = _stack(tmp_path, provider=provider, transports={"ssh": transport})
    stack.h.engine._definitions[f"provision-instance-{provider}"] = parse_workflow(_as_2_4_0(provider))  # noqa: SLF001
    await _birth(stack, provider)
    await stack.executor.drain_pending()
    (run,) = await runs(stack)
    await crash_run(stack.h, run.id, gate)
    captured = await _captured_by_trust_host(stack)
    async with stack.uow() as tx:
        tx.execute(text("DELETE FROM workflow_steps WHERE verb = 'instance.boot'"))
    assert (await instance(stack)).known_hosts is None

    stack2, _, _ = _stack(tmp_path, provider=provider, backends=stack.backends)
    await stack2.executor.start()
    await stack2.h.engine.resume_inflight()
    await settle(stack2)
    await stack2.executor.stop()

    row = await instance(stack2)
    assert row.status == "active" and row.known_hosts == captured == _CAPTURED


async def test_a_birth_row_and_an_old_record_from_before_the_field_load_and_transition(tmp_path, provider):
    """An `instances` row from before 2.4.1 has NULL in the column, and an encoded `InstanceRecord` from before it has
    no `known_hosts` key. Neither raises, and the record decodes with no keys."""
    stack, _, _ = _stack(tmp_path, provider=provider)
    await _birth(stack, provider)
    async with stack.uow() as tx:
        assert stack.repos.instances.load(tx, "i1").known_hosts is None
    old = encode(Persist(record=an_instance(), expected_version=1))
    old["record"].pop("known_hosts")  # what 2.4.0 wrote
    decoded = decode_effect(old)
    assert isinstance(decoded.record, InstanceRecord) and decoded.record.known_hosts is None


# --- startup: an old workflow file is refused, not run ---------------------------------------------------------


async def test_a_2_4_0_workflow_file_is_refused_at_startup_so_the_keys_cannot_go_missing_unseen(tmp_path, provider):
    """`build_engine` loads and checks the definitions as startup does. The refusal names the file's outcome and the
    field. Without it, a config repository that kept the old copy would provision instances with no keys, which is
    the 2.4.0 defect again."""
    stack_dir = tmp_path / "x"
    stack_dir.mkdir()
    with pytest.raises(ConfigError, match=r"V8.*outcome\.succeeded.*known_hosts"):
        _stack_with_workflow(stack_dir, provider, _as_2_4_0(provider))


def _stack_with_workflow(tmp_path: Path, provider: str, workflow_text: str):
    """A stack whose provision definition is `workflow_text`, loaded and checked as startup checks it."""
    clock, repos, box = FrozenClock(NOW), _repos(), []
    uow = lambda: box[0].uow()  # noqa: E731
    templates = {"ubuntu": _TEMPLATES[provider]}
    steps = [
        InstanceLoadSpec(uow=uow, instances=repos.instances, templates=templates, ssh_identities={provider: SshIdentity(private_key_path="/tmp/key")}),
        InstanceCreate(), InfraAwaitInstance(), K3sAwaitSsh(), K3sTrustHostKeys(),
        InstanceBoot(uow=uow, instances=repos.instances, templates=templates, secrets=None),
        InstanceLoadInfra(uow=uow, instances=repos.instances), InstanceDestroy(),
    ]
    return build_engine(tmp_path, {f"provision-instance-{provider}": workflow_text}, steps, clock, dispatcher_factory=lambda u: Dispatcher(u, repos, clock))
