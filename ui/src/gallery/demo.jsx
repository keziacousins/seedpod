/** What the panel screens share: the shell, and dev-stack drilled into. Not a screen, so not in `screens/`. */
import { useState } from "preact/hooks";
import {
  AppShell,
  Button,
  ConfirmDialog,
  DataTable,
  DrillDown,
  Facts,
  Gauges,
  LogView,
  Notice,
  Panel,
  Section,
  Tag,
} from "../kit/index.js";
import { formatBytes, formatMillicores } from "../lib/metrics.js";
import { lists, logs, metrics, podDetail, podMetrics, pods } from "./sample.js";

const nav = (items) => items.map(([id, label]) => ({ id, label, href: `#${id}` }));
export const NAV = [
  nav([["fleet", "Fleet"], ["deployments", "Deployments"], ["workflows", "Workflows"]]),
  nav([["snapshots", "Snapshots"], ["secrets", "Secrets"]]),
  nav([["presets", "Presets"], ["config", "Config"], ["keys", "API keys"]]),
  nav([["activity", "Activity"], ["health", "Health"]]),
];

const noop = () => {};

export function Shell({ theme, onTheme, current, crumbs, live, overlay, children }) {
  return (
    <AppShell
      groups={NAV}
      current={current}
      crumbs={crumbs}
      live={live}
      theme={theme}
      onTheme={onTheme}
      onLogout={noop}
      overlay={overlay}
    >
      {children}
    </AppShell>
  );
}

const pick = (list, keys) => keys.map((key) => list.columns.find((column) => column.key === key));
const rowOf = (list, id) => list.rows.find((row) => row.id === id);
const podEvents = (name) => lists.events.rows.filter((row) => row.object === `Pod/${name}`);

const CONTAINERS = lists.containers.rows.map((row) => ({
  ...row,
  cpu: { ...row.cpu, series: undefined },
  memory: { ...row.memory, series: undefined },
  image: row.image.split("/").pop(),
}));

// No usage lines here, so the figures need less room and the image can have it.
const CONTAINER_COLUMNS = lists.containers.columns.map((column) => ({
  ...column,
  width: { name: 180, state: 120, cpu: 90, memory: 110, image: 220 }[column.key],
}));

const ATTENTION = pick(lists.pods, ["name", "state", "restarts", "node", "namespace"]).map((column) => ({
  ...column,
  width: { name: 200, state: 180, restarts: 100, node: 120 }[column.key],
}));

const CLUSTER_TABS = [
  ["overview", "Overview"],
  ["pods", "Pods", lists.pods.rows.length],
  ["deployments", "Deployments", 2],
  ["events", "Events", lists.events.rows.length],
  ["history", "History", lists.history.rows.length],
];
const tabs = (base, list) => list.map(([id, label, count]) => ({ id, label, count, href: `#${base}/${id}` }));

function Table({ list, ...props }) {
  return <DataTable {...list} action={undefined} rowKey={(row) => row.id} {...props} />;
}

function ClusterOverview({ row, onPods, onPod }) {
  const current = metrics.clusters.find((entry) => entry.slug === row.id).current;
  const gib = (part, total) => `${(part / 1024 ** 3).toFixed(1)} of ${Math.round(total / 1024 ** 3)} GiB`;
  return (
    <>
      <Facts
        items={[
          { label: "Time left", value: row.left },
          { label: "Address", value: row.address?.text, href: row.address?.href },
          { label: "Repository", value: row.repository },
          { label: "Branch", value: row.branch },
          { label: "Provider", value: "digitalocean, ams3" },
          { label: "Health confirmed", value: "20s ago" },
          { label: "Created", value: "20 Dec 2026, 09:25" },
          { label: "Cluster ID", value: "c7e1f0a2", mono: true },
        ]}
      />
      <Section title="Usage, last hour">
        <Gauges
          items={[
            { label: "CPU", ...row.cpu, detail: "Across 3 nodes" },
            { label: "Memory", ...row.memory, detail: gib(current.memory_used_bytes, current.memory_total_bytes) },
            { label: "Swap", ...row.swap, detail: gib(current.swap_used_bytes, current.swap_total_bytes) },
            { label: "Memory pressure", ...row.pressure, limits: { warn: 10, high: 25 }, detail: "Time stalled on memory" },
          ]}
        />
      </Section>
      <Section title="Nodes">
        <Table list={lists.nodes} embed />
      </Section>
      <Section title="Pods that need attention" action={<Button onClick={onPods}>All {pods.length} pods</Button>}>
        <Table
          list={lists.pods}
          columns={ATTENTION}
          rows={lists.pods.rows.filter((pod) => pod.tone !== "ok")}
          groups={undefined}
          embed
          emptyText="Every pod is running."
          onOpen={onPod}
        />
      </Section>
    </>
  );
}

function PodOverview({ pod, onLogs }) {
  const api = pod.name === "api";
  const figures = podMetrics.clusters[0].pods[0];
  const gauge = (label, field, format) => ({
    label,
    value: api ? figures.current[field] : (pod[label === "CPU" ? "cpu" : "memory"].value ?? null),
    text: api ? format(figures.current[field]) : pod[label === "CPU" ? "cpu" : "memory"].text,
    series: api ? figures.series : undefined,
    field,
    response: podMetrics,
    max: "auto",
  });
  return (
    <>
      <Facts
        items={[
          { label: "Full name", value: pod.id, mono: true },
          { label: "Namespace", value: pod.namespace },
          { label: "Node", value: pod.node },
          { label: "Age", value: "2 days" },
          { label: "Restarts", value: pod.restarts, tone: pod.restarts > 5 ? "warn" : undefined },
          { label: "Ready", value: pod.ready },
          { label: "Pod IP", value: podDetail.ip, mono: true },
          { label: "Image", value: pod.image, mono: true },
        ]}
      />
      <Section title="Usage, last hour">
        <Gauges
          items={[
            gauge("CPU", "cpu_millicores", formatMillicores),
            gauge("Memory", "memory_bytes", formatBytes),
            { ...gauge("Memory", "swap_bytes", formatBytes), label: "Swap", value: 0, text: "0 MiB" },
          ]}
        />
      </Section>
      {api && (
        <>
          <Section title="Containers">
            <Table list={{ ...lists.containers, columns: CONTAINER_COLUMNS }} rows={CONTAINERS} embed onOpen={onLogs} />
          </Section>
          <Section title="Labels">
            <div class="sp-gallery-wrap">
              {Object.entries(podDetail.labels).map(([key, value]) => (
                <Tag key={key} mono>
                  {key}={value}
                </Tag>
              ))}
            </div>
          </Section>
        </>
      )}
    </>
  );
}

function PodLogs({ pod, lines, container, onContainer, onRefresh }) {
  const [tail, setTail] = useState(100);
  const [previous, setPrevious] = useState(false);
  const containers = (pod.name === "api" ? ["api", "tailscale"] : [pod.name]).map((id) => ({ id, label: id }));
  return (
    <LogView
      lines={lines}
      containers={containers}
      container={containers.some((c) => c.id === container) ? container : containers[0].id}
      onContainer={onContainer}
      tail={tail}
      onTail={setTail}
      tailOptions={[50, 100, 500]}
      previous={previous}
      onPrevious={setPrevious}
      onRefresh={onRefresh}
    />
  );
}

export function ClusterDemo({ theme, onTheme, live, start = {}, log = logs, onRefresh = noop }) {
  const [at, setAt] = useState({ item: "dev-stack", tab: "overview", pod: null, ptab: "overview", container: "api", ...start });
  const [note, setNote] = useState("");
  const [destroying, setDestroying] = useState(Boolean(start.destroy));
  const go = (next) => setAt((now) => ({ ...now, ...next }));
  const row = at.item && rowOf(lists.fleet, at.item);
  const pod = row && at.pod && rowOf(lists.pods, at.pod);
  const openPod = (next) => go({ pod: next.id, tab: "pods", ptab: at.pod ? at.ptab : "overview" });
  const closeAll = () => go({ item: null, pod: null, tab: "overview" });
  const closePod = () => go({ pod: null });
  const isCluster = row?.kind === "cluster" && row.id === "dev-stack";

  const crumbs = [{ label: "Fleet", href: "#fleet", onClick: closeAll }];
  if (row) crumbs.push({ label: row.name, href: `#${row.id}`, onClick: () => go({ pod: null, tab: "overview" }) });
  if (pod) crumbs.push({ label: "Pods", href: `#${row.id}/pods`, onClick: closePod }, { label: pod.name });

  const clusterPanel = (covered) => (
    <Panel
      key={row.id}
      covered={covered}
      tone={row.tone}
      title={row.name}
      state={row.state}
      onClose={closeAll}
      actions={
        <>
          <Button onClick={() => setNote(`Creating a snapshot of ${row.name}.`)}>Create snapshot</Button>
          <Button onClick={() => setNote(`Extending ${row.name}.`)}>Extend time</Button>
          <Button kind="danger" onClick={() => setDestroying(true)}>
            Destroy
          </Button>
        </>
      }
      tabs={tabs(row.id, isCluster ? CLUSTER_TABS : CLUSTER_TABS.slice(0, 1))}
      tab={at.tab}
      onTab={(tab) => go({ tab, pod: null })}
      flush={at.tab !== "overview"}
    >
      {at.tab === "overview" && isCluster && (
        <ClusterOverview row={row} onPods={() => go({ tab: "pods" })} onPod={openPod} />
      )}
      {at.tab === "overview" && !isCluster && <Facts items={[{ label: "Status", value: row.state }]} />}
      {at.tab === "pods" && (
        <Table list={lists.pods} cover={covered ? "names" : "none"} selectedKey={at.pod} onOpen={openPod} />
      )}
      {at.tab === "deployments" && (
        <Table
          list={lists.deployments}
          columns={lists.deployments.columns.filter((column) => column.key !== "cluster")}
          rows={lists.deployments.rows.filter((entry) => entry.cluster === row.id)}
        />
      )}
      {at.tab === "events" && <Table list={lists.events} />}
      {at.tab === "history" && <Table list={lists.history} />}
    </Panel>
  );

  const podPanel = pod && (
    <Panel
      key={pod.id}
      tone={pod.tone}
      title={pod.name}
      state={pod.state}
      onClose={closePod}
      tabs={tabs(`${row.id}/pods/${pod.id}`, [
        ["overview", "Overview"],
        ["logs", "Logs"],
        ["env", "Environment", lists.env.rows.length],
        ["events", "Events", podEvents(pod.id).length],
      ])}
      tab={at.ptab}
      onTab={(ptab) => go({ ptab })}
      flush={at.ptab !== "overview"}
    >
      {at.ptab === "overview" && <PodOverview pod={pod} onLogs={(c) => go({ container: c.id, ptab: "logs" })} />}
      {at.ptab === "logs" && <PodLogs
          pod={pod}
          lines={log}
          onRefresh={onRefresh}
          container={at.container}
          onContainer={(container) => go({ container })}
        />}
      {at.ptab === "env" && <Table list={lists.env} />}
      {at.ptab === "events" && (
        <Table list={lists.events} rows={podEvents(pod.id)} groups={undefined} />
      )}
    </Panel>
  );

  const dialog = row && destroying && (
    <ConfirmDialog
      title={`Destroy ${row.name}?`}
      text="This deletes the cluster, its 3 nodes and all their data. You cannot undo it."
      confirmLabel="Destroy cluster"
      destructive
      onConfirm={() => {
        setDestroying(false);
        setNote(`Destroying ${row.name}.`);
      }}
      onClose={() => setDestroying(false)}
    />
  );

  return (
    <Shell theme={theme} onTheme={onTheme} current="fleet" crumbs={crumbs} live={live} overlay={dialog}>
      <DrillDown
        list={(cover) => (
          <Table
            list={lists.fleet}
            cover={cover}
            selectedKey={at.item}
            onOpen={(next) => go({ item: next.id, pod: null, tab: "overview" })}
            action={{ label: lists.fleet.action, onClick: () => setNote("Creating an instance.") }}
          />
        )}
        panels={[row && clusterPanel, podPanel]}
      />
      <Notice text={note} onDismiss={() => setNote("")} />
    </Shell>
  );
}
