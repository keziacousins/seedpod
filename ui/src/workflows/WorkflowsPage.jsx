import { DrillDown } from "../kit/index.js";
import { usePage } from "../shell/context.js";
import { runName, shortId } from "./model.js";
import { RunList } from "./RunList.jsx";
import { RunPanel } from "./RunPanel.jsx";
import { createLinks, timersUrl } from "./routes.js";
import { StepPanel } from "./StepPanel.jsx";
import { TimerList } from "./TimerList.jsx";
import { useRun, useWorkflows } from "./useWorkflows.js";

/** The breadcrumb and the title of a route. `name` is that of the open run. */
function describe({ timers, run, step }, links, name) {
  const crumbs = [{ label: "Workflows", href: links.list() }];
  if (timers) {
    crumbs.push({ label: "Timers", href: timersUrl({}) });
    return { crumbs, title: "Timers, Workflows" };
  }
  if (!run) return { crumbs, title: "Workflows" };
  crumbs.push({ label: name, href: links.run(run.id) });
  if (!step) return { crumbs, title: run.tab === "steps" ? `Steps, ${name}` : name };
  crumbs.push({ label: "Steps", href: links.run(run.id, "steps") }, { label: step.path });
  return { crumbs, title: [step.tab !== "overview" && step.tab, step.path, name].filter(Boolean).join(", ") };
}

/**
 * The runs or the timers, and up to two panels over the runs. It stays mounted for every URL of the page, and each
 * panel is keyed by what the URL names (L8).
 */
export function WorkflowsPage({ route }) {
  const { list, timers, run, step } = route;
  const links = createLinks(list);
  const data = useWorkflows({ timersOpen: timers });
  const resource = { ...useRun(run?.id), id: run?.id };
  const row = run && data.runs.rows.find(({ id }) => id === run.id);
  const known = resource.data || row?.record;
  usePage(describe(route, links, run && (known ? runName(known) : `Run ${shortId(run.id)}`)));

  return (
    <DrillDown
      list={(cover) =>
        timers ? (
          <TimerList data={data} route={route} />
        ) : (
          <RunList data={data} route={route} links={links} cover={cover} />
        )
      }
      panels={[
        run &&
          ((covered) => (
            <RunPanel
              key={run.id}
              id={run.id}
              tab={run.tab}
              step={step}
              row={row}
              names={data.names}
              links={links}
              resource={resource}
              covered={covered}
            />
          )),
        step && (() => <StepPanel key={step.path} path={step.path} tab={step.tab} links={links} resource={resource} names={data.names} />),
      ]}
    />
  );
}
