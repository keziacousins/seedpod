import { route as go } from "preact-router";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useMetrics } from "../../hooks/useMetrics.js";
import { Banner, Button, DataTable, Facts, Gauges, Section, Segments, Tag, useSlow } from "../../kit/index.js";
import { age } from "../../kit/table-data.js";
import { formatBytes, formatMillicores, metricsUrl, num } from "../../lib/metrics.js";
import { limitText, resourceLimits, resourceMarks, resourceText } from "../resources.js";
import { formatAgo, sentence } from "../../lib/format.js";
import { metricsNotes } from "../data.js";
import { useMinute } from "../../lib/useMinute.js";
import { containerStatus, containersOf, failures, isGone, portsText, splitImage, volumeRows } from "./pod.js";

const FIGURES = [
  ["cpu", "CPU", "cpu_millicores", formatMillicores],
  ["memory", "Memory", "memory_bytes", formatBytes],
  ["swap", "Swap", "swap_bytes", formatBytes],
];

export function Gone({ namespace }) {
  const text = `A new deployment replaces its pods. Look for the new one in the pod list of namespace ${namespace}.`;
  return <Banner tone="idle" title="This pod is gone" text={text} />;
}

/** "Loading", but only after 300 ms (E1). */
function Loading() {
  const slow = useSlow(true);
  return <p role="status">{slow ? "Loading" : ""}</p>;
}

/** The last hour of the pod, or of one of its containers. */
function Usage({ metrics, entry, containers, pod }) {
  const [scope, setScope] = useState("");
  const now = useMinute();
  const chosen = containers.some((container) => container.name === scope) ? scope : "";
  const figures = chosen ? entry?.containers?.find((container) => container.name === chosen) : entry;
  const item = chosen ? containers.find((container) => container.name === chosen) : pod;
  const options = [{ id: "", label: "Whole pod" }, ...containers.map((container) => ({ id: container.name, label: container.name }))];
  return (
    <Section
      title="Usage, last hour"
      action={containers.length > 1 && <Segments label="Usage of" options={options} value={chosen} onChange={setScope} />}
    >
      {metricsNotes(metrics, Math.max(now, Date.now())).map((note) => (
        <p key={note} class="sp-t-none">
          {note}
        </p>
      ))}
      {!metrics.loading && (
        <Gauges
          items={FIGURES.map(([, label, field, format]) => {
            const value = num(figures?.current?.[field]);
            const text = value === null ? undefined : format(value);
            return {
              ...{ label, value, text, series: figures?.series, field, response: metrics.data, max: "auto" },
              ...{ detail: resourceText(item, field), keepDetail: true, marks: resourceMarks(item, field), limits: resourceLimits(item, field) },
            };
          })}
        />
      )}
    </Section>
  );
}

const twoLines = (top, bottom, { mono, title, tone } = {}) => (
  <div class="sp-table-two" title={title}>
    <span class={["sp-clip", mono && "sp-mono", tone && `sp-t-${tone}`].filter(Boolean).join(" ")}>{top}</span>
    {bottom && <small class="sp-clip">{bottom}</small>}
  </div>
);

const column = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });

/** Whether the box is too narrow for every column. The panel is narrow well above 900 px, beside the pod list. */
function useTight(below) {
  const ref = useRef(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setTight(entry.contentRect.width < below));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [below]);
  return [ref, tight];
}

/**
 * Every container, with what its own page used to say. A row opens its log. Its swap is in the usage above; when there
 * is little room, so are its CPU and memory.
 */
function Containers({ clusterId, namespace, name, links, containers, metrics, entry }) {
  const now = useMinute();
  const [box, tight] = useTight(640);
  const rows = containers.map((container) => {
    const status = containerStatus(container);
    const [image, registry] = splitImage(container.image);
    const own = entry?.containers?.find((item) => item.name === container.name);
    const usage = FIGURES.map(([key, , field, format]) => {
      const value = num(own?.current?.[field]);
      const more = { max: "auto", limits: resourceLimits(container, field), detail: limitText(container, field) };
      return [key, metrics.loading ? { pending: true } : { value, text: value === null ? undefined : format(value), ...more }];
    });
    return {
      id: container.name,
      name: container.name,
      sub: [container.init ? "Init container" : "Container", portsText(container.ports)].filter(Boolean).join(", "),
      tone: status.tone,
      state: status.text,
      stateDetail:
        status.exit !== undefined ? `Exit ${status.exit}` : status.since ? `Started ${formatAgo(status.since, Math.max(now, Date.now()))}` : "",
      restarts: container.restarts,
      ...Object.fromEntries(usage),
      image,
      registry,
      fullImage: container.image,
    };
  });
  const all = [
    { key: "name", label: "Container", kind: "name", width: 170 },
    column("state", "Status", 180, { render: (row) => twoLines(row.state, row.stateDetail, { title: row.state }) }),
    column("restarts", "Restarts", 80),
    { key: "cpu", label: "CPU", kind: "usage", width: 80 },
    { key: "memory", label: "Memory", kind: "usage", width: 100 },
    column("image", "Image", 200, { render: (row) => twoLines(row.image, row.registry, { mono: true, title: row.fullImage }) }),
  ];
  const columns = tight ? all.filter(({ kind }) => kind !== "usage") : all;
  const href = (row) => links.pod(clusterId, namespace, name, "logs", { container: row.id });
  return (
    <Section title="Containers">
      <div ref={box}>
        <DataTable label="Containers" embed columns={columns} rows={rows} hrefFor={href} emptyText="This pod has no containers." />
      </div>
    </Section>
  );
}

const CONDITION_COLUMNS = [
  { key: "name", label: "Condition", kind: "name", width: 160 },
  column("value", "Status", 80),
  column("why", "Reason", 220),
  column("changed", "Changed", 90, { sortValue: (row) => row.at }),
];
const VOLUME_COLUMNS = [
  { key: "name", label: "Volume", kind: "name", width: 200 },
  column("type", "Type", 160),
  column("source", "Source", 300, { kind: "mono" }),
];
const ANNOTATION_COLUMNS = [
  { key: "name", label: "Annotation", kind: "mono", width: 340 },
  column("value", "Value", 560, { kind: "mono" }),
];

function Conditions({ conditions }) {
  const now = useMinute();
  const rows = conditions.map((condition) => ({
    id: condition.type,
    name: condition.type,
    value: condition.status,
    valueTone: condition.status === "True" ? undefined : "warn",
    why: [condition.reason, condition.message].filter(Boolean).join(". "),
    changed: condition.lastTransitionTime ? formatAgo(condition.lastTransitionTime, Math.max(now, Date.now())) : "",
    at: condition.lastTransitionTime,
  }));
  return <DataTable label="Conditions" embed columns={CONDITION_COLUMNS} rows={rows} emptyText="Kubernetes has sent no conditions." />;
}

export function Overview({ clusterId, namespace, name, links, pod, resource }) {
  const { error, asOf, reload } = resource;
  // Asked for once, for the gauges and for the table. Only one pod is asked for, so its hour comes with it.
  const metrics = useMetrics(metricsUrl({ cluster: clusterId, namespace, pod: name }));
  const entry = metrics.data?.clusters?.[0]?.pods?.find((item) => item.namespace === namespace && item.name === name);
  const gone = isGone(error);
  const retry = <Button onClick={reload}>Try again</Button>;
  if (!pod) {
    if (gone) return null; // the panel says it
    if (error) return <Banner title="Could not load this pod" text={error.message} action={retry} />;
    return <Loading />;
  }

  const containers = containersOf(pod);
  const restarts = pod.containers.reduce((sum, container) => sum + container.restarts, 0);
  const ready = `${pod.containers.filter((container) => container.ready).length}/${pod.containers.length}`;
  const annotations = Object.entries(pod.annotations || {});
  const labels = Object.entries(pod.labels || {});
  const volumes = volumeRows(pod.volumes);
  const open = (logs) => () =>
    go(links.pod(clusterId, namespace, name, logs ? "logs" : "events", logs || undefined));

  return (
    <>
      {error && !gone && (
        <Banner title="Could not read this pod again" text={`${sentence(error.message)} What is below is ${age(asOf)} old.`} action={retry} />
      )}
      {!gone &&
        failures(pod).map((failure) => (
          <Banner
            key={failure.key}
            tone={failure.tone}
            title={failure.title}
            text={failure.text}
            action={<Button onClick={open(failure.logs)}>{failure.logs ? "Show logs" : "Show events"}</Button>}
          />
        ))}
      <Facts
        items={[
          { label: "Full name", value: pod.name, mono: true },
          { label: "Phase", value: pod.status },
          { label: "Namespace", value: pod.namespace },
          { label: "Node", value: pod.node },
          { label: "Age", value: pod.age },
          { label: "Restarts", value: restarts, tone: restarts > 5 ? "warn" : undefined },
          { label: "Ready", value: ready },
          { label: "Pod IP", value: pod.ip, mono: true, copy: true },
          { label: "Host IP", value: pod.hostIP, mono: true, copy: true },
        ]}
      />
      {!gone && <Usage pod={pod} metrics={metrics} entry={entry} containers={pod.containers} />}
      <Containers {...{ clusterId, namespace, name, links, containers, metrics, entry }} />
      <Section title="Conditions">
        <Conditions conditions={pod.conditions || []} />
      </Section>
      {volumes.length > 0 && (
        <Section title="Volumes">
          <DataTable label="Volumes" embed columns={VOLUME_COLUMNS} rows={volumes} />
        </Section>
      )}
      {labels.length > 0 && (
        <Section title="Labels">
          <div>
            {labels.map(([key, value]) => (
              <span key={key}>
                <Tag mono>
                  {key}={value}
                </Tag>{" "}
              </span>
            ))}
          </div>
        </Section>
      )}
      {annotations.length > 0 && (
        <Section title="Annotations">
          <DataTable
            label="Annotations"
            embed
            columns={ANNOTATION_COLUMNS}
            rows={annotations.map(([key, value]) => ({ id: key, name: key, value }))}
          />
        </Section>
      )}
    </>
  );
}
