# Bus schedule refresh

The public schedule collector reads MakeMyTrip, Cleartrip and AbhiBus for the
16 directional routes in `refresh-buses.mjs`. It does not collect user searches.
Paytm uses a separate date-specific lookup. Use a host authorized to access the
providers. Production and GitHub's default runner have both failed to retrieve
these pages. A provider which does not publish a particular date cannot be
included for that date.

## Built-in monitor

The server runs a non-overlapping cycle every 30 seconds while awake. The
GitHub schedule also requests an authenticated cycle every half hour. Set
`BUS_MONITOR_ENABLED=false` to disable the in-process worker. The public
`/api/buses/monitor` endpoint reports provider attempts, successful checks,
backoff and checkpoint times. Counts describe observations since startup,
not a guarantee about newly launched services.

The worker prioritizes the last 256 recognized routes searched in the past
24 hours, 16 popular directions, and a rotating sample of indexed routes.
Every fifth turn samples the index. The date rotation includes today through
90 days ahead. This is sampled coverage, not a full scan each day. Paytm
place suggestions and rotating prefix searches extend both pickers. Only
confirmed future departures are served. Calendar hints expire after an hour.
Open searches recheck every two minutes while visible.

## Additional provider refresh

On an authorized collector with Node 24, run `npm ci --omit=dev --ignore-scripts`
and schedule `node tools/refresh-buses.mjs` every 30 minutes. Supply
`HAGGLE_SERVER_URL` and `CATALOG_INGEST_TOKEN` via the host's secret manager.
The target must be the trusted Haggle HTTPS origin. Do not give the catalog
token to an untrusted runner.

Alternatively, set the GitHub repository variable `BUS_SCHEDULE_RUNNER` to
a trusted, isolated runner label with provider access. The external schedule collector
uses the existing repository secrets and skips automatic imports until this is set.
Test by dispatching the workflow with no batch and check individual site counts.

## Manual refresh without distributing server secrets

Run the following from the project root on an authorized host with GitHub Actions
write access. The temporary files contain normalized public timetable records.

```sh
batch_dir=$(mktemp -d)
node tools/refresh-buses.mjs "$batch_dir/schedule" &&
  for file in "$batch_dir"/schedule-*.json; do
    gh workflow run bus-schedules.yml --ref main --json < "$file"
  done
```

A successful run can still lack individual providers. Check each provider in
the API for the exact requested date. The server filters past departures, hides
cached seat counts and expires imported schedules two hours after collection.
Checkpoints in DATA_DIR restore recent schedules, routes and place discoveries.
Upstash REST, when configured, also stores a compressed checkpoint with a 24-hour
TTL for ephemeral deployments. Restarts without persistent storage begin a fresh scan.
