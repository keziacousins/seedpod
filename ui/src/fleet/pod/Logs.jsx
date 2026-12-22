import { route as go } from "preact-router";
import { LogView } from "../../kit/index.js";
import { sentence } from "../../lib/format.js";
import { useResource } from "../../lib/useResource.js";
import { DEFAULT_TAIL, TAILS, containersOf, logsPath } from "./pod.js";

/** The log of one container. What is shown is in the URL, and a change replaces it (L8). */
export function Logs({ clusterId, namespace, name, links, pod, resource, base, logs, live, gone }) {
  const containers = containersOf(pod);
  const usual = pod?.containers[0]?.name || "";
  const container = logs.container || usual;
  const tail = logs.tail || DEFAULT_TAIL;
  const unknown = Boolean(pod) && !containers.some((item) => item.name === container);
  const request = useResource(container && !unknown ? logsPath(base, { ...logs, container }) : null, live);

  const change = (part) => {
    const next = { ...logs, ...part };
    if (next.container === usual) next.container = "";
    if (next.tail === DEFAULT_TAIL) next.tail = 0;
    go(links.pod(clusterId, namespace, name, "logs", next), true);
  };

  let error = null;
  if (gone) error = { message: "This pod is gone. A new deployment replaces its pods." };
  else if (unknown) error = { message: `This pod has no container called ${container}.` };
  else if (request.error) {
    // Kubernetes refuses the previous log of a container that has not restarted, and the API only says "exited 1".
    const none = logs.previous && request.error.status === 400;
    const message = none
      ? `There is no log of a previous run of ${container}. ${sentence(request.error.message)}`
      : sentence(request.error.message);
    error = { message, onRetry: request.reload, asOf: request.data ? request.asOf : undefined };
  } else if (!container && resource.error) {
    error = { message: sentence(resource.error.message), onRetry: resource.reload };
  }

  return (
    <LogView
      lines={request.data?.logs || ""}
      containers={containers.map((item) => ({ id: item.name, label: item.name }))}
      container={container}
      onContainer={(id) => change({ container: id, previous: false })}
      tail={tail}
      tailOptions={TAILS.includes(tail) ? TAILS : [...TAILS, tail].sort((a, b) => a - b)}
      onTail={(lines) => change({ tail: lines })}
      previous={logs.previous}
      onPrevious={(previous) => change({ previous })}
      onRefresh={() => {
        request.reload();
        if (!pod) resource.reload();
      }}
      loading={request.loading || (!pod && resource.loading)}
      error={error}
    />
  );
}
