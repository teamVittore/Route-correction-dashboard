# Route Correction Dashboard

Map-first React dashboard for the Route Correction APIs (`docs/apis/route-correction-apis.md`).
The whole screen is a live map; tools float on top as glass panels.

## Run

```bash
npm install
npm run dev          # http://localhost:5173 — starts in Mock data mode
```

Mock mode answers every request in the browser with the same response shapes, status codes and
error messages as the real API, so the full flow works with no server or keys. Click **Try sample data**
for 12 routes around Kollam with 7 misplaced stops and 2 routes with swapped stops.

To use the real server: open **Mock data → Live server** in the top bar and enter the JWT and Gemini key
(held in memory only, never saved). In dev, set `VITE_API_TARGET=https://your-server` in `.env.local`
to proxy `/api` and avoid CORS, and leave the Server URL field empty.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Type-check and production build to `dist/` |
| `npm test` | Unit tests (CSV parsing, diff/export, mock engine) |
| `npm run e2e` | Playwright end-to-end + accessibility (axe) tests, desktop and mobile |

Playwright is configured to use the installed Google Chrome (`channel: 'chrome'`). To use the bundled
browser instead, run `npx playwright install chromium` and remove that line from `playwright.config.ts`.

## Features

- **Fix stops** — upload (checked in the browser first), choose start route, run. Partial server runs are
  continued automatically by re-uploading the corrected CSV with the next `count`. Corrections appear on
  the map live. Review each move (old position, new position, distance) and accept/reject it, then export
  a CSV with only the accepted changes; the raw server file is also downloadable.
- **Stop order** — pick a route (or check the whole network). The verdict, Gemini's reasons and a
  side-by-side official vs suggested sequence are shown; the map draws both paths with numbered stops.
  Copy or export the suggestion as JSON. Nothing is changed.
- **New stops** (`/new-stops`) — the landing page's third option (or the top-bar tab). Pick a route (or scan the whole
  network); `GET /potential-stops` clusters recent trips' GPS to find places buses stop that are not
  official stops. They are listed along the route with the nearest official stop and a Google Places name,
  marked N1, N2… on the map, and exportable as CSV. Scan settings (trips, distances, names) sit behind the
  sliders button. Needs only the JWT, no Gemini key. Nothing is changed.
- **Jobs** — every server output file with a 24-hour expiry countdown and download.
- **Command palette** (`Ctrl K`), keyboard review (`J`/`K`, `A`, `R`, `Z`, `?`), light/dark themes,
  reduced-motion support, mobile bottom-sheet layout.
- Mock **scenarios** (Connection sheet) to preview error states: expired token (401), Gemini rejects key (502),
  no trip data (404, also for new-stop scans).

## Structure

```
src/
  lib/api/        axios client (token header, mock adapter switch), endpoints, error → friendly message
  lib/mock/       sample CSV, heuristic engine, in-browser mock server (axios adapter)
  lib/csv.ts      parse/validate routes CSV, diff original vs corrected, build export CSV
  store/          zustand stores: session (keys in memory), data, fix run loop, order, potential, jobs, ui
  map/            MapLibre provider, GeoJSON overlay layers, camera, React-in-marker helper
  features/       shell (top bar, map chrome, palette), fix, order, stops, jobs, connect
  components/     glass UI kit, Lenis smooth-scroll regions, modal
e2e/              Playwright specs
```

Basemap: OpenFreeMap (no key). If tiles can't load, the app keeps working on a plain background.

## Data and APIs

Routes only come from the database (there is no CSV import). In development the Vite server
bridges every API call, so no secrets reach the browser:

| Path under `/api/route-correction` | Goes to | Notes |
|---|---|---|
| `districts`, `routes`, `route-stops`, `corrected-routes` | `VITE_DB_TARGET` (default `https://prod-internal.goxploronline.net`) | read-only DB export |
| `fix-stops`, `route-order`, `download/*`, `potential-stops` | `VITE_API_BASE_URL` (default `https://prod-internal.goxploronline.net`) | the documented Route Correction API |
| anything listed in `NEW_PATHS` in `vite.config.ts` (currently nothing) | `VITE_NEW_API_TARGET` (default `http://127.0.0.1:8000`) | endpoints not deployed yet, sent to a local internal server |

`frontend/.env`:

```
VITE_API_BASE_URL = https://prod-internal.goxploronline.net/
VITE_DB_TARGET = https://prod-internal.goxploronline.net/
JWT_TOKEN = ...        # added as the `token` header by the dev server
GEMINI_API_KEY = ...   # swapped into fix-stops / route-order bodies by the dev server
```

Restart `npm run dev` after editing `.env` if the change is not picked up.

**Scanning** uploads a few routes per `/fix-stops` call ("Routes per request"), merges the returned
coordinates back into the whole network by `location_id`, and draws each changed route's old path
(red dashed, "Before") next to its corrected path (purple, "After"). Use the Before / After / Both
switch at the top of the map.

The in-browser simulator is still available under Connection settings → Simulated, and the
end-to-end tests use it with stubbed database responses.
