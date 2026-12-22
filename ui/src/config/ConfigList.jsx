import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { itemUrl, listUrl } from "./routes.js";

const COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 300 },
  { key: "state", label: "Status", kind: "text", width: 150 },
  { key: "kind", label: "Kind", kind: "text", width: 110 },
  { key: "match", label: "Matches", kind: "text", width: 380 },
  { key: "file", label: "File", kind: "mono", width: 240 },
];

const group = (id, label) => ({ id, label, test: (row) => id === "all" || row.group === id });
const KINDS = [group("all", "All"), group("rules", "Rules"), group("profiles", "Profiles"), group("strategies", "Strategies")];

/** The first level of the page. The group, the filter and the sort are in the URL (L8), and replace it. */
export function ConfigList({ data, route, links, cover, onReload }) {
  const { list, item } = route;
  const change = ({ group: show, sort, filter }) => {
    const next = { show, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" };
    go(item ? itemUrl(item.kind, item.name, item.tab, next) : listUrl(next), true);
  };
  const failed = { rules: data.rules, profiles: data.profiles, strategies: data.strategies };
  const groups = KINDS.map((kind) => ({
    ...kind,
    unknown: kind.id === "all" ? Object.values(failed).some((r) => r.error && !r.data) : Boolean(failed[kind.id].error && !failed[kind.id].data),
  }));
  const selected = item && data.rows.find((row) => row.group === item.kind && row.name === item.name);
  return (
    <DataTable
      label="Filter config"
      columns={COLUMNS}
      rows={data.rows}
      groups={groups}
      selectedKey={selected?.id}
      hrefFor={(row) => links.item(row.group, row.name)}
      cover={cover}
      action={{ label: "Reload rules", onClick: onReload }}
      loading={data.loading}
      error={data.error && { ...data.error, onRetry: data.reload }}
      notes={data.notes}
      emptyText="There is nothing of this kind on this server."
      view={{ group: list.show, sort: { key: list.sort, dir: list.dir }, filter: list.q }}
      onViewChange={change}
    />
  );
}
