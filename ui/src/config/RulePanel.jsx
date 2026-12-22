import { useState } from "preact/hooks";
import { Banner, Button, Facts, Section } from "../kit/index.js";
import { Overlay } from "../shell/Shell.jsx";
import { ToggleDialog } from "./dialogs.jsx";
import { ItemPanel } from "./ItemPanel.jsx";
import * as model from "./model.js";

/** What the lists that have come say about profiles. */
const known = (data) => ({
  profiles: data.profiles.data?.deployment_profiles,
  strategies: data.strategies.data?.strategies,
  fallback: data.fallback,
});

function Overview({ rule, name, data, links }) {
  const config = data.rules.data;
  const effect = model.ruleEffect(rule, config.defaults, model.createsNothing(rule, config));
  const block = model.ruleBlock(rule, config, known(data));
  const same = model.positionsOf(config.rules, name);
  const unread = model.unreadKeys(rule);
  return (
    <>
      {same.length > 1 && (
        <Banner
          tone="warn"
          title={`${same.length} rules have this name. Enable and disable change ${same.length === 2 ? "both" : "them all"}.`}
          text={`They are rules ${same.slice(0, -1).join(", ")} and ${same.at(-1)} of ${config.rules.length}. This panel shows the first.`}
        />
      )}
      {block?.off && rule.enabled && (
        <Banner
          tone="warn"
          title="Ephemeral clusters are off"
          text="An update from a repository this rule names stops here and does nothing, whatever its branch. Rules below are not tried."
        />
      )}
      {block?.absent && (
        <Banner
          title={`The profile ${block.profile} is not on this server`}
          text={`Every deployment by this rule fails. ${model.NO_DEPLOYMENT}`}
        />
      )}
      {block && block.refused !== undefined && (
        <Banner
          title={`The profile ${block.profile} cannot be deployed`}
          text={`It names the strategy ${model.strategyName(block.refused)}, which this server does not support. ${model.NO_DEPLOYMENT}`}
          action={<Button href={links.item("profiles", block.profile)}>Open profile</Button>}
        />
      )}
      {rule.description && <p class="sp-intro">{rule.description}</p>}
      <Section title="What it matches">
        <Facts
          items={[
            { label: "Repository", value: rule.repo_patterns.join(", "), mono: true },
            { label: "Branch", value: rule.branch_patterns.join(", "), mono: true },
            ...(rule.tag_pattern ? [{ label: "Tag", value: rule.tag_pattern, mono: true }] : []),
            { label: "Order", value: `${same[0]} of ${config.rules.length}` },
          ]}
        />
        {model.matchSentences(rule).map((text) => (
          <p key={text} class="sp-intro">
            {text}
          </p>
        ))}
      </Section>
      <Section title="What it does">
        <p class="sp-intro">{effect.text}</p>
        <Facts
          items={[
            { label: "Action", value: rule.action, mono: true },
            ...(effect.environment ? [{ label: "Environment", value: effect.environment }] : []),
            ...(effect.ttl ? [{ label: "Time to live", value: effect.ttl }] : []),
            ...(effect.profile
              ? [{ label: "Deployment profile", value: effect.named, href: block?.absent ? undefined : links.item("profiles", effect.profile) }]
              : []),
          ]}
        />
      </Section>
      {Object.keys(rule.config).length > 0 && (
        <Section title="Config in the rule">
          <Facts items={model.configFacts(rule.config)} />
          {unread.length > 0 && <p class="sp-intro">The server does not use: {unread.join(", ")}.</p>}
        </Section>
      )}
    </>
  );
}

/** One rule: what it matches, what it does, and whether the server uses it. */
export function RulePanel({ item, data, links }) {
  const config = data.rules.data;
  const rule = config?.rules.find((found) => String(found.name) === item.name);
  const [asking, setAsking] = useState(null);
  const state = rule && model.ruleState(rule, config, known(data));
  const refusal = rule ? model.unreachable(rule) : "";
  const count = config ? model.positionsOf(config.rules, item.name).length : 0;
  return (
    <>
      <ItemPanel
        item={item}
        links={links}
        resource={data.rules}
        record={rule}
        missing={Boolean(config && !rule)}
        yaml={model.ruleYaml}
        {...state}
        actions={
          rule && !refusal && <Button onClick={() => setAsking(rule)}>{rule.enabled ? "Disable rule" : "Enable rule"}</Button>
        }
      >
        {(found) => (
          <>
            {refusal && <p class="sp-intro">{refusal}</p>}
            <Overview rule={found} name={item.name} data={data} links={links} />
          </>
        )}
      </ItemPanel>
      {asking && (
        <Overlay>
          <ToggleDialog rule={asking} count={count} onClose={() => setAsking(null)} onDone={data.reload} />
        </Overlay>
      )}
    </>
  );
}
