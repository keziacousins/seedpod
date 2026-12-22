import { usePage } from "../shell/context.js";

export function SecretsPage() {
  usePage({ crumbs: [{ label: "Secrets" }], title: "Secrets" });
  return null;
}
