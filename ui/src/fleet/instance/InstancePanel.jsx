import { route as go } from "preact-router";
import { useEffect, useState } from "preact/hooks";
import { Banner, Button, Panel, stateOf, useSlow } from "../../kit/index.js";
import { useResource } from "../../lib/useResource.js";
import { useSettled } from "../useSettled.js";
import { DestroyDialog, RenewDialog } from "./dialogs.jsx";
import { History } from "./History.jsx";
import { Overview } from "./Overview.jsx";

const TABS = [["overview", "Overview"], ["history", "State history"]];

function LoadFailed({ id, error, stale, onRetry }) {
  const missing = error.status === 404;
  return (
    <Banner
      title={stale ? "Could not refresh. What is shown may be old." : "Could not load the instance"}
      text={missing ? `There is no instance called ${id}, or this key cannot see it.` : error.message}
      action={<Button onClick={onRetry}>Try again</Button>}
    />
  );
}

/** One instance: what it is, what it uses, and how it came to its state. */
export function InstancePanel({ id, tab, onName, row, links, reload }) {
  const resource = useResource(`/api/instances/${encodeURIComponent(id)}`, {
    events: ["instance_state_changed"],
    match: (event, data) => !data || event.instance_id === data.id,
    every: 60, // the cost grows
  });
  const instance = resource.data || row?.record;
  const [asking, setAsking] = useState(null); // "renew" or "destroy"
  useSettled(instance?.status);
  const slow = useSlow(!instance && resource.loading);
  useEffect(() => {
    if (instance) onName(instance.slug);
  }, [instance?.slug, onName]);

  const changed = () => {
    resource.reload();
    reload();
  };
  const { tone, label } = instance ? stateOf("instance", instance.status) : {};
  const name = instance?.slug || id;
  const actions = instance && (
    <>
      {instance.status === "active" && <Button onClick={() => setAsking("renew")}>Renew lease</Button>}
      {!["destroying", "destroyed"].includes(instance.status) && (
        <Button kind="danger" onClick={() => setAsking("destroy")}>
          Destroy
        </Button>
      )}
    </>
  );
  const failed = resource.error && (
    <LoadFailed id={id} error={resource.error} stale={Boolean(instance)} onRetry={resource.reload} />
  );
  const tabs = TABS.map(([tabId, text]) => ({ id: tabId, label: text, href: links.instance(id, tabId) }));
  const history = tab === "history" && !(resource.error && !instance);
  const Dialog = asking === "renew" ? RenewDialog : DestroyDialog;

  return (
    <Panel title={name} tone={tone} state={label} actions={actions} tabs={tabs} tab={tab} flush={history} onClose={() => go(links.fleet())}>
      {history ? (
        <History id={id} instanceId={instance?.id} />
      ) : (
        <>
          {failed}
          {slow && <p class="sp-intro">Loading</p>}
          {instance && <Overview id={id} instance={instance} links={links} />}
        </>
      )}
      {asking && instance && <Dialog instance={instance} onClose={() => setAsking(null)} onDone={changed} />}
    </Panel>
  );
}
