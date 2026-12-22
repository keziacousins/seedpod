import { DataTable } from "../../kit/DataTable.jsx";
import { metrics } from "../sample.js";
import "./table-screens.css";

const COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 248 },
  { key: "cpu", label: "CPU", kind: "usage", width: 150 },
  { key: "memory", label: "Memory", kind: "usage", width: 150 },
  { key: "tags", label: "Tags", kind: "tags", width: 190 },
  { key: "address", label: "Address", kind: "link", width: 200 },
  { key: "age", label: "Age", kind: "text", sortValue: (row) => row.hours },
];

const usage = (slug, field) => {
  const entry = metrics.clusters.find((cluster) => cluster.slug === slug);
  return { value: entry?.current?.[field] ?? null, series: entry?.series, field, response: metrics };
};

const row = (name, tone, sub, from, tags, host, age, hours) => ({
  id: name,
  name,
  tone,
  state: sub,
  sub,
  cpu: usage(from, "cpu_percent"),
  memory: usage(from, "memory_percent"),
  tags,
  address: host ? { text: host, href: `https://${host}` } : "",
  age,
  hours,
});

const ROWS = [
  row("dev-stack", "ok", "Cluster, 3 nodes", "dev-stack", ["dev", "main"], "dev.exampleco.test", "2d", 48),
  row("staging", "ok", "Cluster, 3 nodes", "staging", ["staging", "release"], "staging.exampleco.test", "9d", 216),
  row("web-preview", "warn", "Destroy scheduled", "web-preview", ["preview"], "pr-214.exampleco.test", "5h", 5),
  row("build-2", "busy", "Provisioning", null, ["worker"], "", "1m", 1 / 60),
  row("old-preview", "idle", "Destroyed", null, ["preview"], "", "12d", 288),
];

/** The `DataTable` reference: every kind of cell. */
export default function DataTableScreen() {
  return (
    <main class="sp-tables-page">
      <h1 class="sp-sr">Table</h1>
      <DataTable columns={COLUMNS} rows={ROWS} hrefFor={(item) => `#/${item.id}`} />
    </main>
  );
}
