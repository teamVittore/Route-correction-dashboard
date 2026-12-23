# Route Correction Dashboard

React + Vite dashboard in `frontend/` for the route-correction APIs on the internal server
(`app/api/route_correction/` in xplor_internal_server). API reference: `docs/apis/route-correction-apis.md`.

## Rule: every new feature gets its own URL

- A new feature (a new tool, tab or landing-page option) gets its own top-level path, such as
  `/new-stops`. Do not nest it under an existing feature's path like `/recalibrate/...`.
- The existing `/recalibrate`, `/recalibrate/stop-order` and `/recalibrate/jobs` predate this rule;
  leave them as they are.
- The address must survive a refresh and work with Back / Forward, so wire it through the router
  rather than only through component state:
  1. `frontend/src/lib/route.ts`: add the path to `MODE_PATH` (workspace tools) or to
     `parseLocation` / `formatLocation` (a new screen), list it in the comment at the top, and give
     it a tab title in `MODE_TITLE` / `PAGE_TITLE`.
  2. `frontend/src/lib/route.test.ts`: add the path to the round-trip list.
  3. An e2e test (`frontend/e2e/`) that opens the feature and checks the URL and that a reload
     keeps it.
  4. If the feature calls a new endpoint, add it to the dev proxy in `frontend/vite.config.ts`, to
     the mock in `frontend/src/lib/mock/server.ts`, and to the docs.

## Rule: endpoints that are not deployed yet

`frontend/.env` may point `VITE_DB_TARGET` / `VITE_API_BASE_URL` at production. A new backend
endpoint that only exists on the local internal server goes in `NEW_PATHS` in
`frontend/vite.config.ts`, which proxies to `VITE_NEW_API_TARGET` (default `http://127.0.0.1:8000`).
Move it out of `NEW_PATHS` once it is deployed.
