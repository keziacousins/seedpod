import { DataTable } from "../kit/index.js";
import { sentence } from "../lib/format.js";
import { useLive } from "../lib/useLive.js";
import { usePage } from "../shell/context.js";
import { healthRows } from "./model.js";
import { useHealth } from "./useHealth.js";

const COLUMNS = [
  { key: "name", label: "Component", kind: "name", width: 270 },
  { key: "state", label: "Status", kind: "text", width: 170 },
  {
    key: "detail",
    label: "Detail",
    kind: "text",
    render: (row) => (
      <div class="sp-table-wrap">
        {row.detail}
        {row.link && (
          <>
            {" "}
            <a class="sp-table-link" href={row.link.href}>
              {row.link.text}
            </a>
          </>
        )}
      </div>
    ),
  },
];

export function HealthPage() {
  usePage({ crumbs: [{ label: "Health" }] });
  const health = useHealth();
  const live = useLive();
  const rows = healthRows(health, live);
  const old = health.data && health.error ? ' Rows marked "As of" are from the last answer.' : "";

  return (
    <DataTable
      label="Filter components"
      columns={COLUMNS}
      rows={rows}
      loading={!health.data && !health.error}
      error={health.error && { message: `Health could not be read: ${sentence(health.error.message)}${old}`, onRetry: health.reload }}
    />
  );
}
