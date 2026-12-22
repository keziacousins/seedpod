import { usePage } from "../shell/context.js";

export function ConfigPage() {
  usePage({ crumbs: [{ label: "Config" }] });
  return null;
}
