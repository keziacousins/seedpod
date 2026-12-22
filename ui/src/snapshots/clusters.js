/**
 * What a form says about the clusters before it can offer them: `{intro, error}` when they cannot be read, when none is
 * active, or "Loading". Null when there is a choice to make.
 */
export function obstacle(clusters, slow) {
  if (clusters.error && !clusters.data) return { intro: "The clusters could not be loaded.", error: clusters.error.message, retry: true };
  if (!clusters.data) return { intro: slow ? "Loading" : "" };
  if (!clusters.data.clusters.some((cluster) => cluster.status === "active")) return { intro: "No cluster is active." };
  return null;
}
