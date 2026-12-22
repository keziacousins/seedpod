import { Banner, Facts, Section } from "../kit/index.js";
import { ItemPanel } from "./ItemPanel.jsx";
import { NO_DEPLOYMENT } from "./model.js";

const yes = (value) => (value ? "Yes" : "No");

function Overview({ strategy, fallback }) {
  return (
    <>
      {!strategy.supported && (
        <Banner
          tone="warn"
          title="This server does not support this strategy"
          text={`Every deployment of a profile that names it fails. ${NO_DEPLOYMENT} What follows is what the file says it would do.`}
        />
      )}
      {strategy.description && <p class="sp-intro">{strategy.description}</p>}
      <Facts
        items={[
          { label: "Default strategy", value: yes(strategy.name === fallback) },
          { label: "Fallback branches in the file", value: strategy.fallback_branches.join(", ") || "None", mono: true },
          { label: "Require triggering repository", value: yes(strategy.require_triggering_repo) },
          { label: "Allow external fallback", value: yes(strategy.allow_external_fallback) },
        ]}
      />
      {strategy.supported && (
        <p class="sp-intro">
          A deployment takes its fallback branches from its profile, not from here. The server does not read the two yes or
          no settings.
        </p>
      )}
      {strategy.explanation && (
        <Section title="How the file describes it">
          <p class="sp-intro">{strategy.explanation}</p>
        </Section>
      )}
    </>
  );
}

/** One resolution strategy, and whether the engine honours it. */
export function StrategyPanel({ item, data, links }) {
  const all = data.strategies.data?.strategies;
  const strategy = all && Object.hasOwn(all, item.name) ? all[item.name] : undefined;
  return (
    <ItemPanel
      item={item}
      links={links}
      resource={data.strategies}
      record={strategy}
      missing={Boolean(all && !strategy)}
      {...(strategy && (strategy.supported ? { tone: "ok", state: "Supported" } : { tone: "idle", state: "Not supported" }))}
    >
      {(found) => <Overview strategy={found} fallback={data.fallback} />}
    </ItemPanel>
  );
}
