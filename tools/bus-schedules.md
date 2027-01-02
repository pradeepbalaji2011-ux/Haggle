# Bus schedule refresh

The public schedule collector reads MakeMyTrip, Cleartrip and AbhiBus for the
16 directional routes in `refresh-buses.mjs`. It does not collect user searches.
Paytm uses a separate date-specific lookup. Use a host authorized to access the
providers. Production and GitHub's default runner have both failed to retrieve
these pages. A provider which does not publish a particular date cannot be
included for that date.

## Automatic refresh

On an authorized collector with Node 24, run `npm ci --omit=dev --ignore-scripts`
and schedule `node tools/refresh-buses.mjs` every 30 minutes. Supply
`HAGGLE_SERVER_URL` and `CATALOG_INGEST_TOKEN` via the host's secret manager.
The target must be the trusted Haggle HTTPS origin. Do not give the catalog
token to an untrusted runner.

Alternatively, set the GitHub repository variable `BUS_SCHEDULE_RUNNER` to
a trusted, isolated runner label with provider access. The scheduled workflow
uses the existing repository secrets and skips automatic runs until this is set.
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
The cache is in memory and must be refreshed after a restart or deployment.
