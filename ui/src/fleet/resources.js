/**
 * What a pod or a container asks for and may use. `requests` and `limits` have the field names of a usage figure,
 * `cpu_millicores` and `memory_bytes`, and null for what is not set. When `requests` or `limits` itself is null, the
 * server could not read it, and nothing is said about it.
 */
import { formatBytes, formatMillicores, num } from "../lib/metrics.js";

/** Cores without zeros that say nothing: "1.45", "2". A small amount keeps its digits, so that it is not 0. */
const cores = (millicores) => String(Number((millicores / 1000).toFixed(millicores < 100 ? 3 : 2)));
/** An amount that somebody wrote down, so "1 core" and not "1.00 cores". */
const cpu = (value) => (value < 1000 ? formatMillicores(value) : `${cores(value)} ${value === 1000 ? "core" : "cores"}`);
const FORMATS = { cpu_millicores: cpu, memory_bytes: formatBytes };

/** "Requested 256 MiB, limit 512 MiB". Undefined for a figure that Kubernetes does not reserve, such as swap. */
export function resourceText(item, field) {
  const format = FORMATS[field];
  if (!format || !item?.requests || !item.limits) return undefined;
  const [request, limit] = [num(item.requests[field]), num(item.limits[field])];
  if (request === null && limit === null) return "No request, no limit";
  return `${request === null ? "No request" : `Requested ${format(request)}`}, ${limit === null ? "no limit" : `limit ${format(limit)}`}`;
}

/** The line under a figure in a table: "of 512 MiB". */
export function limitText(item, field) {
  if (!item?.limits) return undefined;
  const limit = num(item.limits[field]);
  return limit === null ? "no limit" : `of ${FORMATS[field](limit)}`;
}

/** The request and the limit as marks on a line of usage. */
export function resourceMarks(item, field) {
  return [
    { kind: "request", value: num(item?.requests?.[field]) },
    { kind: "limit", value: num(item?.limits?.[field]) },
  ].filter(({ value }) => value !== null);
}

/** Only memory gets a colour near its limit: there the container is killed. At its CPU limit it is only slowed. */
export function resourceLimits(item, field) {
  const limit = field === "memory_bytes" ? num(item?.limits?.[field]) : null;
  return limit === null ? null : { warn: limit * 0.75, high: limit * 0.9 };
}

const FINISHED = ["Succeeded", "Completed", "Failed"];
const add = (rows, pick) => rows.reduce((sum, row) => sum + (num(pick(row)) ?? 0), 0);

/**
 * What the pods of a cluster request together, against what its nodes can give to pods (`allocatable`). Null until all
 * of it is known: a sum that leaves out a pod or a node would pass for the whole cluster. `used` is null when there is
 * no reading. `unread` is the number of running pods that it leaves out, and `open` that of pods that request nothing.
 */
export function clusterRequests(pods, entry) {
  const allocatable = entry?.allocatable;
  const running = pods?.filter(({ status }) => !FINISHED.includes(status));
  if (!allocatable || !running || running.some(({ requests }) => !requests)) return null;
  const readings = entry.pods || [];
  const has = (pod, field) => num(pod?.current?.[field]) !== null;
  const byName = new Map(readings.map((pod) => [`${pod.namespace}/${pod.name}`, pod]));
  const unread = running.filter(({ namespace, name, status }) => {
    const reading = byName.get(`${namespace}/${name}`);
    return status === "Running" && !Object.keys(FORMATS).every((field) => has(reading, field));
  }).length;
  const figures = Object.keys(FORMATS).map((field) => ({
    field,
    text: (amount, total) =>
      field === "cpu_millicores" ? `${cores(amount)} of ${cores(total)} cores` : `${formatBytes(amount)} of ${formatBytes(total)}`,
    total: allocatable[field],
    requested: add(running, (pod) => pod.requests[field]),
    used: readings.some((pod) => has(pod, field)) ? add(readings, (pod) => pod.current?.[field]) : null,
  }));
  const open = running.filter(({ requests }) => num(requests.cpu_millicores) === null && num(requests.memory_bytes) === null).length;
  return { figures, open, unread };
}
