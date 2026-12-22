import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { clusterUrl } from "../fleet/routes.js";
import { listUrl, snapshotUrl } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });
const profileHref = (name) => `/config/profiles/${encodeURIComponent(name)}`;

const COLUMNS = [
  { key: "name", label: "Snapshot", kind: "name", width: 220 },
  text("cluster", "Cluster", 180, {
    render: (row) => (
      <div class="sp-table-two">
        <a class="sp-table-link sp-clip" href={clusterUrl(row.record.source_cluster_id)} title={row.cluster}>
          {row.cluster}
        </a>
        {row.clusterNote && <small class="sp-clip">{row.clusterNote.text}</small>}
      </div>
    ),
  }),
  text("branch", "Branch", 120),
  text("profile", "Profile", 200, {
    render: (row) => (
      <a class="sp-table-link sp-clip" href={profileHref(row.profile)} title={row.profile}>
        {row.profile}
      </a>
    ),
  }),
  text("size", "Size", 100, { sortValue: (row) => row.sizeBytes }),
  text("by", "Created by", 140),
  text("created", "Created", 110, { sortValue: (row) => row.createdAt }),
];

const GROUPS = [
  { id: "all", label: "All", test: () => true, empty: "There are no snapshots. Create one from an active cluster." },
  { id: "manual", label: "Made by hand", test: (row) => !row.record.is_auto, empty: "No snapshot was made by hand." },
  { id: "auto", label: "Automatic", test: (row) => row.record.is_auto, empty: "There are no automatic snapshots." },
];

// The server lists a snapshot only when it is complete, and records nothing of one that failed.
const FINISHED = "A snapshot shows here when it is finished. One that fails leaves no entry.";

/** The first level of the page. The group, the filter and the sort are in the URL (L8), and replace it. */
export function SnapshotList({ data, route, links, cover, onCreate }) {
  const { list, id } = route;
  const change = ({ sort, filter, group }) => {
    const next = { show: group, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" };
    go(id ? snapshotUrl(id, next) : listUrl(next), true);
  };
  return (
    <DataTable
      label="Filter snapshots"
      columns={COLUMNS}
      groups={GROUPS}
      rows={data.rows}
      selectedKey={id}
      hrefFor={(row) => links.snapshot(row.id)}
      cover={cover}
      action={{ label: "Create snapshot", onClick: onCreate }}
      loading={data.loading}
      error={data.error && { ...data.error, onRetry: data.reload }}
      notes={cover === "none" ? [...data.notes, FINISHED] : data.notes}
      emptyText={GROUPS.find((group) => group.id === list.show).empty}
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: list.show }}
      onViewChange={change}
    />
  );
}
