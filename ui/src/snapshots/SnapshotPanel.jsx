import { route as go } from "preact-router";
import { useEffect, useState } from "preact/hooks";
import { Banner, Button, DataTable, Facts, Panel, Section, useSlow } from "../kit/index.js";
import { clusterUrl } from "../fleet/routes.js";
import { formatBytes } from "../lib/metrics.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";
import { DeleteDialog } from "./DeleteDialog.jsx";
import { createdText, databaseRows, sourceNote } from "./model.js";
import { RestoreSnapshot } from "./RestoreSnapshot.jsx";

const column = (key, label, width, more) => ({ key, label, width, ...more });
const DATABASE_COLUMNS = [
  column("name", "Service", 180, { kind: "name" }),
  column("database", "Database", 180, { kind: "mono" }),
  column("type", "Type", 110),
  column("size", "Size", 110, { sortValue: (row) => row.sizeBytes }),
];

/** One snapshot: where it came from, what is in it, and the two things that can be done with it. */
export function SnapshotPanel({ id, row, links, clusters, known, reload, onName }) {
  const detail = useResource(`/api/snapshots/${encodeURIComponent(id)}`);
  // The list knows the snapshot already, so there is no "Loading" on the way in. A failed read is shown instead.
  const snapshot = detail.data || (detail.error ? null : row?.record || null);
  const missing = Boolean(detail.error && !detail.data);
  useEffect(() => {
    if (detail.data) onName(detail.data.name);
  }, [detail.data?.name]);

  const now = useMinute();
  const slow = useSlow(!snapshot && detail.loading);
  const [doing, setDoing] = useState(null); // "restore" or "delete"
  const source = snapshot && known.get(snapshot.source_cluster_id);
  const note = sourceNote(source);
  const dialog = { snapshot, source, links, onClose: () => setDoing(null), reload };

  return (
    <>
      <Panel
        title={snapshot?.name || row?.name || "Snapshot"}
        tone={snapshot ? "ok" : undefined}
        state={snapshot ? "Ready" : undefined}
        actions={
          snapshot && (
            <>
              <Button kind="danger" onClick={() => setDoing("delete")}>
                Delete
              </Button>
              <Button kind="primary" onClick={() => setDoing("restore")}>
                Restore
              </Button>
            </>
          )
        }
        tabs={missing ? undefined : [{ id: "overview", label: "Overview", href: links.snapshot(id) }]}
        tab="overview"
        onClose={() => go(links.list())}
      >
        {detail.error && (
          <Banner
            title={missing ? "Could not load the snapshot" : "Could not refresh. What is shown may be old."}
            text={detail.error.status === 404 ? "There is no snapshot with this ID. It may have been deleted." : detail.error.message}
            action={<Button onClick={detail.reload}>Try again</Button>}
          />
        )}
        {slow && <p class="sp-intro">Loading</p>}
        {snapshot && (
          <>
            <Facts
              items={[
                {
                  label: "Cluster",
                  value: note ? `${snapshot.source_cluster_slug} (${note.toLowerCase()})` : snapshot.source_cluster_slug,
                  href: clusterUrl(snapshot.source_cluster_id),
                },
                { label: "Branch", value: snapshot.branch },
                { label: "Size", value: formatBytes(snapshot.total_size_bytes) },
                { label: "Created", value: createdText(snapshot.created_at, Math.max(now, detail.asOf || 0)) },
                { label: "Created by", value: snapshot.created_by },
                {
                  label: "Profile",
                  value: snapshot.deployment_profile,
                  href: `/config/profiles/${encodeURIComponent(snapshot.deployment_profile)}`,
                },
                { label: "Description", value: snapshot.description },
                { label: "Made", value: snapshot.is_auto ? "Automatically, before a destroy" : "By hand" },
                { label: "ID", value: snapshot.id, mono: true, copy: true },
              ]}
            />
            <Section title="Databases">
              <DataTable
                embed
                label="Databases"
                columns={DATABASE_COLUMNS}
                rows={databaseRows(snapshot.services)}
                emptyText="This snapshot has no databases."
              />
            </Section>
          </>
        )}
      </Panel>
      {doing === "restore" && snapshot && <RestoreSnapshot {...dialog} clusters={clusters} />}
      {doing === "delete" && snapshot && <DeleteDialog {...dialog} />}
    </>
  );
}
