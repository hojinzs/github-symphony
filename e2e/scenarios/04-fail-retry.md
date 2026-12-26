# TC-04: Failure & Retry — Worker Fails, Orchestrator Retries

## Setup

```bash
# Start with fail scenario
docker compose -f docker-compose.e2e.yml up -d --build
```

Modify `docker-compose.e2e.yml` environment:

```yaml
environment:
  STUB_SCENARIO: fail
```

Then:

```bash
docker compose -f docker-compose.e2e.yml up -d --build
curl --retry 10 --retry-delay 2 http://localhost:4680/healthz
```

## Steps

1. **Inject issue fixture**

   ```bash
   cp e2e/fixtures/happy-path.json e2e/fixtures/issues.json
   ```

2. **Trigger reconciliation**

   ```bash
   curl -X POST http://localhost:4680/api/v1/refresh
   ```

3. **Verify worker starts and fails**

   ```bash
   # After ~5s (2s starting + 3s running), worker should fail
   # Poll status
   curl -s http://localhost:4680/api/v1/status | jq '.activeRuns[0].status'
   # Expected: transitions from "starting" → "running" → "failed"
   ```

4. **Verify retry scheduling**

   ```bash
   curl -s http://localhost:4680/api/v1/status | jq '.retryQueue'
   # Expected: non-empty retry queue with the failed issue
   ```

5. **Check event log**
   ```bash
   docker compose -f docker-compose.e2e.yml exec symphony-e2e sh -c 'cat /e2e/work/test-repo/.runtime/orchestrator/projects/*/runs/*/events.ndjson'
   # Expected: dispatch event, failure event, retry-scheduled event
   ```

## Expected

- Worker starts and reports failure after ~5s
- Run record transitions to `failed`
- Orchestrator schedules a retry (appears in retryQueue)
- Token usage artifact is saved even on failure

## Cleanup

```bash
docker compose -f docker-compose.e2e.yml down
echo "[]" > e2e/fixtures/issues.json
```

## Exhausted budget recovery through Backlog (#1128)

Use an isolated Compose project and the file tracker. Run each poll with
`project start --once` using the same project and runtime directory so each
step starts a fresh process.

1. Set `agent.max_failure_retries` to 3 and start with an empty issue list.
   Seed the project's runtime `issues.json` with a released record for
   `issue-happy-1` (`test-owner/test-repo#1`), count 3, suppressed state
   `Ready`, and null current run and retry entry.
2. Load `happy-path.json` into the tracker and poll. Check that `project status`
   lists the issue, Ready, and the hint to change tracker state. No worker starts.
3. Change the fixture state to Backlog and poll once. Check that the released
   record has `failureRetryCount: 0` and `failureRetrySuppressedState: null`.
4. Restore Ready and poll once. Expect a running issue with the same cleared
   budget. Confirm the checks reject a missing hint and copies of both records
   with the exhausted budget restored. Remove the isolated project.

## TC-04 quota wait

Use the isolated Compose project and cleanup procedure in `AGENT_TEST.md`.
Run the built orchestrator with a simulated GitHub HTTP 200 GraphQL quota error and two failures
already charged against a three-failure limit.

```bash
source e2e/lib/compose-project.sh
configure_e2e_compose_project "$PWD"
assert_docker_runtime_is_available
assert_e2e_project_is_available docker-compose.e2e.yml
docker compose -f docker-compose.e2e.yml build symphony-e2e
docker run -i --rm --network none -w /app/e2e --entrypoint node \
  "$SYMPHONY_E2E_IMAGE" --input-type=module < e2e/tracker-rate-limit.mjs
```

Expect `Reached quota reservation check` and exit code zero. The persisted
count stays at two, and status shows attempt three waiting until reset.

## TC-04 partial GitHub state refresh

Use the Docker build and isolated run command above with
`e2e/partial-refresh.mjs` as stdin. The fixture supplies empty candidates
and three exhausted issues through the GitHub HTTP boundary. It runs a
single poll for each case, first a deleted node and then a card with no
Status. Expect both `Reached partial refresh checks` messages and exit zero.
The Done workspace is removed, Backlog resets to zero, and the skipped issue
appears in the warning with an active workspace and three failures.
