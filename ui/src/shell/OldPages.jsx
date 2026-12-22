import Router from "preact-router";
import { ApiKeyDetail } from "../pages/ApiKeyDetail";
import { ApiKeyList } from "../pages/ApiKeyList";
import { Config } from "../pages/Config";
import { CreateApiKey } from "../pages/CreateApiKey";
import { DeploymentDetail } from "../pages/DeploymentDetail";
import { DeploymentList } from "../pages/DeploymentList";
import { Health } from "../pages/Health";
import { PresetDetail } from "../pages/PresetDetail";
import { PresetList } from "../pages/PresetList";
import { ProfileDetail } from "../pages/ProfileDetail";
import { RuleDetail } from "../pages/RuleDetail";
import { SecretList } from "../pages/SecretList";
import { SnapshotDetail } from "../pages/SnapshotDetail";
import { SnapshotList } from "../pages/SnapshotList";
import { StrategyDetail } from "../pages/StrategyDetail";
import { Workflows } from "../pages/Workflows";
import { Activity } from "./Activity.jsx";
import { usePage } from "./context.js";

/**
 * The pages that are not rebuilt yet, in one scroll area with their own styles (`.sp-old` in `styles/app.css`). When a
 * page is rebuilt, take its line out here and give it a place in `Main` (`app.jsx`).
 */
export function OldPages({ url, crumbs }) {
  usePage({ crumbs });
  return (
    // A new key for each address, so that a page starts at its top.
    <div class="sp-old" key={url.split(/[?#]/)[0]}>
      <div class="content">
        <Router>
          <DeploymentList path="/deployments" />
          <DeploymentDetail path="/deployments/:deploymentId" />
          <PresetList path="/presets" />
          <PresetDetail path="/presets/:presetId" />
          <SnapshotList path="/snapshots" />
          <SnapshotDetail path="/snapshots/:snapshotId" />
          <SecretList path="/secrets" />
          <ApiKeyList path="/keys" />
          <CreateApiKey path="/keys/create" />
          <ApiKeyDetail path="/keys/:keyId" />
          <Workflows path="/workflows" />
          <Health path="/health" />
          <Config path="/config" />
          <RuleDetail path="/config/rules/:ruleName" />
          <ProfileDetail path="/config/profiles/:profileName" />
          <StrategyDetail path="/config/strategies/:strategyName" />
          <Activity path="/activity" />
        </Router>
      </div>
    </div>
  );
}
