/** Money as the pages write it, in US dollars. A price that is not known is never written as $0. */
export const NO_PRICE = "no price";

const known = (value) => typeof value === "number" && Number.isFinite(value);

/** An hourly price: up to 5 decimals, with no zeros at the end. "" when there is none. */
export const perHour = (price) => (known(price) ? `$${price.toFixed(5).replace(/\.?0+$/, "")}/h` : "");

/** A total: 2 decimals, and "under $0.01" for one that is small but not nothing. */
export function money(value) {
  if (value > 0 && value < 0.01) return "under $0.01";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** An estimated figure says "about". A total that is "under $0.01" says enough already. */
export const about = (text, estimated) => (estimated && text && !text.startsWith("under") ? `about ${text}` : text);

/** A total that may be missing or estimated: "about $0.89", "$0.89" or "no price". */
export const amount = (value, estimated) => (known(value) ? about(money(value), estimated) : NO_PRICE);
