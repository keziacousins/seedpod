import { usePage } from "../shell/context.js";

export function HealthPage() {
  usePage({ crumbs: [{ label: "Health" }] });
  return null;
}
