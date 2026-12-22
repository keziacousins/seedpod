import { DataTable } from "../../kit/index.js";
import { formatAgo } from "../../lib/format.js";
import { useMinute } from "../../lib/useMinute.js";

const COLUMNS = [
  { key: "name", label: "Reason", kind: "name", width: 200 },
  { key: "message", label: "Message", kind: "text", width: 500, wrap: true },
  { key: "count", label: "Count", kind: "text", width: 70 },
  { key: "seen", label: "Last seen", kind: "text", width: 100, sortValue: (row) => row.at },
];

/** What Kubernetes says about this pod. */
export function Events({ events, rows }) {
  const now = useMinute();
  const { error, asOf, reload, loading } = events;
  return (
    <DataTable
      label="Filter events"
      columns={COLUMNS}
      rows={(rows || []).map((event) => ({
        id: event.name,
        name: event.reason,
        sub: event.type,
        tone: event.type === "Warning" ? "warn" : undefined,
        state: event.type,
        message: event.message,
        count: event.count,
        seen: event.last_timestamp ? formatAgo(event.last_timestamp, Math.max(now, Date.now())) : "",
        at: event.last_timestamp,
      }))}
      loading={loading}
      error={error && { message: error.message, onRetry: reload, asOf }}
      emptyText="Kubernetes has no recent events about this pod."
    />
  );
}
