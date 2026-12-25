# TC-10: Run-scoped orchestrator tracker state API

## Setup

1. `echo "[]" > e2e/fixtures/issues.json`
2. `mkdir -p evidence`
3. `docker compose -f docker-compose.e2e.yml -f docker-compose.e2e.events.yml up -d --build`
4. Wait until `/healthz` succeeds.

## Steps

1. Copy `e2e/fixtures/happy-path.json` to `e2e/fixtures/issues.json`.
2. Call `POST /api/v1/refresh` and look up the active run's `runId`.
3. Send `{"type":"state-read"}` to `POST /api/v1/tracker-state` without a run ID and verify a `400` with the complete `TrackerStateResult` shape.
4. Use only the current run ID while omitting the `SYMPHONY_ORCHESTRATOR_TOKEN` injected into the worker, and verify `401`, `tracker_state_authentication_failed`.
5. Read the token from the worker process environment and pass it via `X-Symphony-Orchestrator-Token`, but put a non-existent run in `X-Symphony-Run-Id`, and verify `403`, `run_not_found`.
6. Request with the current run ID and token, and verify `403`, `tracker_state_requests_unsupported`, indicating the file tracker does not support provider transitions.
7. In `events.ndjson`, verify the `tracker.state` durable rejection event for the authenticated current-run request.
8. In the GitHub adapter unit integration TC, send five transitions concurrently and verify each request queries only the canonical item ID and that the maximum provider call concurrency is 1.

## Expected

- The HTTP API passes process-secret authentication and authorizes only the current run matching `SYMPHONY_RUN_ID`.
- The run IDs exposed by the state API alone cannot invoke tracker reads/mutations.
- Unsupported or stale requests are not mistaken for success and leave diagnosable results/events.
- On the worker failure path, no confirmed response is returned that would allow lifecycle comments/workpads.
- The GitHub adapter concurrency TC performs only exact-item read → mutation → exact-item readback, with no board-wide item query.

## Cleanup

1. `echo "[]" > e2e/fixtures/issues.json`
2. `docker compose -f docker-compose.e2e.yml down`
3. `rm -rf evidence`

## CLI 3.x retired payload regression

1. Start an isolated Compose project with `STUB_SCENARIO=slow` and the default two worker slots. Supply five Ready copies of the happy-path fixture with distinct IDs, item IDs, numbers, identifiers and URLs.
2. For each of the first two current workers, use its run-scoped headers as above to POST `{"type":"transition-request","expected_state":"Ready","target_state":"In progress","reason":"test","comment_body":null}`. Assert HTTP 400, `error: tracker_state_comment_body_retired`, and a reason explaining how to remove the field and publish separately.
3. Refresh. Assert exactly one warning naming the repository and error in both `project status` and `GET /api/v1/state`.
4. After both slow workers exit and another poll completes, assert that only two issues have run and no retry or third dispatch started. As a negative control, insert a third issue into the observed issue list and verify the count assertion fails.
