"""What a pod asks for and may use (DR-0076). Pure: no mocks, no IO."""

from __future__ import annotations

from decimal import Decimal

import pytest

from seedpod.core.resources import (
    ResourceAmounts,
    container_resources,
    parse_quantity,
    pod_resources,
    read_amounts,
)

MI = 1024**2


@pytest.mark.parametrize(
    ("text", "value"),
    [
        ("0", 0), ("4", 4), ("+4", 4), ("1.5", "1.5"), (".5", "0.5"), ("4.", 4), ("500m", "0.5"), ("250u", "0.00025"),
        ("100n", "1e-7"), ("1e3", 1000), ("1E3", 1000), ("12e-1", "1.2"), ("128M", 128 * 10**6), ("1k", 1000),
        ("1E", 10**18), ("128Mi", 128 * MI), ("1.5Gi", 1536 * MI), ("8123456Ki", 8123456 * 1024), ("1Ei", 2**60), (2, 2),
    ],
)
def test_a_quantity(text, value):
    assert parse_quantity(text) == Decimal(value)


@pytest.mark.parametrize("text", ["", "-1", "1 Gi", "1GiB", "lots", "1K", "1e", "1e999", "0x10", "NaN", "inf", "1" * 40, None, True, 1.5, [], {}])
def test_what_is_not_a_quantity(text):
    assert parse_quantity(text) is None


def test_amounts_round_up_and_zero_is_not_set():
    assert read_amounts({"cpu": "100u", "memory": "1500m"}) == ResourceAmounts(1, 2)
    assert read_amounts({"cpu": "0", "memory": "0"}) == ResourceAmounts(None, None)
    assert read_amounts({"cpu": "1", "nvidia.com/gpu": "1"}) == ResourceAmounts(1000, None)
    assert read_amounts(None) == ResourceAmounts()


@pytest.mark.parametrize("section", [{"cpu": "lots"}, {"memory": "-1"}, {"cpu": "1E"}, {"memory": "1Ei"}, [], "x", 7])
def test_an_amount_that_cannot_be_read_is_never_called_unset(section):
    assert read_amounts(section) is None


def _c(requests=None, limits=None, **more):
    return {"name": "c", "resources": {"requests": requests, "limits": limits}, **more}


def test_a_container():
    both = container_resources(_c({"cpu": "100m", "memory": "64Mi"}, {"memory": "128Mi"}))
    assert both == (ResourceAmounts(100, 64 * MI), ResourceAmounts(None, 128 * MI))
    assert container_resources({"name": "c"}) == (ResourceAmounts(), ResourceAmounts())
    assert container_resources(_c({"cpu": "?"}, {"cpu": "1"})) == (None, ResourceAmounts(1000))
    assert container_resources({"resources": "x"}) == (None, None)


def test_a_pod_is_the_sum_of_its_containers():
    spec = {"containers": [_c({"cpu": "100m", "memory": "64Mi"}, {"cpu": "1", "memory": "128Mi"}), _c({"cpu": "50m"}, {"cpu": "200m", "memory": "64Mi"})]}
    assert pod_resources(spec) == (ResourceAmounts(150, 64 * MI), ResourceAmounts(1200, 192 * MI))


def test_one_container_without_a_limit_leaves_the_pod_without_one():
    spec = {"containers": [_c(limits={"cpu": "1", "memory": "128Mi"}), _c(limits={"memory": "64Mi"})]}
    assert pod_resources(spec)[1] == ResourceAmounts(None, 192 * MI)


def test_an_init_container_counts_for_the_request_only_when_it_asks_for_more():
    app = _c({"cpu": "100m", "memory": "64Mi"}, {"memory": "128Mi"})
    spec = {"initContainers": [_c({"cpu": "1"}, {"memory": "1Gi"}), _c({"memory": "32Mi"})], "containers": [app]}
    assert pod_resources(spec) == (ResourceAmounts(1000, 64 * MI), ResourceAmounts(None, 128 * MI))


def test_a_sidecar_runs_beside_the_containers_and_beside_later_init_containers():
    sidecar = _c({"cpu": "100m"}, {"cpu": "200m"}, restartPolicy="Always")
    app = _c({"cpu": "300m"}, {"cpu": "500m"})
    assert pod_resources({"initContainers": [sidecar], "containers": [app]}) == (ResourceAmounts(400), ResourceAmounts(700))
    # A big init container after the sidecar has it running beside it. One before it does not.
    big = _c({"cpu": "1"})
    assert pod_resources({"initContainers": [sidecar, big], "containers": [app]})[0] == ResourceAmounts(1100)
    assert pod_resources({"initContainers": [big, sidecar], "containers": [app]})[0] == ResourceAmounts(1000)


def test_amounts_set_on_the_pod_itself_replace_the_sum_and_overhead_is_added():
    spec = {
        "containers": [_c({"cpu": "100m", "memory": "64Mi"})],
        "resources": {"requests": {"cpu": "2"}, "limits": {"memory": "1Gi"}},
        "overhead": {"cpu": "250m", "memory": "10Mi"},
    }
    assert pod_resources(spec) == (ResourceAmounts(2250, 74 * MI), ResourceAmounts(None, 1024 * MI))


@pytest.mark.parametrize("more", [{}, {"initContainers": None}, {"initContainers": []}, {"resources": None, "overhead": None}])
def test_nothing_set(more):
    assert pod_resources({"containers": [{"name": "c"}], **more}) == (ResourceAmounts(), ResourceAmounts())


@pytest.mark.parametrize("spec", [None, {}, {"containers": None}, {"containers": []}, {"containers": [None]}, {"containers": ""}, "x", [], {"containers": "x"}, {"containers": [7]}, {"containers": [{"resources": []}]}, {"containers": [_c({"cpu": "?"}, {"cpu": "?"})]}])
def test_a_spec_that_cannot_be_read_is_unknown_and_does_not_raise(spec):
    assert pod_resources(spec) == (None, None)
