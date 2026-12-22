# The Fleet page, for the people who build its panels

`FleetPage` holds the list and up to two panels. It stays mounted for every URL of the page. Your panel is keyed by the id
in the URL: it mounts when it opens, and a change of tab only changes its props. Read `docs/design/ui.md` first.

| Folder | Component | Props |
|---|---|---|
| `cluster/` | `ClusterPanel` | `id, tab, pod, covered, onName, row, links, reload` |
| `pod/` | `PodPanel` | `clusterId, namespace, name, tab, logs, row, links, reload` |
| `instance/` | `InstancePanel` | `id, tab, onName, row, links, reload` |
| `instance/` | `CreateInstance` | `onClose, links, reload` |

- `id` is what the URL says: an id **or a slug**. The API takes both. Events carry the record's id, so compare with
  `data.id`, not with `id`.
- `row` is the row of the list (for a pod, that of its cluster), with the API's record in `row.record`. It is undefined
  until the list is loaded, and for a destroyed cluster. Use it to show the header at once; load the rest yourself.
- `pod` is the open pod, `{namespace, name}`, or null. While one is open the cluster panel is `covered` and `tab` is
  "pods": show the pod list with `cover="names"` and that pod selected.
- `logs` is `{container, previous, tail}` from the URL. "" and 0 mean the usual one.
- `onName(slug)` gives the breadcrumb and the title a name that the list does not know. The page does the rest of both.

## Shared with other pages

`useResource`, `useLive`, `useMinute`, `useSend`, the times and sentences (`format.js`), `listProblems` and the query of
a list (`list-query.js`) are in `ui/src/lib/`. The Deployments page (`ui/src/deployments/`) uses them too.

## Load data

```jsx
const { data, error, loading, asOf, reload } = useResource(`/api/clusters/${encodeURIComponent(id)}/pods`, {
  events: ["cluster_state_changed"],
  match: (event) => event.cluster_id === cluster?.id,
});
```

It loads once, and again on each matching event, after a lost connection, and on `reload()`. `loading` is true only while
there is nothing to show. A later failure sets `error` and keeps `data`. Give it `null` for a tab that is not open.
Everything it can do is at the top of `useResource.js`.

- **Usage:** `useMetrics(metricsUrl({ cluster: id }))` polls by itself. `machineUsage(entry, response, pending)` in
  `data.js` makes the four figures of a machine for a table.
- **Times:** `useMinute()` is a clock that moves once a minute. Use it with `timeLeft` and `formatAgo` from `lib/format.js`.
- **States:** `clusterState(cluster)` gives `{tone, state, stateNote}`, with the stale warnings. Else `stateOf` of the kit.
- **Pod names:** `splitPodName(name)` gives `["api", "6d9f7c8b5-x2k4q"]`.

## Change something

Send with `useSend` (`lib/useSend.js`): it sends once and keeps the error for the form. Then `reload()`. Most changes also send an event, but
**extending a cluster's time sends none**: call your own `reload()` and the `reload` prop, which reads the list again.

```jsx
const notify = useNotify(); // from ../../shell/context.js
{destroying && (
  <Overlay> {/* from ../../shell/Shell.jsx: over the whole stage, from anywhere in your panel */}
    <ConfirmDialog title={`Destroy ${name}?`} onConfirm={destroy} onClose={() => setDestroying(false)} />
  </Overlay>
)}
notify(`Destroying ${name}.`); // stays until it is dismissed, replaced, or another section opens
```

## Go somewhere

Never write a URL by hand. `links` keeps the query of the list: `links.fleet()`, `links.cluster(id, tab)`,
`links.pod(id, namespace, name, tab, logs)`, `links.instance(id, tab)`. Prefer a real link (`href` on a tab, `hrefFor` on
a table). Without a link: `route(url)` from `preact-router`, or `route(url, true)` to add no step to the history, as for a
filter or the choice of a container. `onClose` goes to the parent: `route(links.fleet())`.

## Errors

`error.message` is the API's text and `error.status` the HTTP status. With no data, show a `Banner` with **Try again** in
the panel; the list stays. For a 404 write a
sentence of your own, because the API's text there is often only the id. In a table: `error={error && { message: error.message, onRetry: reload, asOf }}`.

## The demo API

`npm run demo` runs the app with made-up data; any key logs in. Playwright uses the same one. Each test gets a key of its
own, and so its own data:

```js
import { openApp, urlOf, watchRequests } from "./app.js";

const control = await openApp(page, "/clusters/dev-stack/pods", { theme: "light", before: { stepMs: 200 } });
await control({ fail: { "GET /api/clusters/dev-stack/pods": { status: 502, detail: "No answer" } } }); // null ends it
```

Create, renew, extend, destroy and rehabilitate change that data and send the real events. `control` can also delay answers,
drop the event stream, send an event and change a record: see `control` in `ui/demo/world.js`. If an endpoint you need is
missing or wrong, add it in `ui/demo/routes.js` with the shape of the real one in `seedpod/api/routers/`.
