import { DataTable, Segments } from "../../kit/index.js";
import { containersOf, envRows } from "./pod.js";

const COLUMNS = [
  { key: "name", label: "Variable", kind: "mono", width: 260 },
  { key: "source", label: "Source", kind: "text", width: 120 },
  { key: "value", label: "Value or reference", kind: "mono", width: 460 },
];
const GROUPS = [
  { id: "all", label: "All", test: () => true },
  { id: "secrets", label: "Secrets", test: (row) => row.kind === "secret" },
  { id: "literals", label: "Literals", test: (row) => row.kind === "literal" || row.kind === "empty" },
];

/** The variables of one container, as the pod spec has them. A secret's value is not in there. */
export function Environment({ pod, resource, chosen, onChoose }) {
  const containers = containersOf(pod);
  const usual = containers.find((item) => !item.init && item.env?.length) || containers.find((item) => !item.init);
  const container = containers.find((item) => item.name === chosen) || usual;
  const { error, asOf, reload } = resource;
  const table = (
    <DataTable
      label="Filter variables"
      columns={COLUMNS}
      groups={GROUPS}
      rows={envRows(container)}
      loading={resource.loading}
      error={error && { message: error.message, onRetry: reload, asOf }}
      emptyText="This container sets no variables of its own."
    />
  );
  // The bar and body of the log view, so that both choose a container in the same place. The wrapper is always there:
  // a table that moved in the tree when the pod arrived would lose what was typed into its filter.
  return (
    <div class="sp-logs">
      {containers.length > 1 && (
        <div class="sp-viewbar">
          <Segments
            label="Container"
            options={containers.map((item) => ({ id: item.name, label: item.name }))}
            value={container.name}
            onChange={onChoose}
          />
        </div>
      )}
      <div class="sp-logs-body">{table}</div>
    </div>
  );
}
