import { ActivityPage } from "../activity/ActivityPage.jsx";
import { parseRoute as activity } from "../activity/routes.js";
import { ConfigPage } from "../config/ConfigPage.jsx";
import { parseRoute as config } from "../config/routes.js";
import { CostsPage } from "../costs/CostsPage.jsx";
import { parseRoute as costs } from "../costs/routes.js";
import { DeploymentsPage } from "../deployments/DeploymentsPage.jsx";
import { parseRoute as deployments } from "../deployments/routes.js";
import { FleetPage } from "../fleet/FleetPage.jsx";
import { parseRoute as fleet } from "../fleet/routes.js";
import { HealthPage } from "../health/HealthPage.jsx";
import { parseRoute as health } from "../health/routes.js";
import { KeysPage } from "../keys/KeysPage.jsx";
import { parseRoute as keys } from "../keys/routes.js";
import { PresetsPage } from "../presets/PresetsPage.jsx";
import { parseRoute as presets } from "../presets/routes.js";
import { SecretsPage } from "../secrets/SecretsPage.jsx";
import { parseRoute as secrets } from "../secrets/routes.js";
import { SnapshotsPage } from "../snapshots/SnapshotsPage.jsx";
import { parseRoute as snapshots } from "../snapshots/routes.js";
import { WorkflowsPage } from "../workflows/WorkflowsPage.jsx";
import { parseRoute as workflows } from "../workflows/routes.js";

/** The pages: the item of the nav, the function that reads its URLs, and the component that gets the `route`. */
const PAGES = [
  { section: "fleet", parse: fleet, Page: FleetPage },
  { section: "deployments", parse: deployments, Page: DeploymentsPage },
  { section: "workflows", parse: workflows, Page: WorkflowsPage },
  { section: "snapshots", parse: snapshots, Page: SnapshotsPage },
  { section: "secrets", parse: secrets, Page: SecretsPage },
  { section: "presets", parse: presets, Page: PresetsPage },
  { section: "config", parse: config, Page: ConfigPage },
  { section: "keys", parse: keys, Page: KeysPage },
  { section: "costs", parse: costs, Page: CostsPage },
  { section: "activity", parse: activity, Page: ActivityPage },
  { section: "health", parse: health, Page: HealthPage },
];

/** `{section, Page, route}` for a URL of a page, or null. */
export function findPage(url) {
  for (const { section, parse, Page } of PAGES) {
    const route = parse(url);
    if (route) return { section, Page, route };
  }
  return null;
}
