import { DataTable } from "../../kit/DataTable.jsx";
import { lists, metrics } from "../sample.js";

const COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 248 },
  { key: "state", label: "Status", kind: "text", width: 150 },
  { key: "address", label: "Address", kind: "link" },
];
const ROWS = lists.fleet.rows.slice(0, 2);
const MESSAGE = "503 Service Unavailable: the database is locked";

// Usage columns for the embedded table: a percentage, a long figure, and one too narrow for its line.
const USAGE_COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 200 },
  { key: "cpu", label: "CPU", kind: "usage", width: 146 },
  { key: "bytes", label: "Memory", kind: "usage", width: 180 },
  { key: "narrow", label: "Narrow", kind: "usage", width: 96 },
];
const figure = (row, value, text) => ({ value, text, series: row.memory.series, field: "memory_percent", response: metrics, max: "auto" });
const USAGE_ROWS = ROWS.map((row, i) => {
  const bytes = figure(row, row.memory.value, i ? "1023 MiB" : "380 MiB");
  return { ...row, bytes, narrow: bytes };
});

const STATES = [
  ["First load", { loading: true, rows: [] }],
  ["Empty", { rows: [], emptyText: "There are no snapshots yet.", action: { label: "Create snapshot" } }],
  ["Nothing matches", { view: { filter: "api" } }],
  ["Failed, with no rows", { rows: [], error: { message: MESSAGE, onRetry() {} } }],
  ["Failed, with old rows", { error: { message: MESSAGE, onRetry() {}, asOf: Date.now() - 4 * 60000 } }],
  ["Short table in an overview", { embed: true, label: "Nodes", columns: USAGE_COLUMNS, rows: USAGE_ROWS }],
];

/** E1, E3, E4 and the embedded table. */
export default function TableStates() {
  return (
    <main class="sp-gallery" aria-label="Table states" tabIndex={0}>
      <h1 class="sp-sr">Table states</h1>
      {STATES.map(([title, props]) => (
        <section key={title} aria-label={title}>
          <h2 class="sp-title">{title}</h2>
          <DataTable columns={COLUMNS} rows={ROWS} hrefFor={(row) => `#/${row.id}`} {...props} />
        </section>
      ))}
    </main>
  );
}
