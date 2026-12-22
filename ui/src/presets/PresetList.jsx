import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { listUrl, presetUrl } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });

const COLUMNS = [
  { key: "name", label: "Preset", kind: "name", width: 260 },
  text("profile", "Profile", 220, {
    render: (row) => (
      <a class="sp-table-link sp-clip" href={`/config/profiles/${encodeURIComponent(row.profile)}`} title={row.profile}>
        {row.profile}
      </a>
    ),
  }),
  text("environment", "Environment", 130),
  { key: "branch", label: "Default branch", kind: "mono", width: 140 },
  text("provider", "Provider", 130),
  text("ttl", "Time to live", 110, { sortValue: (row) => row.hours }),
  text("uses", "Uses", 80),
  text("used", "Last used", 110, { sortValue: (row) => row.usedAt }),
];

/** The first level of the page. The filter and the sort are in the URL (L8), and replace it. */
export function PresetList({ data, route, links, cover, onCreate }) {
  const { list, preset } = route;
  const change = ({ sort, filter }) => {
    const next = { q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" };
    go(preset ? presetUrl(preset.id, next) : listUrl(next), true);
  };
  return (
    <DataTable
      label="Filter presets"
      columns={COLUMNS}
      rows={data.rows}
      selectedKey={preset?.id}
      hrefFor={(row) => links.preset(row.id)}
      cover={cover}
      action={{ label: "Create preset", onClick: onCreate }}
      loading={data.loading}
      error={data.error && { ...data.error, onRetry: data.reloadAll }}
      notes={data.notes}
      emptyText="There are no presets. A preset is a saved way to deploy a profile."
      view={{ sort: { key: list.sort || "name", dir: list.dir }, filter: list.q }}
      onViewChange={change}
    />
  );
}
