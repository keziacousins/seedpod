import { route as go } from "preact-router";
import { Banner, Button, CodeView, Panel, useSlow } from "../kit/index.js";
import { NOT_FOUND } from "./model.js";
import { TABS } from "./routes.js";

const LABELS = { overview: "Overview", yaml: "Parsed YAML" };

/**
 * The panel of a rule, a profile or a strategy. `resource` is where `record` comes from. With no record, `missing`
 * says that the answer came and has no such name.
 */
export function ItemPanel({ item, links, resource, record, missing, yaml, children, ...head }) {
  const slow = useSlow(!record && resource.loading);
  const gone = missing || (!record && resource.error?.status === 404);
  const tabs = record && TABS[item.kind].map((id) => ({ id, label: LABELS[id], href: links.item(item.kind, item.name, id) }));
  const code = record && item.tab === "yaml";
  return (
    <Panel title={item.name} tabs={tabs} tab={item.tab} flush={code} onClose={() => go(links.list())} {...(record && head)}>
      {code ? (
        <CodeView text={yaml(record)} label="Parsed YAML" />
      ) : (
        <>
          {resource.error && !gone && (
            <Banner
              title={record ? "Could not refresh. What is shown may be old." : "Could not load it"}
              text={resource.error.message}
              action={<Button onClick={resource.reload}>Try again</Button>}
            />
          )}
          {gone && <Banner title={NOT_FOUND[item.kind]} action={<Button onClick={resource.reload}>Try again</Button>} />}
          {slow && <p class="sp-intro">Loading</p>}
          {record && children(record)}
        </>
      )}
    </Panel>
  );
}
