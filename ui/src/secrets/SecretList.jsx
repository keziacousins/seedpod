import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { environmentLabel } from "../lib/environments.js";
import { sentence } from "../lib/format.js";
import { useMinute } from "../lib/useMinute.js";
import { secretRows } from "./model.js";
import { listUrl, secretUrl } from "./routes.js";

const when = (key, label, title) => ({
  ...{ key, label, kind: "text", width: 180, sortValue: (row) => row[`${key}At`] },
  render: (row) => (
    <div class="sp-clip" title={row[title]}>
      {row[key]}
    </div>
  ),
});

const COLUMNS = [
  { key: "name", label: "Secret", kind: "name", width: 320 },
  when("made", "Created", "madeWhen"),
  when("changed", "Updated", "changedWhen"),
  { key: "keyClass", label: "Key class", kind: "text", width: 140 },
];

/** One group per environment. Only the chosen one is read, so only it has a count. */
export function SecretList({ resource, loading, environment, groups, environmentsError, onRetryEnvironments, route, links, cover, onAdd }) {
  const { list, secret } = route;
  const now = useMinute();
  const rows = secretRows(resource.data?.secrets, Math.max(now, resource.asOf || 0));
  const failed = Boolean(resource.error) && !resource.data;

  const options = groups.map((group) => ({
    id: group.name,
    label: environmentLabel(group),
    test: (row) => row.environment === group.name,
    pending: group.name !== environment || resource.data === null,
    unknown: group.name === environment && failed,
    empty: `There are no secrets in ${group.name} yet.`,
  }));

  const change = ({ sort, filter, group }) => {
    // "group" is undefined while no environment is known.
    const next = { show: group && group !== environment ? group : list.show, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" };
    go(secret ? secretUrl(secret.environment, secret.key, next) : listUrl(next), true);
  };
  const retry = () => {
    resource.reload();
    onRetryEnvironments();
  };

  return (
    <DataTable
      label="Filter secrets"
      columns={COLUMNS}
      groups={options.length ? options : undefined}
      rows={rows}
      selectedKey={secret && secret.environment === environment ? secret.key : undefined}
      hrefFor={(row) => links.secret(row.environment, row.name)}
      cover={cover}
      action={{ label: "Add secret", onClick: onAdd }}
      loading={loading}
      error={resource.error && { message: resource.error.message, onRetry: retry, asOf: resource.asOf }}
      notes={environmentsError ? [`The list of environments could not be read: ${sentence(environmentsError.message)}`] : []}
      emptyText={environment ? `There are no secrets in ${environment} yet.` : "There are no secrets yet."}
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: environment }}
      onViewChange={change}
    />
  );
}
