# Route Correction APIs

API documentation · Xplor internal server · modules `app/api/route_correction/route_correction.py` and `potential_stops.py`

## Contents

1. [Overview](#1-overview)
2. [Authentication and API keys](#2-authentication-and-api-keys)
3. [POST /fix-stops — correct stop coordinates](#3-post-fix-stops)
4. [GET /download/{job_id} — download the corrected CSV](#4-get-downloadjob_id)
5. [POST /route-order — validate stop order](#5-post-route-order)
6. [GET /potential-stops — find unofficial stops](#6-get-potential-stops)
7. [Error reference](#7-error-reference)
8. [Configuration and deployment](#8-configuration-and-deployment)
9. [Security notes](#9-security-notes)

---

## 1. Overview

Tools for cleaning bus-route data, integrated from the standalone ROUTE-CORRECTION-APIs Flask projects into the main FastAPI server.

| Tool | What it does | Endpoints |
|---|---|---|
| Stop coordinate correction | Reads a routes CSV, asks Gemini which stops have anomalous GPS coordinates, finds corrected coordinates with Google Places, and returns an updated CSV. | `POST /fix-stops`<br>`GET /download/{job_id}` |
| Stop order validation | Clusters real trip GPS trails for a route and asks Gemini whether the official stop order is geographically consistent. Returns a recommendation only; nothing is modified. | `POST /route-order` |
| New stop detection | Clusters recent trips' Firebase GPS trails to find places the buses stop that are not stops on the route (corrected positions from `route_stop_corrections`), keeps those on the route's plotted line, and names them with Google Places. Also lists the routes worth scanning and draws chosen trips' GPS trails. Recommendation only. | `GET /potential-stops`<br>`GET /potential-stops/routes`<br>`GET /potential-stops/routes/{id}`<br>`GET /potential-stops/trails` |

**Base path:** `/api/route-correction`. All paths below are relative to it, for example `https://<host>/api/route-correction/fix-stops`.

## 2. Authentication and API keys

| Item | Where it goes | Details |
|---|---|---|
| JWT | `token` request header | Required on every endpoint. Same internal JWT used by the other dashboards. Missing header returns 422; invalid or expired token returns 401. |
| Gemini API key | Request body (`api_key`) | Required on `/fix-stops` (form field) and `/route-order` (JSON field). Never read from the server environment, never logged, never returned. |
| Google Places key | Server environment | `GOOGLE_PLACES_API_KEY`. Set by the server operator; clients do not send it. |

## 3. POST /fix-stops

```
POST /api/route-correction/fix-stops
```

Uploads a routes CSV and detects and corrects stops with anomalous coordinates, route by route, starting from the route position given in `count`. Content type: `multipart/form-data`.

### Headers

| Header | Required | Description |
|---|---|---|
| `token` | Yes | JWT. |

### Form fields

| Field | Type | Required | Description |
|---|---|---|---|
| `file` | file (CSV) | Yes | Routes CSV to process. See the column layout below. |
| `count` | integer | Yes | Route position to start from: a zero-based index into the distinct `route_id` values in file order. Processing continues from this route until all routes are done or an error stops it. |
| `api_key` | string | Yes | Gemini API key used for anomaly detection. |

### CSV layout

The CSV needs a `route_id` column and `location_id`, `latitude` and `longitude` columns (these are read by name). The stop data itself is read by column position, so keep the column order of the standard routes export:

| Position (1-based) | Meaning |
|---|---|
| 3 | Stop sequence key (orders the stops within a route) |
| 4 | Stop / location ID |
| 5 | Stop name |
| 6 | Latitude |
| 7 | Longitude |

### How it works

1. For each route, the distance and bearing between consecutive stops are calculated.
2. Gemini returns the stops that look anomalous (confidence of 0.60 or higher) based on distances, detours, direction changes and duplicate coordinates.
3. For each flagged stop, Google Places is searched for the stop name near its neighbouring stops (10 km bias). Stops with a result get the new coordinates; the rest are left unchanged.
4. The corrected coordinates are written for that `location_id` across the CSV and the next route is processed.

### Success response — 200

```json
{
  "response": "csv updated till 10...continue with route count as 11\nThe error that occured is []\n",
  "next_route_count": 10,
  "job_id": "3f9c1c0e2b7a4d5c8a1e6f0b9d2c4a77",
  "download_endpoint": "/api/route-correction/download/3f9c1c0e2b7a4d5c8a1e6f0b9d2c4a77"
}
```

| Field | Description |
|---|---|
| `response` | Status message. `CSV UPDATED SUCCESSFULLY` when every route has been processed; otherwise it states the route count to continue with and the reason processing stopped (any key in the error text is redacted). |
| `next_route_count` | Route position reached by this run. |
| `job_id` | Identifier of the output file for this run. |
| `download_endpoint` | Path to call to download the corrected CSV (see [section 4](#4-get-downloadjob_id)). |

### Continuing a partial run

1. Download the corrected CSV from `download_endpoint`.
2. Upload that corrected CSV (not the original) in the next request, with the `count` stated in `response`. This keeps earlier corrections.
3. Repeat until `response` is `CSV UPDATED SUCCESSFULLY`.

### Example

```bash
curl -X POST "https://<host>/api/route-correction/fix-stops" \
  -H "token: <JWT>" \
  -F "file=@routes.csv" \
  -F "count=0" \
  -F "api_key=<GEMINI_API_KEY>"
```

```python
import requests

base = "https://<host>/api/route-correction"
headers = {"token": "<JWT>"}

with open("routes.csv", "rb") as f:
    r = requests.post(
        f"{base}/fix-stops",
        headers=headers,
        files={"file": f},
        data={"count": 0, "api_key": "<GEMINI_API_KEY>"},
        timeout=1800,   # one Gemini call per route; large files take a while
    )
r.raise_for_status()
result = r.json()
print(result["response"])

csv = requests.get("https://<host>" + result["download_endpoint"], headers=headers)
open("updated_routes.csv", "wb").write(csv.content)
```

> **Note:** This request is long-running (at least one Gemini call per route). Use a generous client timeout and make sure any reverse proxy timeout allows it.

## 4. GET /download/{job_id}

```
GET /api/route-correction/download/{job_id}
```

Downloads the corrected CSV produced by a `/fix-stops` call.

| Parameter | In | Description |
|---|---|---|
| `job_id` | path | The `job_id` returned by `/fix-stops`. |
| `token` | header | JWT. |

**Response:** 200 with the CSV file (`text/csv`, downloaded as `processed_file.csv`). The response is the file itself, not JSON; save it in binary mode.

> **Note:** Output files are kept for 24 hours and then removed, so download promptly. Each run has its own file, so concurrent users do not overwrite each other.

```bash
curl -H "token: <JWT>" -o updated_routes.csv \
  "https://<host>/api/route-correction/download/<job_id>"
```

## 5. POST /route-order

```
POST /api/route-correction/route-order
```

Validates the order of a route's official stops against the route's real GPS trails. The trails come from the route's most recent completed trips (the same data as the Firestore route export, fetched by a direct function call). Gemini compares the official stops with the clustered trail and returns a verdict and suggested order. The suggestion is a recommendation only; no stop data is changed. Content type: `application/json`.

### Headers

| Header | Required | Description |
|---|---|---|
| `token` | Yes | JWT. |

### Request body

| Field | Type | Required | Description |
|---|---|---|---|
| `route_id` | integer | Yes | Route to analyse. |
| `stops` | object | Yes | The official stops in the sequence to validate. Keys are the integer positions (`"0"`, `"1"`, …). Each value is `[latitude, longitude, location_name, location_id]`, in that order. Must not be empty. |
| `api_key` | string | Yes | Gemini API key. |

```json
{
  "route_id": 3280,
  "api_key": "<GEMINI_API_KEY>",
  "stops": {
    "0": [8.8392976, 76.6334046, "THANNI", 1561],
    "1": [8.867273, 76.6233, "ERAVIPURAM", 2612],
    "2": [8.8659834, 76.6094997, "MUNDAKKAL", 1559],
    "3": [8.8766984, 76.5925416, "KOCHUVILAMOODU", 1558],
    "4": [8.8876647, 76.5870376, "CHINNAKKADA", 1323],
    "5": [8.893218, 76.575158, "COLLECTORATE JUNCTION", 2615]
  }
}
```

### Success response — 200

```json
{
  "route_sequence_error": "yes",
  "reasons": "Stops 1 (ERAVIPURAM) and 2 (MUNDAKKAL) are visited in the opposite order along the GPS progression ...",
  "suggested_order": [0, 2, 1, 3, 4, 5]
}
```

| Field | Description |
|---|---|
| `route_sequence_error` | `"yes"` if the official order conflicts with the GPS progression, otherwise `"no"`. |
| `reasons` | Gemini's explanation, naming the affected stop indices and the geographic evidence. |
| `suggested_order` | Complete list of original stop indices in the suggested order, each appearing exactly once. Equals the original order when no correction is justified. The first and last stops are preserved. |

### Example

```python
import requests

r = requests.post(
    "https://<host>/api/route-correction/route-order",
    headers={"token": "<JWT>"},
    json={
        "route_id": 3280,
        "api_key": "<GEMINI_API_KEY>",
        "stops": {
            "0": [8.8392976, 76.6334046, "THANNI", 1561],
            "1": [8.867273, 76.6233, "ERAVIPURAM", 2612],
            "2": [8.8659834, 76.6094997, "MUNDAKKAL", 1559],
        },
    },
    timeout=300,
)
print(r.status_code, r.json())
```

> **Note:** A bad request body returns a generic 400 that never repeats the body, so the API key cannot leak through validation messages.

## 6. GET /potential-stops

Finds places where the buses regularly stop that are not on the route's stop list. Ported from the standalone `potential_stops_final` Flask project. Read only: nothing is written anywhere.

The New stops tool uses four endpoints, all with the `token` header (internal JWT):

| Endpoint | Reads | Purpose |
|---|---|---|
| `GET /potential-stops/routes` | database | Routes worth scanning |
| `GET /potential-stops/routes/{route_id}` | database | One route: stops, plotted line, recent trips |
| `GET /potential-stops/trails` | Firebase | GPS trail of chosen trips |
| `GET /potential-stops` | database + Firebase | The scan |

**Stops are the corrected ones.** Every endpoint takes the route's stops from `route_stop_corrections`, each at `corrected_latitude/longitude` when it has one and at its original position otherwise. A route with no rows in that table falls back to the official stops (`route_location_mapping` / `locations`); `stops_source` says which was used. Pass `stops=official` to force the official positions.

### 6.1 GET /potential-stops/routes

Routes in `route_stop_corrections` with at least one corrected stop **and** at least `min_trips` completed trips. Counts come from the `trips` table; no Firebase read.

| Parameter | Default | Meaning |
|---|---|---|
| `district_id` | all | Only routes whose start location is in this district. |
| `min_trips` | 2 | Least completed trips (all time). |

```json
[
  { "district_id": 7, "district_name": "KOLLAM", "route_id": 439, "route_name": "FortKochi - Aluva",
    "stop_count": 10, "corrected_count": 2, "trip_count": 53, "trip_days": 21, "last_trip_date": "2026-12-14" }
]
```

### 6.2 GET /potential-stops/routes/{route_id}

| Parameter | Default | Meaning |
|---|---|---|
| `days` | 30 (1–60) | List the completed trips of the latest this many trip dates. |
| `stops` | `corrected` | `corrected` or `official`. |

Returns `route_id`, `route_name`, `district_id`, `district_name`, `stops_source`, `stops` (each `index`, `location_id`, `name`, `latitude`, `longitude`, `corrected`, `original_latitude`, `original_longitude`), `encoded_route` (the `plotted_routes` polyline, precision 5, or `null`) and `trips` (each `trip_id`, `trip_date`, `bus_number`, `start_time`, `end_time`; newest first).

### 6.3 GET /potential-stops/trails

| Parameter | Meaning |
|---|---|
| `route_id` | Route the trips belong to. |
| `trip_ids` | Comma-separated, at most 30. Each must be a completed trip of the route (404 otherwise). |

```json
{ "route_id": 439, "trails": [
  { "trip_id": 1270611, "trip_date": "2026-12-10", "bus_number": "KL 13 SR 1000",
    "start_time": "2026-12-10T16:07:27+05:30", "end_time": "2026-12-10T16:32:37+05:30",
    "point_count": 211, "first_at": "2026-12-10T10:37:31Z", "last_at": "2026-12-10T11:02:30Z",
    "path": "<encoded polyline, precision 5>" } ] }
```

`path` is `""` and `point_count` 0 when Firebase has no pings for the trip. Empty, `0,0` and repeated positions are dropped.

### 6.4 GET /potential-stops (the scan)

| Parameter | Default | Range | Meaning |
|---|---|---|---|
| `route_id` | required | integer | Route to scan. |
| `trip_count` | 20 | 1–30 | Latest completed trips to read: the first completed trip of each of the latest trip dates (as `/api/route-firestore-details/export`). |
| `trip_ids` | – | at most 30 | Scan exactly these trips instead of `trip_count`. |
| `stop_distance_m` | 400 | 50–5000 | A candidate must be further than this from every stop. |
| `route_offset_m` | 400 | 10–5000 | A candidate must be within this distance of the route's plotted polyline. |
| `merge_radius_m` | 700 | 0–5000 | Candidates closer than this are merged into one (0 turns merging off). |
| `with_names` | true | boolean | Name each new stop with Google Places Nearby Search (one call per stop). |
| `stops` | `corrected` | | `corrected` or `official`. |

#### How it works

1. Each trip's GPS pings (trips with at least 10 pings) are clustered with HDBSCAN; every cluster is a place the bus dwelled.
2. The dwell points of all trips are clustered again, growing `min_cluster_size` until there are at most (stops + 10) clusters. Each cluster's median is a candidate.
3. Candidates within `merge_radius_m` of each other are merged (DBSCAN).
4. Candidates further than `stop_distance_m` from every stop and within `route_offset_m` of the route line (`plotted_routes.encoded_route`) are returned, ordered along the route.
5. With `with_names`, Google Places labels each one. Places only names results; it does not decide what is a stop.

#### Success response — 200

```json
{
  "route_id": 1437,
  "route_name": "GURUVAYUR - KUTTIPURAM",
  "stops_source": "corrected",
  "trips_requested": 20,
  "trips_used": 18,
  "trip_ids": [1270611, 1267823],
  "official_stop_count": 18,
  "candidate_count": 24,
  "stops": [ { "index": 0, "location_id": 6082, "name": "GURUVAYUR", "latitude": 10.59, "longitude": 76.04, "corrected": true, "original_latitude": 10.58, "original_longitude": 76.05 } ],
  "potential_stops": [
    {
      "latitude": 10.6169947,
      "longitude": 76.0204803,
      "merged_points": 1,
      "nearest_official_stop": { "location_id": 6083, "name": "THAMARAYOOR", "index": 1, "distance_m": 1001.5 },
      "offset_from_route_m": 52.5,
      "chainage_m": 2985.2,
      "place_name": "Some Junction",
      "nearby_places": ["Some Junction", "Shop"]
    }
  ]
}
```

`chainage_m` is the distance along the route line from its start. `place_name` is `null` when names were not requested or Places found nothing within 100 m.

#### Example

```bash
curl -H "token: $JWT" "https://<host>/api/route-correction/potential-stops?route_id=1437"
```

### 6.5 Where the GPS comes from

By default the server reads Firestore itself (`FIREBASE_CREDENTIALS_PATH`). With `POTENTIAL_STOPS_SOURCE_URL` set (for example `https://prod-internal.goxploronline.net`), it reads the pings from that server's `GET /api/route-firestore-details` instead, one call per trip date. Stops, polyline and trip ids still come from this server's database, so that database must be the one the source server uses; otherwise the trip ids do not match and the endpoints return **409** saying so.

## 7. Error reference

Errors are returned as JSON: `{"detail": "..."}`.

| Status | Endpoint | Meaning |
|---|---|---|
| 400 | all | `/fix-stops`: `api_key` empty or too long, or `count` is beyond the number of routes in the file. `/route-order`: missing or invalid `route_id`, `stops` or `api_key`, or empty `stops`. `/download`: invalid `job_id`. |
| 401 | all | Invalid or expired token. |
| 404 | `/download`, `/route-order`, `/potential-stops*` | `/download`: file not found or expired. `/route-order`, `/potential-stops`: route not found, or no completed trips for the route. `/potential-stops/trails`, `trip_ids`: a trip is not a completed trip of the route. |
| 409 | `/potential-stops`, `/potential-stops/trails` | `POTENTIAL_STOPS_SOURCE_URL` points at a server whose database does not have this server's trip ids. |
| 422 | all | `/fix-stops`, `/download`: missing or malformed required field or header (for example no file, non-integer `count`, no `token` header). `/route-order`: not enough GPS trip data to validate the route, or missing `token` header. `/potential-stops`: route has fewer than 2 official stops, no plotted polyline, or no trip with enough GPS points. |
| 500 | `/fix-stops`, `/potential-stops` | `GOOGLE_PLACES_API_KEY` is not configured on the server (`/potential-stops` only needs it when `with_names=true`). |
| 502 | `/fix-stops`, `/route-order`, `/potential-stops` | Upstream or processing failure (for example Gemini rejected the key, or returned non-JSON). The message includes only the error type; details are in the server log with secrets redacted. |
| 503 | all processing endpoints | Optional dependencies not installed, trip export module not present on this deployment, or Firestore unavailable. |

## 8. Configuration and deployment

| Setting | Required | Description |
|---|---|---|
| `GOOGLE_PLACES_API_KEY` | For `/fix-stops`, and `/potential-stops` with names | Google Places API key (Places API New: text search and nearby search). |
| `POTENTIAL_STOPS_SOURCE_URL` | No | For `/potential-stops` only. When set (for example `https://prod-internal.goxploronline.net`), official stops, the plotted polyline and the trip GPS export are fetched from that server's `/api/route-stops`, `/api/route-firestore-details` and `/api/route-firestore-details/export`, with the caller's token forwarded. A local server then needs no `FIREBASE_CREDENTIALS_PATH`. When unset, they are read in-process from the database and Firestore. |
| `ROUTE_CORRECTION_GEMINI_MODEL` | No | Gemini model name. Default: `gemini-3.6-flash`. |

### Dependencies

Added to `requirements.txt`: `langgraph`, `langchain-core`, `langchain-google-genai`, `pyproj`, `hdbscan` (plus the existing `scikit-learn`, `pandas`, `openpyxl`). `/potential-stops` also needs `polyline`. They are imported lazily, so the server still starts if they are missing; the affected endpoint then returns 503.

### Branch note

`/route-order` calls `export_route_firestore_details()` from `app/api/internal_dashboard/trip_firestore.py`, which also needs `app/common/firebase_client.py`. At the time of writing these exist on the `production_internal` branches. On a branch without them, `/route-order` and `/potential-stops` return 503 and the other endpoints keep working.

## 9. Security notes

- Send the Gemini key only over HTTPS. It travels in the request body.
- The key is held in memory for the duration of the request only. It is not stored, logged or returned, and is redacted from error text.
- The Google Places key never leaves the server.
- All endpoints require the internal JWT, because they consume Gemini and Places quota.
- Downloaded files are addressed by an unguessable random `job_id`, validated before use, and removed after 24 hours.

---

*Route Correction APIs · Xplor internal server*
