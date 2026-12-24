"""C-29 (DR-0075): the price and the size's figures of a create come from the droplet DigitalOcean answers
with, and ``ListSizes`` reads the size list. Fault injection at the transport seam only."""

from __future__ import annotations

import httpx
import pytest

from seedpod.core.errors import InfrastructureUnreachableError, PermanentError, TransientError
from seedpod.providers.contract import BareInstanceCreated, InstanceCreated, ListSizes, Result
from tests.conformance._support import drain
from tests.conformance.fake_digitalocean import FakeDigitalOceanBackend
from tests.conformance.harness import Fault
from tests.conformance.test_c26_size_equivalents import cluster, instance, provider


async def _result(backend, command):
    (value,) = [e.value for e in await drain(provider(backend), command) if isinstance(e, Result)]
    return value


def _figures(value):
    return value.hourly_price, value.vcpus, value.memory_mb, value.disk_gb


def _size(backend, slug):
    return next(s for s in backend.sizes if s["slug"] == slug)


@pytest.mark.parametrize(("command", "kind"), [(cluster, InstanceCreated), (instance, BareInstanceCreated)])
async def test_a_create_carries_the_price_and_figures_of_the_droplet_with_no_extra_request(command, kind):
    backend = FakeDigitalOceanBackend()
    value = await _result(backend, command())
    size = _size(backend, "s-4vcpu-8gb")
    assert isinstance(value, kind)
    assert _figures(value) == (size["price_hourly"], size["vcpus"], size["memory"], size["disk"])
    assert not [r for r in backend.requests if r[1] == "/sizes"]


@pytest.mark.parametrize("command", [cluster, instance])
async def test_an_adopted_droplet_gives_its_own_price_and_figures(command):
    backend = FakeDigitalOceanBackend()
    first = await _result(backend, command())
    again = await _result(backend, command())
    assert again.adopted_existing and _figures(again) == _figures(first)


@pytest.mark.parametrize("command", [cluster, instance])
@pytest.mark.parametrize("bad", [None, True, -1, "8", float("nan")], ids=repr)
async def test_an_unusable_value_is_none_and_never_fails_the_create(command, bad):
    backend = FakeDigitalOceanBackend()
    entry = _size(backend, "s-4vcpu-8gb")
    if bad != bad:  # NaN is not JSON: the price is simply absent
        del entry["price_hourly"]
        entry["vcpus"] = entry["memory"] = entry["disk"] = None
    else:
        entry["price_hourly"] = entry["vcpus"] = entry["memory"] = entry["disk"] = bad
    assert _figures(await _result(backend, command())) == (None, None, None, None)


async def test_list_sizes_answers_the_usable_entries():
    backend = FakeDigitalOceanBackend()
    backend.sizes.append({"slug": "broken"})
    value = await _result(backend, ListSizes())
    assert {s.slug for s in value} == {s["slug"] for s in backend.sizes} - {"broken"}
    assert {s.slug: s.price_hourly for s in value}["s-4vcpu-8gb"] == _size(backend, "s-4vcpu-8gb")["price_hourly"]


@pytest.mark.parametrize(
    ("fault", "error"),
    [(Fault.UNREACHABLE, InfrastructureUnreachableError), (Fault.AUTH, PermanentError), (Fault.RATE_LIMIT, TransientError)],
)
async def test_list_sizes_raises_and_never_answers_an_empty_list(fault, error):
    with pytest.raises(error):
        await drain(provider(FakeDigitalOceanBackend(), faults=(fault,)), ListSizes())


async def test_an_answer_that_is_not_a_size_list_is_cannot_tell():
    backend = FakeDigitalOceanBackend()
    backend.intercept = lambda request: httpx.Response(200, json={"sizes": "nope"})
    with pytest.raises(InfrastructureUnreachableError):
        await drain(provider(backend), ListSizes())
