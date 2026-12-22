import { route as go } from "preact-router";
import { LogView } from "../../kit/index.js";
import { sentence } from "../../lib/format.js";
import { useLogFollow } from "../../lib/useLogFollow.js";
import { useResource } from "../../lib/useResource.js";
import { DEFAULT_TAIL, TAILS, containersOf, followPath, logsPath } from "./pod.js";

/** The log of one container. What is shown is in the URL, and a change replaces it (L8). */
export function Logs({ clusterId, namespace, name, links, pod, resource, base, logs, live, gone }) {
  const containers = containersOf(pod);
  const usual = pod?.containers[0]?.name || "";
  const container = logs.container || usual;
  const tail = logs.tail || DEFAULT_TAIL;
  const unknown = Boolean(pod) && !containers.some((item) => item.name === container);
  const following = logs.follow !== false && !logs.previous;
  const wanted = container && !unknown;
  const request = useResource(wanted && !following ? logsPath(base, { ...logs, container }) : null, live);
  const follow = useLogFollow(wanted && following ? followPath(base, { container, tail }) : null);

  const change = (part) => {
    const next = { ...logs, ...part };
    if (next.container === usual) next.container = "";
    if (next.tail === DEFAULT_TAIL) next.tail = 0;
    go(links.pod(clusterId, namespace, name, "logs", next), true);
  };

  let error = null;
  let status = "";
  if (following) {
    if (follow.status === "reconnecting") status = "Reconnecting";
    else if (follow.status === "ended") {
      status = follow.reason === "pod_gone" ? "The log ended: the pod is gone." : "The log ended: the container has stopped.";
    }
  }
  const old = follow.lines.length ? follow.asOf : undefined;
  if (gone) error = { message: "This pod is gone. A new deployment replaces its pods." };
  else if (unknown) error = { message: `This pod has no container called ${container}.` };
  else if (following && follow.error) {
    const onRetry = follow.status === "failed" ? follow.retry : undefined;
    error = { message: sentence(follow.error.message), onRetry, asOf: old };
  } else if (request.error) {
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
      lines={following ? follow.lines : request.data?.logs || ""}
      first={following ? follow.first : undefined}
      containers={containers.map((item) => ({ id: item.name, label: item.name }))}
      container={container}
      onContainer={(id) => change({ container: id, previous: false })}
      tail={tail}
      tailOptions={TAILS.includes(tail) ? TAILS : [...TAILS, tail].sort((a, b) => a - b)}
      onTail={(lines) => change({ tail: lines })}
      previous={logs.previous}
      onPrevious={(previous) => change({ previous })}
      followed={logs.follow !== false}
      onFollow={(on) => change({ follow: on })}
      status={status}
      onFollowAgain={following && follow.status === "ended" ? follow.retry : undefined}
      onRefresh={
        following
          ? undefined
          : () => {
              request.reload();
              if (!pod) resource.reload();
            }
      }
      loading={(following ? Boolean(wanted) && follow.status === "connecting" : request.loading) || (!pod && resource.loading)}
      error={error}
    />
  );
}
