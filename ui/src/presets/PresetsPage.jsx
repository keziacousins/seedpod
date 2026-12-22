import { usePage } from "../shell/context.js";

export function PresetsPage() {
  usePage({ crumbs: [{ label: "Presets" }], title: "Presets" });
  return null;
}
