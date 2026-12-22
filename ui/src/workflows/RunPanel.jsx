import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { Banner, Button, DataTable, Facts, Panel, useSlow } from "../kit/index.js";
import {
  cancelledText, cancelNote, errorSentence, isActive, isCurrentStep, leftBehind, noStepsText, progressText, runFacts,
  runName, runNote, runState, shortId, stepRows, STEP_GROUPS,
} from "./model.js";
import { useClock, useProgress } from "./useWorkflows.js";

const COLUMNS = [
  { key: "name", label: "Step", kind: "name", width: 248 },
  { key: "state", label: "Status", kind: "text", width: 140 },
  { key: "attempt", label: "Attempt", kind: "text", width: 90 },
  { key: "took", label: "Duration", kind: "text", width: 110, sortValue: (row) => row.tookSeconds },
  { key: "undo", label: "Undo", kind: "text", width: 130 },
];

function Overview({ run, names, links, now }) {
  const current = run.steps.find(isCurrentStep);
  const progress = useProgress(run.id, current?.path);
  const note = runNote(run);
  const cancel = cancelNote(run);
  const { left, gone } = leftBehind(run, names);
  // A cancel is not a failure of the step it came at.
  const failed = run.error?.kind === "cancelled" ? null : run.failed_step;
  const state = runState(run);
  const went = run.steps.filter((step) => step.status === "failed_continued");
  const open = (path) => <Button href={links.step(run.id, path)}>Open step</Button>;
  // The run's own error says only that the time is up. The step has what the last try said.
  const why = run.steps.find((step) => step.path === failed)?.error || run.error;

  return (
    <>
      {left && <Banner title="Something may be left behind" text={left} />}
      {gone && <p class="sp-intro">{gone}</p>}
      {run.status === "failed" && (
        <Banner
          tone={state.tone}
          title={state.state === "Unknown" ? "Seedpod cannot tell whether it worked" : failed ? `Failed at ${failed}` : "Failed"}
          text={errorSentence(why)}
          action={failed && run.steps.some((step) => step.path === failed) && open(failed)}
        />
      )}
      {note && (
        <Banner
          tone={note.tone}
          title={note.title}
          text={[
            run.status === "running" && progress ? progressText(progress) : note.text,
            failed && run.status !== "running" ? `Failed at ${failed}: ${errorSentence(why)}` : "",
          ]
            .filter(Boolean)
            .join(" ")}
          action={(current && open(current.path)) || (failed && open(failed))}
        />
      )}
      {cancel && <Banner tone="warn" title="Cancel asked for" text={cancel} />}
      {run.status === "cancelled" && <p class="sp-intro">{cancelledText(run)}</p>}
      {went.length > 0 && (
        <Banner
          tone="warn"
          title={`${went.length} ${went.length === 1 ? "step" : "steps"} failed, and the run went on`}
          text={went.map((step) => step.path).join(", ")}
          action={open(went[0].path)}
        />
      )}
      {!run.definition_matches && run.steps.length > 0 && (
        <p class="sp-intro">
          Steps that have not started are not known: this version of Seedpod has another file for this workflow than the
          run used.
        </p>
      )}
      {run.steps.length === 0 && <p class="sp-intro">{noStepsText(run)}</p>}
      <Facts items={runFacts(run, names, now)} />
    </>
  );
}

/** One run: what happened, and its steps. `resource` is the run as `useRun` reads it. */
export function RunPanel({ id, tab, step, row, names, links, resource, covered }) {
  const run = resource.data;
  const known = run || row?.record;
  const slow = useSlow(!run && resource.loading);
  const now = useClock(isActive(known));
  const [view, setView] = useState({});
  const rows = stepRows(run, now);
  const { tone, state } = known ? runState(known) : {};
  const missing = resource.error && !run;
  const flush = !missing && tab === "steps" && Boolean(run?.steps.length);

  return (
    <Panel
      title={known ? runName(known) : `Run ${shortId(id)}`}
      tone={tone}
      state={state}
      tabs={
        missing
          ? undefined
          : [
              { id: "overview", label: "Overview", href: links.run(id) },
              { id: "steps", label: "Steps", href: links.run(id, "steps"), count: run?.steps.length },
            ]
      }
      tab={tab}
      covered={covered}
      flush={flush}
      onClose={() => go(links.list())}
    >
      {resource.error && !flush && (
        <Banner
          title={run ? "Could not refresh. What is shown may be old." : "Could not load the run"}
          text={resource.error.status === 404 ? "There is no run with this ID, or your key may not see it." : resource.error.message}
          action={<Button onClick={resource.reload}>Try again</Button>}
        />
      )}
      {slow && <p class="sp-intro">Loading</p>}
      {run &&
        (tab === "steps" ? (
          run.steps.length ? (
            <DataTable
              label="Filter steps"
              columns={COLUMNS}
              groups={STEP_GROUPS}
              rows={rows}
              selectedKey={step?.path}
              hrefFor={(item) => links.step(id, item.id)}
              cover={covered ? "names" : "none"}
              error={resource.error && { message: resource.error.message, onRetry: resource.reload, asOf: resource.asOf }}
              emptyText={view.group === "undone" ? "Nothing was undone." : "No step has failed."}
              view={view}
              onViewChange={setView}
              notes={
                run.definition_matches ? [] : ["Steps that have not started are not known: the workflow file is another one now."]
              }
            />
          ) : (
            <p class="sp-intro">{noStepsText(run)}</p>
          )
        ) : (
          <Overview run={run} names={names} links={links} now={now} />
        ))}
    </Panel>
  );
}

