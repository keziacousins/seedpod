/**
 * Every URL of the Fleet page (L8), read and written here and nowhere else.
 *
 *   /fleet, /clusters/:id[/:tab], /clusters/:id/pods/:namespace/:pod[/:tab], /instances/:id[/history]
 *
 * The query of the list (`show`, `q`, `sort`, `dir`) stays in the URL while panels are open. The logs of a pod add their
 * own: `container`, `previous`, `tail`.
 */
export const CLUSTER_TABS = ["overview", "pods", "deployments", "events", "history"];
export const POD_TABS = ["overview", "logs", "environment", "events"];
export const INSTANCE_TABS = ["overview", "history"];

/** The groups of the list, as `show` names them. The first is the one with no `show` in the URL. */
export const GROUPS = ["all", "clusters", "instances", "attention", "destroyed"];

const path = (...parts) => `/${parts.map(encodeURIComponent).join("/")}`;
const tabPart = (tab) => (tab && tab !== "overview" ? [tab] : []);

/** `list` is `{show, q, sort, dir}`; what has its usual value is left out. */
function withQuery(address, { show, q, sort, dir } = {}, more = {}) {
  const query = new URLSearchParams();
  const set = (key, value) => value && query.set(key, value);
  set("show", show !== GROUPS[0] && show);
  set("q", q);
  set("sort", sort);
  set("dir", sort && dir === "desc" && dir);
  set("container", more.container);
  set("previous", more.previous && "1");
  set("tail", more.tail && String(more.tail));
  const text = query.toString();
  return text ? `${address}?${text}` : address;
}

export const fleetUrl = (list) => withQuery("/fleet", list);
export const clusterUrl = (id, tab, list) => withQuery(path("clusters", id, ...tabPart(tab)), list);
/** `logs` is `{container, previous, tail}`, for the logs tab. */
export const podUrl = (id, namespace, pod, tab, list, logs) =>
  withQuery(path("clusters", id, "pods", namespace, pod, ...tabPart(tab)), list, tab === "logs" ? logs : undefined);
export const instanceUrl = (id, tab, list) => withQuery(path("instances", id, ...tabPart(tab)), list);

/** The same four, for a list with this query. Panels get them as `links`. */
export const createLinks = (list) => ({
  fleet: () => fleetUrl(list),
  cluster: (id, tab) => clusterUrl(id, tab, list),
  pod: (id, namespace, pod, tab, logs) => podUrl(id, namespace, pod, tab, list, logs),
  instance: (id, tab) => instanceUrl(id, tab, list),
});

/** The URL of a parsed route, perhaps with another list query. `parseRoute(urlOf(route))` is the same route. */
export function urlOf({ list, cluster, pod, instance }) {
  if (pod) return podUrl(cluster.id, pod.namespace, pod.name, pod.tab, list, pod.logs);
  if (cluster) return clusterUrl(cluster.id, cluster.tab, list);
  if (instance) return instanceUrl(instance.id, instance.tab, list);
  return fleetUrl(list);
}

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function listOf(query) {
  const show = query.get("show");
  const sort = query.get("sort") || "";
  return {
    show: GROUPS.includes(show) ? show : GROUPS[0],
    q: query.get("q") || "",
    sort,
    dir: sort && query.get("dir") === "desc" ? "desc" : "asc",
  };
}

const logsOf = (query) => ({
  container: query.get("container") || "",
  previous: query.get("previous") === "1",
  tail: Number.parseInt(query.get("tail"), 10) || 0,
});

/**
 * What a URL shows: `{list, cluster, pod, instance}`, or `{redirect}` for an older address of the same thing, or null
 * for another page.
 *
 * - `cluster` is `{id, tab}`. While a pod is open, `tab` is "pods".
 * - `pod` is `{namespace, name, tab, logs: {container, previous, tail}}`; an empty container, or a tail of 0, is
 *   the usual one.
 * - `instance` is `{id, tab}`. An id may be a slug.
 */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const query = new URLSearchParams(search);
  const [page, id, ...rest] = address.split("/").filter(Boolean).map(decode);
  const list = listOf(query);
  const links = createLinks(list);
  const to = (redirect) => ({ redirect });
  const shown = (part) => ({ list, cluster: null, pod: null, instance: null, ...part });

  if (!page || page === "metrics") return to(links.fleet());
  if (page === "fleet") return id ? to(links.fleet()) : shown();

  if (page === "instances") {
    if (!id) return to(fleetUrl({ ...list, show: "instances" }));
    const [tab = "overview", extra] = rest;
    if (extra || !INSTANCE_TABS.includes(tab) || rest[0] === "overview") return to(links.instance(id));
    return shown({ instance: { id, tab } });
  }

  if (page !== "clusters") return null;
  if (!id) return to(fleetUrl({ ...list, show: "clusters" }));

  const [tab = "overview", namespace, name, podTab = "overview", extra] = rest;
  if (!namespace) {
    const old = !rest.length && query.get("tab");
    if (old) return to(links.cluster(id, CLUSTER_TABS.includes(old) ? old : "overview"));
    if (!CLUSTER_TABS.includes(tab) || rest[0] === "overview") return to(links.cluster(id));
    return shown({ cluster: { id, tab } });
  }
  if (tab !== "pods") return to(links.cluster(id, CLUSTER_TABS.includes(tab) ? tab : "overview"));
  if (!name) return to(links.cluster(id, "pods"));
  if (podTab === "containers" && extra) return to(links.pod(id, namespace, name, "logs", { container: extra }));
  if (extra || !POD_TABS.includes(podTab) || rest[3] === "overview") return to(links.pod(id, namespace, name));
  return shown({ cluster: { id, tab: "pods" }, pod: { namespace, name, tab: podTab, logs: logsOf(query) } });
}
