"""tests/conformance/test_c26_size_equivalents.py -- C-26 (DR-0061): a refused droplet size is replaced by an
equivalent, within a cost limit, for clusters (``CreateInstance``) and instances (``CreateBareInstance``).

The fake DigitalOcean API refuses sizes with the 422 the real one gives, and lists sizes as it does. Fault
injection is at the transport seam (``FakeDigitalOceanBackend.intercept``); no Mock, no patch.
"""

from __future__ import annotations

import httpx
import pytest

from seedpod.core.cluster_spec import ClusterConfiguration, ClusterSpecification, NodeSpecification
from seedpod.core.errors import (
    ErrorCode,
    InfrastructureUnreachableError,
    PermanentError,
    TransientError,
)
from seedpod.providers.contract import (
    RESOURCE_ALLOCATED,
    SIZE_SUBSTITUTED,
    CreateBareInstance,
    CreateInstance,
    Progress,
    Result,
)
from seedpod.providers.digitalocean import DigitalOceanConfig, DigitalOceanProvider
from tests.conformance._support import drain
from tests.conformance.fake_digitalocean import FakeDigitalOceanBackend, FakeDigitalOceanTransport
from tests.conformance.harness import Fault

PREFERRED, AMD, INTEL = "s-4vcpu-8gb", "s-4vcpu-8gb-amd", "s-4vcpu-8gb-intel"
LIST = [PREFERRED, AMD, INTEL]
_MESSAGE = "Size is not available in this region."


def provider(backend, *, mapping=None, limit=0.0, faults=()):
    config = DigitalOceanConfig(
        api_token="do-token-1234",  # pragma: allowlist secret
        region_mapping={"europe-west": "ams3"},
        node_size_mapping={"4,8": LIST, "2,4": "s-2vcpu-4gb", "4,16": ["s-4vcpu-8gb", "s-4vcpu-16gb-amd"]} if mapping is None else mapping,
        size_fallback_max_price_increase_percent=limit,
    )
    return DigitalOceanProvider(config, httpx.AsyncClient(transport=FakeDigitalOceanTransport(backend, frozenset(faults))))


def cluster(cpu=4, memory_gb=8) -> CreateInstance:
    return CreateInstance(
        cluster_uuid="c-1", slug="demo", pod_cidr="10.42.7.0/24", service_cidr="10.43.7.0/24",
        spec=ClusterSpecification(
            node_specification=NodeSpecification(cpu_cores=cpu, memory_gb=memory_gb, region_hint="europe-west"),
            cluster_config=ClusterConfiguration(),
        ),
        tags=("cluster-uuid:c-1", "cluster-demo"),
    )


def instance(**kw) -> CreateBareInstance:
    fields = {
        "instance_id": "i-1", "slug": "box", "image": "ubuntu-22-04-x64", "vcpu": 4, "memory_mb": 8192,
        "provider_size": PREFERRED, "equivalents": (AMD, INTEL),
    }
    return CreateBareInstance(**{**fields, **kw})


def posts(backend) -> list[str]:
    return [size for method, route, size in backend.requests if (method, route) == ("POST", "/droplets")]


def size_reads(backend) -> int:
    return sum(1 for method, route, _ in backend.requests if (method, route) == ("GET", "/sizes"))


def price(backend, slug, monthly):
    entry = next(s for s in backend.sizes if s["slug"] == slug)
    entry["price_monthly"], entry["price_hourly"] = monthly, round(monthly / 672, 5)


def refuse(backend, *slugs):
    backend.refused_sizes.update(slugs)


def refused_by_the_api_with_a_422(backend):
    """The 2026-12-17 outage: ams3 stops offering s-4vcpu-8gb. The size list still names it."""
    refuse(backend, PREFERRED)


def value(events):
    return next(e.value for e in events if isinstance(e, Result))


def substitution(events) -> Progress | None:
    return next((e for e in events if isinstance(e, Progress) and e.phase == SIZE_SUBSTITUTED), None)


# ---- the preferred size is accepted -----------------------------------------------------------------------


@pytest.mark.parametrize("kind", ["cluster", "instance"])
async def test_an_accepted_preferred_size_makes_one_post_and_no_size_request(kind):
    backend = FakeDigitalOceanBackend()
    refuse(backend, AMD)  # a refused equivalent changes nothing: it is never asked
    events = await drain(provider(backend, limit=50), cluster() if kind == "cluster" else instance())
    assert posts(backend) == [PREFERRED] and size_reads(backend) == 0
    assert value(events).provider_size == PREFERRED and substitution(events) is None
    assert [e.phase for e in events if isinstance(e, Progress)] == [RESOURCE_ALLOCATED]
    (droplet,) = backend.droplets.values()
    assert droplet["size_slug"] == PREFERRED


async def test_the_preferred_size_is_tried_even_when_the_size_list_says_it_is_gone():
    """The lists are not reliable proof (DR-0061 note, 2026-12-21): fra1 listed a size and still refused it."""
    backend = FakeDigitalOceanBackend()
    backend.sizes = [s for s in backend.sizes if s["slug"] != PREFERRED]  # not listed, and not refused
    events = await drain(provider(backend), cluster())
    assert posts(backend) == [PREFERRED] and value(events).provider_size == PREFERRED and size_reads(backend) == 0


# ---- the preferred size is refused: an equivalent is used ---------------------------------------------------


@pytest.mark.parametrize("kind", ["cluster", "instance"])
async def test_a_refused_preferred_size_is_replaced_by_the_first_equivalent_within_the_limit(kind):
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    events = await drain(provider(backend, limit=20), cluster() if kind == "cluster" else instance())  # $56 against $48
    assert posts(backend) == [PREFERRED, AMD] and size_reads(backend) == 1
    assert value(events).provider_size == AMD
    (droplet,) = backend.droplets.values()
    assert droplet["size_slug"] == AMD
    phases = [e.phase for e in events if isinstance(e, Progress)]
    assert phases == [RESOURCE_ALLOCATED, SIZE_SUBSTITUTED]  # the ids first: a crash after the POST can still compensate
    event = substitution(events)
    assert event.data == {
        "preferred_size": PREFERRED, "size_used": AMD, "preferred_price_hourly": 0.07143, "price_hourly": 0.08333,
    }
    assert "do-token-1234" not in repr(events)  # sizes and prices only, never the token


async def test_the_size_list_is_read_once_with_per_page_200_and_only_after_the_422():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    seen: list[str] = []

    def spy(request: httpx.Request):
        if request.url.path == "/v2/sizes":
            seen.append(str(request.url.query, "ascii"))

    backend.intercept = spy
    await drain(provider(backend, limit=20), instance())
    assert seen == ["per_page=200"]
    asked = [(m, r) for m, r, _ in backend.requests if (m, r) in (("POST", "/droplets"), ("GET", "/sizes"))]
    assert asked == [("POST", "/droplets"), ("GET", "/sizes"), ("POST", "/droplets")]


async def test_equivalents_are_tried_in_the_order_given():
    backend = FakeDigitalOceanBackend()
    refuse(backend, PREFERRED, INTEL)
    price(backend, INTEL, 48)
    price(backend, AMD, 48)
    await drain(provider(backend), instance(equivalents=(INTEL, AMD)))
    assert posts(backend) == [PREFERRED, INTEL, AMD]  # the first equivalent was refused, the second made


async def test_a_size_the_region_lists_but_refuses_moves_on_to_the_next():
    backend = FakeDigitalOceanBackend()
    refuse(backend, PREFERRED, AMD)
    price(backend, AMD, 48)
    price(backend, INTEL, 48)
    events = await drain(provider(backend), cluster())
    assert posts(backend) == [PREFERRED, AMD, INTEL] and value(events).provider_size == INTEL
    assert len(backend.droplets) == 1  # a 422 makes no droplet


# ---- candidates that are skipped ----------------------------------------------------------------------------


async def test_a_candidate_over_the_cost_limit_is_skipped_and_never_posted():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    price(backend, INTEL, 48)  # AMD is $56 (+16.7 %), Intel is the same price
    events = await drain(provider(backend, limit=0), cluster())
    assert posts(backend) == [PREFERRED, INTEL] and value(events).provider_size == INTEL


async def test_a_candidate_exactly_at_the_limit_is_kept():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    price(backend, AMD, 48)
    events = await drain(provider(backend, limit=0), instance())  # an equal price passes at 0
    assert value(events).provider_size == AMD


async def test_a_smaller_candidate_is_skipped():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    backend.sizes.append({**next(s for s in backend.sizes if s["slug"] == AMD), "slug": "s-2vcpu-8gb-amd", "vcpus": 2})
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend, limit=500), instance(equivalents=("s-2vcpu-8gb-amd",)))
    assert posts(backend) == [PREFERRED] and "s-2vcpu-8gb-amd: skipped, 2 vCPUs, fewer than the preferred size's 4" in str(err.value)


async def test_a_cluster_candidate_below_the_mapping_key_is_skipped_even_if_the_preferred_size_is_too():
    """The shipped `"4,16": "c-4"` was wrong: 8 GB. The key asks for 16 GB, so an 8 GB equivalent is no help."""
    backend = FakeDigitalOceanBackend()
    refuse(backend, PREFERRED)
    mapping = {"4,16": [PREFERRED, AMD]}  # both have 8 GB
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend, mapping=mapping, limit=50), cluster(4, 16))
    assert posts(backend) == [PREFERRED]
    assert f"{AMD}: skipped, 8192 MB of memory, less than the 16384 MB asked for" in str(err.value)


async def test_an_instance_candidate_below_the_templates_size_is_skipped():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend, limit=50), instance(memory_mb=16384))  # the template size says 16 GB
    assert posts(backend) == [PREFERRED] and "less than the 16384 MB asked for" in str(err.value)


async def test_a_candidate_that_is_unavailable_or_not_in_the_region_is_skipped():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    next(s for s in backend.sizes if s["slug"] == AMD)["available"] = False
    next(s for s in backend.sizes if s["slug"] == INTEL)["regions"] = ["fra1"]
    price(backend, AMD, 48)
    price(backend, INTEL, 48)
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend), instance(region="ams3"))
    assert posts(backend) == [PREFERRED]
    text = str(err.value)
    assert f"{AMD}: skipped, not available" in text and f"{INTEL}: skipped, not offered in ams3" in text


async def test_a_preferred_size_missing_from_the_list_keeps_no_equivalent():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    backend.sizes = [s for s in backend.sizes if s["slug"] != PREFERRED]
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend, limit=100), cluster())
    assert err.value.code == ErrorCode.CAPACITY and posts(backend) == [PREFERRED] and size_reads(backend) == 1
    assert "nothing to compare with" in str(err.value) and backend.droplets == {}


# ---- everything refused ---------------------------------------------------------------------------------------


@pytest.mark.parametrize("kind", ["cluster", "instance"])
async def test_when_every_size_is_refused_or_skipped_the_error_names_each_size_and_its_answer(kind):
    backend = FakeDigitalOceanBackend()
    refuse(backend, PREFERRED, INTEL)
    price(backend, INTEL, 48)
    # AMD is $56 and the limit is 0: skipped. INTEL is the same price, and refused.
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend, limit=0), cluster() if kind == "cluster" else instance())
    assert err.value.code == ErrorCode.CAPACITY and err.value.provider == "digitalocean"
    text = str(err.value)
    assert f"{PREFERRED}: {_MESSAGE}" in text and f"{INTEL}: {_MESSAGE}" in text
    assert f"{AMD}: skipped, costs more than the limit of +0 %" in text and "+16.66 %" in text
    assert text.index(PREFERRED) < text.index(AMD) < text.index(INTEL)  # the order of the list
    assert err.value.detail["status"] == "422" and err.value.detail["message"] == _MESSAGE
    assert posts(backend) == [PREFERRED, INTEL] and backend.droplets == {}


async def test_a_size_with_no_equivalents_fails_as_before_with_no_size_request():
    backend = FakeDigitalOceanBackend()
    refuse(backend, "s-2vcpu-4gb")
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend), cluster(2, 4))
    assert err.value.code == ErrorCode.CAPACITY and err.value.detail == {"status": "422", "message": _MESSAGE}
    assert str(err.value) == f"digitalocean.create_instance: {_MESSAGE}"
    assert size_reads(backend) == 0 and posts(backend) == ["s-2vcpu-4gb"]


async def test_a_string_in_the_mapping_is_a_list_of_one():
    backend = FakeDigitalOceanBackend()
    refuse(backend, PREFERRED)
    with pytest.raises(PermanentError):
        await drain(provider(backend, mapping={"4,8": PREFERRED}, limit=500), cluster())
    assert size_reads(backend) == 0


async def test_a_droplet_limit_422_tries_the_equivalents_and_fails_the_same_way():
    """Seedpod does not read the 422 message (DR-0061 decision 4)."""
    backend = FakeDigitalOceanBackend()
    backend.intercept = lambda r: httpx.Response(
        422, json={"id": "unprocessable_entity", "message": "droplet limit exceeded"}
    ) if r.method == "POST" and r.url.path == "/v2/droplets" else None
    price(backend, AMD, 48)
    price(backend, INTEL, 48)
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend), instance())
    assert err.value.code == ErrorCode.CAPACITY and "droplet limit exceeded" in str(err.value)
    assert posts(backend) == [PREFERRED, AMD, INTEL]


# ---- failures that are not a 422 ----------------------------------------------------------------------------


@pytest.mark.parametrize("status", [500, 401, 403, 429])
async def test_the_size_list_failing_after_a_422_fails_with_capacity_and_says_the_sizes_could_not_be_read(status):
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    backend.intercept = lambda r: httpx.Response(status, json={"id": "x", "message": "no"}) if r.url.path == "/v2/sizes" else None
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend, limit=500), instance())
    assert err.value.code == ErrorCode.CAPACITY
    assert f"{PREFERRED}: {_MESSAGE}" in str(err.value)
    assert f"the sizes could not be read (HTTP {status})" in str(err.value)  # a 403 is a token without the scope, not a stock-out
    assert posts(backend) == [PREFERRED] and backend.droplets == {}


async def test_a_size_list_that_is_not_a_list_is_unreadable_too():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    backend.intercept = lambda r: httpx.Response(200, json={"sizes": "none"}) if r.url.path == "/v2/sizes" else None
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend, limit=500), instance())
    assert "the sizes could not be read (HTTP 200, but the answer is not a list of sizes)" in str(err.value)
    assert posts(backend) == [PREFERRED]


def _timeout_on(method: str, path: str, *, nth: int = 1):
    """The ``nth`` request with this method and path times out."""
    seen = {"n": 0}

    def intercept(request: httpx.Request):
        if request.url.path == path and request.method == method:
            seen["n"] += 1
            if seen["n"] == nth:
                raise httpx.ConnectTimeout("simulated DO API timeout", request=request)
        return None

    return intercept


@pytest.mark.parametrize("kind", ["cluster", "instance"])
async def test_an_unreachable_api_on_an_equivalents_post_stays_unreachable_and_never_becomes_capacity(kind):
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    backend.intercept = _timeout_on("POST", "/v2/droplets", nth=2)  # the preferred POST answers 422; the equivalent's times out
    with pytest.raises(InfrastructureUnreachableError) as err:
        await drain(provider(backend, limit=20), cluster() if kind == "cluster" else instance())
    assert err.value.code == ErrorCode.API_TIMEOUT and not isinstance(err.value, PermanentError)
    assert posts(backend) == [PREFERRED, AMD]  # the stop is at the unknown answer; no third size is tried


async def test_an_unreachable_api_on_the_size_list_stays_unreachable():
    """The preferred POST said 422, but the list could not be asked: not "refused everywhere"."""
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    backend.intercept = _timeout_on("GET", "/v2/sizes")
    with pytest.raises(InfrastructureUnreachableError):
        await drain(provider(backend, limit=20), instance())
    assert posts(backend) == [PREFERRED] and backend.droplets == {}


async def test_an_unreachable_api_on_the_preferred_post_is_unreachable_with_no_size_request():
    backend = FakeDigitalOceanBackend()
    backend.intercept = _timeout_on("POST", "/v2/droplets")
    with pytest.raises(InfrastructureUnreachableError):
        await drain(provider(backend, limit=20), instance())
    assert size_reads(backend) == 0


async def test_a_non_422_failure_on_an_equivalents_post_is_classified_as_ever_and_stops_the_selection():
    backend = FakeDigitalOceanBackend()
    refuse(backend, PREFERRED)
    price(backend, AMD, 48)
    price(backend, INTEL, 48)
    backend.intercept = lambda r: (
        httpx.Response(500, json={"id": "server_error", "message": "boom"})
        if r.method == "POST" and r.url.path == "/v2/droplets" and json_size(r) == AMD else None
    )
    with pytest.raises(TransientError) as err:
        await drain(provider(backend), instance())
    assert err.value.code == ErrorCode.API_5XX and posts(backend) == [PREFERRED, AMD]  # INTEL is not tried


def json_size(request: httpx.Request) -> str | None:
    import json

    return json.loads(request.content or b"{}").get("size")


async def test_a_wrong_token_on_an_equivalents_post_is_auth_not_capacity():
    backend = FakeDigitalOceanBackend()
    refuse(backend, PREFERRED)
    price(backend, AMD, 48)
    backend.intercept = lambda r: (
        httpx.Response(401, json={"id": "unauthorized", "message": "Unable to authenticate you."})
        if r.method == "POST" and r.url.path == "/v2/droplets" and json_size(r) == AMD else None
    )
    with pytest.raises(PermanentError) as err:
        await drain(provider(backend), instance())
    assert err.value.code == ErrorCode.AUTH


# ---- re-invocation adopts the droplet and reports ITS size -----------------------------------------------------


async def test_a_cluster_create_that_adopts_a_droplet_reports_that_droplets_size_not_the_preferred_one():
    backend = FakeDigitalOceanBackend()
    droplet = backend.create_droplet({"name": "k3s-demo", "size": AMD, "tags": ["cluster-uuid:c-1"]})
    events = await drain(provider(backend), cluster())
    assert value(events).adopted_existing and value(events).provider_size == AMD
    assert str(droplet["id"]) == value(events).resource_ids["droplet_id"]
    assert posts(backend) == [] and size_reads(backend) == 0 and substitution(events) is None


async def test_an_instance_create_that_adopts_a_droplet_reports_that_droplets_size():
    backend = FakeDigitalOceanBackend()
    backend.create_droplet({"name": "spi-box", "size": INTEL, "tags": ["seedpod-instance", "instance-uuid:i-1"]})
    events = await drain(provider(backend), instance())
    assert value(events).adopted_existing and value(events).provider_size == INTEL
    assert posts(backend) == [] and size_reads(backend) == 0


async def test_a_second_create_after_a_substitution_adopts_the_equivalent_and_makes_no_second_droplet():
    backend = FakeDigitalOceanBackend()
    refused_by_the_api_with_a_422(backend)
    p = provider(backend, limit=20)
    first = value(await drain(p, instance()))
    second = value(await drain(p, instance()))
    assert (first.provider_size, second.provider_size) == (AMD, AMD)
    assert (first.adopted_existing, second.adopted_existing) == (False, True)
    assert len(backend.droplets) == 1


# ---- a faulted API, through the generic faults ----------------------------------------------------------------------


async def test_an_unreachable_api_is_unreachable_from_the_first_request():
    backend = FakeDigitalOceanBackend()
    with pytest.raises(InfrastructureUnreachableError):
        await drain(provider(backend, faults=(Fault.UNREACHABLE,)), instance())
    assert backend.droplets == {}
