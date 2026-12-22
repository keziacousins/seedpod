import { useState } from "preact/hooks";
import { Banner, Button, Facts, Section } from "../kit/index.js";
import { Overlay } from "../shell/Shell.jsx";
import { ToggleDialog } from "./dialogs.jsx";
import { ItemPanel } from "./ItemPanel.jsx";
import { configFacts, matchSentences, refusedStrategy, ruleEffect, ruleYaml, unreadKeys } from "./model.js";

function Overview({ rule, position, data, links }) {
  const config = data.rules.data;
  const effect = ruleEffect(rule, config.defaults);
  const profiles = data.profiles.data?.deployment_profiles;
  const profile = effect.profile && profiles?.[effect.profile];
  const absent = Boolean(effect.profile && profiles && !profile);
  const refused = profile && refusedStrategy(profile.resolution_strategy, data.strategies.data?.strategies, data.fallback);
  const unread = unreadKeys(rule);
  const off = rule.enabled && !config.global_ephemeral_enabled && rule.action === "create_ephemeral";
  const open = effect.profile && (
    <Button href={links.item("profiles", effect.profile)}>Open profile</Button>
  );
  return (
    <>
      {off && (
        <Banner
          tone="warn"
          title="Ephemeral clusters are off"
          text="An update from a repository this rule names stops here and does nothing, whatever its branch. Rules below are not tried."
        />
      )}
      {absent && (
        <Banner
          title={`The profile ${effect.profile} is not on this server`}
          text="Every deployment by this rule fails."
        />
      )}
      {refused && (
        <Banner
          title={`The profile ${effect.profile} cannot be deployed`}
          text={`It names the strategy ${refused}, which this server does not support.`}
          action={open}
        />
      )}
      {rule.description && <p class="sp-intro">{rule.description}</p>}
      <Section title="What it matches">
        <Facts
          items={[
            { label: "Repository", value: rule.repo_patterns.join(", "), mono: true },
            { label: "Branch", value: rule.branch_patterns.join(", "), mono: true },
            ...(rule.tag_pattern ? [{ label: "Tag", value: rule.tag_pattern, mono: true }] : []),
            { label: "Order", value: `${position} of ${config.rules.length}` },
          ]}
        />
        {matchSentences(rule).map((text) => (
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
              ? [{ label: "Deployment profile", value: effect.named, href: absent ? undefined : links.item("profiles", effect.profile) }]
              : []),
          ]}
        />
      </Section>
      {Object.keys(rule.config).length > 0 && (
        <Section title="Config in the rule">
          <Facts items={configFacts(rule.config)} />
          {unread.length > 0 && <p class="sp-intro">The server does not use: {unread.join(", ")}.</p>}
        </Section>
      )}
    </>
  );
}

/** One rule: what it matches, what it does, and whether the server uses it. */
export function RulePanel({ item, data, links }) {
  const rules = data.rules.data?.rules;
  const index = rules?.findIndex((rule) => rule.name === item.name) ?? -1;
  const rule = rules?.[index];
  const [asking, setAsking] = useState(null);
  const state = rule && (rule.enabled ? { tone: "ok", state: "Enabled" } : { tone: "idle", state: "Disabled" });
  // The server's route takes one part of a path, so a name with a slash cannot be sent to it.
  const reachable = !item.name.includes("/");
  return (
    <>
      <ItemPanel
        item={item}
        links={links}
        resource={data.rules}
        record={rule}
        missing={Boolean(rules && !rule)}
        yaml={ruleYaml}
        {...state}
        actions={
          rule && reachable && <Button onClick={() => setAsking(rule)}>{rule.enabled ? "Disable rule" : "Enable rule"}</Button>
        }
      >
        {(found) => (
          <>
            {!reachable && <p class="sp-intro">A rule with a / in its name cannot be enabled or disabled from here.</p>}
            <Overview rule={found} position={index + 1} data={data} links={links} />
          </>
        )}
      </ItemPanel>
      {asking && (
        <Overlay>
          <ToggleDialog rule={asking} onClose={() => setAsking(null)} onDone={data.reload} />
        </Overlay>
      )}
    </>
  );
}
