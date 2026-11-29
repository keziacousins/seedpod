"""The boot payload and a template's secrets (DR-0057 decision 6, DR-0059 decisions 2 and 4). Pure."""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from seedpod.core.instance_template import (
    BOOT_PAYLOAD_PATH,
    InstanceSize,
    InstanceTemplate,
    build_boot_payload,
)

KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA user@host"
_BASE = {
    "provider": "tart", "image": "img", "ssh_user": "admin", "entrypoint": "/opt/boot",
    "sizes": {"small": InstanceSize(vcpu=1, memory_mb=512)}, "lease_seconds": 60, "max_lifetime_seconds": 600,
}


def test_the_payload_always_has_a_slug_and_a_secrets_object():
    assert json.loads(build_boot_payload(ssh_public_key=KEY)) == {"ssh_public_key": KEY, "slug": "", "secrets": {}}
    payload = build_boot_payload(ssh_public_key=KEY, slug="box", secrets={"GH_TOKEN": "v"})
    assert json.loads(payload) == {"ssh_public_key": KEY, "slug": "box", "secrets": {"GH_TOKEN": "v"}}


def test_the_payload_is_on_tmpfs():
    assert BOOT_PAYLOAD_PATH == "/run/seedpod-boot/payload.json"


@pytest.mark.parametrize("name", ["gh_token", "1X", "A B", "../X", "X" * 65, ""])
def test_a_secret_name_becomes_a_file_name_so_it_stays_plain(name):
    with pytest.raises(ValueError, match="secret name"):
        build_boot_payload(ssh_public_key=KEY, secrets={name: "v"})
    with pytest.raises(ValidationError):
        InstanceTemplate(**_BASE, secrets=(name,), environment="mapco")


def test_a_template_with_secrets_names_its_environment():
    with pytest.raises(ValidationError, match="names its environment"):
        InstanceTemplate(**_BASE, secrets=("GH_TOKEN",))
    with pytest.raises(ValidationError, match="twice"):
        InstanceTemplate(**_BASE, secrets=("GH_TOKEN", "GH_TOKEN"), environment="mapco")
    assert InstanceTemplate(**_BASE).environment is None  # the templates that exist today still load
    assert InstanceTemplate(**_BASE, secrets=("GH_TOKEN",), environment="mapco").secrets == ("GH_TOKEN",)
