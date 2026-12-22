"""engine/run_steps.py -- the steps of one workflow run, as ``GET /api/workflows/{run_id}`` sends them
(DR-0070).

Pure: the workflow file, the run's rows and the verb registry in, a list of plain dicts out. No IO, no
clock, and no secret manager: a stored secret is ciphertext and is never decrypted here.

**Closed by default.** ``workflow_steps.params`` and ``.output`` hold whole manifests, host keys and
encrypted secrets. A value is sent only if the verb names its field in ``Step.shown_params`` or
``Step.shown_output``, and the stored value is a scalar or a list or map of scalars. Of every other
field only the name is sent.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from typing import Any, Protocol

from pydantic import BaseModel

from seedpod.data.repositories import WorkflowRunRow, WorkflowStepRow
from seedpod.engine.config import ForeachDef, Ref, StepDef, WorkflowDefinition
from seedpod.engine.schedule import NAMED_POLICIES
from seedpod.engine.step import Step

__all__ = ["definition_matches", "run_steps"]

_FINISHED = ("succeeded", "failed_continued")  # the statuses whose output a later step can read
_SCALARS = (str, int, float, bool, type(None))


class VerbLookup(Protocol):
    """The one method of ``StepRegistry`` that this module needs."""

    def verb(self, name: str) -> Step | None: ...


def definition_matches(definition: WorkflowDefinition | None, run: WorkflowRunRow) -> bool:
    """True if ``definition`` is the version of the workflow that the run was started with."""
    return (
        definition is not None
        and definition.workflow == run.workflow
        and definition.version == run.workflow_version
    )


def run_steps(
    definition: WorkflowDefinition | None,
    run: WorkflowRunRow,
    rows: Sequence[WorkflowStepRow],
    verbs: VerbLookup,
) -> list[dict[str, Any]]:
    """Every step of the run: in the order of the file, loops round by round, then the rows that have no
    place in the file, by start time. With another version of the file, only the rows."""
    left = {row.step_path: row for row in rows}
    steps = []
    if definition is not None and definition_matches(definition, run):
        for path, step_def, scope in _planned(definition, run, rows):
            row = left.pop(path, None)
            steps.append(_step(path, step_def, row, scope, verbs))
    for row in sorted(left.values(), key=lambda r: r.started_at):
        steps.append(_step(row.step_path, None, row, {}, verbs))
    return steps


# ----------------------------------------------------------------------------------
# The file: which steps there are, and what a reference in each can read
# ----------------------------------------------------------------------------------


def _planned(
    definition: WorkflowDefinition, run: WorkflowRunRow, rows: Sequence[WorkflowStepRow]
) -> Iterator[tuple[str, StepDef, Mapping[str, Any]]]:
    outputs = {r.step_path: r.output for r in rows if r.status in _FINISHED and r.output is not None}
    scope: dict[str, Any] = {"run": run.args}
    scope |= {e.id: outputs[e.id] for e in definition.steps if isinstance(e, StepDef) and e.id in outputs}
    for entry in definition.steps:
        if isinstance(entry, StepDef):
            yield entry.id, entry, scope
            continue
        items = _resolve(entry.items, scope)
        if not isinstance(items, list):  # the number of rounds is not known yet
            for body in entry.body:
                yield _path(entry, "*", body), body, scope
            continue
        for index, item in enumerate(items):
            finished = {b.id: outputs[p] for b in entry.body if (p := _path(entry, index, b)) in outputs}
            for body in entry.body:
                yield _path(entry, index, body), body, {**scope, entry.as_: item, **finished}


def _path(loop: ForeachDef, index: int | str, body: StepDef) -> str:
    return f"{loop.id}[{index}].{body.id}"


def _resolve(ref: Ref, scope: Mapping[str, Any]) -> Any:
    """What the reference points to in the STORED outputs, or None if that is not there yet."""
    value: Any = scope
    for part in ref.path.split("."):
        if not isinstance(value, Mapping) or part not in value:
            return None
        value = value[part]
    return value


# ----------------------------------------------------------------------------------
# One step
# ----------------------------------------------------------------------------------


def _step(
    path: str, step_def: StepDef | None, row: WorkflowStepRow | None, scope: Mapping[str, Any], verbs: VerbLookup
) -> dict[str, Any]:
    name = row.verb if row is not None else step_def.uses
    verb = verbs.verb(name)
    if step_def is not None and step_def.uses != name:
        step_def = None  # the file now has another verb here, so its settings are not this step's
    return {
        "path": path,
        "verb": name,
        "status": row.status if row is not None else "not_started",
        "attempt": row.attempt if row is not None else None,
        "interrupted_count": row.interrupted_count if row is not None else None,
        "undo_status": row.undo_status if row is not None else None,
        "undoable": verb.undoable if verb is not None else None,
        "error": _error(row),
        "started_at": row.started_at.isoformat() if row is not None else None,
        "finished_at": row.finished_at.isoformat() if row is not None and row.finished_at is not None else None,
        "retry": _retry(step_def, verb),
        "timeout_seconds": _timeout(step_def, verb),
        "gate": _gate(step_def, scope),
        "repeats": "[*]" in path,
        "input": _fields(row.params, verb and verb.Params, verb and verb.shown_params) if row is not None else [],
        "output": (
            _fields(row.output, verb and verb.Output, verb and verb.shown_output)
            if row is not None and row.output is not None
            else None
        ),
    }


def _error(row: WorkflowStepRow | None) -> dict[str, Any] | None:
    if row is None or row.error is None:
        return None
    return {"kind": row.error.get("kind"), "message": row.error.get("message")}


def _retry(step_def: StepDef | None, verb: Step | None) -> dict[str, Any] | None:
    """The file's retry, else the verb's, as the engine chooses it."""
    if step_def is None:
        return None
    retry = step_def.retry
    if retry is None:
        if verb is None:
            return None
        retry = verb.default_retry
    elif isinstance(retry, str):
        retry = NAMED_POLICIES[retry]
    return {
        "max_attempts": retry.max_attempts,
        "base_delay_seconds": retry.base_delay_seconds,
        "factor": retry.factor,
        "max_delay_seconds": retry.max_delay_seconds,
    }


def _timeout(step_def: StepDef | None, verb: Step | None) -> int | None:
    if step_def is None:
        return None
    return step_def.timeout_seconds or (verb.default_timeout_seconds if verb is not None else None)


def _gate(step_def: StepDef | None, scope: Mapping[str, Any]) -> dict[str, Any] | None:
    if step_def is None or step_def.gate is None:
        return None
    gate = step_def.gate
    timeout = _resolve(gate.timeout_seconds, scope) if isinstance(gate.timeout_seconds, Ref) else gate.timeout_seconds
    is_number = isinstance(timeout, (int, float)) and not isinstance(timeout, bool)
    return {
        "timeout_seconds": timeout if is_number else None,
        "interval_seconds": gate.interval_seconds,
        "settle_seconds": gate.settle_seconds,
    }


# ----------------------------------------------------------------------------------
# Input and output: the names of all fields, the values of the listed ones
# ----------------------------------------------------------------------------------


def _fields(
    stored: Mapping[str, Any], model: type[BaseModel] | None, shown: frozenset[str] | None
) -> list[dict[str, Any]]:
    """The stored fields in the order of the model, then any the model does not have (a row from another
    release). ``model`` and ``shown`` are None for a verb that no longer exists: nothing is shown."""
    known = [name for name in (model.model_fields if model is not None else ()) if name in stored]
    names = known + sorted(set(stored) - set(known))
    fields = []
    for name in names:
        value = stored[name]
        show = name in known and name in (shown or ()) and _is_plain(value)
        fields.append({"name": name, "value": value if show else None, "hidden": not show})
    return fields


def _is_plain(value: Any) -> bool:
    """A scalar, or a list or map of scalars. A row from another release can hold something else under a
    listed name, and that is not shown."""
    if isinstance(value, Mapping):
        value = list(value.values())
    if isinstance(value, list):
        return all(isinstance(v, _SCALARS) for v in value)
    return isinstance(value, _SCALARS)
