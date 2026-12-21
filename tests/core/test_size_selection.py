"""DR-0061 decisions 2 and 3: which equivalents may stand in for a refused size. A pure function: no mocks."""

from __future__ import annotations

import math

import pytest

from seedpod.core.size_selection import (
    SizeInfo,
    check_percent,
    normalize_size_mapping,
    parse_size_fallback,
    price_increase_percent,
    select_equivalents,
    within_price_limit,
)

REGION = "ams3"


def size(slug, vcpus=4, memory_mb=8192, disk_gb=160, price=0.07143, *, available=True, regions=(REGION,)):
    return SizeInfo(slug, vcpus, memory_mb, disk_gb, price, available, tuple(regions))


def catalog(*sizes):
    return {s.slug: s for s in sizes}


PREFERRED = size("s-4vcpu-8gb")


def select(candidates, *sizes, limit=0.0, floor=(4, 8192), preferred="s-4vcpu-8gb"):
    return select_equivalents(
        preferred=preferred, candidates=candidates, sizes=catalog(PREFERRED, *sizes), region=REGION,
        floor_vcpus=floor[0], floor_memory_mb=floor[1], max_price_increase_percent=limit,
    )


def reasons(selection):
    return {s.slug: s.reason for s in selection.skipped}


# ---- the price rule ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("preferred", "candidate", "limit", "expected"),
    [
        (0.07143, 0.07143, 0, True),  # an equal price passes at 0
        (0.07143, 0.07142, 0, True),  # a lower price passes at 0
        (0.07143, 0.07144, 0, False),
        (0.07143, 0.08333, 20, True),  # +16.66 %
        (0.07143, 0.08333, 16, False),
        (0.07143, 0.08333, 16.65, False),  # the increase is 16.659 %
        (0.07143, 0.08333, 16.66, True),
        (0.1, 0.11, 10, True),  # exactly at the limit: 0.1 * 1.1 is 0.11000000000000001 in floats
        (0.1, 0.12, 20, True),
        (0.3, 0.33, 10, True),
        (0.1 + 0.2, 0.3, 0, True),  # float noise in the input: 0.30000000000000004 against 0.3
        (0.3, 0.1 + 0.2, 0, True),
        (0.0, 0.0, 0, True),
        (0.0, 0.00001, 500, False),  # a percentage of nothing is nothing
        (0.05, 0.0, 0, True),
    ],
)
def test_the_price_limit_has_no_float_noise_at_the_edge(preferred, candidate, limit, expected):
    assert within_price_limit(preferred, candidate, limit) is expected


def test_the_limit_is_inclusive_for_every_whole_percent():
    for pct in range(0, 101):
        base = 0.07143
        exactly = round(base * (100 + pct) / 100, 12)
        assert within_price_limit(base, exactly, pct), pct
        assert not within_price_limit(base, exactly + 0.000001, pct), pct


def test_the_increase_in_percent():
    assert price_increase_percent(0.07143, 0.08333) == pytest.approx(16.66, abs=0.01)
    assert price_increase_percent(0.1, 0.05) == pytest.approx(-50)
    assert price_increase_percent(0, 0.1) is None


@pytest.mark.parametrize("bad", [-1, -0.001, math.nan, math.inf, "20", None, True, [], {}])
def test_a_limit_must_be_a_number_that_is_zero_or_more(bad):
    with pytest.raises(ValueError):
        check_percent(bad)
    with pytest.raises(ValueError):
        within_price_limit(1, 1, bad)
    with pytest.raises(ValueError):
        select([], limit=bad)


@pytest.mark.parametrize(("good", "expected"), [(0, 0.0), (20, 20.0), (0.5, 0.5), (12.25, 12.25)])
def test_a_good_limit_is_returned_as_a_float(good, expected):
    assert check_percent(good) == expected and isinstance(check_percent(good), float)


# ---- the selection ----------------------------------------------------------------------------


def test_no_candidates_keeps_nothing():
    assert select([]).kept == () and select([]).skipped == ()


def test_equivalents_at_the_same_price_are_kept_in_the_order_given():
    amd, intel = size("s-4vcpu-8gb-amd"), size("s-4vcpu-8gb-intel")
    assert select(["s-4vcpu-8gb-intel", "s-4vcpu-8gb-amd"], amd, intel).kept == ("s-4vcpu-8gb-intel", "s-4vcpu-8gb-amd")
    assert select(["s-4vcpu-8gb-amd", "s-4vcpu-8gb-intel"], amd, intel).kept == ("s-4vcpu-8gb-amd", "s-4vcpu-8gb-intel")


def test_a_cheaper_equivalent_is_kept_at_the_default_limit():
    assert select(["x"], size("x", price=0.05)).kept == ("x",)


def test_a_dearer_equivalent_is_skipped_at_the_default_limit_and_kept_within_a_limit():
    amd = size("s-4vcpu-8gb-amd", price=0.08333)
    skipped = select(["s-4vcpu-8gb-amd"], amd)
    assert skipped.kept == () and "limit of +0 %" in reasons(skipped)["s-4vcpu-8gb-amd"]
    assert "+16.66 %" in reasons(skipped)["s-4vcpu-8gb-amd"]
    assert select(["s-4vcpu-8gb-amd"], amd, limit=20).kept == ("s-4vcpu-8gb-amd",)
    assert select(["s-4vcpu-8gb-amd"], amd, limit=16).kept == ()


@pytest.mark.parametrize(
    ("candidate", "text"),
    [
        (size("x", vcpus=2), "2 vCPUs, fewer than the preferred size's 4"),
        (size("x", memory_mb=4096), "4096 MB of memory, less than the preferred size's 8192"),
        (size("x", disk_gb=80), "80 GB of disk, less than the preferred size's 160"),
    ],
)
def test_a_smaller_equivalent_is_skipped(candidate, text):
    result = select(["x"], candidate, limit=1000)
    assert result.kept == () and reasons(result) == {"x": text}


def test_a_bigger_equivalent_is_kept_when_the_price_allows_it():
    assert select(["x"], size("x", vcpus=8, memory_mb=16384, disk_gb=320, price=0.1), limit=50).kept == ("x",)
    assert select(["x"], size("x", vcpus=8, memory_mb=16384, disk_gb=320, price=0.1)).kept == ()


def test_the_floor_is_a_second_lower_bound():
    """The preferred size may itself be smaller than what was asked for; an equivalent is held to the ask."""
    small = size("s-2vcpu-4gb", vcpus=2, memory_mb=4096, disk_gb=80, price=0.03571)
    candidate = size("x", vcpus=2, memory_mb=4096, disk_gb=80, price=0.03571)
    base = {"preferred": "s-2vcpu-4gb"}
    ok = select_equivalents(
        candidates=["x"], sizes=catalog(small, candidate), region=REGION, floor_vcpus=2, floor_memory_mb=4096,
        max_price_increase_percent=0, **base,
    )
    assert ok.kept == ("x",)
    few_cpus = select_equivalents(
        candidates=["x"], sizes=catalog(small, candidate), region=REGION, floor_vcpus=4, floor_memory_mb=4096,
        max_price_increase_percent=0, **base,
    )
    assert reasons(few_cpus) == {"x": "2 vCPUs, fewer than the 4 asked for"}
    little_memory = select_equivalents(
        candidates=["x"], sizes=catalog(small, candidate), region=REGION, floor_vcpus=2, floor_memory_mb=8192,
        max_price_increase_percent=0, **base,
    )
    assert reasons(little_memory) == {"x": "4096 MB of memory, less than the 8192 MB asked for"}


def test_an_unavailable_equivalent_is_skipped():
    assert reasons(select(["x"], size("x", available=False))) == {"x": "not available"}


def test_an_equivalent_the_region_does_not_list_is_skipped():
    assert reasons(select(["x"], size("x", regions=("fra1", "nyc3")))) == {"x": "not offered in ams3"}
    assert reasons(select(["x"], size("x", regions=()))) == {"x": "not offered in ams3"}


def test_an_equivalent_missing_from_the_list_is_skipped():
    assert reasons(select(["x"])) == {"x": "not in the size list"}


def test_an_equivalent_with_no_price_is_skipped():
    assert reasons(select(["x"], size("x", price=None))) == {"x": "no price in the size list"}


def test_a_repeat_is_skipped_and_the_preferred_size_is_never_an_equivalent_of_itself():
    result = select(["s-4vcpu-8gb", "x", "x"], size("x"))
    assert result.kept == ("x",)
    assert [s.slug for s in result.skipped] == ["s-4vcpu-8gb", "x"]
    assert set(reasons(result).values()) == {"listed twice, or the same as the preferred size"}


def test_a_preferred_size_that_is_not_in_the_list_keeps_nothing():
    result = select_equivalents(
        preferred="gone", candidates=["a", "b"], sizes=catalog(size("a"), size("b")), region=REGION,
        floor_vcpus=1, floor_memory_mb=1, max_price_increase_percent=100,
    )
    assert result.kept == () and [s.slug for s in result.skipped] == ["a", "b"]
    assert all("preferred size gone is not in the size list" in s.reason for s in result.skipped)


def test_a_preferred_size_with_no_price_keeps_nothing():
    result = select_equivalents(
        preferred="s-4vcpu-8gb", candidates=["x"], sizes=catalog(size("s-4vcpu-8gb", price=None), size("x")),
        region=REGION, floor_vcpus=1, floor_memory_mb=1, max_price_increase_percent=100,
    )
    assert result.kept == () and "has no price" in reasons(result)["x"]


def test_the_preferred_size_is_not_judged_by_its_own_availability_or_region():
    """It is always tried (DR-0061 decision 4); only the candidates are held to the list."""
    odd = size("s-4vcpu-8gb", available=False, regions=("fra1",))
    result = select_equivalents(
        preferred="s-4vcpu-8gb", candidates=["x"], sizes=catalog(odd, size("x")), region=REGION,
        floor_vcpus=1, floor_memory_mb=1, max_price_increase_percent=0,
    )
    assert result.kept == ("x",)


def test_every_candidate_gets_exactly_one_outcome():
    candidates = ["ok", "dear", "small", "off", "away", "missing", "ok"]
    result = select(
        candidates,
        size("ok"), size("dear", price=1.0), size("small", vcpus=1), size("off", available=False),
        size("away", regions=("fra1",)),
    )
    assert result.kept == ("ok",)
    assert [s.slug for s in result.skipped] == ["dear", "small", "off", "away", "missing", "ok"]
    assert len(result.kept) + len(result.skipped) == len(candidates)


def test_the_first_failing_rule_is_the_reason():
    """Unavailable, in another region, small and dear all at once: the answer is the first rule."""
    both = size("x", available=False, regions=("fra1",), vcpus=1, price=9.0)
    assert reasons(select(["x"], both)) == {"x": "not available"}
    assert reasons(select(["x"], size("x", regions=("fra1",), vcpus=1, price=9.0))) == {"x": "not offered in ams3"}
    assert "vCPUs" in reasons(select(["x"], size("x", vcpus=1, price=9.0)))["x"]
    assert "limit" in reasons(select(["x"], size("x", price=9.0)))["x"]


def test_the_selection_is_a_pure_function_of_its_input():
    amd = size("s-4vcpu-8gb-amd", price=0.08333)
    assert select(["s-4vcpu-8gb-amd"], amd, limit=20) == select(["s-4vcpu-8gb-amd"], amd, limit=20)


# ---- the configuration: node_size_mapping and size_fallback ---------------------------------------------------


def test_a_mapping_value_is_a_string_or_a_non_empty_list_and_a_string_is_a_list_of_one():
    assert normalize_size_mapping(
        {"1,1": "s-1vcpu-1gb", "4,8": ["s-4vcpu-8gb", "s-4vcpu-8gb-amd"], "2,4": ("s-2vcpu-4gb",)}
    ) == {"1,1": ("s-1vcpu-1gb",), "4,8": ("s-4vcpu-8gb", "s-4vcpu-8gb-amd"), "2,4": ("s-2vcpu-4gb",)}
    assert normalize_size_mapping(None) == {} and normalize_size_mapping({}) == {}


@pytest.mark.parametrize(
    ("bad", "says"),
    [
        ({"4,8": []}, "list of sizes is empty"),
        ({"4,8": ""}, "not a droplet size"),
        ({"4,8": " s-4vcpu-8gb"}, "not a droplet size"),
        ({"4,8": "s 4"}, "not a droplet size"),
        ({"4,8": ["s-4vcpu-8gb", ""]}, "not a droplet size"),
        ({"4,8": ["s-4vcpu-8gb", 8]}, "not a droplet size"),
        ({"4,8": ["s-4vcpu-8gb", None]}, "not a droplet size"),
        ({"4,8": ["s-4vcpu-8gb", "s-4vcpu-8gb"]}, "listed twice"),
        ({"4,8": 8}, "must be a size or a list of sizes"),
        ({"4,8": None}, "must be a size or a list of sizes"),
        ({"4,8": {"a": 1}}, "must be a size or a list of sizes"),
        ({"4,8": ["s-4vcpu-8gb", ["x"]]}, "not a droplet size"),
        (["s-4vcpu-8gb"], "must be a mapping"),
        ("s-4vcpu-8gb", "must be a mapping"),
    ],
)
def test_a_bad_mapping_value_is_refused_naming_the_key(bad, says):
    with pytest.raises(ValueError, match=says) as err:
        normalize_size_mapping(bad)
    if isinstance(bad, dict):
        assert "node_size_mapping['4,8']" in str(err.value)


def test_size_fallback_defaults_to_zero_and_reads_the_percent():
    assert parse_size_fallback(None) == 0.0 and parse_size_fallback({}) == 0.0
    assert parse_size_fallback({"max_price_increase_percent": 20}) == 20.0
    assert parse_size_fallback({"max_price_increase_percent": 0}) == 0.0
    assert parse_size_fallback({"max_price_increase_percent": 12.5}) == 12.5


@pytest.mark.parametrize(
    "bad",
    [
        {"max_price_increase_percent": -1}, {"max_price_increase_percent": "20"}, {"max_price_increase_percent": "20%"},
        {"max_price_increase_percent": None}, {"max_price_increase_percent": True}, {"max_price_increase_percent": [20]},
        {"max_price_increase_percent": math.nan}, {"max_price_increase_percent": math.inf},
        {"max_price_increase": 20},  # a typo would leave the limit at 0 without a word
        {"max_price_increase_percent": 20, "extra": 1}, 20, "20", [],
    ],
)
def test_a_bad_size_fallback_is_refused(bad):
    with pytest.raises(ValueError):
        parse_size_fallback(bad)
