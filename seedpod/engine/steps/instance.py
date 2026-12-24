"""engine/steps/instance.py -- the ``instance.*`` verbs (DR-0055): a bare VM, no k3s, no kubeconfig.
``provision-instance-tart.yml`` also reuses ``infra.await_instance``, ``k3s.await_ssh`` and
``k3s.trust_host_keys``. ``instance.create`` is undone by ``DestroyBareInstance`` from the notes, or by
the VM's own name if no note landed. ``instance.destroy`` is not a gate: the command is synchronous and
idempotent, so a failure raises and the engine retries or reports it.

``instance.boot`` delivers boot secrets by name (DR-0057 decision 6, DR-0059). Its params hold only the
instance id. It reads the secret names from the row and each value from the secret store, in the
instance's environment, when it runs. The values go into the payload in memory and on ssh's stdin only:
never into params, outputs, notes, progress or a log.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, ClassVar, Protocol

from pydantic import BaseModel, model_validator

from seedpod.core.errors import ErrorCode, PermanentError
from seedpod.core.instance_template import InstanceTemplate, build_boot_payload
from seedpod.data.repositories import InstanceRepository
from seedpod.data.uow import UnitOfWork
from seedpod.engine.provider_step import ProviderStep
from seedpod.engine.step import EmptyOutput, Step, StepContext
from seedpod.engine.steps.cluster import SshIdentity
from seedpod.engine.steps.infra import _expect
from seedpod.engine.steps.k3s import _target
from seedpod.engine.steps.late_bound import LateBoundProviderStep
from seedpod.providers.contract import (
    BareInstanceCreated,
    BootInstance,
    CreateBareInstance,
    DestroyBareInstance,
    DestroyOutcome,
    DestroyStatus,
    Progress,
)

__all__ = ["InstanceBoot", "InstanceCreate", "InstanceDestroy", "InstanceLoadInfra", "InstanceLoadSpec", "SecretReader"]

# A bare instance's tags (decision 2): NEVER `seedpod-managed`, `cluster-{slug}` or `cluster-uuid:{id}`,
# or a provider's cluster discovery would adopt the VM as an unmanaged cluster.
_TAGS = ("seedpod-instance",)


def _refuse(verb: str, message: str, code: ErrorCode = ErrorCode.INVALID_INPUT) -> PermanentError:
    return PermanentError(f"{verb}: {message}", code=code, provider="engine", command=verb)


class LoadSpecParams(BaseModel):
    instance_id: str


class LoadSpecOutput(BaseModel):
    provider: str
    slug: str
    image: str
    vcpu: int
    memory_mb: int
    disk_gb: int | None
    provider_size: str | None = None
    region: str | None = None
    # DR-0061 decision 6. The sizes that may stand in for `provider_size`, in order, and the template's own
    # hourly price for each droplet size it names (`provider_size` and the equivalents), so `instance.create`
    # can report the price of the size that was really made. Both are empty for tart.
    equivalents: list[str] = []
    size_prices: Mapping[str, float] = {}
    entrypoint: str
    ssh_user: str
    ssh_private_key_path: str
    ssh_public_key: str


class InstanceLoadSpec(Step[LoadSpecParams, LoadSpecOutput]):
    verb = "instance.load_spec"
    Params = LoadSpecParams
    Output = LoadSpecOutput
    shown_params = frozenset({"instance_id"})
    shown_output = frozenset({
        "provider", "slug", "image", "vcpu", "memory_mb", "disk_gb", "provider_size", "region", "equivalents",
        "size_prices",
    })

    def __init__(
        self,
        *,
        uow: UnitOfWork,
        instances: InstanceRepository,
        templates: Mapping[str, InstanceTemplate],
        ssh_identities: Mapping[str, SshIdentity],
    ) -> None:
        """The private key is ``cluster.load_spec``'s (DR-0023); the user is the template's. The
        public key is the requester's, recorded on the row at admission."""
        self._uow, self._instances, self._templates = uow, instances, templates
        self._ssh_identities = ssh_identities

    async def execute(self, params: LoadSpecParams, ctx: StepContext) -> LoadSpecOutput:
        async with self._uow() as tx:
            row = self._instances.get(tx, params.instance_id)
        if row is None:
            raise _refuse(self.verb, f"instance {params.instance_id!r} not found", ErrorCode.NOT_FOUND)
        template = self._templates.get(row.template)
        if template is None or template.provider != row.provider:
            raise _refuse(self.verb, f"no {row.provider!r} instance template {row.template!r}")
        size = template.sizes.get(row.size)
        if size is None:
            raise _refuse(self.verb, f"template {row.template!r} has no size {row.size!r}")
        key_path = self._ssh_identities.get(row.provider, SshIdentity()).private_key_path
        public_key = row.ssh_public_key
        if key_path is None or public_key is None:
            raise _refuse(self.verb, f"provider {row.provider!r} has no SSH key, or instance {row.id!r} has no public key")
        try:
            build_boot_payload(ssh_public_key=public_key)  # fail here, before any VM exists
        except ValueError as e:
            raise _refuse(self.verb, str(e)) from e
        return LoadSpecOutput(
            provider=row.provider, slug=row.slug, image=template.image, vcpu=size.vcpu, memory_mb=size.memory_mb,
            disk_gb=size.disk_gb, provider_size=size.provider_size, region=template.region,
            equivalents=[e.provider_size for e in size.equivalents],
            size_prices={
                slug: price
                for slug in (size.provider_size, *(e.provider_size for e in size.equivalents))
                if slug is not None and (price := size.price_of(slug)) is not None
            },
            entrypoint=template.entrypoint, ssh_user=template.ssh_user,
            ssh_private_key_path=key_path, ssh_public_key=public_key,
        )


class CreateParams(BaseModel):
    provider: str
    instance_id: str
    slug: str
    image: str
    vcpu: int
    memory_mb: int
    disk_gb: int | None
    provider_size: str | None = None
    region: str | None = None
    # Required on purpose (DR-0061): a workflow file from before this release lacks them, and seedpod
    # then refuses it at startup instead of ignoring the template's equivalents. The engine rebuilds
    # `Params(**row)` from a persisted step row on resume and before each undo, and a row written by 2.2.0
    # has neither key. The validator below fills them in for such a row only, so the undo still runs and
    # the VM is not left behind. It does not make them optional: the workflow check reads the fields.
    equivalents: list[str]
    size_prices: Mapping[str, float]

    @model_validator(mode="before")
    @classmethod
    def _a_row_from_before_dr_0061_has_no_equivalents(cls, data: Any) -> Any:
        if isinstance(data, dict):
            return {"equivalents": [], "size_prices": {}, **data}
        return data


class CreateOutput(BaseModel):
    resource_ids: Mapping[str, str]
    address: str | None = None
    adopted_existing: bool = False
    # DR-0061 decision 5: the droplet size the VM has, and the template's own price for it. The price is
    # None when there is no size (tart) or the template does not name the size (an adopted droplet from
    # before the template changed): the row then keeps the price admission took.
    provider_size: str | None = None
    hourly_price: float | None = None
    # DR-0075: the figures of the size made. The price above stays the template's, which admission counts.
    size_vcpu: int | None = None
    size_memory_mb: int | None = None
    size_disk_gb: int | None = None


class InstanceCreate(LateBoundProviderStep[CreateParams, CreateOutput]):
    verb = "instance.create"
    Params = CreateParams
    Output = CreateOutput
    shown_params = frozenset({
        "provider", "instance_id", "slug", "image", "vcpu", "memory_mb", "disk_gb", "provider_size", "region",
        "equivalents", "size_prices",
    })
    shown_output = frozenset({
        "resource_ids", "address", "adopted_existing", "provider_size", "hourly_price", "size_vcpu", "size_memory_mb",
        "size_disk_gb",
    })
    thin = True
    idempotent = False  # as infra.create_instance: a crash mid-create fails the run, and compensation destroys by name

    def command(self, params: CreateParams) -> CreateBareInstance:
        return CreateBareInstance(
            instance_id=params.instance_id, slug=params.slug, image=params.image, vcpu=params.vcpu,
            memory_mb=params.memory_mb, disk_gb=params.disk_gb, tags=_TAGS,
            provider_size=params.provider_size, region=params.region, equivalents=tuple(params.equivalents),
        )

    def output_from(self, value: object) -> CreateOutput:
        created = _expect(value, BareInstanceCreated, verb=self.verb)
        return CreateOutput(
            resource_ids=created.resource_ids, address=created.address, adopted_existing=created.adopted_existing,
            provider_size=created.provider_size, size_vcpu=created.vcpus, size_memory_mb=created.memory_mb,
            size_disk_gb=created.disk_gb,
        )

    async def execute(self, params: CreateParams, ctx: StepContext) -> CreateOutput:
        """The provider knows the size it made; only the template knows the price it states for that size."""
        output = await super().execute(params, ctx)
        price = params.size_prices.get(output.provider_size) if output.provider_size else None
        return output.model_copy(update={"hourly_price": price})


class SecretReader(Protocol):
    """``SecretService.reveal``: one value, one ``reveal`` audit row. Raises ``LookupError`` when the
    secret is not stored."""

    async def reveal(self, environment: str, key_name: str, *, actor: str) -> str: ...


class BootParams(BaseModel):
    instance_id: str
    host: str
    known_hosts: str
    ssh_user: str
    ssh_private_key_path: str
    ssh_public_key: str
    entrypoint: str


class InstanceBoot(ProviderStep[BootParams, EmptyOutput]):
    verb = "instance.boot"
    provider_name: ClassVar[str] = "ssh-k3s"
    Params = BootParams
    Output = EmptyOutput
    shown_params = frozenset({"instance_id", "host"})
    undoable = False  # destroying the VM (instance.create's undo) is the compensation
    thin = True
    idempotent = False  # the entrypoint is the template's: seedpod cannot know it is safe to run twice

    def __init__(
        self,
        *,
        uow: UnitOfWork,
        instances: InstanceRepository,
        templates: Mapping[str, InstanceTemplate],
        secrets: SecretReader,
    ) -> None:
        self._uow, self._instances, self._templates, self._secrets = uow, instances, templates, secrets

    def command(self, params: BootParams) -> BootInstance:
        """Never used: the payload needs the secret values, which only ``execute`` reads. The base class
        calls ``command`` for undo only, and this step is not undoable."""
        raise NotImplementedError("instance.boot builds its command in execute")

    async def _secret_values(self, params: BootParams) -> tuple[str, dict[str, str]]:
        async with self._uow() as tx:
            row = self._instances.get(tx, params.instance_id)
        if row is None:
            raise _refuse(self.verb, f"instance {params.instance_id!r} not found", ErrorCode.NOT_FOUND)
        template = self._templates.get(row.template)
        if row.secret_names:  # check again: the template may have changed since admission
            if template is None or not set(row.secret_names) <= set(template.secrets):
                raise _refuse(self.verb, f"template {row.template!r} no longer allows the secrets of {row.id!r}")
            if template.environment != row.environment:
                raise _refuse(self.verb, f"template {row.template!r} is not for environment {row.environment!r}")
        values: dict[str, str] = {}
        for name in row.secret_names:  # all or none (DR-0057 decision 6): a missing one fails the boot
            try:
                values[name] = await self._secrets.reveal(row.environment, name, actor=f"instance:{row.id}")
            except LookupError:
                raise _refuse(
                    self.verb, f"secret {name} is not stored in environment {row.environment!r}", ErrorCode.NOT_FOUND
                ) from None
        return row.slug, values

    async def execute(self, params: BootParams, ctx: StepContext) -> EmptyOutput:
        slug, values = await self._secret_values(params)
        try:
            payload = build_boot_payload(ssh_public_key=params.ssh_public_key, slug=slug, secrets=values)
        except ValueError as e:
            raise _refuse(self.verb, str(e)) from e  # the message names a secret, never a value
        del values
        command = BootInstance(
            ssh=_target(params.host, params.ssh_user, params.ssh_private_key_path, verb=self.verb),
            known_hosts=params.known_hosts, payload=payload, entrypoint=params.entrypoint,
        )
        async for event in ctx.services.providers[self.provider_name].execute(command):
            if isinstance(event, Progress):
                await ctx.progress(event.message or event.phase)  # the phase only: never the event data
        return EmptyOutput()

    def output_from(self, value: object) -> EmptyOutput:
        return EmptyOutput()


class LoadInfraOutput(BaseModel):
    provider: str
    slug: str
    resource_ids: Mapping[str, str]


class InstanceLoadInfra(Step[LoadSpecParams, LoadInfraOutput]):
    verb = "instance.load_infra"
    Params = LoadSpecParams
    Output = LoadInfraOutput
    shown_params = frozenset({"instance_id"})
    shown_output = frozenset({"provider", "slug", "resource_ids"})

    def __init__(self, *, uow: UnitOfWork, instances: InstanceRepository) -> None:
        self._uow, self._instances = uow, instances

    async def execute(self, params: LoadSpecParams, ctx: StepContext) -> LoadInfraOutput:
        async with self._uow() as tx:
            row = self._instances.get(tx, params.instance_id)
        if row is None:
            raise _refuse(self.verb, f"instance {params.instance_id!r} not found", ErrorCode.NOT_FOUND)
        return LoadInfraOutput(provider=row.provider, slug=row.slug, resource_ids=dict(row.resource_ids or {}))


class DestroyParams(BaseModel):
    provider: str
    instance_id: str
    slug: str
    resource_ids: Mapping[str, str]


class InstanceDestroy(LateBoundProviderStep[DestroyParams, EmptyOutput]):
    verb = "instance.destroy"
    Params = DestroyParams
    Output = EmptyOutput
    shown_params = frozenset({"provider", "instance_id", "slug", "resource_ids"})
    undoable = False  # destroying a destroy is not a thing
    thin = True

    def command(self, params: DestroyParams) -> DestroyBareInstance:
        return DestroyBareInstance(instance_id=params.instance_id, slug=params.slug, resource_ids=params.resource_ids)

    def output_from(self, value: object) -> EmptyOutput:
        # Unreachable parks the run (never caught here); only a DESTROYED the provider returned succeeds.
        outcome = _expect(value, DestroyOutcome, verb=self.verb)
        if outcome.status is not DestroyStatus.DESTROYED:
            raise _refuse(self.verb, f"provider answered {outcome.status}", ErrorCode.SCRIPT_FAILED)
        return EmptyOutput()
