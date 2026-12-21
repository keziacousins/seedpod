"""A provision that was in progress when seedpod went from 2.2.0 to 2.3.0 (DR-0061).

The engine rebuilds ``Params(**row)`` from a persisted step row on resume and before every undo, and does not pin
the workflow. A 2.2.0 ``instance.create`` row has no ``equivalents`` or ``size_prices``. If the row cannot be read,
the undo never runs and the VM stays. Each test ends with no VM.

The real engine, the shipped workflows, the real steps and providers, and the fakes at the transport seam. The
persisted rows are rewritten to the shape 2.2.0 wrote (``_as_2_2_0``). No Mock.
"""

from __future__ import annotations

import asyncio
import re
from datetime import timedelta

import pytest
from sqlalchemy import text

from seedpod.core.events import InstanceDestroyRequested
from tests.conformance.fake_digitalocean import FakeDigitalOceanTransport
from tests.conformance.fake_tart import FakeTartTransport
from tests.engine.fakes import PauseGate, crash_run
from tests.engine.test_instance_lifecycle import instance, runs, settle
from tests.engine.test_instance_tart_flow import NOW, _birth, _stack

pytestmark = pytest.mark.parametrize("provider", ["tart", "digitalocean"])


class _GatedDigitalOcean(FakeDigitalOceanTransport):
    """Parks on the gate at the first request that ``match`` accepts: before it goes to the fake, or after the fake has
    handled it (the droplet exists, and the answer is never given)."""

    gate: PauseGate
    match = staticmethod(lambda request: False)
    after = False

    def __init__(self, backend, faults):
        super().__init__(backend, faults)
        self.armed = True

    async def handle_async_request(self, request):
        hit = self.armed and type(self).match(request)
        if hit and not self.after:
            self.armed = False
            await self.gate.wait()
        response = await super().handle_async_request(request)
        if hit and self.after:
            self.armed = False
            await self.gate.wait()
        return response


class _GatedTart(FakeTartTransport):
    gate: PauseGate
    match = staticmethod(lambda argv: False)
    after = False

    def __init__(self, backend, faults):
        super().__init__(backend, faults)
        self.armed = True

    async def run(self, argv, **kw):
        hit = self.armed and type(self).match(tuple(argv))
        if hit and not self.after:
            self.armed = False
            await self.gate.wait()
        result = await super().run(argv, **kw)
        if hit and self.after:
            self.armed = False
            await self.gate.wait()
        return result


def _gate(provider: str, *, at: str, gate: PauseGate) -> dict:
    """``at="created"``: the VM exists and the create has not answered. ``at="probe"``: the create finished and the
    first probe of the VM is about to run. ``at="delete"``: the first delete is about to run."""
    if provider == "tart":
        match = {
            "created": lambda argv: argv[:2] == ("tart", "clone"),
            "probe": lambda argv: argv[:2] == ("tart", "list"),  # the create does not list: the first list is the probe
            "delete": lambda argv: argv[:2] == ("tart", "delete"),
        }[at]
        return {"tart": type("T", (_GatedTart,), {"gate": gate, "match": staticmethod(match), "after": at == "created"})}
    match = {
        "created": lambda r: r.method == "POST" and r.url.path == "/v2/droplets",
        "probe": lambda r: r.method == "GET" and re.fullmatch(r"/v2/droplets/\d+", r.url.path) is not None,
        "delete": lambda r: r.method == "DELETE",
    }[at]
    return {"digitalocean": type("D", (_GatedDigitalOcean,), {"gate": gate, "match": staticmethod(match), "after": at == "created"})}


def _vms(provider: str, backends) -> int:
    tart, droplets, _ = backends
    return len(tart.present_names()) if provider == "tart" else len(droplets.droplets)


async def _as_2_2_0(stack, *, drop_create_row: bool = False) -> None:
    """Rewrite the persisted rows as 2.2.0 wrote them: no `equivalents` or `size_prices` in the params of
    `instance.create` or in the output of `instance.load_spec`, no `provider_size` or `hourly_price` in the output
    of `instance.create`."""
    async with stack.uow() as tx:
        if drop_create_row:
            tx.execute(text("DELETE FROM workflow_steps WHERE verb = 'instance.create'"))
        tx.execute(text("UPDATE workflow_steps SET params = json_remove(params, '$.equivalents', '$.size_prices') WHERE verb = 'instance.create'"))
        tx.execute(text("UPDATE workflow_steps SET output = json_remove(output, '$.equivalents', '$.size_prices') WHERE verb = 'instance.load_spec'"))
        tx.execute(text("UPDATE workflow_steps SET output = json_remove(output, '$.provider_size', '$.hourly_price') WHERE verb = 'instance.create' AND output IS NOT NULL"))
        rows = tx.execute(text("SELECT verb, params, output FROM workflow_steps")).all()
    assert any(verb == "instance.load_spec" for verb, _, _ in rows)
    for verb, params, output in rows:
        if verb == "instance.create":
            assert "equivalents" not in params and "size_prices" not in params
            assert "hourly_price" not in (output or "")
        if verb == "instance.load_spec":
            assert "equivalents" not in output and "size_prices" not in output


async def _start_and_crash(tmp_path, provider, *, at, **stack_kw):
    gate = PauseGate()
    stack, cloud, sshd = _stack(tmp_path, provider=provider, transports=_gate(provider, at=at, gate=gate), **stack_kw)
    await _birth(stack, provider)
    await stack.executor.drain_pending()
    (run,) = await runs(stack)
    await crash_run(stack.h, run.id, gate)
    return stack, cloud, sshd, run


async def _restart(tmp_path, provider, stack, *, boot_fails=True, **stack_kw):
    stack2, cloud, sshd = _stack(tmp_path, provider=provider, backends=stack.backends, **stack_kw)
    sshd.boot_exit_code = 1 if boot_fails else 0
    await stack2.executor.start()
    await stack2.h.engine.resume_inflight()
    await settle(stack2)
    await stack2.executor.stop()
    return stack2


async def test_a_restart_during_create_with_the_vm_already_made_destroys_it(tmp_path, provider):
    """(a) The create step is `running` in a 2.2.0 row, and the VM exists. The engine fails the step as interrupted
    (it is not idempotent), then compensates by rebuilding its Params from the row."""
    stack, cloud, _, _ = await _start_and_crash(tmp_path, provider, at="created")
    assert _vms(provider, stack.backends) == 1  # made, and the create never answered
    await _as_2_2_0(stack)

    stack2 = await _restart(tmp_path, provider, stack)
    assert (await instance(stack2)).status == "failed"
    assert _vms(provider, stack2.backends) == 0


async def test_a_create_that_succeeded_and_a_later_step_that_fails_destroys_the_vm(tmp_path, provider):
    """(b) The create step is `succeeded` in a 2.2.0 row. The boot then fails, and the undo of the create rebuilds its
    Params from that row."""
    stack, cloud, _, run = await _start_and_crash(tmp_path, provider, at="probe")
    async with stack.uow() as tx:
        statuses = {s.step_path: s.status for s in stack.h.step_repo.list_for_run(tx, run.id)}
    assert statuses["create"] == "succeeded" and _vms(provider, stack.backends) == 1
    await _as_2_2_0(stack)

    stack2 = await _restart(tmp_path, provider, stack)
    assert (await instance(stack2)).status == "failed"
    assert _vms(provider, stack2.backends) == 0


async def test_a_run_adopted_again_before_its_create_started_adopts_the_vm_and_a_failed_boot_destroys_it(tmp_path, provider):
    """(c) The run is adopted by a new process. Its `spec` row is 2.2.0's, without the new outputs, and no `create`
    row exists yet, so the Params are built afresh from that output. The VM is already there (made by an earlier
    attempt), so the create adopts it, and the failed boot then destroys it."""
    stack, cloud, _, _ = await _start_and_crash(tmp_path, provider, at="created")
    await _as_2_2_0(stack, drop_create_row=True)

    stack2 = await _restart(tmp_path, provider, stack)
    row = await instance(stack2)
    assert row.status == "failed"
    assert _vms(provider, stack2.backends) == 0


async def test_a_run_adopted_again_before_its_create_started_can_also_succeed_and_keeps_the_admitted_price(tmp_path, provider):
    if provider == "tart":
        pytest.skip("tart: an adopted VM that was cloned and never run is not started by the adopt; that is not this change")
    stack, cloud, _, _ = await _start_and_crash(tmp_path, provider, at="created")
    await _as_2_2_0(stack, drop_create_row=True)

    stack2 = await _restart(tmp_path, provider, stack, boot_fails=False)
    row = await instance(stack2)
    assert (row.status, row.hourly_price) == ("active", 0.0)  # nothing in the row says another price
    assert _vms(provider, stack2.backends) == 1
    assert row.provider_size == ("s-2vcpu-4gb" if provider == "digitalocean" else None)  # an adopted droplet's own size


async def test_a_second_restart_during_the_compensation_adopts_the_same_run_again_and_ends_with_no_vm(tmp_path, provider):
    """(c, again) The compensation itself is interrupted at the delete. A third process adopts the same run and reads
    the same 2.2.0 row for the undo again."""
    stack, cloud, _, run = await _start_and_crash(tmp_path, provider, at="probe")
    await _as_2_2_0(stack)

    gate = PauseGate()
    stack2, _, sshd2 = _stack(tmp_path, provider=provider, backends=stack.backends, transports=_gate(provider, at="delete", gate=gate))
    sshd2.boot_exit_code = 1
    await stack2.executor.start()
    resume = asyncio.ensure_future(stack2.h.engine.resume_inflight())
    await crash_run(stack2.h, run.id, gate)
    await resume
    await stack2.executor.stop()
    assert _vms(provider, stack.backends) == 1  # the delete never ran

    stack3 = await _restart(tmp_path, provider, stack2)
    assert (await instance(stack3)).status == "failed"
    assert _vms(provider, stack3.backends) == 0


async def test_a_destroy_requested_while_provisioning_destroys_the_vm_of_a_2_2_0_run(tmp_path, provider):
    """(d) The destroy cancels the run in this process. The compensation rebuilds the create's Params from the 2.2.0 row."""
    stack, cloud, sshd, run = await _start_and_crash(tmp_path, provider, at="probe")
    await _as_2_2_0(stack)

    stack2, _, _ = _stack(tmp_path, provider=provider, backends=stack.backends)
    await stack2.executor.start()
    await stack2.h.engine.resume_inflight()
    await stack2.dispatcher.apply("instance", "i1", InstanceDestroyRequested(at=NOW, actor="api:alice"))
    await settle(stack2)  # cancels the provision, compensates it, and waits: the destroy is deferred
    stack2.clock.advance(timedelta(seconds=2))
    await settle(stack2)
    await stack2.executor.stop()

    assert (await instance(stack2)).status == "destroyed"
    assert _vms(provider, stack2.backends) == 0
