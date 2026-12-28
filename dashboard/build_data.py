#!/usr/bin/env python3
"""Build a compact, local dashboard dataset from an extracted Samsung Health export."""
import csv
import glob
import json
import math
import os
import sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

MUNICH = ZoneInfo("Europe/Berlin")
EXERCISE_TABLE = "com.samsung.shealth.exercise.[0-9]*.csv"

ROOT = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(ROOT)


def find_export():
    if len(sys.argv) > 1:
        path = os.path.abspath(sys.argv[1])
        if not os.path.isdir(path) or not glob.glob(os.path.join(path, EXERCISE_TABLE)):
            raise SystemExit("No Samsung Health exercise CSV found in extracted folder: " + path)
        return path
    candidates = glob.glob(os.path.join(PROJECT, "samsunghealth*", EXERCISE_TABLE))
    if candidates:
        return os.path.dirname(max(candidates, key=os.path.basename))
    raise SystemExit("Could not find extracted samsunghealth* folder. Pass its path: python3 dashboard/build_data.py /path/to/export")


def read_export_csv(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = csv.reader(f)
        next(rows, None)  # export table metadata
        headers = next(rows, [])
        return [dict(zip(headers, row)) for row in rows]


def num(value, default=0.0):
    try:
        n = float(value)
        return n if math.isfinite(n) else default
    except (TypeError, ValueError):
        return default


def munich_timestamp(value):
    if not value:
        return ""
    # Samsung's unqualified exercise timestamps are UTC, as confirmed by
    # the matching epoch timestamps in the exercise's GPS/live sidecars.
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone(MUNICH).isoformat(timespec="milliseconds")


def latest_step_counts(rows, count_field, *, per_device=False):
    latest = {}
    for row in rows:
        # Step summaries are already labeled by calendar day, not UTC events.
        day = row.get("day_time", "")[:10]
        count = num(row.get(count_field), math.nan)
        if not day or not math.isfinite(count) or count < 0:
            continue
        key = (day, row.get("deviceuuid", "") if per_device else "")
        stamp = (row.get("update_time", ""), row.get("create_time", ""))
        if key not in latest or stamp > latest[key][0]:
            latest[key] = (stamp, int(count))

    # If only per-device records exist, use the largest device total as a
    # fallback. Adding devices would count many of the same steps twice.
    counts = {}
    for (day, _), (_, count) in latest.items():
        counts[day] = max(count, counts.get(day, 0))
    return counts


def daily_steps(trend_rows, activity_rows, pedometer_rows):
    counts = latest_step_counts(pedometer_rows, "step_count", per_device=True)
    counts.update(latest_step_counts(activity_rows, "step_count"))
    # Samsung's all-sources total (-2) already combines overlapping devices.
    combined = (row for row in trend_rows if row.get("source_type") == "-2")
    counts.update(latest_step_counts(combined, "count"))
    return counts


def lookup_json(export, filename, folder):
    if not filename:
        return None
    matches = glob.glob(os.path.join(export, "jsons", folder, "*", filename))
    if not matches:
        matches = glob.glob(os.path.join(export, "jsons", folder, "**", filename), recursive=True)
    if not matches:
        return None
    try:
        with open(matches[0], encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return None


def downsample(points, limit):
    if len(points) <= limit:
        return points
    stride = (len(points) - 1) / (limit - 1)
    return [points[round(i * stride)] for i in range(limit)]


def main():
    export = find_export()
    def table(name):
        matches = sorted(glob.glob(os.path.join(export, f"{name}.[0-9]*.csv")))
        return read_export_csv(matches[-1]) if matches else []

    exercises = table("com.samsung.shealth.exercise")
    steps = daily_steps(
        table("com.samsung.shealth.step_daily_trend"),
        table("com.samsung.shealth.activity.day_summary"),
        table("com.samsung.shealth.tracker.pedometer_day_summary"),
    )
    if not steps and not exercises:
        raise SystemExit("No Samsung Health step or exercise data found in " + export)
    days = {day: {"steps": count, "bikeKm": 0.0, "rides": []} for day, count in steps.items()}

    rides = []
    for row in exercises:
        if row.get("com.samsung.health.exercise.exercise_type") != "11007":
            continue  # Samsung Health's cycling activity
        start = munich_timestamp(row.get("com.samsung.health.exercise.start_time", ""))
        if not start:
            continue
        distance = num(row.get("com.samsung.health.exercise.distance"))
        duration = num(row.get("com.samsung.health.exercise.duration")) / 1000
        mean_speed = num(row.get("com.samsung.health.exercise.mean_speed"), math.nan) * 3.6
        ride_id = row.get("com.samsung.health.exercise.datauuid", "")
        points = []
        raw_points = lookup_json(export, row.get("com.samsung.health.exercise.location_data"), "com.samsung.shealth.exercise") or []
        if isinstance(raw_points, list):
            for p in raw_points:
                lat, lon = num(p.get("latitude"), math.nan), num(p.get("longitude"), math.nan)
                if math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180:
                    points.append([lat, lon, int(num(p.get("start_time")))])
        points = downsample(points, 650)

        speed = []
        raw_live = lookup_json(export, row.get("com.samsung.health.exercise.live_data"), "com.samsung.shealth.exercise") or []
        if isinstance(raw_live, list):
            for p in raw_live:
                if "speed" in p:
                    speed.append([int(num(p.get("start_time"))), round(num(p.get("speed")) * 3.6, 1)])
        speed = downsample(speed, 220)

        ride = {
            "id": ride_id,
            "start": start,
            "end": munich_timestamp(row.get("com.samsung.health.exercise.end_time", "")),
            "distanceKm": round(distance / 1000, 3) if distance > 0 else None,
            "durationSec": int(duration),
            "avgSpeedKmh": round(mean_speed, 1) if math.isfinite(mean_speed) else None,
            "maxSpeedKmh": round(num(row.get("com.samsung.health.exercise.max_speed")) * 3.6, 1),
            "calories": round(num(row.get("com.samsung.health.exercise.calorie"))),
            "points": points,
            "speed": speed,
        }
        rides.append(ride)

    rides.sort(key=lambda r: datetime.fromisoformat(r["start"]).astimezone(timezone.utc))
    for ride in rides:
        day = ride["start"][:10]
        item = days.setdefault(day, {"steps": 0, "bikeKm": 0.0, "rides": []})
        item["bikeKm"] += ride["distanceKm"] or 0
        item["rides"].append(ride["id"])
    for item in days.values():
        item["bikeKm"] = round(item["bikeKm"], 3)
    days = dict(sorted(days.items()))
    payload = {"days": days, "rides": rides, "source": os.path.basename(export), "timeZone": MUNICH.key}
    output = os.path.join(ROOT, "data.json")
    with open(output, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"), ensure_ascii=False)
    print(f"Built {output}: {len(days):,} days, {len(rides):,} rides, {sum(len(r['points']) for r in rides):,} route points")


if __name__ == "__main__":
    main()
