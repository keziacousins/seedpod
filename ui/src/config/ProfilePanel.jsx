import { Banner, Button, DataTable, Facts, Section } from "../kit/index.js";
import { useResource } from "../lib/useResource.js";
import { ItemPanel } from "./ItemPanel.jsx";
import { NO_DEPLOYMENT, clusterFacts, profileFacts, profileYaml, refusedStrategy, serviceRows, strategyName } from "./model.js";

// The repository is the second line of the name, so that the table still fits a narrow panel.
const COLUMNS = [
  { key: "name", label: "Service", kind: "name", width: 210 },
  { key: "image", label: "Image", kind: "text", width: 200, wrap: true },
  { key: "port", label: "Port", kind: "text", width: 100 },
  { key: "replicas", label: "Replicas", kind: "text", width: 100 },
  { key: "wave", label: "Wave", kind: "text", width: 90 },
];

function Overview({ profile, data, links }) {
  const name = profile.resolution_strategy ?? data.fallback;
  const strategies = data.strategies.data?.strategies;
  const refused = refusedStrategy(profile.resolution_strategy, strategies, data.fallback);
  const href = name ? links.item("strategies", name) : undefined;
  return (
    <>
      {refused !== null && (
        <Banner
          title="This profile cannot be deployed"
          text={`It names the strategy ${strategyName(refused)}, which this server does not support. Every deployment of it fails. ${NO_DEPLOYMENT}`}
          action={href && <Button href={href}>Open strategy</Button>}
        />
      )}
      {profile.description && <p class="sp-intro">{profile.description}</p>}
      <Facts items={profileFacts(profile, { label: "Resolution strategy", value: strategyName(name), href, mono: true })} />
      <Section title="Cluster">
        <Facts items={clusterFacts(profile)} />
      </Section>
      <Section title="Services">
        <p class="sp-intro">Services are applied wave by wave, lowest first.</p>
        <DataTable embed label="Services" columns={COLUMNS} rows={serviceRows(profile)} emptyText="The profile has no services." />
      </Section>
    </>
  );
}

/** One deployment profile, as the server reads it now. */
export function ProfilePanel({ item, data, links }) {
  const resource = useResource(`/api/config/deployment-profiles/${encodeURIComponent(item.name)}`);
  const config = resource.data?.config;
  const refused = refusedStrategy(config?.resolution_strategy, data.strategies.data?.strategies, data.fallback);
  return (
    <ItemPanel
      item={item}
      links={links}
      resource={resource}
      record={config}
      yaml={profileYaml}
      {...(refused !== null && { tone: "fail", state: "Cannot deploy" })}
    >
      {(profile) => <Overview profile={profile} data={data} links={links} />}
    </ItemPanel>
  );
}
