import { useCallback, useRef, useState } from "preact/hooks";
import { DrillDown } from "../kit/index.js";
import { usePage } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { ClusterPanel } from "./cluster/ClusterPanel.jsx";
import { findRow } from "./data.js";
import { FleetList } from "./FleetList.jsx";
import { CreateInstance } from "./instance/CreateInstance.jsx";
import { InstancePanel } from "./instance/InstancePanel.jsx";
import { splitPodName } from "./pod-name.js";
import { PodPanel } from "./pod/PodPanel.jsx";
import { createLinks, urlOf } from "./routes.js";
import { useFleet } from "./useFleet.js";

const tabName = (tab) => (tab === "overview" ? "" : tab[0].toUpperCase() + tab.slice(1));

/** The breadcrumb and the title of a route. `name` is that of the open cluster or instance. */
function describe(route, links, name) {
  const { cluster, pod, instance } = route;
  const open = cluster || instance;
  const crumbs = [{ label: open && route.list.from ? "Costs" : "Fleet", href: links.fleet() }];
  if (open) crumbs.push({ label: name, href: urlOf({ ...route, pod: null }) });
  if (pod) crumbs.push({ label: splitPodName(pod.name)[0] });
  const names = crumbs.slice(1).map(({ label }) => label).reverse();
  return { crumbs, title: open ? [tabName((pod || open).tab), ...names].filter(Boolean).join(", ") : "Fleet" };
}

/**
 * The fleet, and up to two panels over it. `route` is what `parseRoute` made of the URL. This component stays mounted for
 * every URL of the page, and each panel is keyed by the id in the URL, so nothing is drawn or loaded again but what the
 * URL changed (L8).
 */
export function FleetPage({ route }) {
  const { list, cluster, pod, instance } = route;
  const open = cluster || instance;
  const kind = cluster ? "cluster" : "instance";
  const links = createLinks(list);
  const fleet = useFleet({ destroyed: list.show === "destroyed" });
  const [creating, setCreating] = useState(false);

  // The list does not have a destroyed cluster, so its panel tells the name once it knows it.
  const [told, setTold] = useState({});
  const onName = useCallback((name) => setTold({ id: open?.id, name }), [open?.id]);
  const row = open && findRow(fleet.rows, kind, open.id);
  usePage(describe(route, links, row?.name || (told.id === open?.id && told.name) || open?.id));

  const podsRef = useRef(null); // reads the pod list of the open cluster again
  const onGone = useCallback(() => podsRef.current?.(), []);

  const shared = { row, links, reload: fleet.reload };
  return (
    <>
      <DrillDown
        list={(cover) => (
          <FleetList fleet={fleet} route={route} links={links} selected={row} cover={cover} onCreate={() => setCreating(true)} />
        )}
        panels={[
          cluster &&
            ((covered) => (
              <ClusterPanel key={cluster.id} id={cluster.id} tab={cluster.tab} pod={pod} covered={covered} onName={onName} podsRef={podsRef} {...shared} />
            )),
          instance && (() => <InstancePanel key={instance.id} id={instance.id} tab={instance.tab} onName={onName} {...shared} />),
          pod &&
            (() => (
              <PodPanel
                key={`${pod.namespace}/${pod.name}`}
                clusterId={cluster.id}
                namespace={pod.namespace}
                name={pod.name}
                tab={pod.tab}
                logs={pod.logs}
                onGone={onGone}
                {...shared}
              />
            )),
        ]}
      />
      {creating && (
        <Overlay>
          <CreateInstance links={links} reload={fleet.reload} onClose={() => setCreating(false)} />
        </Overlay>
      )}
    </>
  );
}
