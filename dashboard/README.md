# Samsung Health activity dashboard

A small, private dashboard for the extracted Samsung Health CSV/JSON export in this project. It reads the extracted folder only; it does **not** read or extract the `.tar` archive.

## Run it

From the project root, use the project's `.venv` (create it first with `python3 -m venv .venv` if needed):

```bash
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python dashboard/build_data.py
.venv/bin/python dashboard/server.py
```

Skip the build command if `dashboard/data.json` is already up to date. Open <http://127.0.0.1:8765>. Stop the server with `Ctrl+C`.

The builder uses the newest timestamped exercise export in the `samsunghealth*` folders next to `dashboard/`. Or select a specific extracted folder by passing its path:

```bash
.venv/bin/python dashboard/build_data.py /path/to/extracted/samsunghealth_export
```

`dashboard/data.json` is generated locally from your step totals, bike activities, route coordinates, and recorded speed samples. It includes precise location history, so do not publish or share that file. The local server listens only on `127.0.0.1`. Routes are drawn locally by default. Select a ride with GPS and click **Show OpenStreetMap** to see it over an interactive street map with start and finish markers. Leaflet 1.9.4 is served locally from `dashboard/vendor/leaflet/` (BSD-2-Clause). Only the street tiles require an internet connection. When enabled, tile requests disclose the visible map area to OpenStreetMap but don't upload the GPS track. If tiles can't load, the route remains visible.

Daily steps use the latest all-sources count (`source_type = -2`) for each day in Samsung Health's `step_daily_trend` export. When it's unavailable, the dashboard uses the latest activity day summary, or, failing that, the largest of the latest per-device pedometer counts. It never adds overlapping device counts. High counts still present in Samsung's consolidated records are not capped.

The dashboard groups Samsung Health exercise type `11007` as bicycle activity. Ride times and dates use Munich time (`Europe/Berlin`, including daylight saving). A ride counts toward the local calendar day it started; step-summary dates are already calendar-day labels and are not shifted. All logged rides count, but only positive recorded distances contribute to kilometer totals. Rides without a usable distance are labeled rather than shown as zero-kilometer rides. The **Bike history by year** menu lists exported ride counts and recorded kilometers and jumps to the first ride of the chosen year. Select a day in the chart or use the date picker to inspect its rides.

The GitHub-style yearly activity calendar shows each day's combined score: `(steps / 60,000 × 100) + (bike km / 40 × 100)`. The denominators are weekly goals; the score is not capped. Pick a year and select a square to jump to that day's details.
