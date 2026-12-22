/** `{…}` for a URL of the Activity page, or null for another page. */
export function parseRoute(url) {
  return url.split(/[?#]/)[0].split("/").filter(Boolean)[0] === "activity" ? {} : null;
}
