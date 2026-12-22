import { usePage } from "../shell/context.js";

export function ActivityPage() {
  usePage({ crumbs: [{ label: "Activity" }] });
  return null;
}
