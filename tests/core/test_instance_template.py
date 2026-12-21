"""The boot payload and a template's secrets (DR-0057 decision 6, DR-0059 decisions 2 and 4). Pure."""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from seedpod.core.instance_template import (
    BOOT_PAYLOAD_PATH,
    InstanceSize,
    InstanceTemplate,
    SizeEquivalent,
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


# ---- DR-0061 decision 6: a size names its equivalents ----------------------------------------------------------

_DO = {**_BASE, "provider": "digitalocean"}


def _do_size(**over):
    fields = {"vcpu": 4, "memory_mb": 8192, "provider_size": "s-4vcpu-8gb", "hourly_price": 0.07143,
              "equivalents": (SizeEquivalent(provider_size="s-4vcpu-8gb-amd", hourly_price=0.08333),)}
    return InstanceSize(**{**fields, **over})


def test_a_digitalocean_size_can_name_equivalents_and_admission_counts_the_highest_price():
    template = InstanceTemplate(**{**_DO, "sizes": {"large": _do_size()}})
    size = template.sizes["large"]
    assert [e.provider_size for e in size.equivalents] == ["s-4vcpu-8gb-amd"]
    assert size.admission_price() == 0.08333  # the create may use either, so admission counts the dearer
    assert _do_size(equivalents=()).admission_price() == 0.07143
    cheaper = _do_size(equivalents=(SizeEquivalent(provider_size="s-4vcpu-8gb-x", hourly_price=0.05),))
    assert cheaper.admission_price() == 0.07143  # never below the size's own price
    assert InstanceSize(vcpu=1, memory_mb=1).admission_price() is None


def test_the_template_has_its_own_price_for_each_droplet_size_it_names_and_none_for_any_other():
    size = _do_size()
    assert size.price_of("s-4vcpu-8gb") == 0.07143 and size.price_of("s-4vcpu-8gb-amd") == 0.08333
    assert size.price_of("s-8vcpu-16gb") is None and size.price_of(None) is None


def test_an_equivalent_needs_a_droplet_size_and_a_price():
    with pytest.raises(ValidationError):
        SizeEquivalent(provider_size="s-4vcpu-8gb-amd")
    with pytest.raises(ValidationError):
        SizeEquivalent(hourly_price=0.1)
    with pytest.raises(ValidationError):
        SizeEquivalent(provider_size="S 1", hourly_price=0.1)
    for bad in (-0.1, float("nan"), float("inf")):
        with pytest.raises(ValidationError):
            SizeEquivalent(provider_size="s-4vcpu-8gb-amd", hourly_price=bad)
    with pytest.raises(ValidationError):  # nothing else rides along
        SizeEquivalent(provider_size="s-4vcpu-8gb-amd", hourly_price=0.1, vcpu=4)


def test_equivalents_are_refused_for_a_provider_that_is_not_digitalocean():
    with pytest.raises(ValidationError, match=r"size 'large': equivalents are for a digitalocean template, not 'tart'"):
        InstanceTemplate(**{**_BASE, "sizes": {"large": _do_size()}})


def test_a_size_with_equivalents_names_its_own_price():
    with pytest.raises(ValidationError, match=r"size 'large': a size with equivalents names its own hourly_price"):
        InstanceTemplate(**{**_DO, "sizes": {"large": _do_size(hourly_price=None)}})


@pytest.mark.parametrize(
    "equivalents",
    [
        ("s-4vcpu-8gb",),  # the size itself
        ("s-4vcpu-8gb-amd", "s-4vcpu-8gb-amd"),  # twice
    ],
)
def test_a_duplicate_among_the_size_and_its_equivalents_is_refused(equivalents):
    size = _do_size(equivalents=tuple(SizeEquivalent(provider_size=s, hourly_price=0.08) for s in equivalents))
    with pytest.raises(ValidationError, match=r"size 'large': \['s-4vcpu-8gb.*is named twice"):
        InstanceTemplate(**{**_DO, "sizes": {"large": size}})


def test_a_size_without_equivalents_is_unchanged_and_any_provider_may_omit_them():
    assert InstanceTemplate(**_BASE).sizes["small"].equivalents == ()
    assert InstanceTemplate(**{**_DO, "sizes": {"large": _do_size(equivalents=())}}).sizes["large"].equivalents == ()
