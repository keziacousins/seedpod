"""The shape of an instance template, and the pure rules for boot data (DR-0055 decisions 5 and 8,
DR-0057 decision 6, DR-0059).

A template is the ONLY source of an image: a request names a template and a size from its list, and
never supplies an image or an entrypoint. ``app/factory.py``'s ``load_instance_templates`` reads the
files. A size's hourly price and a template's lease bounds are what admission reads
(``api/routers/instances.py``). No IO.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

__all__ = [
    "BOOT_PAYLOAD_DIR",
    "BOOT_PAYLOAD_PATH",
    "InstanceSize",
    "SizeEquivalent",
    "InstanceTemplate",
    "SECRETS_DIR",
    "SECRET_NAME",
    "build_boot_payload",
    "validate_entrypoint",
]

# Fixed by seedpod: the entrypoint is handed this path as its one argument. On tmpfs, and removed
# when the entrypoint exits, because the payload can hold secrets (DR-0059 decision 1).
BOOT_PAYLOAD_DIR = "/run/seedpod-boot"
BOOT_PAYLOAD_PATH = f"{BOOT_PAYLOAD_DIR}/payload.json"

# An absolute path of plain components: no spaces, no shell characters, no `.`/`..` component.
_ENTRYPOINT = re.compile(r"(?:/[A-Za-z0-9_][A-Za-z0-9_.+-]*)+")
# ONE authorized_keys line. `[ -~]` is printable ASCII, so a newline (a second key) cannot match.
_SSH_KEY = re.compile(
    r"(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com) "
    r"[A-Za-z0-9+/]+={0,3}(?: [ -~]*)?"
)


# These two reach a command line as arguments, so neither may start with `-`.
_SSH_USER = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]*")
_IMAGE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/:@-]*")
# Where the base image's entrypoint writes each boot secret, as /run/seedpod/secrets/{NAME} (DR-0057
# decision 4). Seedpod reports it to the requester; it never writes there itself.
SECRETS_DIR = "/run/seedpod/secrets"
# A boot secret's name: it becomes a file name, /run/seedpod/secrets/{NAME}, so it stays plain.
SECRET_NAME = r"^[A-Z][A-Z0-9_]{0,63}$"
_SECRET_NAME = re.compile(SECRET_NAME)
_PROVIDER_NAME = r"^[a-z0-9-]+$"  # a droplet size or a region: it goes into a JSON body, not argv, but stay plain


def _validate_ssh_user(value: str) -> str:
    if len(value) > 64 or _SSH_USER.fullmatch(value) is None:
        raise ValueError(f"{value!r} is not an SSH user")
    return value


def _validate_image(value: str) -> str:
    if len(value) > 255 or _IMAGE.fullmatch(value) is None:
        raise ValueError(f"{value!r} is not an image reference")
    return value


def validate_entrypoint(path: str) -> str:
    if not isinstance(path, str) or len(path) > 255 or _ENTRYPOINT.fullmatch(path) is None:
        raise ValueError(f"{path!r} is not an entrypoint: use an absolute path of letters, digits and _.+- only")
    return path


def build_boot_payload(
    *, ssh_public_key: str, slug: str = "", secrets: Mapping[str, str] | None = None
) -> bytes:
    """The payload (DR-0059 decision 2): the requester's SSH public key, the slug, and the boot
    secrets by name. ``secrets`` is ``{}`` when the request names none. The result can hold secret
    values: never log it, never persist it."""
    if not isinstance(ssh_public_key, str) or len(ssh_public_key) > 8192 or _SSH_KEY.fullmatch(ssh_public_key) is None:
        raise ValueError("not a single-line OpenSSH public key")
    secrets = dict(secrets or {})
    for name, value in secrets.items():
        if _SECRET_NAME.fullmatch(name) is None:
            raise ValueError(f"{name!r} is not a secret name")
        if not isinstance(value, str):
            raise ValueError(f"secret {name} is not a string")
    return json.dumps({"ssh_public_key": ssh_public_key, "slug": slug, "secrets": secrets}, sort_keys=True).encode()


class SizeEquivalent(BaseModel):
    """A droplet size that may stand in for a template size when DigitalOcean refuses the first one
    (DR-0061 decision 6). It names its own price, so the droplet that is billed is still one the template
    names (DR-0056 decision 2)."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    provider_size: str = Field(pattern=_PROVIDER_NAME)
    hourly_price: float = Field(ge=0, allow_inf_nan=False)


class InstanceSize(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    vcpu: int = Field(gt=0)
    memory_mb: int = Field(gt=0)
    disk_gb: int | None = Field(default=None, gt=0)  # None leaves the image's disk
    hourly_price: float | None = Field(default=None, ge=0)  # None: admission refuses the size (decision 6)
    provider_size: str | None = Field(default=None, pattern=_PROVIDER_NAME)  # DigitalOcean: the droplet size (DR-0056)
    # DR-0061 decision 6, in the order to try them. DigitalOcean only. The cost limit is the provider's
    # (`size_fallback`), so `app/factory.py` checks each price against it when the templates load.
    equivalents: tuple[SizeEquivalent, ...] = ()

    def admission_price(self) -> float | None:
        """What admission counts before the create: the highest hourly price of the size and its equivalents
        (DR-0061 decision 6), because the create may use any of them. ``None`` if the size has no price."""
        if self.hourly_price is None:
            return None
        return max((self.hourly_price, *(e.hourly_price for e in self.equivalents)))

    def price_of(self, provider_size: str | None) -> float | None:
        """The template's own price for a droplet size it names (the size or one of its equivalents), else
        ``None``: a droplet size the template does not name has no price here."""
        if provider_size is None:
            return None
        if provider_size == self.provider_size:
            return self.hourly_price
        return next((e.hourly_price for e in self.equivalents if e.provider_size == provider_size), None)


class InstanceTemplate(BaseModel):
    """``config/instance-templates/{name}.yml``. ``ssh_user`` is the user seedpod logs in as;
    ``entrypoint`` is the program, inside the image, that consumes the boot payload."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    provider: str
    image: str
    ssh_user: str
    entrypoint: str
    sizes: dict[str, InstanceSize] = Field(min_length=1)
    region: str | None = Field(default=None, pattern=_PROVIDER_NAME)  # None: the provider's default region
    lease_seconds: int = Field(gt=0)  # the default lease (decision 7)
    max_lifetime_seconds: int = Field(gt=0)  # `hard_expires_at` is this long after creation
    # DR-0057 decision 6: the secret names a request may ask for. DR-0059 decision 4: a template with
    # secrets names the one environment it may boot in, so its image never gets another project's.
    secrets: tuple[Annotated[str, Field(pattern=SECRET_NAME)], ...] = ()
    environment: str | None = None
    # What the requester logs in as: the image's user, not `ssh_user` (seedpod's boot login).
    login_user: str = "agent"
    # Shown by `GET /api/instance-templates`, for notes from the config repository.
    description: str | None = Field(default=None, max_length=2000)

    _entrypoint_is_safe = field_validator("entrypoint")(validate_entrypoint)
    _ssh_user_is_safe = field_validator("ssh_user", "login_user")(_validate_ssh_user)
    _image_is_safe = field_validator("image")(_validate_image)

    @model_validator(mode="after")
    def _lease_fits_lifetime(self) -> InstanceTemplate:
        if self.max_lifetime_seconds < self.lease_seconds:
            raise ValueError("max_lifetime_seconds must be at least lease_seconds")
        return self

    @model_validator(mode="after")
    def _secrets_name_an_environment(self) -> InstanceTemplate:
        if self.secrets and self.environment is None:
            raise ValueError("a template that lists secrets names its environment (DR-0059 decision 4)")
        if len(set(self.secrets)) != len(self.secrets):
            raise ValueError("a secret name is listed twice")
        return self

    @model_validator(mode="after")
    def _digitalocean_sizes_are_named(self) -> InstanceTemplate:
        if self.provider == "digitalocean" and any(size.provider_size is None for size in self.sizes.values()):
            raise ValueError("a digitalocean template names a provider_size for every size (DR-0056)")
        return self

    @model_validator(mode="after")
    def _equivalents_are_digitalocean_priced_and_distinct(self) -> InstanceTemplate:
        """DR-0061 decision 6. The price limit is the provider's, so ``app/factory.py`` checks that one."""
        for name, size in self.sizes.items():
            if not size.equivalents:
                continue
            if self.provider != "digitalocean":
                raise ValueError(f"size {name!r}: equivalents are for a digitalocean template, not {self.provider!r}")
            if size.hourly_price is None:
                raise ValueError(f"size {name!r}: a size with equivalents names its own hourly_price (DR-0061)")
            slugs = [size.provider_size, *(e.provider_size for e in size.equivalents)]
            repeated = sorted({slug for slug in slugs if slugs.count(slug) > 1})
            if repeated:
                raise ValueError(f"size {name!r}: {repeated} is named twice among provider_size and its equivalents")
        return self
