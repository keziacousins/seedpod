import { usePage } from "../shell/context.js";

export function KeysPage() {
  usePage({ crumbs: [{ label: "API keys" }], title: "API keys" });
  return null;
}
