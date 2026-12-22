/** `{…}` for a URL of the Health page, or null for another page. */
export function parseRoute(url) {
  return url.split(/[?#]/)[0].split("/").filter(Boolean)[0] === "health" ? {} : null;
}
