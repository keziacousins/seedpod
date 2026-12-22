import { route as go } from "preact-router";
import { Banner, Button, DataTable, Facts, Panel, Section, useSlow } from "../kit/index.js";
import {
  errorSentence, isActive, isCurrentStep, progressText, repeatsText, stepFacts, stepFailureTitle, stepState, valueText,
} from "./model.js";
import { useClock, useProgress } from "./useWorkflows.js";

const lines = (row) => (
  <div class="sp-table-wrap sp-mono">
    {row.value ? row.value.split("\n").map((line) => <div key={line}>{line}</div>) : "–"}
  </div>
);

const COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 220, wrap: true },
  { key: "value", label: "Value", kind: "mono", width: 520, render: lines },
];

function Values({ title, items }) {
  const rows = items.map(({ name, value, hidden }) => ({ id: name, name, value: hidden ? "Not shown" : valueText(value) }));
  return (
    <>
      {items.some((item) => item.hidden) && (
        <p class="sp-intro">Some values are not shown, because they could hold secrets.</p>
      )}
      <DataTable embed label={title} columns={COLUMNS} rows={rows} emptyText={`This step has no ${title.toLowerCase()}.`} />
    </>
  );
}

function Overview({ run, step, now, names }) {
  const progress = useProgress(run.id, step.path);
  const running = isCurrentStep(step) && isActive(run);
  return (
    <>
      {step.error && (
        <Banner
          tone={step.status === "failed_continued" ? "warn" : "fail"}
          title={stepFailureTitle(step)}
          text={errorSentence(step.error)}
        />
      )}
      {step.repeats && <p class="sp-intro">{repeatsText(step)}</p>}
      {running && progress && (
        <Section title="Now">
          <p role="status">{progressText(progress)}</p>
        </Section>
      )}
      <Facts items={stepFacts(step, run, now, names)} />
    </>
  );
}

/** One step of a run. */
export function StepPanel({ path, tab, links, resource, names }) {
  const run = resource.data;
  const step = run?.steps.find((item) => item.path === path);
  const slow = useSlow(!run && resource.loading);
  const now = useClock(Boolean(step && isCurrentStep(step) && isActive(run)));
  const { tone, state } = step ? stepState(step, run) : {};
  const id = run?.id;
  const runId = resource.id;

  return (
    <Panel
      title={path}
      tone={tone}
      state={state}
      tabs={
        step
          ? [
              { id: "overview", label: "Overview", href: links.step(id, path) },
              { id: "input", label: "Input", href: links.step(id, path, "input") },
              { id: "output", label: "Output", href: links.step(id, path, "output") },
            ]
          : undefined
      }
      tab={tab}
      onClose={() => go(links.run(runId, "steps"))}
    >
      {resource.error && (
        <Banner
          title={run ? "Could not refresh. What is shown may be old." : "Could not load the step"}
          text={resource.error.status === 404 ? "There is no run with this ID, or your key may not see it." : resource.error.message}
          action={<Button onClick={resource.reload}>Try again</Button>}
        />
      )}
      {slow && <p class="sp-intro">Loading</p>}
      {run && !step && (
        <Banner
          tone="warn"
          title="There is no such step"
          text={
            path.includes("[*]")
              ? "The rounds of this loop are known now. Choose a step in the list."
              : "This run has no step with this name. Choose one in the list."
          }
        />
      )}
      {step &&
        (tab === "input" ? (
          step.status === "not_started" ? (
            <p class="sp-intro">This step has not started.</p>
          ) : (
            <Values title="Input" items={step.input} />
          )
        ) : tab === "output" ? (
          step.output ? (
            <Values title="Output" items={step.output} />
          ) : (
            <p class="sp-intro">This step has no output yet.</p>
          )
        ) : (
          <Overview run={run} step={step} now={now} names={names} />
        ))}
    </Panel>
  );
}
