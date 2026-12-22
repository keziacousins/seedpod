import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { DrillDown } from "../kit/index.js";
import { usePage } from "../shell/context.js";
import { CreateSnapshot } from "./CreateSnapshot.jsx";
import { createLinks } from "./routes.js";
import { SnapshotList } from "./SnapshotList.jsx";
import { SnapshotPanel } from "./SnapshotPanel.jsx";
import { useSnapshots } from "./useSnapshots.js";

/** The snapshots, and one panel over them. It stays mounted for every URL of the page (L8). */
export function SnapshotsPage({ route }) {
  const { list, id } = route;
  const links = createLinks(list);
  const data = useSnapshots();
  const row = id ? data.rows.find((item) => item.id === id) : undefined;
  // A snapshot that the list does not have yet gives its name when its panel has read it.
  const [named, setName] = useState({});
  const [creating, setCreating] = useState(false);

  const crumbs = [{ label: "Snapshots", href: links.list() }];
  if (id) crumbs.push({ label: row?.name || (named.id === id && named.name) || "Snapshot", href: links.snapshot(id) });
  usePage({ crumbs });

  return (
    <>
      <DrillDown
        list={(cover) => (
          <SnapshotList data={data} route={route} links={links} cover={cover} onCreate={() => setCreating(true)} />
        )}
        panels={[
          id &&
            (() => (
              <SnapshotPanel
                key={id}
                id={id}
                row={row}
                links={links}
                clusters={data.clusters}
                known={data.known}
                reload={data.reload}
                onName={(name) => setName({ id, name })}
              />
            )),
        ]}
      />
      {creating && (
        <CreateSnapshot
          clusters={data.clusters}
          reload={data.reload}
          onCreated={(made) => go(links.snapshot(made.id))}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}
