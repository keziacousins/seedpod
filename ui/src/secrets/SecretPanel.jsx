import { route as go } from "preact-router";
import { useRef, useState } from "preact/hooks";
import { Banner, Button, Facts, Panel, useSlow } from "../kit/index.js";
import { useMinute } from "../lib/useMinute.js";
import { useMounted } from "../lib/useMounted.js";
import { useResource } from "../lib/useResource.js";
import { DeleteSecret, ChangeValue } from "./SecretForms.jsx";
import { secretRows, unreachable } from "./model.js";
import { useReveal } from "./useReveal.js";
import { Value } from "./Value.jsx";

/** One secret. It is keyed by environment and name, so nothing of one secret stays for the next. */
export function SecretPanel({ environment, name, back, reload }) {
  // There is no GET for one secret, so it is found in the list of its environment.
  const resource = useResource(`/api/secrets?environment=${encodeURIComponent(environment)}`);
  const now = useMinute();
  const found = resource.data?.secrets.find((row) => row.key_name === name);
  const row = found && secretRows([found], Math.max(now, resource.asOf || 0))[0];
  const slow = useSlow(resource.loading);
  const [asking, setAsking] = useState(null); // "change" or "delete"
  // A value that was changed since it was shown is not shown any more.
  const reading = useRef(null); // the read after a change
  const value = useReveal(environment, name, row?.changedAt);
  const stuck = unreachable(name);
  const mounted = useMounted();

  const changed = () => {
    value.hide();
    reading.current = resource.reload();
    reload();
  };
  const actions = row && (
    <>
      <Button onClick={() => setAsking("change")}>Change value</Button>
      {!stuck && (
        <Button kind="danger" onClick={() => setAsking("delete")}>
          Delete
        </Button>
      )}
    </>
  );

  return (
    <>
      <Panel
        title={name}
        actions={actions}
        tabs={[{ id: "overview", label: "Overview" }]}
        tab="overview"
        onClose={() => go(back)}
      >
        {resource.error && (
          <Banner
            title={row ? "Could not refresh. What is shown may be old." : "Could not load the secret"}
            text={resource.error.message}
            action={<Button onClick={resource.reload}>Try again</Button>}
          />
        )}
        {slow && <p class="sp-intro">Loading</p>}
        {resource.data && !found && <p class="sp-intro">{`There is no secret with this name in ${environment}.`}</p>}
        {row && (
          <>
            {stuck && (
              <Banner
                tone="warn"
                title="This secret cannot be shown or deleted here"
                text="Its name cannot be part of an address of the API, because it is only dots."
              />
            )}
            <Facts
              items={[
                !stuck && {
                  label: "Value",
                  value: value.shown === null ? "••••••••••" : "Shown below",
                  action: value.shown === null ? { label: value.busy ? "Reading" : "Show", icon: "show", onClick: () => value.show(reading.current) } : { label: "Hide", icon: "hide", onClick: value.hide },
                },
                { label: "Name", value: name, mono: true, copy: true },
                { label: "Environment", value: environment },
                { label: "Created", value: <span title={row.madeWhen}>{row.made}</span> },
                { label: "Updated", value: <span title={row.changedWhen}>{row.changed}</span> },
                { label: "Key class", value: row.keyClass },
              ].filter(Boolean)}
            />
            {value.error && (
              <p class="sp-t-fail" role="alert">
                {value.error}
              </p>
            )}
            {value.shown !== null && <Value name={name} value={value.shown} />}
            {!stuck && <p class="sp-hint">The server records each time a value is shown, with the name of the key that asked.</p>}
          </>
        )}
      </Panel>
      {asking === "change" && (
        <ChangeValue
          environment={environment}
          name={name}
          onClose={() => setAsking(null)}
          onUnsure={changed}
          onDone={changed}
        />
      )}
      {asking === "delete" && (
        <DeleteSecret
          environment={environment}
          name={name}
          onClose={() => setAsking(null)}
          onUnsure={changed}
          onDone={() => {
            reload();
            // Not if the panel was left while it was sent.
            if (mounted.current) go(back);
          }}
        />
      )}
    </>
  );
}
