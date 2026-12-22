import { DataTable, stateOf } from "../../kit/index.js";
import { useResource } from "../../lib/useResource.js";
import { formatWhen } from "../../lib/format.js";

const COLUMNS = [
  { key: "name", label: "State", kind: "name", width: 260 },
  { key: "from", label: "From", kind: "text", width: 120 },
  { key: "event", label: "Event", kind: "text", width: 220 },
  { key: "actor", label: "Actor", kind: "text", width: 140 },
  { key: "when", label: "Time", kind: "text", width: 180, sortValue: (row) => row.at },
];

/** The answer of the audit endpoint is oldest first; the newest is shown at the top. */
function rowsOf(audit) {
  return audit
    .map((entry, index) => {
      const to = stateOf("instance", entry.to_state);
      return {
        id: String(index),
        name: to.label,
        sub: entry.reason,
        tone: to.tone,
        from: entry.from_state ? stateOf("instance", entry.from_state).label : "",
        event: entry.event,
        actor: entry.actor,
        when: formatWhen(entry.created_at),
        at: entry.created_at,
      };
    })
    .reverse();
}

export function History({ id, instanceId }) {
  const { data, error, loading, asOf, reload } = useResource(`/api/instances/${encodeURIComponent(id)}/audit`, {
    events: ["instance_state_changed"],
    match: (event) => !instanceId || event.instance_id === instanceId,
  });
  return (
    <DataTable
      label="Filter history"
      columns={COLUMNS}
      rows={data ? rowsOf(data.audit) : []}
      loading={loading}
      error={error && { message: error.message, onRetry: reload, asOf }}
      emptyText="No state changes are recorded."
    />
  );
}
