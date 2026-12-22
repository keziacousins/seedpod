import { useState } from "preact/hooks";
import { DrillDown } from "../kit/index.js";
import { Overlay } from "../shell/Shell.jsx";
import { usePage } from "../shell/context.js";
import { ConfigList } from "./ConfigList.jsx";
import { ReloadDialog } from "./dialogs.jsx";
import { ProfilePanel } from "./ProfilePanel.jsx";
import { createLinks } from "./routes.js";
import { RulePanel } from "./RulePanel.jsx";
import { StrategyPanel } from "./StrategyPanel.jsx";
import { useConfig } from "./useConfig.js";

const PANELS = { rules: RulePanel, profiles: ProfilePanel, strategies: StrategyPanel };

/** The rules, profiles and strategies as one list, and one panel over it. It stays mounted for every URL of the page. */
export function ConfigPage({ route }) {
  const { list, item } = route;
  const links = createLinks(list);
  const data = useConfig();
  const [reloading, setReloading] = useState(false);

  usePage({
    crumbs: [
      { label: "Config", href: item && links.list() },
      ...(item ? [{ label: item.name, href: links.item(item.kind, item.name) }] : []),
    ],
    title: item?.name || "Config",
  });

  const ItemOf = item && PANELS[item.kind];
  return (
    <>
      <DrillDown
        list={(cover) => (
          <ConfigList data={data} route={route} links={links} cover={cover} onReload={() => setReloading(true)} />
        )}
        panels={[
          item && (() => <ItemOf key={`${item.kind}/${item.name}`} item={item} data={data} links={links} />),
        ]}
      />
      {reloading && (
        <Overlay>
          <ReloadDialog onClose={() => setReloading(false)} onDone={data.reload} />
        </Overlay>
      )}
    </>
  );
}
