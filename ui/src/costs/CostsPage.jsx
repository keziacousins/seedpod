import { route as go } from "preact-router";
import { useRef, useState } from "preact/hooks";
import { Banner, Bars, Button, DataTable, Gauges, Section, Segments, useSlow } from "../kit/index.js";
import { clusterUrl, instanceUrl } from "../fleet/routes.js";
import { age } from "../kit/table-data.js";
import { useResource } from "../lib/useResource.js";
import { sentence } from "../lib/format.js";
import { usePage } from "../shell/context.js";
import { BY, RECENT, itemNotes, itemRows, keyFigures, monthBars, monthName, split } from "./model.js";
import { SPLITS, costsUrl } from "./routes.js";

const COSTS = { events: ["cluster_state_changed", "instance_state_changed"], every: 60 };

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });
// A figure is never cut off: "about" must not hide it. It goes onto a second line.
const number = (key, label, width) =>
  text(key, label, width, { sortValue: (row) => row[`${key}Value`], render: (row) => <div class="sp-num sp-table-wrap">{row[key]}</div> });
const COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 300 },
  text("kind", "Kind", 80),
  text("environment", "Environment", 110),
  text("repository", "Repository", 150),
  text("size", "Size", 150, { wrap: true }),
  number("price", "Price", 130),
  number("hours", "Hours", 80),
  number("cost", "Cost", 110),
];
const MOST_FIRST = { key: "cost", dir: "desc" };

/** What droplets cost, by month. The month, the split, and the sort and filter of the items are in the URL (L8). */
export function CostsPage({ route }) {
  const { view } = route;
  const answer = useResource(view.month ? `/api/costs?month=${view.month}` : "/api/costs", COSTS);
  const { data, error, asOf, reload } = answer;

  // While another month is read, the figures and the months stay.
  const last = useRef(null);
  if (data) last.current = data;
  const summary = data || last.current;
  const month = view.month || data?.month || "";

  usePage({ crumbs: [{ label: "Costs" }] });
  const slow = useSlow(!summary && answer.loading);
  const [all, setAll] = useState(false);

  const back = costsUrl(view);
  const hrefFor = ({ kind, id }) => (kind === "cluster" ? clusterUrl : instanceUrl)(id, "overview", { from: back });
  const change = (part) => go(costsUrl({ ...view, ...part }), true);
  const items = data?.items || [];
  const sort = view.sort ? { key: view.sort, dir: view.dir } : MOST_FIRST;

  return (
    <div class="sp-scroll">
      {error && (
        <Banner
          tone={data ? "warn" : "fail"}
          title={data ? `Could not refresh. These figures are ${age(asOf)} old.` : "Could not load the costs"}
          text={sentence(error.message)}
          action={<Button onClick={reload}>Try again</Button>}
        />
      )}
      {slow && (
        <p class="sp-intro" role="status">
          Loading
        </p>
      )}
      {summary && (
        <>
          <Gauges flat items={keyFigures(summary).map((figure) => ({ ...figure, limits: null }))} />
          <p class="sp-intro">
            Counts droplets only, by month in UTC, so it will not equal the invoice from DigitalOcean.
          </p>
        </>
      )}
      <div class="sp-cols">
        {summary && (
          <Section
            title="Cost by month"
            action={
              summary.months.length > RECENT && (
                <Button onClick={() => setAll((old) => !old)}>
                  {all ? `Last ${RECENT} months` : `All ${summary.months.length} months`}
                </Button>
              )
            }
          >
            {summary.months.length ? (
              <Bars
                label="Cost by month"
                items={monthBars(summary.months, month, all).map((bar) => ({
                  ...bar,
                  href: costsUrl({ ...view, month: bar.id }),
                  current: bar.id === month,
                }))}
              />
            ) : (
              <p class="sp-intro">No billed machine has run yet.</p>
            )}
          </Section>
        )}
        {data && (
          <Section
            title={`Split of ${monthName(data.month)}`}
            action={
              <Segments
                label="Split by"
                value={view.by}
                onChange={(by) => change({ by })}
                options={SPLITS.map((id) => ({ id, label: BY[id].label }))}
              />
            }
          >
            {items.length ? (
              <Bars label={`Cost by ${BY[view.by].label.toLowerCase()}`} items={split(items, view.by)} />
            ) : (
              <p class="sp-intro">Nothing ran in {monthName(data.month)}.</p>
            )}
          </Section>
        )}
      </div>
      <Section title={month ? `Items in ${monthName(month)}` : "Items"}>
        <DataTable
          label="Filter items"
          columns={COLUMNS}
          rows={itemRows(items, hrefFor)}
          hrefFor={(row) => row.href}
          loading={!data && !error}
          emptyText={data ? `Nothing ran in ${monthName(data.month)}.` : "No items to show."}
          notes={itemNotes(items)}
          view={{ sort, filter: view.q }}
          onViewChange={(next) => change({ q: next.filter, sort: next.sort?.key || "", dir: next.sort?.dir || "asc" })}
          flow
        />
      </Section>
    </div>
  );
}
