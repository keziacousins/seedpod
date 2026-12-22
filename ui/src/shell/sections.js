const item = (id, label) => ({ id, label, href: `/${id}` });

/** The nav (L7). The id is the first part of the URL, and the name of the icon. */
export const NAV = [
  [item("fleet", "Fleet"), item("deployments", "Deployments"), item("workflows", "Workflows")],
  [item("snapshots", "Snapshots"), item("secrets", "Secrets")],
  [item("presets", "Presets"), item("config", "Config"), item("keys", "API keys")],
  [item("activity", "Activity"), item("health", "Health")],
];

// What one item of a section is called, for the pages that do not say it themselves yet.
const ONE = { deployments: "Deployment", snapshots: "Snapshot", presets: "Preset", keys: "API key" };

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** The section and the breadcrumb of a page that is not rebuilt yet, or null when there is no such page. */
export function describePage(url) {
  const [section, ...rest] = url.split(/[?#]/)[0].split("/").filter(Boolean);
  const found = NAV.flat().find(({ id }) => id === section);
  if (!found || section === "fleet") return null;
  if (!rest.length) return { section, crumbs: [{ label: found.label }] };
  const last = decode(rest[rest.length - 1]);
  const label = section === "keys" && last === "create" ? "Create API key" : ONE[section] ? `${ONE[section]} ${last}` : last;
  return { section, crumbs: [{ label: found.label, href: found.href }, { label }] };
}
