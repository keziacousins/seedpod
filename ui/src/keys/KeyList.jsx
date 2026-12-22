import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { useMinute } from "../lib/useMinute.js";
import { keyRows } from "./model.js";
import { createUrl, keyUrl, listUrl } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });

const COLUMNS = [
  { key: "name", label: "API key", kind: "name", width: 220 },
  text("state", "Status", 110),
  text("environment", "Environment", 130),
  { key: "permissions", label: "Permissions", kind: "tags", width: 330 },
  text("used", "Last used", 120, { sortValue: (row) => row.usedAt }),
  text("expires", "Expires", 130, { sortValue: (row) => row.expiresAt }),
];

const GROUPS = [
  { id: "current", label: "Current", test: (row) => row.record.is_active, empty: "There are no keys that are not revoked." },
  { id: "revoked", label: "Revoked", test: (row) => !row.record.is_active, empty: "No key has been revoked." },
  { id: "all", label: "All", test: () => true, empty: "There are no API keys." },
];

export function KeyList({ keys, route, links, cover }) {
  const { list, key, creating } = route;
  const now = useMinute();
  const rows = keyRows(keys.data?.keys, Math.max(now, keys.asOf || 0));
  const groups = GROUPS.map((group) => ({ ...group, unknown: Boolean(keys.error) && !keys.data }));
  const change = ({ sort, filter, group }) => {
    const next = { show: group, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" };
    go(key ? keyUrl(key.id, next) : creating ? createUrl(next) : listUrl(next), true);
  };
  return (
    <DataTable
      label="Filter keys"
      columns={COLUMNS}
      groups={groups}
      rows={rows}
      selectedKey={key?.id}
      hrefFor={(row) => links.key(row.id)}
      cover={cover}
      action={{ label: "Create key", onClick: () => go(links.create()) }}
      loading={keys.loading}
      error={keys.error && { message: keys.error.message, onRetry: keys.reload, asOf: keys.asOf }}
      emptyText={GROUPS.find(({ id }) => id === list.show).empty}
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: list.show }}
      onViewChange={change}
    />
  );
}
