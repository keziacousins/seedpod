import { ApiError } from "./respond.js";

/** The statuses that the normal list of clusters leaves out. */
export const HIDDEN = ["destroyed", "zombie", "unmanaged"];

export function clusterOf(world, idOrSlug) {
  const { clusters } = world;
  const found =
    clusters.find((row) => row.id === idOrSlug) ||
    clusters.find((row) => row.slug === idOrSlug && !HIDDEN.includes(row.status)) ||
    clusters.find((row) => row.slug === idOrSlug);
  if (!found) throw new ApiError(404, idOrSlug);
  return found;
}
