import { useEffect, useState } from "preact/hooks";
import { DataTable } from "../../kit/DataTable.jsx";
import { lists } from "../sample.js";
import "./table-screens.css";

const fleet = lists.fleet;
const COVERS = ["none", "names", "marks"];

const withTones = (rows) =>
  rows.map((row) => ({ ...row, leftTone: row.leftMinutes != null && row.leftMinutes < 60 ? "warn" : undefined }));

/** `&many=1` repeats the list until it scrolls. */
function startRows() {
  const rows = withTones(fleet.rows);
  if (!new URLSearchParams(location.search).has("many")) return rows;
  return Array.from({ length: 8 }, (_, copy) =>
    rows.map((row) => (copy ? { ...row, id: `${row.id}-${copy}`, name: `${row.name}-${copy}` } : row)),
  ).flat();
}

/**
 * The list of the `Main` reference. A click on a row goes one level in, and Escape comes back, to show the names and
 * the marks. An `sp-refresh` event on the window reads the rows again.
 */
export default function FleetList() {
  const [rows, setRows] = useState(startRows);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [depth, setDepth] = useState(0);

  useEffect(() => {
    const refresh = () => {
      setLoading(true);
      setTimeout(() => {
        setRows((old) => old.map((row) => ({ ...row })));
        setLoading(false);
      }, 100);
    };
    const back = (event) => event.key === "Escape" && !event.defaultPrevented && setDepth((old) => Math.max(0, old - 1));
    window.addEventListener("sp-refresh", refresh);
    window.addEventListener("keydown", back);
    return () => {
      window.removeEventListener("sp-refresh", refresh);
      window.removeEventListener("keydown", back);
    };
  }, []);

  const open = (row) => {
    setDepth((old) => Math.min(2, selected === row.id ? old + 1 : Math.max(old, 1)));
    setSelected(row.id);
  };
  const cover = COVERS[depth];

  return (
    <main class="sp-tables-page">
      <h1 class="sp-sr">Fleet</h1>
      <DataTable
        label={fleet.label}
        columns={fleet.columns}
        groups={fleet.groups}
        rows={rows}
        loading={loading}
        selectedKey={depth ? selected : null}
        hrefFor={(row) => `#/${row.kind}s/${row.id}`}
        onOpen={open}
        cover={cover}
        action={{ label: fleet.action, onClick: () => {} }}
      />
      {depth > 0 && (
        <section class={`sp-tables-panel sp-tables-panel-${cover}`} aria-label="Panel">
          <h2 class="sp-title">{selected}</h2>
          <p>Stands in for a panel. Escape goes back.</p>
        </section>
      )}
    </main>
  );
}
