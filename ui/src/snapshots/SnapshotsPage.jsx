import { usePage } from "../shell/context.js";

export function SnapshotsPage() {
  usePage({ crumbs: [{ label: "Snapshots" }], title: "Snapshots" });
  return null;
}
