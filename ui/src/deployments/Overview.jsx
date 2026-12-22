import { route as go } from "preact-router";
import { Banner, Button, DataTable, Facts, Section } from "../kit/index.js";
import { clusterUrl } from "../fleet/routes.js";
import { runUrl } from "../workflows/routes.js";
import { factsOf, failureTitle, imageRows } from "./model.js";

const IMAGE_COLUMNS = [
  { key: "name", label: "Service", kind: "name", width: 200 },
  { key: "image", label: "Image", kind: "mono", wrap: true },
];

/** `hasPods` says that the cluster has pods to look at. The API does not say which pod failed. */
export function Overview({ deployment, name, clusterKnown, links, runs, stuck, hasPods }) {
  const failed = deployment.status === "failed" || Boolean(deployment.failure_reason);
  const pods = clusterUrl(deployment.cluster_id, "pods");
  const hrefs = {
    cluster: clusterKnown ? clusterUrl(deployment.cluster_id) : undefined,
    profile: (value) => `/config/profiles/${encodeURIComponent(value)}`,
    strategy: (value) => `/config/strategies/${encodeURIComponent(value)}`,
    deployment: (id) => links.deployment(id),
    run: (id) => runUrl(id),
  };
  return (
    <>
      {failed && (
        <Banner
          title={failureTitle(deployment)}
          text={deployment.failure_reason || "No reason was recorded."}
          action={hasPods && <Button onClick={() => go(pods)}>Open cluster pods</Button>}
        />
      )}
      {stuck && <Banner tone="warn" title={stuck.title} text={stuck.text} />}
      {deployment.status === "deploying" && !stuck && (
        <p class="sp-intro">Deployment in progress.{runs !== null && " Waiting for the rollout to complete."}</p>
      )}
      <Facts items={factsOf(deployment, { name, links: hrefs, runs })} />
      <Section title="Images">
        <DataTable
          label="Images"
          embed
          columns={IMAGE_COLUMNS}
          rows={imageRows(deployment.resolved_images)}
          emptyText="No images are recorded."
        />
      </Section>
    </>
  );
}
