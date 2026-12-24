import { describe, expect, it } from "vitest";
import { hoursText, itemNotes, itemRows, keyFigures, lifeText, monthBars, monthName, previousMonth, split, totalText } from "./model.js";

const item = (more) => ({
  ...{ kind: "cluster", id: "c1", name: "web", status: "destroyed", environment: "ephemeral", repository: "exampleco/web" },
  ...{ created_by: "api:ci", size: "s-4vcpu-8gb", hourly_price: 0.07143, price_estimated: false, running: false },
  ...{ started_at: "2026-11-03T10:00:00+00:00", ended_at: "2026-11-04T10:00:00+00:00", hours: 24, cost: 1.71 },
  ...more,
});
const month = (id, cost, more) => ({ month: id, cost, estimated: false, unpriced: 0, ...more });

describe("the months", () => {
  it("names them and steps back over a new year", () => {
    expect(monthName("2026-11")).toBe("November 2026");
    expect(previousMonth("2027-01")).toBe("2026-12");
  });

  it("shows six, or all of them when an older one is chosen", () => {
    const months = Array.from({ length: 9 }, (_, i) => month(`2026-${String(12 - i).padStart(2, "0")}`, i === 1 ? 20 : 10));
    expect(monthBars(months, "2026-12").map((bar) => bar.id)).toHaveLength(6);
    expect(monthBars(months, "2026-04")).toHaveLength(9);
    expect(monthBars(months, "2026-12", true)).toHaveLength(9);
    expect(monthBars(months, "2026-12")[1]).toMatchObject({ share: 1, text: "$20.00" });
    expect(monthBars(months, "2026-12")[0].share).toBe(0.5);
  });
});

describe("the key figures", () => {
  const data = {
    now: "2026-12-24T12:00:00+00:00",
    month: "2026-12",
    rate_per_hour: 0.35,
    rate_estimated: false,
    running: 2,
    running_unpriced: 1,
    months: [month("2026-12", 41.2, { estimated: true })],
    items: [item({ running: true, hourly_price: null, cost: null })],
  };

  it("shows the rate, this month and the last", () => {
    expect(keyFigures(data).map(({ text, detail }) => [text, detail])).toEqual([
      ["at least $0.35/h", "2 machines running, 1 with no price"],
      ["about $41.20", "December 2026"],
      ["$0.00", "November 2026"],
    ]);
  });
});

it("a total with machines that have no price is never shown as free or complete", () => {
  expect(totalText({ cost: 0, estimated: false, unpriced: 3 })).toBe("no price");
  expect(totalText({ cost: 2, estimated: true, unpriced: 1 })).toBe("at least $2.00");
  expect(totalText({ cost: 0, estimated: false, unpriced: 0 })).toBe("$0.00");
  expect(monthBars([month("2026-11", 0, { unpriced: 3 })], "2026-11", false)[0].text).toBe("no price");
  const [rate] = keyFigures({ now: "2026-12-24T12:00:00Z", rate_per_hour: 0, running: 3, running_unpriced: 3, months: [] });
  expect(rate.text).toBe("no price");
});

describe("the split", () => {
  it("sorts by cost, with the share of the total, and no price is not nothing", () => {
    const items = [
      item({ environment: "staging", cost: 3 }),
      item({ environment: "ephemeral", cost: 1, price_estimated: true }),
      item({ environment: "production", cost: null }),
    ];
    expect(split(items, "environment").map(({ label, text, aside }) => [label, text, aside])).toEqual([
      ["staging", "$3.00", "75%"],
      ["ephemeral", "about $1.00", "25%"],
      ["production", "no price", ""],
    ]);
    expect(split([item({ repository: null })], "repository")[0].label).toBe("No repository");
  });
});

describe("the items", () => {
  it("writes a row, and keeps numbers to sort by", () => {
    const [row] = itemRows([item({ price_estimated: true })], () => "/clusters/c1");
    expect(row).toMatchObject({
      ...{ href: "/clusters/c1", kind: "Cluster", sub: "3 Nov to 4 Nov", hours: "24" },
      ...{ price: "about $0.07143/h", cost: "about $1.71", costValue: 1.71 },
    });
    expect(itemRows([item({ hourly_price: null, cost: null })], () => "")[0]).toMatchObject({ price: "no price", cost: "no price" });
  });

  it("says when a machine existed and for how long", () => {
    expect(lifeText(item({ running: true, ended_at: null }))).toBe("Since 3 Nov");
    expect(lifeText(item({ ended_at: "2026-11-03T11:00:00+00:00" }))).toBe("3 Nov");
    expect([0.02, 12.54, 672].map(hoursText)).toEqual(["under 0.1", "12.5", "672"]);
  });

  it("explains estimates and counts the items with no price", () => {
    expect(itemNotes([item()])).toEqual([]);
    expect(itemNotes([item({ price_estimated: true }), item({ hourly_price: null, cost: null })])).toEqual([
      expect.stringContaining("estimate"),
      "1 item has no price, and is not in the totals.",
    ]);
  });
});
