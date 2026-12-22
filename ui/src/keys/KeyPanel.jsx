import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { Banner, Button, DataTable, Facts, Panel, Section, useSlow } from "../kit/index.js";
import { formatAgo } from "../lib/format.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";
import { EditKey, RevokeKey } from "./KeyDialogs.jsx";
import {
  NO_WAY_BACK,
  adminStanding,
  day,
  describePermission,
  environmentName,
  expiryText,
  keyName,
  keyState,
  powerText,
} from "./model.js";

const COLUMNS = [
  { key: "name", label: "Permission", kind: "name", width: 220 },
  { key: "allows", label: "Allows", kind: "text", width: 380, wrap: true },
];

/** One key: whose it is, until when it works, what it allows, and what can be done with it. */
export function KeyPanel({ id, row, keys, links }) {
  const resource = useResource(`/api/keys/${id}`);
  const permissions = useResource("/api/permissions");
  const key = resource.data || row;
  const slow = useSlow(!key && resource.loading);
  const [asking, setAsking] = useState(null); // "edit" or "revoke"
  const minute = useMinute();
  const now = Math.max(minute, resource.asOf || 0);

  const records = keys.error ? null : keys.data?.keys;
  const standing = key ? adminStanding(key, records) : "not";
  const { tone, state } = key ? keyState(key) : {};
  const changed = () => {
    resource.reload();
    keys.reload();
  };
  // The dialogs say what the other keys are, so those are read again.
  const ask = (action) => {
    keys.reload();
    setAsking(action);
  };
  const actions = key?.is_active && (
    <>
      <Button onClick={() => ask("edit")}>Edit</Button>
      <Button kind="danger" onClick={() => ask("revoke")}>
        Revoke
      </Button>
    </>
  );
  // The row of "*" in the table says it already.
  const power = key?.is_active && !key.permissions.includes("*") ? powerText(key.permissions, key.environment) : "";

  return (
    <>
      <Panel
        title={key ? keyName(key) : `Key ${id}`}
        tone={tone}
        state={state}
        actions={actions}
        tabs={[{ id: "overview", label: "Overview" }]}
        tab="overview"
        onClose={() => go(links.list())}
      >
        {resource.error && (
          <Banner
            title={key ? "Could not refresh. What is shown may be old." : "Could not load the key"}
            text={resource.error.status === 404 ? "There is no key with this ID." : resource.error.message}
            action={<Button onClick={resource.reload}>Try again</Button>}
          />
        )}
        {slow && <p class="sp-intro">Loading</p>}
        {key && (
          <>
            {standing === "only" && (
              <Banner
                tone="warn"
                title="The only key that can manage keys"
                text={
                  key.expires_at
                    ? `You are logged in with it. It expires on ${day(key.expires_at)}, and then nobody can create keys. ${NO_WAY_BACK} Create another admin key before that.`
                    : "You are logged in with it."
                }
              />
            )}
            {!key.is_active && <p class="sp-intro">This key is revoked. It cannot be brought back.</p>}
            <Facts
              items={[
                { label: "Key", value: `Key ${key.id}` },
                { label: "Environment", value: environmentName(key.environment) },
                { label: "Last used", value: formatAgo(key.last_used_at, now) },
                { label: "Created", value: key.created_by ? `${day(key.created_at)}, by ${key.created_by}` : day(key.created_at) },
                { label: "Expires", value: expiryText(key.expires_at, now) },
                { label: "Note", value: key.description },
              ]}
            />
            <Section title="Permissions">
              {power && <p class="sp-t-warn">{power}</p>}
              <DataTable
                embed
                label="Permissions"
                columns={COLUMNS}
                rows={key.permissions.map((name) => ({
                  id: name,
                  name,
                  allows: describePermission(name, permissions.data?.permissions, key.environment),
                }))}
                emptyText="This key has no permissions."
              />
              {permissions.error && !permissions.data && (
                <p class="sp-hint">{`The descriptions could not be read: ${permissions.error.message}`}</p>
              )}
              <p class="sp-hint">Permissions cannot be changed. To change them, create a new key and revoke this one.</p>
            </Section>
          </>
        )}
      </Panel>
      {asking === "edit" && key && (
        <EditKey record={key} standing={standing} onClose={() => setAsking(null)} onDone={changed} />
      )}
      {asking === "revoke" && key && (
        <RevokeKey record={key} standing={standing} onClose={() => setAsking(null)} onDone={changed} />
      )}
    </>
  );
}
