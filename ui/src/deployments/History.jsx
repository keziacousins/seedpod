import { DataTable } from "../kit/index.js";
import { auditRows } from "./model.js";

const configLink = (kind, name) =>
  name ? (
    <a class="sp-table-link sp-clip" href={`/config/${kind}/${encodeURIComponent(name)}`} title={name}>
      {name}
    </a>
  ) : (
    <div>–</div>
  );

const COLUMNS = [
  { key: "name", label: "Repository", kind: "name", width: 150 },
  { key: "branch", label: "Branch", kind: "text", width: 90 },
  { key: "commit", label: "Commit", kind: "mono", width: 80 },
  { key: "profile", label: "Profile", kind: "text", width: 140, render: (row) => configLink("profiles", row.profile) },
  { key: "strategy", label: "Strategy", kind: "text", width: 215, render: (row) => configLink("strategies", row.strategy) },
  { key: "created", label: "Created", kind: "text", width: 150, sortValue: (row) => row.createdAt },
];

/** The audit history: what was asked for when the deployment was made. The answer of the deployment has it. */
export function History({ deployment, loading, error }) {
  return (
    <DataTable
      label="Filter history"
      columns={COLUMNS}
      rows={auditRows(deployment?.audit_history)}
      loading={loading}
      error={error}
      emptyText="No audit history is recorded for this deployment."
    />
  );
}
