"""
Fix wrong bus-stop coordinates in an Excel sheet, using a local Ollama model.

Local version of the dashboard's fix-stops: simple checks catch the obvious errors, the model
flags other suspicious stops, and Google Places looks up where they really are. No Gemini involved.

Setup:
    pip install pandas openpyxl requests
    ollama pull qwen3.5:9b
    $env:GOOGLE_PLACES_API_KEY = "..."        (PowerShell; or use --env-file)

Usage:
    python local_fix_stops.py routes.xlsx                  all routes
    python local_fix_stops.py routes.xlsx --routes 199     only some routes
    python local_fix_stops.py routes.xlsx --detect-only    flag only, no Places calls
    python local_fix_stops.py routes.xlsx --resume         continue a stopped run
    python local_fix_stops.py routes.xlsx --think          slower, may be more accurate

Input columns:
    route_id, route_name, stop_sequence, location_id, location_name, latitude, longitude

Output (<input>_corrected.xlsx; the input file is never changed):
    Corrected  same rows and columns as the input, with corrected coordinates
    Changes    every flagged stop: old/new position, reason, and whether it was applied
    Summary    one line per route; routes that failed say why
"""
import argparse
import json
import math
import os
import statistics
import sys
import time
from pathlib import Path

import pandas as pd
import requests

COLUMNS = ["route_id", "route_name", "stop_sequence", "location_id", "location_name", "latitude", "longitude"]
PLACES_URL = "https://places.googleapis.com/v1/places:searchText"
MIN_CONFIDENCE = 0.6
SAME_PLACE_KM = 0.1      # Places result this close to the current position: nothing to fix
SEARCH_RADIUS_M = 10000
MAX_OUTPUT_TOKENS = 2048
MAX_THINKING_TOKENS = 8192
SPIKE_FACTOR = 4         # times the route's typical stop distance
SAVE_EVERY = 10          # routes

SCHEMA = {
    "type": "object",
    "properties": {
        "anomalies": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "stop_index": {"type": "integer"},
                    "confidence": {"type": "number"},
                    "reason": {"type": "string"},
                },
                "required": ["stop_index", "confidence", "reason"],
            },
        }
    },
    "required": ["anomalies"],
}

SYSTEM_PROMPT = """You detect bus stops whose GPS coordinates are likely wrong.

You get one bus route as an ordered table. All distances are already calculated, in km:
- from_prev: distance from the previous stop
- to_next: distance to the next stop
- prev_to_next: distance between the previous and next stop, skipping this one
- detour: from_prev + to_next - prev_to_next, the extra distance caused by this stop
- turn: change of direction at this stop in degrees (0 = straight on, 180 = full reversal)
"-" means not available.

Rules:
1. The strongest sign of a wrong coordinate is a V-shape: from_prev and to_next are both large
   compared with the rest of the route, while prev_to_next is small. The detour is then large.
2. When one stop is wrong, its neighbours also show a large distance on one side. Flag only the
   stop that best explains the pattern, not its neighbours.
3. Judge each stop relative to its own route. There is no fixed distance limit. Long distances
   between stops are normal on some routes.
4. A large turn alone is not enough. Buses do enter towns and come back out.
5. The first and last stop have only one neighbour. Flag them only if that distance is extreme
   for this route.
6. If the evidence is weak, do not flag the stop. Most routes have no wrong stops.

confidence: 0.9+ very strong, 0.75+ strong, 0.6+ moderate. Leave out anything below 0.6.
reason: one short phrase.

Reply with JSON only, in this form:
{"anomalies": [{"stop_index": 4, "confidence": 0.95, "reason": "large detour"}]}
If nothing is wrong: {"anomalies": []}"""


class SetupError(Exception):
    """A problem that affects every route, so the run should stop."""


# ---------------------------------------------------------------- geometry
def km(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371.0088 * 2 * math.asin(math.sqrt(min(1.0, h)))


def bearing(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    y = math.sin(lon2 - lon1) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(lon2 - lon1)
    return math.degrees(math.atan2(y, x)) % 360


def has_position(stop):
    lat, lon = stop["lat"], stop["lon"]
    if math.isnan(lat) or math.isnan(lon) or (lat == 0 and lon == 0):
        return False
    return -90 <= lat <= 90 and -180 <= lon <= 180


def extra_km(stop, prev, nxt):
    """How far out of the way a stop is, given its (trusted) neighbours."""
    if prev and nxt:
        return km(prev, stop) + km(stop, nxt) - km(prev, nxt)
    return km(prev or nxt, stop)


# ---------------------------------------------------------------- detection
def flag_by_rule(stops):
    """Cases that need no model: missing coordinates, and different stops on the same point."""
    flags = {}
    seen = {}
    for i, s in enumerate(stops):
        if not has_position(s):
            flags[i] = {"confidence": 1.0, "reason": "missing or invalid coordinates", "source": "rule"}
        else:
            seen.setdefault((round(s["lat"], 6), round(s["lon"], 6)), []).append(i)
    for group in seen.values():
        if len({(str(stops[i]["location_id"]), stops[i]["name"]) for i in group}) > 1:
            for i in group:
                flags[i] = {"confidence": 0.9, "reason": "same coordinates as another stop", "source": "rule"}
    return flags


def flag_spikes(stops):
    """Unmistakable V-shapes: far from both neighbours, while the neighbours are close together.
    Small models sometimes blame the stop next to the wrong one, so do not leave these to them."""
    valid = [(i, s) for i, s in enumerate(stops) if has_position(s)]
    if len(valid) < 5:
        return {}
    typical = statistics.median(km(a, b) for (_, a), (_, b) in zip(valid, valid[1:]))
    flags = {}
    for (_, prev), (i, s), (_, nxt) in zip(valid, valid[1:], valid[2:]):
        nearest = min(km(prev, s), km(s, nxt))
        if nearest > SPIKE_FACTOR * typical and km(prev, nxt) < nearest / 2:
            flags[i] = {"confidence": 0.95, "reason": f"at least {nearest:.1f} km from both neighbours",
                        "source": "distance"}
    return flags


def route_table(stops):
    """Table for the model. Stops without a position are skipped; indexes stay the original ones."""
    valid = [(i, s) for i, s in enumerate(stops) if has_position(s)]
    lines = ["stop_index | name | lat | lon | from_prev | to_next | prev_to_next | detour | turn"]
    legs = []
    for n, (i, s) in enumerate(valid):
        prev = valid[n - 1][1] if n > 0 else None
        nxt = valid[n + 1][1] if n + 1 < len(valid) else None
        from_prev = f"{km(prev, s):.2f}" if prev else "-"
        to_next = f"{km(s, nxt):.2f}" if nxt else "-"
        skip = detour = turn = "-"
        if nxt:
            legs.append(km(s, nxt))
        if prev and nxt:
            skip = f"{km(prev, nxt):.2f}"
            detour = f"{extra_km(s, prev, nxt):.2f}"
            change = abs(bearing(prev, s) - bearing(s, nxt))
            turn = f"{min(change, 360 - change):.0f}"
        lines.append(f"{i} | {s['name']} | {s['lat']:.5f} | {s['lon']:.5f} | "
                     f"{from_prev} | {to_next} | {skip} | {detour} | {turn}")
    if legs:
        lines.append(f"\nTypical (median) distance between stops: {statistics.median(legs):.2f} km. "
                     f"Largest: {max(legs):.2f} km.")
    return "\n".join(lines)


def parse_reply(text, stops):
    """Validate the reply. Raises ValueError if it is unusable, so the caller can retry."""
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < start:
        raise ValueError("reply has no JSON object")
    data = json.loads(text[start:end + 1])
    if not isinstance(data.get("anomalies"), list):
        raise ValueError("reply has no 'anomalies' list")
    flags = {}
    for item in data["anomalies"]:
        try:
            i, confidence = int(item["stop_index"]), float(item["confidence"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"bad anomaly entry: {item}") from exc
        if not 0 <= i < len(stops):
            raise ValueError(f"stop_index {i} does not exist in this route")
        if confidence >= MIN_CONFIDENCE:
            flags[i] = {"confidence": confidence, "reason": str(item.get("reason", "")), "source": "model"}
    return flags


def ask_model(stops, args):
    prompt = "Find the stops with wrong coordinates in this route.\n\n" + route_table(stops)
    max_output = MAX_OUTPUT_TOKENS + (MAX_THINKING_TOKENS if args.think else 0)
    # Ollama silently cuts prompts that do not fit. Digits cost about one token each, so
    # 2 characters per token is a deliberately cautious estimate.
    needed = (len(SYSTEM_PROMPT) + len(prompt)) // 2 + max_output
    if needed > args.num_ctx:
        raise ValueError(f"route too long for the context size; rerun it with --num-ctx {needed}")

    error = None
    for attempt in range(args.retries + 1):
        body = {
            "model": args.model,
            "messages": [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": prompt}],
            "stream": False,
            "think": args.think,
            "format": SCHEMA,
            "keep_alive": "30m",
            # At temperature 0 a retry would only repeat the same bad answer.
            "options": {"temperature": 0 if attempt == 0 else 0.3, "seed": attempt,
                        "num_ctx": args.num_ctx, "num_predict": max_output},
        }
        try:
            response = requests.post(f"{args.ollama_url}/api/chat", json=body, timeout=args.timeout)
        except requests.ConnectionError as exc:
            raise SetupError(f"lost connection to Ollama at {args.ollama_url}") from exc
        except requests.Timeout:
            error = f"no answer within {args.timeout} s"
            continue
        if response.status_code != 200:
            error = f"Ollama error {response.status_code}: {response.text[:200]}"
            continue
        reply = response.json()
        if reply.get("done_reason") == "length":
            error = "reply was cut off"
            continue
        try:
            return parse_reply(reply["message"]["content"], stops)
        except ValueError as exc:
            error = str(exc)
    raise ValueError(f"model gave no usable answer after {args.retries + 1} tries: {error}")


# ---------------------------------------------------------------- correction
def search_place(query, near, key):
    """Best Google Places match as {name, lat, lon}, or None."""
    response = requests.post(
        PLACES_URL,
        json={
            "textQuery": query,
            "maxResultCount": 1,
            "locationBias": {"circle": {"center": {"latitude": near["lat"], "longitude": near["lon"]},
                                        "radius": SEARCH_RADIUS_M}},
        },
        headers={"X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.displayName,places.location"},
        timeout=30,
    )
    if response.status_code in (401, 403):
        raise SetupError(f"Google Places rejected the key ({response.status_code}): {response.text[:200]}")
    if response.status_code != 200:
        raise requests.RequestException(f"Places error {response.status_code}")
    places = response.json().get("places", [])
    if not places:
        return None
    p = places[0]
    return {"name": p["displayName"]["text"], "lat": p["location"]["latitude"], "lon": p["location"]["longitude"]}


def find_fix(i, stops, flags, key):
    """Returns (place or None, status). A place is returned only if it should be applied."""
    stop = stops[i]
    # Only stops that are not flagged themselves can be trusted as a reference.
    prev = next((stops[j] for j in range(i - 1, -1, -1) if j not in flags), None)
    nxt = next((stops[j] for j in range(i + 1, len(stops)) if j not in flags), None)
    if not prev and not nxt:
        return None, "not applied: no reliable neighbouring stop"

    near = " and ".join(s["name"] for s in (prev, nxt) if s)
    try:
        place = search_place(f"{stop['name']} near {near}", prev or nxt, key)
    except requests.RequestException as exc:
        return None, f"not applied: Places request failed ({type(exc).__name__})"
    if not place:
        return None, "not applied: Places found nothing"

    if has_position(stop) and km(stop, place) < SAME_PLACE_KM:
        return None, f"not needed: Places confirms the position ({place['name']})"

    new = extra_km(place, prev, nxt)
    if flags[i]["source"] != "rule":
        limit = extra_km(stop, prev, nxt)      # must fit the route better than before
    else:
        # Missing/duplicate position: there is no useful "before", so compare with the route itself.
        good = [s for j, s in enumerate(stops) if j not in flags]
        legs = [km(a, b) for a, b in zip(good, good[1:])]
        limit = 2 * statistics.median(legs) if legs else SEARCH_RADIUS_M / 1000
    if new >= limit:
        return None, (f"not applied: Places result '{place['name']}' "
                      f"({place['lat']:.6f}, {place['lon']:.6f}) does not fit the route")
    return place, "applied"


def process_route(df, route_id, args, key):
    """Corrects df in place. Returns the rows for the Changes sheet."""
    rows = df[df["route_id"] == route_id].sort_values("stop_sequence", kind="stable")
    stops = [{"row": r.Index, "location_id": r.location_id, "name": str(r.location_name).strip(),
              "lat": float(r.latitude), "lon": float(r.longitude), "seq": r.stop_sequence}
             for r in rows.itertuples()]

    flags = flag_by_rule(stops)
    if sum(has_position(s) for s in stops) >= 3:      # fewer stops show no pattern
        flags = {**ask_model(stops, args), **flag_spikes(stops), **flags}

    changes = []
    for i in sorted(flags):
        stop = stops[i]
        place, status = (None, "detected only") if args.detect_only else find_fix(i, stops, flags, key)
        changes.append({
            "route_id": route_id, "route_name": rows.iloc[0]["route_name"], "stop_sequence": stop["seq"],
            "location_id": stop["location_id"], "location_name": stop["name"],
            "status": status, "confidence": flags[i]["confidence"], "reason": flags[i]["reason"],
            "flagged_by": flags[i]["source"], "old_latitude": stop["lat"], "old_longitude": stop["lon"],
            "new_latitude": place["lat"] if place else None, "new_longitude": place["lon"] if place else None,
            "moved_km": round(km(stop, place), 3) if place and has_position(stop) else None,
            "places_name": place["name"] if place else None,
        })
        if place:
            # A location_id is one physical stop, so correct it in every route (as fix-stops does).
            mask = df.index == stop["row"]
            if pd.notna(stop["location_id"]):
                mask = mask | (df["location_id"] == stop["location_id"])
            df.loc[mask, ["latitude", "longitude"]] = [place["lat"], place["lon"]]
    return changes


# ---------------------------------------------------------------- files and setup
def load_input(path, sheet):
    df = pd.read_excel(path, sheet_name=sheet)
    df.columns = [str(c).strip() for c in df.columns]
    missing = [c for c in COLUMNS if c not in df.columns]
    if missing:
        raise SetupError(f"missing columns: {', '.join(missing)}. Found: {', '.join(df.columns)}")
    df = df[df["route_id"].notna()].reset_index(drop=True)
    for c in ("latitude", "longitude"):
        df[c] = pd.to_numeric(df[c], errors="coerce").astype(float)
    df["stop_sequence"] = pd.to_numeric(df["stop_sequence"], errors="coerce")
    if df["stop_sequence"].isna().any():
        raise SetupError("some rows have no valid stop_sequence")
    return df


def save(path, df, changes, summary):
    def write(target):
        with pd.ExcelWriter(target, engine="openpyxl") as writer:
            df.to_excel(writer, sheet_name="Corrected", index=False)
            pd.DataFrame(changes).to_excel(writer, sheet_name="Changes", index=False)
            pd.DataFrame(list(summary.values())).to_excel(writer, sheet_name="Summary", index=False)

    # Write next to the target and swap, so a crash cannot leave a half-written file.
    temp = path.with_name(path.stem + ".tmp.xlsx")
    write(temp)
    try:
        os.replace(temp, path)
        return path
    except PermissionError:
        print(f"  ! {path.name} is open in another program; results are in {temp.name} for now")
        return temp


def places_key(env_file):
    key = os.getenv("GOOGLE_PLACES_API_KEY", "").strip()
    if not key and env_file:
        for line in Path(env_file).read_text(encoding="utf-8").splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "GOOGLE_PLACES_API_KEY":
                key = value.strip().strip("\"'")
    if not key:
        raise SetupError("GOOGLE_PLACES_API_KEY is not set. Set it, pass --env-file, or use --detect-only")
    return key


def check_ollama(args):
    try:
        response = requests.get(f"{args.ollama_url}/api/tags", timeout=10)
        response.raise_for_status()
    except requests.RequestException as exc:
        raise SetupError(f"cannot reach Ollama at {args.ollama_url}. Is it running?") from exc
    names = [m["name"] for m in response.json().get("models", [])]
    if args.model not in names and f"{args.model}:latest" not in names:
        raise SetupError(f"model {args.model} is not installed. Run: ollama pull {args.model}")


def run(args):
    source = Path(args.input)
    if not source.is_file():
        raise SetupError(f"file not found: {source}")
    output = Path(args.output) if args.output else source.with_name(source.stem + "_corrected.xlsx")
    if output.resolve() == source.resolve():
        raise SetupError("the output must be a different file from the input")
    if output.exists() and not args.resume:
        raise SetupError(f"{output} already exists. Use --resume to continue it, or --output for a new file")

    df = load_input(source, args.sheet)
    changes, summary = [], {}
    if args.resume and output.exists():
        previous = pd.read_excel(output, sheet_name=None)
        done = load_input(output, "Corrected")
        if len(done) != len(df) or not (done["route_id"] == df["route_id"]).all():
            raise SetupError(f"{output} does not belong to this input file")
        df = done
        summary = {r["route_id"]: r for r in previous["Summary"].to_dict("records")}
        changes = previous["Changes"].to_dict("records")

    route_ids = list(df["route_id"].unique())
    if args.routes:
        wanted = {r.strip() for r in args.routes.split(",")}
        unknown = wanted - {str(r) for r in route_ids}
        if unknown:
            raise SetupError(f"route_id not in the file: {', '.join(sorted(unknown))}")
        route_ids = [r for r in route_ids if str(r) in wanted]
    todo = [r for r in route_ids if summary.get(r, {}).get("status") != "ok"]

    key = None if args.detect_only else places_key(args.env_file)
    check_ollama(args)
    print(f"{len(todo)} routes to process with {args.model}"
          + (f" ({len(route_ids) - len(todo)} already done)" if len(todo) < len(route_ids) else ""))

    saved = output
    try:
        for n, route_id in enumerate(todo, 1):
            started = time.time()
            found, status = [], "ok"
            try:
                found = process_route(df, route_id, args, key)
            except ValueError as exc:      # this route only; carry on with the others
                status = f"failed: {exc}"
            changes += found
            applied = sum(c["status"] == "applied" for c in found)
            seconds = round(time.time() - started, 1)
            route = df[df["route_id"] == route_id]
            summary[route_id] = {"route_id": route_id, "route_name": route.iloc[0]["route_name"],
                                 "stops": len(route), "flagged": len(found), "applied": applied,
                                 "seconds": seconds, "status": status}
            print(f"[{n}/{len(todo)}] {route_id} {route.iloc[0]['route_name']}: "
                  + (f"{len(found)} flagged, {applied} corrected" if status == "ok" else status)
                  + f" ({seconds} s)", flush=True)
            if n % SAVE_EVERY == 0:
                saved = save(output, df, changes, summary)
    except KeyboardInterrupt:
        print("\nStopped. Continue later with --resume.")
    finally:
        if summary:
            saved = save(output, df, changes, summary)
            failed = sum(s["status"] != "ok" for s in summary.values())
            print(f"Saved {saved}" + (f" ({failed} routes failed, see Summary; --resume retries them)" if failed else ""))


def main():
    p = argparse.ArgumentParser(description="Fix bus-stop coordinates in an Excel sheet with a local Ollama model.")
    p.add_argument("input", help="Excel file with the routes")
    p.add_argument("--output", help="default: <input>_corrected.xlsx")
    p.add_argument("--sheet", default=0, help="sheet name (default: the first sheet)")
    p.add_argument("--routes", help="only these route ids, comma separated")
    p.add_argument("--detect-only", action="store_true", help="flag stops without calling Google Places")
    p.add_argument("--resume", action="store_true", help="continue an earlier run and retry failed routes")
    p.add_argument("--env-file", help="read GOOGLE_PLACES_API_KEY from this .env file")
    p.add_argument("--model", default="qwen3.5:9b")
    p.add_argument("--think", action="store_true", help="let the model reason first (slower)")
    p.add_argument("--num-ctx", type=int, default=16384)
    p.add_argument("--retries", type=int, default=2)
    p.add_argument("--timeout", type=int, default=600, help="seconds per model call")
    p.add_argument("--ollama-url", default="http://localhost:11434")
    args = p.parse_args()
    args.ollama_url = args.ollama_url.rstrip("/")
    try:
        run(args)
    except SetupError as exc:
        sys.exit(f"Error: {exc}")


if __name__ == "__main__":
    main()
