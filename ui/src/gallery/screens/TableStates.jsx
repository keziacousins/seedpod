import { DataTable } from "../../kit/DataTable.jsx";
import { lists } from "../sample.js";

const COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 248 },
  { key: "state", label: "Status", kind: "text", width: 150 },
  { key: "address", label: "Address", kind: "link" },
];
const ROWS = lists.fleet.rows.slice(0, 2);
const MESSAGE = "503 Service Unavailable: the database is locked";

const STATES = [
  ["First load", { loading: true, rows: [] }],
  ["Empty", { rows: [], emptyText: "There are no snapshots yet.", action: { label: "Create snapshot" } }],
  ["Nothing matches", { view: { filter: "api" } }],
  ["Failed, with no rows", { rows: [], error: { message: MESSAGE, onRetry() {} } }],
  ["Failed, with old rows", { error: { message: MESSAGE, onRetry() {}, asOf: Date.now() - 4 * 60000 } }],
  ["Short table in an overview", { embed: true, label: "Nodes" }],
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
