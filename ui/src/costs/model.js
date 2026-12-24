/** What the Costs page shows, made from the answer of `GET /api/costs`. No requests and no clock in here. */
import { stateOf } from "../kit/state.js";
import { parseUTC } from "../lib/time-utils.js";
import { NO_PRICE, about, amount, money, perHour } from "../lib/money.js";

const count = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const monthDate = (month) => new Date(`${month}-01T00:00:00Z`);

/** "2026-11" -> "November 2026". The months are those of UTC. */
export const monthName = (month) => monthDate(month).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export function previousMonth(month) {
  const date = monthDate(month);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}

/** The month of the server's clock. */
export const thisMonth = (data) => data.now.slice(0, 7);

/** A total that leaves machines out says so: "no price" if it holds none at all, and "at least" if it holds some. */
export function totalText({ cost, estimated, unpriced }) {
  if (!unpriced) return amount(cost, estimated);
  if (!cost) return NO_PRICE;
  return cost < 0.01 ? "at least $0.00" : `at least ${money(cost)}`;
}

/**
 * The three key figures. A month that is not in `months` had no machine, so it cost nothing.
 */
export function keyFigures(data) {
  const now = thisMonth(data);
  const unpriced = data.running_unpriced;
  const rate = totalText({ cost: data.rate_per_hour, estimated: data.rate_estimated, unpriced });
  const ofMonth = (label, month) => {
    const found = data.months.find((row) => row.month === month);
    const value = found?.cost ?? 0;
    const missing = found?.unpriced ? `, ${count(found.unpriced, "item")} with no price` : "";
    return { label, value, text: found ? totalText(found) : money(0), detail: `${monthName(month)}${missing}` };
  };
  const running = data.running ? `${count(data.running, "machine")} running` : "No machine running";
  return [
    {
      label: "Spend per hour now",
      value: data.rate_per_hour,
      text: rate === NO_PRICE ? rate : `${rate}/h`,
      detail: unpriced ? `${running}, ${unpriced} with no price` : running,
    },
    ofMonth("This month so far", now),
    ofMonth("Last month", previousMonth(now)),
  ];
}

export const RECENT = 6;

/** The months as bars, newest first: the last six, and all of them when the chosen one is older or `all` is set. */
export function monthBars(months, chosen, all) {
  const at = months.findIndex((row) => row.month === chosen);
  const shown = all || at >= RECENT ? months : months.slice(0, RECENT);
  const largest = Math.max(0, ...months.map((row) => row.cost));
  return shown.map((row) => ({
    id: row.month,
    label: monthName(row.month),
    share: largest ? row.cost / largest : 0,
    text: totalText(row),
  }));
}

export const BY = {
  environment: { label: "Environment", none: "No environment" },
  repository: { label: "Repository", none: "No repository" },
  created_by: { label: "Created by", none: "Not recorded" },
};

export function shareText(share) {
  if (share > 0 && share < 0.01) return "under 1%";
  return `${Math.round(share * 100)}%`;
}

/** The month's items in groups, the largest first. A group with no price at all comes last. */
export function split(items, by) {
  const groups = new Map();
  for (const item of items) {
    const key = item[by] || "";
    const group = groups.get(key) || { key, cost: null, estimated: false, unpriced: 0 };
    if (item.cost !== null) {
      group.cost = (group.cost ?? 0) + item.cost;
      group.estimated ||= item.price_estimated;
    } else {
      group.unpriced += 1;
    }
    groups.set(key, group);
  }
  const total = [...groups.values()].reduce((sum, { cost }) => sum + (cost ?? 0), 0);
  const largest = Math.max(0, ...[...groups.values()].map(({ cost }) => cost ?? 0));
  return [...groups.values()]
    .sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || a.key.localeCompare(b.key))
    .map(({ key, cost, estimated, unpriced }) => ({
      id: key || "-",
      label: (by === "created_by" ? key.replace(/^api:/, "") : key) || BY[by].none,
      share: largest ? (cost ?? 0) / largest : 0,
      text: totalText({ cost, estimated, unpriced }),
      aside: cost !== null && total ? shareText(cost / total) : "",
    }));
}

const day = (iso) => parseUTC(iso)?.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** When the machine existed, in days of UTC, over its whole life. */
export function lifeText({ started_at, ended_at, running }) {
  const start = day(started_at);
  if (!start) return "";
  if (running) return `Since ${start}`;
  const end = day(ended_at);
  return !end || end === start ? start : `${start} to ${end}`;
}

export const hoursText = (hours) => (hours > 0 && hours < 0.1 ? "under 0.1" : String(Math.round(hours * 10) / 10));

/** The rows of the month's items. `hrefFor` is the address of the panel of one. */
export function itemRows(items, hrefFor) {
  return items.map((item) => {
    const { tone, label } = stateOf(item.kind, item.status);
    return {
      id: `${item.kind}-${item.id}`,
      href: hrefFor(item),
      name: item.name,
      sub: lifeText(item),
      tone,
      state: label,
      kind: item.kind === "cluster" ? "Cluster" : "Instance",
      environment: item.environment,
      repository: item.repository,
      size: item.size,
      price: item.hourly_price === null ? NO_PRICE : about(perHour(item.hourly_price), item.price_estimated),
      priceValue: item.hourly_price,
      hours: hoursText(item.hours),
      hoursValue: item.hours,
      cost: amount(item.cost, item.price_estimated),
      costValue: item.cost,
    };
  });
}

export function itemNotes(items) {
  const notes = [];
  if (items.some((item) => item.price_estimated && item.hourly_price !== null)) {
    notes.push('"About" marks an estimate: the price was not recorded when the machine was made, so it comes from a later price list.');
  }
  const unpriced = items.filter((item) => item.cost === null).length;
  if (unpriced) notes.push(`${count(unpriced, "item")} ${unpriced === 1 ? "has" : "have"} no price, and ${unpriced === 1 ? "is" : "are"} not in the totals.`);
  return notes;
}
