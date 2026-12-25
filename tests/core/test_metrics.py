"""``seedpod/core/metrics.py`` (DR-0063 decision 5): the parsers take numbers only, in fixed fields, under a
size cap and inside bounds, and anything else is "no data". Pure functions, no mocks. The hostile cases are what
a VM with root, or a cluster that lies, could send."""

from __future__ import annotations

import json

import pytest
from hypothesis import given
from hypothesis import strategies as st

from seedpod.core.metrics import (
    INSTANCE_STATS_SCRIPT,
    MAX_CONTAINERS_PER_POD,
    MAX_INSTANCE_OUTPUT_BYTES,
    MAX_NODE_LIST_BYTES,
    MAX_NODES,
    MAX_PODS_PER_NODE,
    MAX_SUMMARY_BYTES,
    MachineFigures,
    NodeCapacity,
    NodeStats,
    NodeSummary,
    aggregate_nodes,
    allocatable_total,
    is_node_name,
    parse_instance_stats,
    parse_node_capacities,
    parse_node_summary,
)
from seedpod.core.resources import ResourceAmounts

# ---------------------------------------------------------------------------
# An instance
# ---------------------------------------------------------------------------

GOOD = """\
#loadavg
0.52 0.40 0.31 2/180 12345
#stat1
cpu  1000 0 500 8000 100 0 50 0 0 0
#stat2
cpu  1100 0 540 8160 100 0 50 0 0 0
#meminfo
MemTotal:        2048000 kB
MemAvailable:    1024000 kB
SwapTotal:       4194304 kB
SwapFree:        4194000 kB
#pressure
some avg10=1.50 avg60=0.80 avg300=0.20 total=123456
full avg10=0.00 avg60=0.00 avg300=0.00 total=0
#disk
/dev/vda1       20640636  5160159  15463477  26% /
"""


def _text(**sections: str) -> bytes:
    """GOOD, with the named sections replaced (an empty string leaves the section empty)."""
    out, current = [], None
    for line in GOOD.splitlines():
        if line.startswith("#"):
            current = line[1:]
            out.append(line)
            if current in sections:
                out.extend(sections[current].splitlines())
        elif current not in sections:
            out.append(line)
    return ("\n".join(out) + "\n").encode()


def test_a_good_answer_gives_every_figure():
    f = parse_instance_stats(GOOD.encode())
    assert f is not None
    # busy 100+40+0 = 140 of 100+40+160 = 300 jiffies (idle 160, iowait 0 in the second sample)
    assert f.cpu_percent == pytest.approx(140 * 100 / 300, abs=0.01)
    assert f.load1 == 0.52
    assert (f.memory_used_bytes, f.memory_total_bytes) == (1024000 * 1024, 2048000 * 1024)
    assert f.memory_percent == 50.0
    assert (f.swap_used_bytes, f.swap_total_bytes) == (304 * 1024, 4194304 * 1024)
    assert f.pressure_percent == 1.5
    assert (f.disk_used_bytes, f.disk_total_bytes) == (5160159 * 1024, 20640636 * 1024)
    assert f.disk_percent == pytest.approx(25.0, abs=0.01)


def test_the_script_is_one_fixed_line_with_no_substitution():
    """No input from any source reaches the command: it is a constant, with no placeholder in it."""
    assert "\n" not in INSTANCE_STATS_SCRIPT
    assert not any(token in INSTANCE_STATS_SCRIPT for token in ("{", "}", "%s", "$(", "`", "$1"))
    for path in ("/proc/loadavg", "/proc/stat", "/proc/meminfo", "/proc/pressure/memory"):
        assert path in INSTANCE_STATS_SCRIPT
    assert "df -P -k /" in INSTANCE_STATS_SCRIPT
    assert INSTANCE_STATS_SCRIPT.rstrip().endswith("true")  # a missing file leaves its section empty, not the exit code


def test_no_swap_is_a_zero_not_no_data():
    f = parse_instance_stats(_text(meminfo="MemTotal: 1000 kB\nMemAvailable: 500 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB"))
    assert (f.swap_used_bytes, f.swap_total_bytes, f.swap_percent) == (0, 0, None)


def test_a_missing_section_leaves_only_its_own_fields_empty():
    f = parse_instance_stats(_text(pressure=""))
    assert f.pressure_percent is None and f.cpu_percent is not None and f.memory_percent == 50.0


@pytest.mark.parametrize(
    "raw",
    [
        b"", b"\n", b"hello", b"#loadavg\n#stat1\n#stat2\n#meminfo\n#pressure\n#disk\n",
        b"\xff\xfe\x00garbage", "\u00e9".encode("latin-1"),  # not UTF-8
        b"#unknown\n0.1 0.1 0.1 1/1 1\n",
    ],
)
def test_an_answer_with_nothing_usable_is_none(raw):
    assert parse_instance_stats(raw) is None


@pytest.mark.parametrize("raw", [None, "text", 5, ["a"]])
def test_input_that_is_not_bytes_is_none(raw):
    assert parse_instance_stats(raw) is None


def test_an_answer_over_the_cap_is_none_even_if_it_starts_well():
    assert parse_instance_stats(GOOD.encode() + b"#x\n" + b"a" * MAX_INSTANCE_OUTPUT_BYTES) is None
    assert len(GOOD) < MAX_INSTANCE_OUTPUT_BYTES / 4  # a real answer is far below the cap


@pytest.mark.parametrize(
    ("section", "text", "field"),
    [
        ("loadavg", "nan 0.40 0.31 2/180 1", "load1"),
        ("loadavg", "-1.00 0.40 0.31 2/180 1", "load1"),
        ("loadavg", "1e9 0.40 0.31 2/180 1", "load1"),
        ("loadavg", "999999.99 0.40 0.31 2/180 1", "load1"),  # over the bound
        ("loadavg", "0.5 0.4 0.3 1/1 1\n0.9 0.9 0.9 1/1 1", "load1"),  # two lines: not the fixed shape
        ("pressure", "some avg10=101.00 avg60=0.00 avg300=0.00 total=1", "pressure_percent"),
        ("pressure", "some avg10=-1.00 avg60=0.00 avg300=0.00 total=1", "pressure_percent"),
        ("pressure", "some avg10=nan avg60=0.00 avg300=0.00 total=1", "pressure_percent"),
        ("pressure", "some avg10=1.00 avg60=0.00", "pressure_percent"),
        ("pressure", "full avg10=5.00 avg60=0.00 avg300=0.00 total=1", "pressure_percent"),  # only "some"
        ("pressure", "some avg10=1.00 avg60=0.00 avg300=0.00 total=1; rm -rf /", "pressure_percent"),
        ("disk", "/dev/vda1 10 20 0 100% /", "disk_used_bytes"),  # used above total
        ("disk", "/dev/vda1 0 0 0 0% /", "disk_total_bytes"),
        ("disk", "/dev/vda1 -5 1 1 1% /", "disk_total_bytes"),
        ("disk", "/dev/vda1 99999999999999999999 1 1 1% /", "disk_total_bytes"),
        ("disk", "/dev/vda1 100 10 90 10% /home", "disk_total_bytes"),  # not the root
        ("stat2", "cpu  1100 0 540", "cpu_percent"),  # too few fields
        ("stat2", "cpu  1100 0 540 8160 100 0 50 0 0 0 7 7", "cpu_percent"),  # too many
        ("stat2", "cpu  a b c d", "cpu_percent"),
        ("stat2", "cpu  1100 0 540 -8160", "cpu_percent"),
        ("stat2", "cpu0 1100 0 540 8160", "cpu_percent"),  # a core, not the total
        ("stat2", "cpu  1000 0 500 8000 100 0 50 0 0 0", "cpu_percent"),  # no time passed
        ("stat2", "cpu  900 0 400 7000 100 0 50 0 0 0", "cpu_percent"),  # a counter that went back
        ("stat2", "cpu  1000000000000000000 0 0 0", "cpu_percent"),  # over the counter bound
        ("meminfo", "MemTotal: 1000 kB\nMemAvailable: 2000 kB", "memory_total_bytes"),  # available above total
        ("meminfo", "MemTotal: 0 kB\nMemAvailable: 0 kB", "memory_total_bytes"),
        ("meminfo", "MemTotal: -1 kB\nMemAvailable: 0 kB", "memory_total_bytes"),
        ("meminfo", "MemTotal: 1e3 kB\nMemAvailable: 0 kB", "memory_total_bytes"),
        ("meminfo", "MemTotal: 1000 MB\nMemAvailable: 500 MB", "memory_total_bytes"),  # only kB
        ("meminfo", "MemTotal: 99999999999999999 kB\nMemAvailable: 0 kB", "memory_total_bytes"),  # over 1 PiB
        ("meminfo", "MemTotal: 1000 kB", "memory_used_bytes"),  # no MemAvailable
        ("meminfo", "MemTotal: 1000 kB\nMemAvailable: 500 kB\nSwapTotal: 10 kB\nSwapFree: 20 kB", "swap_total_bytes"),
    ],
)
def test_a_field_that_is_wrong_is_no_data_and_the_rest_still_reads(section, text, field):
    f = parse_instance_stats(_text(**{section: text}))
    assert f is not None
    assert getattr(f, field) is None, text
    # the other sections are untouched by a bad one
    others = {"loadavg": f.load1, "pressure": f.pressure_percent, "disk": f.disk_total_bytes}
    for name, value in others.items():
        if name != section:
            assert value is not None


def test_a_section_that_appears_twice_uses_the_first():
    """The VM can only be lying in the second: whatever printed it, it did not come from the script's order."""
    raw = GOOD + "#loadavg\n9.99 9.99 9.99 1/1 1\n"
    assert parse_instance_stats(raw.encode()).load1 == 0.52


def test_lines_before_the_first_section_are_ignored():
    raw = "MemTotal: 1 kB\nSwapTotal: 1 kB\n#loadavg\n0.52 0.40 0.31 2/180 1\n"
    f = parse_instance_stats(raw.encode())
    assert f.load1 == 0.52 and f.memory_total_bytes is None


def test_an_extra_line_in_a_section_makes_that_section_no_data():
    """A section has a fixed shape. A second line in the load section can only be the VM talking."""
    f = parse_instance_stats(_text(loadavg="0.52 0.40 0.31 2/180 1\nMemTotal: 5 kB"))
    assert f.load1 is None and f.memory_percent == 50.0


@given(st.binary(max_size=2048))
def test_no_bytes_make_the_parser_raise(raw):
    result = parse_instance_stats(raw)
    assert result is None or result.has_data()


@given(st.text(max_size=400))
def test_no_text_in_a_section_makes_the_parser_raise(body):
    for section in ("loadavg", "stat1", "stat2", "meminfo", "pressure", "disk"):
        result = parse_instance_stats(f"#{section}\n{body}\n".encode())
        assert result is None or result.has_data()


@given(
    st.lists(st.integers(min_value=0, max_value=10**9), min_size=4, max_size=10),
    st.lists(st.integers(min_value=0, max_value=10**7), min_size=4, max_size=10),
)
def test_cpu_percent_is_always_between_0_and_100(first, delta):
    second = [a + b for a, b in zip(first, delta + [0] * 10, strict=False)]
    line = lambda xs: "cpu  " + " ".join(map(str, xs))  # noqa: E731
    f = parse_instance_stats(_text(stat1=line(first), stat2=line(second + first[len(second):])))
    assert f is not None
    assert f.cpu_percent is None or 0.0 <= f.cpu_percent <= 100.0


# ---------------------------------------------------------------------------
# Names
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("name", ["node-1", "k3s-0", "a", "ip-10-0-0-5.ec2.internal", "x" * 253])
def test_valid_node_names(name):
    assert is_node_name(name)


@pytest.mark.parametrize(
    "name",
    [
        "", "-a", "a-", ".a", "a.", "a..b", "A", "a_b", "a b", "a/b", "../x", "a/../b", "a?b", "a#b", "a%2fb", "a\n",
        "a\x00", "a:b", "a@b", "x" * 254, None, 5, b"a", ["a"],
    ],
)
def test_an_invalid_node_name_is_refused(name):
    assert not is_node_name(name)


# ---------------------------------------------------------------------------
# A cluster
# ---------------------------------------------------------------------------


def _nodes(*items) -> bytes:
    return json.dumps({"items": list(items)}).encode()


def _node(name="node-1", cpu="4", memory="8Gi"):
    return {"metadata": {"name": name}, "status": {"capacity": {"cpu": cpu, "memory": memory}}}


def test_node_capacities():
    nodes = parse_node_capacities(_nodes(_node("a", "4", "16384Mi"), _node("b", "3500m", "8Gi"), _node("c", "2", "8000000Ki")))
    assert nodes == (
        NodeCapacity("a", 4.0, 16384 * 1024**2),
        NodeCapacity("b", 3.5, 8 * 1024**3),
        NodeCapacity("c", 2.0, 8_000_000 * 1024),
    )


def test_what_a_node_can_give_to_pods():
    def allocatable(value):
        node = _node()
        node["status"]["allocatable"] = value
        return parse_node_capacities(_nodes(node))[0].allocatable

    assert allocatable({"cpu": "3920m", "memory": "8123456Ki"}) == ResourceAmounts(3920, 8123456 * 1024)
    assert [allocatable(value) for value in ({"cpu": "lots", "memory": "1Gi"}, "x", None)] == [None, None, None]


def test_the_total_that_nodes_can_give_is_unknown_when_one_does_not_say():
    def node(name, amounts):
        return NodeStats(name, None, 4.0, amounts)  # one that did not answer for its summary still counts

    known = [node("a", ResourceAmounts(1000, 10)), node("b", ResourceAmounts(500, 20))]
    assert allocatable_total(known) == ResourceAmounts(1500, 30)
    assert allocatable_total([]) is None
    assert allocatable_total([*known, node("c", None)]) is None
    assert allocatable_total([*known, node("c", ResourceAmounts(1000, None))]) is None


def test_an_empty_node_list_is_a_list_with_no_nodes():
    assert parse_node_capacities(_nodes()) == ()


@pytest.mark.parametrize(
    "raw",
    [
        b"", b"null", b"[]", b'"x"', b"{}", b'{"items": null}', b'{"items": {}}', b"not json", b"{", b"\xff",
        b'{"items": [NaN]}', b'{"items": NaN}', b"[" * 100000,  # nesting deep enough to stop the JSON parser
    ],
)
def test_a_node_list_that_is_not_one_is_none(raw):
    assert parse_node_capacities(raw) is None


def test_a_node_list_over_the_cap_is_none():
    padded = _nodes(_node()) [:-2] + b', "x": "' + b"a" * MAX_NODE_LIST_BYTES + b'"}'
    assert parse_node_capacities(padded) is None


def test_more_nodes_than_the_cap_is_none_not_a_shorter_list():
    assert parse_node_capacities(_nodes(*[_node(f"n{i}") for i in range(MAX_NODES + 1)])) is None
    assert len(parse_node_capacities(_nodes(*[_node(f"n{i}") for i in range(MAX_NODES)]))) == MAX_NODES


def test_a_node_with_a_name_that_cannot_go_in_a_url_is_left_out():
    nodes = parse_node_capacities(_nodes(_node("../../secrets"), _node("good"), _node("a b"), _node("good"), {"metadata": {}}, 7, None))
    assert [n.name for n in nodes] == ["good"]


@pytest.mark.parametrize("cpu", ["0", "-1", "1.5", "1e3", "4 ", "0x10", "", "four", 4, None, "999999999999m", "100001"])
def test_a_cpu_quantity_that_is_not_plain_is_no_data(cpu):
    (node,) = parse_node_capacities(_nodes(_node(cpu=cpu)))
    assert node.cpu_cores is None


@pytest.mark.parametrize("memory", ["0", "-1", "1.5Gi", "1e9", "8GiB", "8 Gi", "", "lots", 8, None, "99999999999999999999Gi", "9999999999999999Ti"])
def test_a_memory_quantity_that_is_not_plain_is_no_data(memory):
    (node,) = parse_node_capacities(_nodes(_node(memory=memory)))
    assert node.memory_bytes is None


CAP = NodeCapacity("node-1", 4.0, 8 * 1024**3)


def _summary(node=None, pods=None) -> bytes:
    return json.dumps({
        "node": node if node is not None else {
            "nodeName": "node-1",
            "cpu": {"usageNanoCores": 1_000_000_000},
            "memory": {"availableBytes": 4 * 1024**3, "workingSetBytes": 2 * 1024**3, "usageBytes": 3 * 1024**3},
            "swap": {"swapAvailableBytes": 900, "swapUsageBytes": 100},
        },
        "pods": pods if pods is not None else [
            {
                "podRef": {"name": "web-abc", "namespace": "default", "uid": "u1"},
                "cpu": {"usageNanoCores": 250_000_000},
                "memory": {"workingSetBytes": 100 * 1024**2},
                "swap": {"swapUsageBytes": 4096},
                "containers": [
                    {"name": "web", "cpu": {"usageNanoCores": 200_000_000}, "memory": {"workingSetBytes": 90 * 1024**2}},
                    {"name": "proxy", "cpu": {"usageNanoCores": 50_000_000}, "memory": {"workingSetBytes": 10 * 1024**2}},
                ],
            }
        ],
    }).encode()


def test_a_node_summary():
    s = parse_node_summary(_summary(), CAP)
    assert isinstance(s, NodeSummary)
    assert s.node.cpu_percent == 25.0
    assert (s.node.memory_used_bytes, s.node.memory_total_bytes, s.node.memory_percent) == (2 * 1024**3, 8 * 1024**3, 25.0)
    assert (s.node.swap_used_bytes, s.node.swap_total_bytes, s.node.swap_percent) == (100, 1000, 10.0)
    assert s.node.pressure_percent is None  # this kubelet does not report it
    (pod,) = s.pods
    assert (pod.namespace, pod.name) == ("default", "web-abc")
    assert (pod.figures.cpu_millicores, pod.figures.memory_bytes, pod.figures.swap_bytes) == (250.0, 100 * 1024**2, 4096)
    assert [(c.name, c.figures.cpu_millicores) for c in pod.containers] == [("web", 200.0), ("proxy", 50.0)]


def test_pressure_is_read_when_the_kubelet_reports_it():
    node = {"cpu": {"usageNanoCores": 1}, "memory": {"workingSetBytes": 1, "psi": {"some": {"avg10": 3.5, "avg60": 1.0}}}}
    assert parse_node_summary(_summary(node=node), CAP).node.pressure_percent == 3.5


def test_without_the_nodes_capacity_cpu_and_the_memory_total_are_no_data():
    s = parse_node_summary(_summary(), None)
    assert s.node.cpu_percent is None and s.node.memory_total_bytes is None and s.node.memory_percent is None
    assert s.node.memory_used_bytes == 2 * 1024**3  # the use is still a figure


@pytest.mark.parametrize(
    "raw",
    [
        b"", b"null", b"[]", b"{}", b'{"node": null}', b'{"node": []}', b'{"node": {}, "pods": {}}', b"garbage", b"\xff\xfe",
        b'{"node": {"cpu": {"usageNanoCores": NaN}}}', b'{"node": {"cpu": {"usageNanoCores": Infinity}}}',
        b'{"node": {}}',  # a node with no figure at all
        b"[" * 100000,
    ],
)
def test_a_summary_that_is_not_one_is_none(raw):
    assert parse_node_summary(raw, CAP) is None


def test_a_summary_over_the_cap_is_none():
    big = json.dumps({"node": {"cpu": {"usageNanoCores": 1}}, "x": "a" * MAX_SUMMARY_BYTES}).encode()
    assert parse_node_summary(big, CAP) is None


def test_more_pods_than_the_cap_is_none_not_a_shorter_list():
    def pod(i):
        return {"podRef": {"name": f"p{i}", "namespace": "default"}, "cpu": {"usageNanoCores": 1}}

    too_many = [pod(i) for i in range(MAX_PODS_PER_NODE + 1)]
    assert parse_node_summary(_summary(pods=too_many), CAP) is None
    assert len(parse_node_summary(_summary(pods=too_many[:MAX_PODS_PER_NODE]), CAP).pods) == MAX_PODS_PER_NODE


@pytest.mark.parametrize(
    "value",
    ["1", True, False, None, [], {}, -1, -1.5, float(10**30), 10**40, "NaN"],
)
def test_a_figure_that_is_not_a_plain_number_in_bounds_is_no_data(value):
    node = {"cpu": {"usageNanoCores": value}, "memory": {"workingSetBytes": value}, "swap": {"swapUsageBytes": value, "swapAvailableBytes": value}}
    s = parse_node_summary(_summary(node=node, pods=[]), CAP)
    assert s is None  # nothing usable at all


def test_one_bad_figure_leaves_the_others():
    node = {"cpu": {"usageNanoCores": "lots"}, "memory": {"workingSetBytes": 1024}}
    s = parse_node_summary(_summary(node=node, pods=[]), CAP)
    assert s.node.cpu_percent is None and s.node.memory_used_bytes == 1024


def test_more_cpu_than_the_node_has_is_no_reading():
    node = {"cpu": {"usageNanoCores": 9_000_000_000}, "memory": {"workingSetBytes": 1024}}
    assert parse_node_summary(_summary(node=node, pods=[]), CAP).node.cpu_percent is None


def test_more_memory_than_the_node_has_is_no_reading():
    node = {"cpu": {"usageNanoCores": 1}, "memory": {"workingSetBytes": 9 * 1024**3}}
    s = parse_node_summary(_summary(node=node, pods=[]), CAP)
    assert (s.node.memory_used_bytes, s.node.memory_total_bytes, s.node.memory_percent) == (None, None, None)


def test_pods_and_containers_with_bad_names_are_left_out_and_a_repeat_keeps_the_first():
    pods = [
        {"podRef": {"name": "../x", "namespace": "default"}, "cpu": {"usageNanoCores": 1}},
        {"podRef": {"name": "ok", "namespace": "a.b"}, "cpu": {"usageNanoCores": 1}},  # a namespace is a label: no dot
        {"podRef": {"name": "ok", "namespace": "UPPER"}, "cpu": {"usageNanoCores": 1}},
        {"podRef": {"name": "ok", "namespace": "default"}, "cpu": {"usageNanoCores": 1_000_000}, "containers": [
            {"name": "a", "cpu": {"usageNanoCores": 1_000_000}},
            {"name": "a/b", "cpu": {"usageNanoCores": 1_000_000}},
            {"name": "a", "cpu": {"usageNanoCores": 9_000_000}},
            "text", None, 5,
        ]},
        {"podRef": {"name": "ok", "namespace": "default"}, "cpu": {"usageNanoCores": 9_000_000}},
        {"podRef": {}}, {"podRef": None}, None, "text", 5,
    ]
    s = parse_node_summary(_summary(pods=pods), CAP)
    (pod,) = s.pods
    assert (pod.namespace, pod.name, pod.figures.cpu_millicores) == ("default", "ok", 1.0)
    assert [(c.name, c.figures.cpu_millicores) for c in pod.containers] == [("a", 1.0)]


def test_a_pod_with_more_containers_than_the_cap_is_left_out():
    many = [{"name": f"c{i}", "cpu": {"usageNanoCores": 1}} for i in range(MAX_CONTAINERS_PER_POD + 1)]
    pods = [
        {"podRef": {"name": "wide", "namespace": "default"}, "containers": many},
        {"podRef": {"name": "fine", "namespace": "default"}, "cpu": {"usageNanoCores": 1}},
    ]
    assert [p.name for p in parse_node_summary(_summary(pods=pods), CAP).pods] == ["fine"]


@given(st.recursive(
    st.none() | st.booleans() | st.integers() | st.floats(allow_nan=False) | st.text(max_size=20),
    lambda children: st.lists(children, max_size=4) | st.dictionaries(st.text(max_size=12), children, max_size=5),
    max_leaves=40,
))
def test_no_json_document_makes_the_summary_or_node_parsers_raise(doc):
    raw = json.dumps(doc).encode()
    assert parse_node_summary(raw, CAP) is None or isinstance(parse_node_summary(raw, CAP), NodeSummary)
    parse_node_capacities(raw)


@given(st.binary(max_size=1024))
def test_no_bytes_make_the_cluster_parsers_raise(raw):
    parse_node_summary(raw, CAP)
    parse_node_capacities(raw)


# ---------------------------------------------------------------------------
# The cluster as a whole
# ---------------------------------------------------------------------------


def _node_stats(name, cores, **kw):
    return NodeStats(name, NodeSummary(node=MachineFigures(**kw)), cores)


def test_a_cluster_is_the_sum_of_its_nodes_weighted_by_their_cores():
    a = _node_stats("a", 2.0, cpu_percent=50.0, memory_used_bytes=1, memory_total_bytes=4, swap_used_bytes=0, swap_total_bytes=10, pressure_percent=1.0)
    b = _node_stats("b", 6.0, cpu_percent=10.0, memory_used_bytes=3, memory_total_bytes=4, swap_used_bytes=5, swap_total_bytes=10, pressure_percent=4.0)
    f = aggregate_nodes([a, b])
    assert f.cpu_percent == pytest.approx((50 * 2 + 10 * 6) / 8)
    assert (f.memory_used_bytes, f.memory_total_bytes, f.memory_percent) == (4, 8, 50.0)
    assert (f.swap_used_bytes, f.swap_total_bytes) == (5, 20)
    assert f.pressure_percent == 4.0  # the worst node


def test_a_node_that_did_not_answer_is_left_out_of_the_figures_but_a_missing_figure_is_not_filled_in():
    a = _node_stats("a", 2.0, cpu_percent=50.0, memory_used_bytes=1, memory_total_bytes=4)
    silent = NodeStats("b", None, 6.0)
    assert aggregate_nodes([a, silent]).cpu_percent == 50.0  # over the nodes that answered
    no_cpu = _node_stats("c", 2.0, memory_used_bytes=1, memory_total_bytes=4)
    f = aggregate_nodes([a, no_cpu])
    assert f.cpu_percent is None and f.memory_total_bytes == 8
    no_cores = _node_stats("d", None, cpu_percent=1.0, memory_used_bytes=1, memory_total_bytes=4)
    assert aggregate_nodes([a, no_cores]).cpu_percent is None  # no cores: no weight


def test_no_node_answered_is_none():
    assert aggregate_nodes([]) is None
    assert aggregate_nodes([NodeStats("a", None)]) is None
