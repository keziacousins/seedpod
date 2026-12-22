"""DR-0061: how ``config/providers/digitalocean.yml`` and ``config/instance-templates/*.yml`` are loaded. A bad value
stops seedpod at startup and names the file. No mocks."""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml
from cryptography.fernet import Fernet

from seedpod.app.config import AppConfig
from seedpod.app.factory import (
    InvalidInstanceTemplate,
    InvalidProviderConfig,
    _digitalocean_config,
    _size_fallback_percent,
    load_instance_templates,
)


def _config(tmp_path: Path) -> AppConfig:
    return AppConfig(
        database_url=f"sqlite:///{tmp_path}/t.db", secret_key_dev=Fernet.generate_key().decode(), config_dir=tmp_path
    )


# ---- config/providers/digitalocean.yml ----------------------------------------------------------------------------


def test_the_shipped_mapping_gives_the_large_size_its_list_and_fixes_the_16_gb_size(test_config_dir, tmp_path):
    raw = yaml.safe_load((test_config_dir / "providers" / "digitalocean.yml").read_text())
    config = _digitalocean_config(_config(tmp_path), raw)
    assert config.node_size_mapping["4,8"] == ("s-4vcpu-8gb", "s-4vcpu-8gb-amd", "s-4vcpu-8gb-intel")
    assert config.node_size_mapping["4,16"] == ("s-4vcpu-16gb-amd",)  # c-4 has 8 GB
    assert config.node_size_mapping["2,4"] == ("s-2vcpu-4gb",)  # a string is a list of one
    assert config.size_fallback_max_price_increase_percent == 0.0  # the shipped default: no dearer size


def test_no_size_fallback_means_zero_and_a_number_is_read(tmp_path):
    assert _digitalocean_config(_config(tmp_path), {}).size_fallback_max_price_increase_percent == 0.0
    raw = {"size_fallback": {"max_price_increase_percent": 20}}
    assert _digitalocean_config(_config(tmp_path), raw).size_fallback_max_price_increase_percent == 20.0


@pytest.mark.parametrize(
    "mapping",
    [{"4,8": []}, {"4,8": ["s-4vcpu-8gb", "s-4vcpu-8gb"]}, {"4,8": ["s-4vcpu-8gb", 8]}, {"4,8": 8}, {"4,8": ""}, ["x"]],
)
def test_a_bad_node_size_mapping_stops_startup_and_names_the_file(tmp_path, mapping):
    with pytest.raises(InvalidProviderConfig, match="config/providers/digitalocean.yml: .*node_size_mapping"):
        _digitalocean_config(_config(tmp_path), {"node_size_mapping": mapping})


@pytest.mark.parametrize("bad", [-1, "20", "20%", None, True, [20], {"max_price_increase": 20}])
def test_a_bad_size_fallback_stops_startup_and_names_the_file(tmp_path, bad):
    raw = {"size_fallback": bad if isinstance(bad, dict) else {"max_price_increase_percent": bad}}
    with pytest.raises(InvalidProviderConfig, match="config/providers/digitalocean.yml: size_fallback"):
        _digitalocean_config(_config(tmp_path), raw)
    with pytest.raises(InvalidProviderConfig):
        _size_fallback_percent(raw)


def test_kind_and_tart_mappings_are_not_read_by_this_loader(test_config_dir):
    """Their `node_size_mapping` values are numbers and mappings: not strings, and not touched (DR-0061)."""
    from seedpod.app.factory import _kind_config, _tart_config

    kind = yaml.safe_load((test_config_dir / "providers" / "kind.yml").read_text())
    tart = yaml.safe_load((test_config_dir / "providers" / "tart.yml").read_text())
    assert _kind_config(kind).node_size_mapping and _tart_config(tart).node_size_mapping


# ---- config/instance-templates/*.yml ------------------------------------------------------------------------------

_TEMPLATE = """\
provider: digitalocean
image: ubuntu-22-04-x64
ssh_user: root
entrypoint: /opt/boot
sizes:
  large: {vcpu: 4, memory_mb: 8192, provider_size: s-4vcpu-8gb, hourly_price: 0.07143,
          equivalents: [{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}]}
lease_seconds: 60
max_lifetime_seconds: 600
"""


def _write(tmp_path, text, name="runner.yml"):
    (tmp_path / name).write_text(text)


def test_equivalents_load_and_a_price_at_the_limit_passes(tmp_path):
    _write(tmp_path, _TEMPLATE)
    template = load_instance_templates(tmp_path, max_price_increase_percent=20)["runner"]
    assert [e.provider_size for e in template.sizes["large"].equivalents] == ["s-4vcpu-8gb-amd"]  # +16.66 %
    exactly = _TEMPLATE.replace("0.08333", "0.07143")
    _write(tmp_path, exactly)
    assert load_instance_templates(tmp_path)["runner"]  # the default limit, 0: an equal price passes


def test_an_equivalent_over_the_limit_is_refused_and_the_error_names_the_file_the_size_and_the_equivalent(tmp_path):
    _write(tmp_path, _TEMPLATE)
    with pytest.raises(InvalidInstanceTemplate) as err:
        load_instance_templates(tmp_path)  # the default limit is 0
    text = str(err.value)
    assert text.startswith("runner.yml: ") and "size 'large'" in text and "'s-4vcpu-8gb-amd'" in text
    assert "+16.66 %" in text and "over the limit of 0 %" in text and "size_fallback.max_price_increase_percent" in text
    with pytest.raises(InvalidInstanceTemplate, match="runner.yml: size 'large'"):
        load_instance_templates(tmp_path, max_price_increase_percent=16)
    assert load_instance_templates(tmp_path, max_price_increase_percent=17)  # 16.66 % passes at 17


def test_an_error_in_another_file_names_that_file_and_the_good_file_does_not_hide_it(tmp_path):
    _write(tmp_path, _TEMPLATE.replace("0.08333", "0.07143"), "a-good.yml")
    _write(tmp_path, _TEMPLATE.replace("provider: digitalocean", "provider: tart"), "b-bad.yml")
    with pytest.raises(InvalidInstanceTemplate, match=r"b-bad.yml: size 'large': equivalents are for a digitalocean template"):
        load_instance_templates(tmp_path)


@pytest.mark.parametrize(
    ("edit", "says"),
    [
        (("provider: digitalocean", "provider: tart"), "equivalents are for a digitalocean template"),
        (("hourly_price: 0.07143,\n", "\n"), "a size with equivalents names its own hourly_price"),
        (("{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}", "{provider_size: s-4vcpu-8gb, hourly_price: 0.07143}"), "named twice"),
        (("{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}", "{provider_size: s-4vcpu-8gb-amd}"), "hourly_price"),
        (("{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}", "{hourly_price: 0.08333}"), "provider_size"),
        (("{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}", "{provider_size: 'S 1', hourly_price: 0.08333}"), "provider_size"),
    ],
)
def test_a_bad_equivalent_is_refused_and_the_error_names_the_file(tmp_path, edit, says):
    _write(tmp_path, _TEMPLATE.replace(*edit))
    with pytest.raises(InvalidInstanceTemplate, match="runner.yml: ") as err:
        load_instance_templates(tmp_path, max_price_increase_percent=100)
    assert says in str(err.value)


def test_the_templates_that_exist_today_still_load(tmp_path):
    _write(tmp_path, _TEMPLATE.replace(
        ", hourly_price: 0.07143,\n          equivalents: [{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}]}", "}"
    ))
    assert load_instance_templates(tmp_path)["runner"].sizes["large"].equivalents == ()
    assert load_instance_templates(tmp_path / "absent") == {}
