import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { listUrl, presetUrl } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });

// Together they fit beside the nav at 1280 px.
const COLUMNS = [
  { key: "name", label: "Preset", kind: "name", width: 220 },
  text("profile", "Profile", 180, {
    render: (row) => (
      <a class="sp-table-link sp-clip" href={`/config/profiles/${encodeURIComponent(row.profile)}`} title={row.profile}>
        {row.profile}
      </a>
    ),
  }),
  text("environment", "Environment", 120),
  { key: "branch", label: "Default branch", kind: "mono", width: 130 },
  text("provider", "Provider", 120),
  text("ttl", "Time to live", 110, { sortValue: (row) => row.hours }),
  text("uses", "Uses", 70),
  text("used", "Last used", 100, {
    sortValue: (row) => row.usedAt,
    render: (row) => (
      <div class="sp-clip" title={row.usedExact || undefined}>
        {row.used}
      </div>
    ),
  }),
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
