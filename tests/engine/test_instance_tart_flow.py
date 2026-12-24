"""A bare VM on tart, provisioned and destroyed by the SHIPPED workflows through the real engine,
dispatcher and executor, over a fake tart and a fake sshd at the transport seam (DR-0055). No Mock.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import text

from seedpod.app.factory import load_instance_templates
from seedpod.app.services.secret_service import SecretService
from seedpod.core.clock import FrozenClock
from seedpod.core.events import InstanceCreateRequested, InstanceDestroyRequested
from seedpod.core.instance_template import InstanceSize, InstanceTemplate, SizeEquivalent
from seedpod.data.repositories import SecretAuditRepository, SecretRepository
from seedpod.engine.dispatch_table import WorkflowDispatch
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
from seedpod.providers.contract import Result, SshPortState
from seedpod.providers.digitalocean import DigitalOceanConfig, DigitalOceanProvider
from seedpod.providers.ssh_k3s import SshK3sConfig, SshK3sProvider
from seedpod.providers.tart import TartConfig, TartProvider
from seedpod.runtime.dispatcher import Dispatcher
from seedpod.runtime.effect_executor import EffectExecutor
from seedpod.services.crypto import CryptoService
from tests.conformance.fake_digitalocean import FakeDigitalOceanBackend, FakeDigitalOceanTransport
from tests.conformance.fake_sshd import FakeSshdBackend, FakeSshTransport
from tests.conformance.fake_tart import FakeTartBackend, FakeTartTransport
from tests.conformance.harness import Fault
from tests.engine.fakes import build_engine
from tests.engine.test_instance_lifecycle import Stack, _repos, instance, settle
from tests.runtime.conftest import FakeHub, make_instance_row, make_owner_key

NOW = datetime(2026, 7, 15, 12, 0, 0, tzinfo=UTC)
CONFIG = Path(__file__).resolve().parents[2] / "config"
KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA requester@host"
TEMPLATE = InstanceTemplate(
    provider="tart", image="local-dev-base-rosetta", ssh_user="admin", entrypoint="/usr/local/sbin/seedpod-boot",
    sizes={"small": InstanceSize(vcpu=2, memory_mb=2048)}, lease_seconds=3600, max_lifetime_seconds=86400,
)
DO_TEMPLATE = InstanceTemplate(
    provider="digitalocean", image="ubuntu-22-04-x64", ssh_user="root", entrypoint="/usr/local/sbin/seedpod-boot", region="nyc1",
    sizes={"small": InstanceSize(vcpu=2, memory_mb=4096, provider_size="s-2vcpu-4gb")}, lease_seconds=3600, max_lifetime_seconds=86400,
)


class _ActiveDroplets(FakeDigitalOceanBackend):
    """A droplet that is active, with a public address, as soon as it is created."""

    def create_droplet(self, payload):
        droplet = super().create_droplet(payload)
        self.activate(str(droplet["id"]))
        return droplet


class _Ssh(SshK3sProvider):
    """The real ssh-k3s provider. ``ProbeSshPort`` is a TCP dial, not a subprocess, so it is answered here."""

    async def _probe_ssh_port(self, cmd):
        yield Result(SshPortState(open=True))


def _stack(
    tmp_path, *faults: Fault, provider="tart", template: InstanceTemplate | None = None, backends=None, transports=None
):
    """Returns the stack, the backend of `provider` (a fake tart or a fake DigitalOcean) and the fake sshd.
    ``stack.secrets`` is the real ``SecretService`` the boot step reads from.

    ``backends`` is a ``(tart, droplets, sshd)`` triple from an earlier stack: the same cloud, so a second stack on the
    same ``tmp_path`` is a restarted process. ``transports`` maps ``"tart"`` or ``"digitalocean"`` to a function
    ``(backend, faults) -> transport``, to put a gate or a fault at the transport seam. The key ``"ssh"`` puts one
    at the fake sshd."""
    clock, repos = FrozenClock(NOW), _repos()
    tart, droplets, sshd = backends or (FakeTartBackend(ip_on_run="192.168.64.9"), _ActiveDroplets(), FakeSshdBackend())
    transports = transports or {}
    tart_transport = transports.get("tart", FakeTartTransport)
    do_transport = transports.get("digitalocean", FakeDigitalOceanTransport)
    box: list = []
    uow = lambda: box[0].uow()  # noqa: E731 -- the steps need the engine harness's own unit of work
    templates = {"ubuntu": template or {"tart": TEMPLATE, "digitalocean": DO_TEMPLATE}[provider]}
    crypto = CryptoService(dev_key=Fernet.generate_key(), project_environments=("mapco",))
    secrets = SecretService(crypto, SecretRepository(crypto), SecretAuditRepository(), uow, clock)
    steps = [
        InstanceLoadSpec(
            uow=uow, instances=repos.instances, templates=templates,
            ssh_identities={provider: SshIdentity(private_key_path="/tmp/key")},
        ),
        InstanceCreate(), InfraAwaitInstance(), K3sAwaitSsh(), K3sTrustHostKeys(),
        InstanceBoot(uow=uow, instances=repos.instances, templates=templates, secrets=secrets),
        InstanceLoadInfra(uow=uow, instances=repos.instances), InstanceDestroy(),
    ]
    definitions = {n: (CONFIG / "workflows" / f"{n}.yml").read_text() for n in (f"provision-instance-{provider}", "destroy-instance")}
    h = build_engine(tmp_path, definitions, steps, clock, dispatcher_factory=lambda u: Dispatcher(u, repos, clock))
    box.append(h)
    h.engine._step_services.providers.update(  # noqa: SLF001
        {
            "tart": TartProvider(TartConfig(), tart_transport(tart, frozenset(faults))),
            "digitalocean": DigitalOceanProvider(
                DigitalOceanConfig(api_token="t", ssh_allowed_sources=("198.51.100.0/24",)),  # pragma: allowlist secret
                httpx.AsyncClient(transport=do_transport(droplets, frozenset(faults))),
            ),
            "ssh-k3s": _Ssh(SshK3sConfig(), transports.get("ssh", FakeSshTransport)(sshd, frozenset())),
        }
    )
    executor = EffectExecutor(h.uow, repos, FakeHub(), h.engine, WorkflowDispatch(destroy_by_provider={}), clock, poll_interval=10.0)
    stack = Stack(h, repos, h.dispatcher, executor, None, clock, None, None, None, None, None)
    stack.secrets = secrets
    stack.backends = (tart, droplets, sshd)
    return stack, {"tart": tart, "digitalocean": droplets}[provider], sshd


async def _birth(stack: Stack, provider="tart", **overrides) -> None:
    async with stack.uow() as tx:
        owner = make_owner_key(tx)
    row = make_instance_row(
        "i1", "box", owner, provider=provider, created_at=NOW, updated_at=NOW,
        expires_at=NOW + timedelta(hours=1), hard_expires_at=NOW + timedelta(hours=24), ssh_public_key=KEY,
        **overrides,
    )
    await stack.dispatcher.apply("instance", "i1", InstanceCreateRequested(at=NOW, actor="api:alice"), record=row)


async def test_provision_then_destroy_through_the_shipped_workflows(tmp_path):
    stack, tart, sshd = _stack(tmp_path)
    await _birth(stack)
    await settle(stack)

    row = await instance(stack)
    assert (row.status, row.address, dict(row.resource_ids)) == ("active", "192.168.64.9", {"tart_vm_name": "spi-box"})
    assert tart.present_names() == {"spi-box"}
    argv, stdin = sshd.boot
    assert "admin@192.168.64.9" in argv and b"requester@host" in stdin  # booted over the pinned host key

    await stack.dispatcher.apply("instance", "i1", InstanceDestroyRequested(at=NOW, actor="api:alice"))
    await settle(stack)
    assert (await instance(stack)).status == "destroyed" and tart.present_names() == frozenset()


async def test_a_droplet_is_provisioned_and_destroyed_through_the_shipped_workflows(tmp_path):
    stack, do, sshd = _stack(tmp_path, provider="digitalocean")
    await _birth(stack, "digitalocean")
    await settle(stack)

    row = await instance(stack)
    (droplet,) = do.droplets.values()
    assert (row.status, row.address, dict(row.resource_ids)) == ("active", "203.0.113.9", {"droplet_id": str(droplet["id"])})
    assert (droplet["name"], droplet["tags"], droplet["region"]["slug"]) == ("spi-box", ["seedpod-instance", "instance-uuid:i1"], "nyc1")
    (firewall,) = do.firewalls.values()
    assert firewall["tags"] == ["seedpod-instance"] and firewall["inbound_rules"][0]["sources"] == {"addresses": ["198.51.100.0/24"]}
    assert "root@203.0.113.9" in sshd.boot[0]

    await stack.dispatcher.apply("instance", "i1", InstanceDestroyRequested(at=NOW, actor="api:alice"))
    await settle(stack)
    assert (await instance(stack)).status == "destroyed" and do.droplets == {}


# --- DR-0061: a refused droplet size is replaced by an equivalent the template names ---------------------------

_PRICE, _EQ_PRICE = 0.07143, 0.08333  # $48 and $56 a month
EQ_TEMPLATE = InstanceTemplate(
    provider="digitalocean", image="ubuntu-22-04-x64", ssh_user="root", entrypoint="/usr/local/sbin/seedpod-boot", region="ams3",
    sizes={
        "large": InstanceSize(
            vcpu=4, memory_mb=8192, provider_size="s-4vcpu-8gb", hourly_price=_PRICE,
            equivalents=(SizeEquivalent(provider_size="s-4vcpu-8gb-amd", hourly_price=_EQ_PRICE),),
        )
    },
    lease_seconds=3600, max_lifetime_seconds=86400,
)


async def _progress(stack, message: str) -> list[dict]:
    """The `workflow_progress` payloads of a message, as the workflow run shows them."""
    async with stack.uow() as tx:
        rows = tx.execute(text("SELECT payload FROM effects_outbox WHERE kind = 'notify' AND aggregate_type = 'run'")).all()
    notifies = [json.loads(r[0])["payload"] for r in rows]
    return [n for n in notifies if n.get("message") == message]


async def test_a_refused_size_is_replaced_and_the_size_and_real_price_are_recorded_through_the_workflow(tmp_path):
    stack, do, _ = _stack(tmp_path, provider="digitalocean", template=EQ_TEMPLATE)
    do.refused_sizes.add("s-4vcpu-8gb")
    await _birth(stack, "digitalocean", size="large", hourly_price=_EQ_PRICE)  # admitted at the highest of the two
    assert (await instance(stack)).hourly_price == _EQ_PRICE
    # the equivalent costs $56 against $48: the provider's own limit, here 20 %, allows it
    stack.h.engine._step_services.providers["digitalocean"].config = DigitalOceanConfig(  # noqa: SLF001
        api_token="t", ssh_allowed_sources=("198.51.100.0/24",), size_fallback_max_price_increase_percent=20,  # pragma: allowlist secret
    )
    await settle(stack)

    row = await instance(stack)
    (droplet,) = do.droplets.values()
    assert (row.status, droplet["size_slug"]) == ("active", "s-4vcpu-8gb-amd")
    assert (row.provider_size, row.hourly_price) == ("s-4vcpu-8gb-amd", _EQ_PRICE)
    assert row.size == "large"  # the template's name for the size is unchanged
    assert (row.size_vcpu, row.size_memory_mb, row.size_disk_gb) == (  # DR-0075: from the droplet, no extra request
        droplet["vcpus"], droplet["memory"], droplet["disk"])
    (event,) = await _progress(stack, "size-substituted")
    assert (event["preferred_size"], event["size_used"]) == ("s-4vcpu-8gb", "s-4vcpu-8gb-amd")
    assert (event["preferred_price_hourly"], event["price_hourly"]) == (_PRICE, _EQ_PRICE)
    assert "workflow" in event and "step_path" in event


async def test_an_accepted_preferred_size_lowers_the_admitted_price_to_its_own(tmp_path):
    stack, do, _ = _stack(tmp_path, provider="digitalocean", template=EQ_TEMPLATE)
    await _birth(stack, "digitalocean", size="large", hourly_price=_EQ_PRICE)
    await settle(stack)

    row = await instance(stack)
    assert (row.status, row.provider_size, row.hourly_price) == ("active", "s-4vcpu-8gb", _PRICE)
    assert await _progress(stack, "size-substituted") == []
    assert [size for method, route, size in do.requests if route in ("/sizes",)] == []  # no extra request


async def test_with_the_default_limit_a_dearer_equivalent_is_not_used_and_the_instance_fails_with_capacity(tmp_path):
    stack, do, _ = _stack(tmp_path, provider="digitalocean", template=EQ_TEMPLATE)
    do.refused_sizes.add("s-4vcpu-8gb")
    await _birth(stack, "digitalocean", size="large", hourly_price=_EQ_PRICE)
    await settle(stack)

    row = await instance(stack)
    assert row.status == "failed" and "s-4vcpu-8gb-amd: skipped, costs more than the limit of +0 %" in (row.failure_reason or "")
    assert do.droplets == {} and (row.provider_size, row.hourly_price) == (None, _EQ_PRICE)  # nothing made, nothing recorded


async def test_an_adopted_droplet_is_recorded_with_its_own_size_and_the_templates_price_for_it(tmp_path):
    """A re-invocation finds the droplet by its tag. Its size is what DigitalOcean says, not the preferred one."""
    stack, do, _ = _stack(tmp_path, provider="digitalocean", template=EQ_TEMPLATE)
    do.create_droplet({"name": "spi-box", "size": "s-4vcpu-8gb-amd", "region": "ams3", "tags": ["seedpod-instance", "instance-uuid:i1"]})
    do.activate(next(iter(do.droplets)))
    await _birth(stack, "digitalocean", size="large", hourly_price=_EQ_PRICE)
    await settle(stack)

    row = await instance(stack)
    assert (row.status, row.provider_size, row.hourly_price) == ("active", "s-4vcpu-8gb-amd", _EQ_PRICE)
    assert len(do.droplets) == 1


async def test_an_adopted_droplet_of_a_size_the_template_no_longer_names_keeps_the_admitted_price_and_does_not_crash(tmp_path):
    stack, do, _ = _stack(tmp_path, provider="digitalocean", template=EQ_TEMPLATE)
    do.create_droplet({"name": "spi-box", "size": "s-8vcpu-16gb", "region": "ams3", "tags": ["seedpod-instance", "instance-uuid:i1"]})
    do.activate(next(iter(do.droplets)))
    await _birth(stack, "digitalocean", size="large", hourly_price=0.09)
    await settle(stack)

    row = await instance(stack)
    assert (row.status, row.provider_size, row.hourly_price) == ("active", "s-8vcpu-16gb", 0.09)


async def test_a_tart_instance_records_no_size_and_keeps_its_price(tmp_path):
    stack, _, _ = _stack(tmp_path)
    await _birth(stack, hourly_price=0.25)
    await settle(stack)
    row = await instance(stack)
    assert (row.status, row.provider_size, row.hourly_price) == ("active", None, 0.25)


@pytest.mark.parametrize("failure", ["boot", "run"])
async def test_a_provision_that_fails_after_create_leaves_no_vm(tmp_path, failure):
    """`boot`: the entrypoint exits 1, after the VM is up. `run`: `tart run` fails, after clone and set."""
    stack, tart, sshd = _stack(tmp_path, *([Fault.DIE_MID_CREATE] if failure == "run" else []))
    sshd.boot_exit_code = 1
    await _birth(stack)
    await settle(stack)

    assert (await instance(stack)).status == "failed"
    assert tart.present_names() == frozenset()
    assert any(c[:2] == ("tart", "clone") for c in tart.call_log)  # a VM did exist


# --- boot secrets by name (DR-0057 decision 6, DR-0059) -----------------------------------------

_SECRET_TEMPLATE = TEMPLATE.model_copy(update={"secrets": ("GH_TOKEN", "TAILSCALE_AUTHKEY"), "environment": "mapco"})
_VALUE = "ghp_value-that-must-never-be-stored"  # pragma: allowlist secret


async def _every_stored_text(stack) -> str:
    """Every row of every table, as text: where a value would be if seedpod stored one."""
    async with stack.uow() as tx:
        tables = [r[0] for r in tx.execute(text("SELECT name FROM sqlite_master WHERE type='table'"))]
        return "\n".join(str(row) for t in tables for row in tx.execute(text(f'SELECT * FROM "{t}"')))  # noqa: S608


async def test_boot_secrets_are_read_by_name_and_sent_on_stdin_only(tmp_path):
    stack, _, sshd = _stack(tmp_path, template=_SECRET_TEMPLATE)
    await stack.secrets.upsert("mapco", "GH_TOKEN", _VALUE, actor="api:alice")
    await stack.secrets.upsert("mapco", "TAILSCALE_AUTHKEY", "tskey-auth-x", actor="api:alice")  # pragma: allowlist secret
    await _birth(stack, environment="mapco", secret_names=("GH_TOKEN",))
    await settle(stack)

    assert (await instance(stack)).status == "active"
    argv, stdin = sshd.boot
    assert json.loads(stdin) == {"ssh_public_key": KEY, "slug": "box", "secrets": {"GH_TOKEN": _VALUE}}
    assert _VALUE not in " ".join(argv)  # stdin, never the command line
    stored = await _every_stored_text(stack)
    assert "GH_TOKEN" in stored and _VALUE not in stored  # the name is stored; the value is in no row
    async with stack.uow() as tx:
        audits = [(r.key_name, r.action, r.performed_by) for r in SecretAuditRepository().get_audit_trail(tx, environment="mapco")]
    assert ("GH_TOKEN", "reveal", "instance:i1") in audits
    assert not any(name == "TAILSCALE_AUTHKEY" and action == "reveal" for name, action, _ in audits)  # not named


async def test_a_missing_secret_fails_the_boot_and_destroys_the_vm(tmp_path):
    stack, tart, sshd = _stack(tmp_path, template=_SECRET_TEMPLATE)
    await _birth(stack, environment="mapco", secret_names=("GH_TOKEN",))  # never stored
    await settle(stack)

    row = await instance(stack)
    assert row.status == "failed" and "GH_TOKEN" in (row.failure_reason or "")
    assert sshd.boot is None  # the entrypoint never ran
    assert tart.present_names() == frozenset()


async def test_a_template_that_drops_a_secret_after_admission_fails_the_boot(tmp_path):
    stack, tart, sshd = _stack(tmp_path, template=_SECRET_TEMPLATE.model_copy(update={"secrets": ("TAILSCALE_AUTHKEY",)}))
    await stack.secrets.upsert("mapco", "GH_TOKEN", _VALUE, actor="api:alice")
    await _birth(stack, environment="mapco", secret_names=("GH_TOKEN",))
    await settle(stack)

    assert (await instance(stack)).status == "failed" and sshd.boot is None and tart.present_names() == frozenset()


# --- templates ------------------------------------------------------------------------------


_TEMPLATE = "provider: tart\nimage: img\nssh_user: admin\nentrypoint: /opt/boot\nsizes: {small: {vcpu: 2, memory_mb: 2048}}\nlease_seconds: 60\nmax_lifetime_seconds: 600\n"


@pytest.mark.parametrize(
    "edit",
    [
        ("/opt/boot", "/opt/boot; id"),
        ("admin", "admin\nport: 22"),
        ("image: img\n", ""),
        ("admin", "-oProxyCommand=x"),
        ("image: img", "image: --evil-flag"),
        ("max_lifetime_seconds: 600", "max_lifetime_seconds: 59"),
        ("memory_mb: 2048}", "memory_mb: 2048, hourly_price: -1}"),
        ("provider: tart", "provider: digitalocean"),  # a DigitalOcean size must name its droplet size
        ("memory_mb: 2048}", "memory_mb: 2048, provider_size: 'S 1'}"),
        ("lease_seconds: 60", "region: nyc1; id\nlease_seconds: 60"),
    ],
)
def test_templates_load_from_yaml_and_a_bad_one_is_refused(tmp_path, edit):
    assert load_instance_templates(tmp_path / "absent") == {}
    (tmp_path / "ubuntu.yml").write_text(_TEMPLATE)
    assert load_instance_templates(tmp_path)["ubuntu"].sizes["small"].disk_gb is None
    (tmp_path / "ubuntu.yml").write_text(_TEMPLATE.replace(*edit))
    with pytest.raises(ValueError):
        load_instance_templates(tmp_path)


def test_a_digitalocean_template_carries_its_droplet_size_and_region(tmp_path):
    text = _TEMPLATE.replace("provider: tart", "provider: digitalocean\nregion: nyc3").replace("2048}", "2048, provider_size: s-2vcpu-4gb}")
    (tmp_path / "ubuntu.yml").write_text(text)
    template = load_instance_templates(tmp_path)["ubuntu"]
    assert (template.region, template.sizes["small"].provider_size) == ("nyc3", "s-2vcpu-4gb")
