import { route as go } from "preact-router";
import { Panel } from "../../kit/index.js";

const TABS = [["overview", "Overview"], ["history", "State history"]];

/** A PLACEHOLDER. The instance panel replaces it. */
export function InstancePanel({ id, tab, row, links }) {
  const tabs = TABS.map(([name, label]) => ({ id: name, label, href: links.instance(id, name) }));
  return (
    <Panel title={row?.name || id} tone={row?.tone} state={row?.state} tabs={tabs} tab={tab} onClose={() => go(links.fleet())}>
      <p>{id}</p>
    </Panel>
  );
}
