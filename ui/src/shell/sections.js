const item = (id, label) => ({ id, label, href: `/${id}` });

/** The nav (L7). The id is the first part of the URL, and the name of the icon. */
export const NAV = [
  [item("fleet", "Fleet"), item("deployments", "Deployments"), item("workflows", "Workflows")],
  [item("snapshots", "Snapshots"), item("secrets", "Secrets")],
  [item("presets", "Presets"), item("config", "Config"), item("keys", "API keys")],
  [item("costs", "Costs"), item("activity", "Activity"), item("health", "Health")],
];
