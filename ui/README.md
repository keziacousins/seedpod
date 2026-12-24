# Seedpod UI

The web UI for clusters, deployments, snapshots, secrets, and config. Preact + Vite, with
Server-Sent Events for live updates.

In a release, seedpod serves this bundle itself, same-origin (DR-0041 decision 3). The vite
dev server below is a development workflow only.

## Development

You need Node 24 (the version CI builds with) and a running seedpod API, by default at
`http://localhost:8000`.

```bash
npm install
cp .env.example .env    # VITE_API_URL=http://localhost:8000
npm run dev             # http://localhost:5173
```

The dev server calls the API cross-origin. `SEEDPOD_CORS_ORIGINS` defaults to `*`, so this
works with no server-side change.

To work without a server, run `npm run demo`: the same app with a made-up API (`demo/`). Any key logs in. The demo API is
not part of the build.

### Getting a token

The UI authenticates with an API key pasted into the login form. Mint the first one with:

```bash
seedpod-bootstrap create-admin <username>
```

It prints the key once and never again. There is no key file to read it back from.

### Tests

```bash
npm test          # vitest, single run
npm run test:watch
npm run test:e2e      # the UI rules and the pages, against the demo API (first: npx playwright install chromium)
```

## Shared components

`src/kit/` has the shared components and the design tokens. Build pages from these. The rules are in
[docs/design/ui.md](../docs/design/ui.md). To see every component with made-up data, run `npm run dev` and open
`http://localhost:5173/gallery.html`. The gallery is not part of the build. `npm run test:e2e` checks every gallery
screen against the rules, so a new screen in `src/gallery/screens/` is checked without a test of its own.

## Build

```bash
npm run build     # -> dist/
npm run preview
```

`dist/` ships in the release artifact, so the appliance needs no Node at runtime. `vite build`
runs in production mode and loads `.env.production`, which sets `VITE_API_URL` to empty —
`api-client.js` and `sse-client.js` both read `import.meta.env.VITE_API_URL || ''`, and an
empty base means same-origin. That file exists to override a developer's gitignored `.env`:
a release once shipped a bundle that sent every request to `localhost:8000`, which worked on
the server host and failed from every other machine.

## Routes

Routing is `preact-router` over real paths, so the server needs an SPA fallback for deep
links. `seedpod/api/spa.py` provides one, mounted from `seedpod/__main__.py` when
`SEEDPOD_UI_DIR` is set.

| Path | Page |
|---|---|
| `/fleet` | every cluster and instance; `show`, `q`, `sort` and `dir` are its view |
| `/clusters/:id`, `/clusters/:id/:tab` | a cluster over the list: `pods`, `deployments`, `events`, `history` |
| `/clusters/:id/pods/:namespace/:pod`, `…/:tab` | a pod over its cluster: `logs`, `environment`, `events` |
| `/instances/:id`, `/instances/:id/history` | an instance over the list |
| `/`, `/clusters`, `/instances`, `/metrics` | go to `/fleet` |
| `/deployments`, `/deployments/:deploymentId` | deployment history and detail |
| `/presets`, `/presets/:presetId` | deploy presets |
| `/snapshots`, `/snapshots/:snapshotId` | snapshots |
| `/secrets` | secret management |
| `/keys`, `/keys/create`, `/keys/:keyId` | API keys |
| `/workflows` | workflow definitions |
| `/config`, `/config/rules/:ruleName`, `/config/profiles/:profileName`, `/config/strategies/:strategyName` | the on-disk config, browsable |
| `/costs` | what droplets cost by month; `month`, `by`, `q`, `sort` and `dir` are its view |
| `/activity` | the live events |
| `/health` | health |

The Fleet URLs are read and built in `src/fleet/routes.js` only. The other pages are not rebuilt yet: `src/shell/OldPages.jsx`
shows them inside the new shell, with their own styles.

## Layout

```
src/
├── app.jsx, main.jsx    login, routing and mount
├── shell/               the nav, the breadcrumb, overlays, and the pages that are not rebuilt yet
├── costs/               the Costs page
├── fleet/               the Fleet page (its README.md is for the people who build its panels)
├── components/          for the old pages: TabNav, Table, Card, StatusBadge, Breadcrumb,
│   │                    modals (deploy, destroy, snapshot, restore, confirm),
│   │                    MiniEventHud, HiddenSecret, …
│   └── config/          config browser views
├── pages/               the old pages
├── kit/                 shared components and design tokens (docs/design/ui.md)
├── gallery/             made-up screens that show the kit; not in the build
├── hooks/               useMetrics, useEventHistory
├── lib/                 api-client, sse-client, event-store, time-utils
└── styles/
```

## Live updates

The UI subscribes to `/api/events/stream` and updates without polling: cluster state changes
(`PENDING` → `PROVISIONING` → `ACTIVE` …), deployment progress, and pod status. `event-store.js`
keeps the recent history that `MiniEventHud` shows.

## Environment variables

- `VITE_API_URL` — API base. `http://localhost:8000` for the dev server; empty in production
  builds, meaning same-origin.
