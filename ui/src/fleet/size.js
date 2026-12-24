/** The size and the cost of a cluster or an instance, as the facts of its overview (DR-0075). */
import { about, money, perHour } from "../lib/money.js";

const known = (value) => value !== null && value !== undefined;

export const gib = (memory_mb) => `${Math.round((memory_mb / 1024) * 10) / 10} GB`;

/** "large, 4 vCPU, 8 GB, 160 GB disk", with what is not known left out. "" for no size at all. */
export function sizeWords(size) {
  if (!size) return "";
  const { name, vcpu, memory_mb, disk_gb } = size;
  return [name, known(vcpu) && `${vcpu} vCPU`, known(memory_mb) && gib(memory_mb), known(disk_gb) && `${disk_gb} GB disk`]
    .filter(Boolean)
    .join(", ");
}

/** "more memory than requested", or "" when the two agree or cannot be compared. */
export function sizeDifference(requested, selected) {
  const compare = (field, more, less) => {
    const [asked, got] = [requested?.[field], selected?.[field]];
    if (!known(asked) || !known(got) || asked === got) return "";
    return got > asked ? more : less;
  };
  const parts = [compare("vcpu", "more vCPU", "fewer vCPU"), compare("memory_mb", "more memory", "less memory")].filter(Boolean);
  return parts.length ? `${parts.join(" and ")} than requested` : "";
}

function priceText({ hourly_price, price_estimated, billed }) {
  if (known(hourly_price)) return `${about(perHour(hourly_price), price_estimated)}${billed === false ? ", not billed" : ""}`;
  if (billed === false) return "Not billed";
  return billed ? "No price" : "";
}

function costSoFar({ cost, price_estimated, billed }) {
  if (billed === false) return "Not billed";
  if (known(cost)) return about(money(cost), price_estimated);
  return billed ? "No price" : "";
}

/**
 * The four facts of a record from the API. A server that does not send them yet leaves them empty. `requested` stands in
 * for a requested size the record does not have.
 */
export function sizeFacts(record, { requested = "" } = {}) {
  const { requested: asked, selected } = record.node_size || {};
  const difference = sizeDifference(asked, selected);
  const chosen = sizeWords(selected);
  return [
    { label: "Requested size", value: sizeWords(asked) || requested },
    { label: "Selected size", value: difference ? `${chosen} (${difference})` : chosen },
    { label: "Price", value: priceText(record) },
    { label: "Cost so far", value: costSoFar(record) },
  ];
}

export const ESTIMATE_NOTE =
  "The price is an estimate. It was not recorded when the machine was made, so it comes from a later price list.";
