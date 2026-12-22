/** Every URL of the Snapshots page (L8), read and written here and nowhere else. */

/** What a URL shows, or `{redirect}` for an address that is not right, or null for another page. */
export function parseRoute(url) {
  const [page] = url.split(/[?#]/)[0].split("/").filter(Boolean);
  return page === "snapshots" ? {} : null;
}
