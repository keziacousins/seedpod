"""``engine/run_steps.py`` (DR-0070): the workflow file and the run's rows, turned into the steps that
``GET /api/workflows/{run_id}`` sends. Pure: rows and small verbs made here, no database and no mocks.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta

import pytest
from pydantic import BaseModel, SecretStr

from seedpod.data.repositories import WorkflowRunRow, WorkflowStepRow
from seedpod.engine.config import parse_workflow
from seedpod.engine.registry import StepRegistry
from seedpod.engine.run_steps import definition_matches, run_steps
from seedpod.engine.schedule import NAMED_POLICIES
from seedpod.engine.step import Step

T0 = datetime(2026, 7, 15, 12, 0, 0, tzinfo=UTC)


class _Nothing(BaseModel):
    pass


class _PlanOut(BaseModel):
    waves: list[dict]
    limit: int = 9


class _Plan(Step):
    verb = "t.plan"
    Params = _Nothing
    Output = _PlanOut
    shown_output = frozenset({"limit"})

    async def execute(self, params, ctx):
        raise NotImplementedError


class _ApplyParams(BaseModel):
    name: str = ""
    labels: Mapping[str, str] = {}
    token: SecretStr = SecretStr("")
    docs: list[dict] = []


class _Apply(Step):
    verb = "t.apply"
    Params = _ApplyParams
    Output = _Nothing
    shown_params = frozenset({"name", "labels"})
    undoable = True
    default_retry = NAMED_POLICIES["kubectl_default"]
    default_timeout_seconds = 77

    async def execute(self, params, ctx):
        raise NotImplementedError


class _Ready(Step):
    verb = "t.ready"
    Params = _Nothing
    Output = _Nothing
    gateable = True

    async def execute(self, params, ctx):
        raise NotImplementedError


VERBS = StepRegistry.for_tests(_Plan(), _Apply(), _Ready())

WF = parse_workflow("""
workflow: waves
version: 3
inputs: {cluster_id: {type: str}, wait: {type: int}}
on_failure: report
outcome:
  succeeded: {event: DeploySucceeded}
  failed: {event: DeployFailed}
  cancelled: {event: DeployFailed}
steps:
  - {id: plan, uses: t.plan, timeout_seconds: 30, retry: {max_attempts: 4, base_delay_seconds: 1, factor: 1.0, max_delay_seconds: 2}}
  - id: wave
    foreach: {items: {from: plan.waves}, as: w}
    body:
      - {id: apply, uses: t.apply}
      - {id: ready, uses: t.ready, gate: {timeout_seconds: {from: w.wait}, interval_seconds: 5, settle_seconds: 2}}
  - {id: end, uses: t.ready, retry: api_default, gate: {timeout_seconds: {from: run.wait}}}
""")

WAVES = {"waves": [{"wait": 60}, {"wait": 90}], "limit": 9}


def _run(**over) -> WorkflowRunRow:
    return WorkflowRunRow(**{
        "id": "r1", "workflow": "waves", "workflow_version": 3, "cluster_id": "c1", "deployment_id": None,
        "dedupe_key": None, "args": {"cluster_id": "c1", "wait": 15}, "status": "running", "cancel_requested": False,
        "failed_step": None, "error": None, "undo_incomplete": None, "initiated_by": None, "created_at": T0,
        "started_at": T0, "finished_at": None, **over,
    })


def _row(path: str, verb: str, status: str = "succeeded", *, second: int = 0, **over) -> WorkflowStepRow:
    return WorkflowStepRow(**{
        "run_id": "r1", "step_path": path, "verb": verb, "status": status, "attempt": 1, "interrupted_count": 0,
        "params": {}, "notes": {"droplet_id": "a-note"}, "output": {} if status == "succeeded" else None,
        "undo_status": None, "error": None, "started_at": T0 + timedelta(seconds=second), "finished_at": None, **over,
    })


def _paths(steps) -> list[str]:
    return [s["path"] for s in steps]


# --- which steps, in which order --------------------------------------------------------------


@pytest.mark.parametrize("rows", [[], [_row("plan", "t.plan", "running")], [_row("plan", "t.plan", "failed")]])
def test_a_loop_whose_rounds_are_not_known_is_one_row_per_body_step(rows):
    steps = run_steps(WF, _run(status="pending"), rows, VERBS)
    assert _paths(steps) == ["plan", "wave[*].apply", "wave[*].ready", "end"]
    assert [s["repeats"] for s in steps] == [False, True, True, False]
    assert {s["status"] for s in steps[1:]} == {"not_started"}
    assert steps[2]["gate"] == {"timeout_seconds": None, "interval_seconds": 5, "settle_seconds": 2}


def test_a_loop_is_listed_round_by_round_as_soon_as_its_items_are_there():
    rows = [
        _row("plan", "t.plan", output=WAVES),
        _row("wave[0].apply", "t.apply", second=1),
        _row("wave[0].ready", "t.ready", "gating", second=2, output={}),
    ]
    steps = run_steps(WF, _run(), rows, VERBS)
    assert _paths(steps) == ["plan", "wave[0].apply", "wave[0].ready", "wave[1].apply", "wave[1].ready", "end"]
    assert [s["status"] for s in steps] == [
        "succeeded", "succeeded", "gating", "not_started", "not_started", "not_started",
    ]
    assert not any(s["repeats"] for s in steps)
    # the reference of each round, and one to the run's own input
    assert [s["gate"] and s["gate"]["timeout_seconds"] for s in steps] == [None, None, 60, None, 90, 15]


def test_a_loop_over_nothing_has_no_rows():
    steps = run_steps(WF, _run(), [_row("plan", "t.plan", output={"waves": []})], VERBS)
    assert _paths(steps) == ["plan", "end"]


@pytest.mark.parametrize("value", ["a string", True, None, {"a": 1}])
def test_a_gate_timeout_that_is_not_a_number_is_null(value):
    rows = [_row("plan", "t.plan", output={"waves": [{"wait": value}]})]
    assert run_steps(WF, _run(), rows, VERBS)[2]["gate"]["timeout_seconds"] is None


def test_another_version_of_the_file_gives_only_the_rows_by_start_time():
    run = _run(workflow_version=2)
    rows = [_row("b", "t.ready", second=2), _row("plan", "t.plan", second=1, output=WAVES)]
    assert not definition_matches(WF, run)
    steps = run_steps(WF, run, rows, VERBS)
    assert _paths(steps) == ["plan", "b"]
    assert steps[0]["retry"] is steps[0]["timeout_seconds"] is steps[0]["gate"] is None
    assert steps[0]["undoable"] is False  # from the verb, which is still there


def test_no_file_at_all():
    assert not definition_matches(None, _run())
    assert run_steps(None, _run(), [], VERBS) == []


def test_a_row_with_no_place_in_the_file_comes_last():
    rows = [_row("removed", "t.apply"), _row("plan", "t.plan", second=1)]
    assert _paths(run_steps(WF, _run(), rows, VERBS))[-1] == "removed"


def test_a_step_whose_verb_changed_in_the_file_keeps_its_row_and_loses_the_settings():
    steps = run_steps(WF, _run(), [_row("end", "t.apply")], VERBS)
    end = steps[-1]
    assert _paths(steps).count("end") == 1
    assert (end["verb"], end["retry"], end["timeout_seconds"], end["gate"]) == ("t.apply", None, None, None)


# --- one step ---------------------------------------------------------------------------------


def test_retry_and_timeout_come_from_the_file_then_from_the_verb():
    plan, apply, _, end = run_steps(WF, _run(), [], VERBS)
    assert (plan["retry"]["max_attempts"], plan["retry"]["base_delay_seconds"], plan["timeout_seconds"]) == (4, 1.0, 30)
    assert apply["retry"] == {
        "max_attempts": 3, "base_delay_seconds": 2.0, "factor": 2.0, "max_delay_seconds": 15.0,
    }
    assert apply["timeout_seconds"] == 77
    assert end["retry"]["max_delay_seconds"] == 30.0  # the named policy api_default


def test_a_step_that_has_not_started():
    step = run_steps(WF, _run(), [], VERBS)[1]
    assert (step["attempt"], step["interrupted_count"], step["started_at"], step["finished_at"]) == (None,) * 4
    assert (step["input"], step["output"], step["error"], step["undo_status"]) == ([], None, None, None)
    assert step["undoable"] is True


@pytest.mark.parametrize(
    ("run_status", "step_status", "undo_status"),
    [
        ("blocked", "running", None), ("compensating", "failed", "done"), ("cancelled", "cancelled", "skipped"),
        ("running", "failed_continued", None),
    ],
)
def test_the_state_of_a_row_is_sent_as_it_is(run_status, step_status, undo_status):
    row = _row(
        "plan", "t.plan", step_status, attempt=2, interrupted_count=1, undo_status=undo_status,
        error={"kind": "permanent", "message": "no", "extra": "not sent"}, finished_at=T0 + timedelta(seconds=5),
    )
    step = run_steps(WF, _run(status=run_status), [row], VERBS)[0]
    assert (step["status"], step["undo_status"], step["attempt"], step["interrupted_count"]) == (
        step_status, undo_status, 2, 1,
    )
    assert step["error"] == {"kind": "permanent", "message": "no"}
    assert (step["started_at"], step["finished_at"]) == ("2026-07-15T12:00:00+00:00", "2026-07-15T12:00:05+00:00")
    assert "a-note" not in str(step)


# --- input and output ------------------------------------------------------------------------


def _shown(name, value):
    return {"name": name, "value": value, "hidden": False}


def _hidden(name):
    return {"name": name, "value": None, "hidden": True}


def test_only_listed_fields_have_a_value_and_the_order_is_the_model_s():
    params = {"docs": [{"kind": "Secret"}], "extra": 1, "labels": {"a": "b"}, "name": "web", "token": "ciphertext"}
    steps = run_steps(WF, _run(), [
        _row("plan", "t.plan", output=WAVES), _row("wave[0].apply", "t.apply", "running", params=params),
    ], VERBS)
    assert steps[0]["output"] == [_hidden("waves"), _shown("limit", 9)]
    assert steps[1]["input"] == [
        _shown("name", "web"), _shown("labels", {"a": "b"}), _hidden("token"), _hidden("docs"), _hidden("extra"),
    ]
    assert steps[1]["output"] is None


def test_an_empty_output_is_not_the_same_as_none():
    assert run_steps(WF, _run(), [_row("end", "t.ready")], VERBS)[-1]["output"] == []


@pytest.mark.parametrize("value", [{"a": {"b": "c"}}, [{"b": "c"}], [["c"]]])
def test_a_listed_field_that_holds_more_than_scalars_is_hidden(value):
    """A row from another release can hold another type under the same name."""
    steps = run_steps(WF, _run(), [_row("removed", "t.apply", params={"labels": value})], VERBS)
    assert steps[-1]["input"] == [_hidden("labels")]


def test_a_verb_that_no_longer_exists_shows_nothing():
    row = _row("old", "t.gone", params={"name": "web"}, output={"limit": 9})
    step = run_steps(WF, _run(), [row], VERBS)[-1]
    assert (step["undoable"], step["input"], step["output"]) == (None, [_hidden("name")], [_hidden("limit")])
