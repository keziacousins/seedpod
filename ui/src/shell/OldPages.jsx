import Router from "preact-router";
import { Config } from "../pages/Config";
import { Health } from "../pages/Health";
import { ProfileDetail } from "../pages/ProfileDetail";
import { RuleDetail } from "../pages/RuleDetail";
import { StrategyDetail } from "../pages/StrategyDetail";
import { Workflows } from "../pages/Workflows";
import { Activity } from "./Activity.jsx";
import { usePage } from "./context.js";

/**
 * The pages that are not rebuilt yet, in one scroll area with their own styles (`.sp-old` in `styles/app.css`). When a
 * page is rebuilt, take its line out here and add it to `pages.js`.
 */
export function OldPages({ url, crumbs }) {
  usePage({ crumbs });
  return (
    // A new key for each address, so that a page starts at its top.
    <div class="sp-old" key={url.split(/[?#]/)[0]}>
      <div class="content">
        <Router>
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
