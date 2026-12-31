# AGENT_TEST.md

A guide for AI agents to run E2E black-box tests after code changes.
Two modes are supported: local execution (without Docker) and a Docker-isolated environment.

## Test Layers

| Layer                 | Tool                   | When to run                                   |
| --------------------- | ---------------------- | --------------------------------------------- |
| Unit Test             | `pnpm test` (Vitest)   | Immediately after code changes                |
| Type Check            | `pnpm typecheck`       | Immediately after code changes                |
| Lint                  | `pnpm lint`            | Immediately after code changes                |
| **E2E Test (Local)**  | pnpm cli + Stub Worker | For quickly verifying integration behavior    |
| **E2E Test (Docker)** | Docker + CLI           | For verifying in a fully isolated environment |

## Required Verification (after every code change)

```bash
pnpm lint && pnpm build && pnpm test && pnpm typecheck
```

All four must pass before the work is considered complete.

`pnpm test` is the authoritative unit-test gate locally. It runs each workspace
package's test script, so package-specific Vitest configuration, setup files,
and test discovery apply.

Pull-request CI uses `pnpm test:coverage` as its single test execution. The
command first compares normalized aggregate discovery with every package's
Vitest discovery and runs a two-file lock probe that proves the orchestrator
project remains file-serialized. It then runs those package projects once with
coverage. Vitest therefore preserves package roots, aliases, setup files,
defines, and required file serialization while merging shared-source
attribution into one `coverage/` report. The command also verifies that covered
control-plane frontend source is present in `coverage/coverage-final.json`. CI
uploads the complete directory as the `coverage-report` artifact even if a
later step fails.

C14 design artifact verification runs separately in the CI Test job:
`node --experimental-strip-types --test docs/designs/c14/interaction-contracts.test.ts`.
It checks typed walkthrough expectations against frozen Figma readback, including
clipboard failure recovery and token absence. Run it locally after editing
`docs/designs/c14/` evidence or fixtures; it supplies prototype evidence, not runtime
or OS acceptance, and is outside package Vitest coverage.

## Local E2E Tests (without Docker)

How to run E2E tests directly on the local machine without Docker. All state is stored under `.runtime/`.

### Architecture

```
pnpm e2e:start
    │
    ▼
┌─────────────────────────────────────────────────┐
│  Local Process                                   │
│                                                  │
│  CLI (project start) ──→ Orchestrator ──spawn──→ Stub Worker │
│       │                                          │
│  Dashboard :4680     File Tracker                │
│  /api/v1/state       (e2e/fixtures/issues.json)  │
│                                                  │
│  .runtime/           (project root, gitignored)  │
│    └─ e2e/                                      │
│       ├─ repos/      (seed git repo)             │
│       ├─ fixtures/   (local-path fixture copies) │
│       └─ work/test-repo/.runtime/orchestrator    │
└─────────────────────────────────────────────────┘
```

### Initial Setup (once)

```bash
pnpm build          # Build everything
pnpm e2e:init       # Create .runtime/ structure, compile stub worker, create seed repo
```

What `e2e:init` does:

1. Compiles `e2e/stub-worker.ts` → `e2e/dist/stub-worker.js`
2. Creates the `.runtime/e2e/repos/test-owner/test-repo` seed git repo (including WORKFLOW.md)
3. Clones into `.runtime/e2e/work/test-repo` and starts it as a standalone project via `project start --project-dir <path>`
4. Initializes `e2e/fixtures/issues.json` to an empty array

### Run

```bash
# 1. Inject an issue (use the local fixture — cloneUrl is rewritten to a local path)
cp .runtime/e2e/fixtures/happy-path.json e2e/fixtures/issues.json

# 2. Start the orchestrator (foreground, stop with Ctrl+C)
export GH_SYMPHONY_HTTP_TOKEN=e2e-http-token
pnpm e2e:start
```

> **Note**: Use `.runtime/e2e/fixtures/happy-path.json` (the local copy), not `e2e/fixtures/happy-path.json` (the original). The original fixture's `cloneUrl` points to a path inside the Docker container.

Run with other scenarios:

```bash
STUB_SCENARIO=fail pnpm e2e:start
STUB_SCENARIO=stall pnpm e2e:start
STUB_SCENARIO=slow pnpm e2e:start
```

### Observing State (separate terminal)

```bash
# Full project state
curl -s -H "Authorization: Bearer ${GH_SYMPHONY_HTTP_TOKEN}" \
  http://localhost:4680/api/v1/state | jq .

# Key fields only
curl -s -H "Authorization: Bearer ${GH_SYMPHONY_HTTP_TOKEN}" \
  http://localhost:4680/api/v1/state | jq '{
  health,
  activeRuns: .summary.activeRuns,
  runs: [.activeRuns[] | {status, executionPhase, lastEvent, retryKind}],
  retryQueue: [.retryQueue[] | {issueId, attempt, error, retryKind, nextRetryAt}],
  lastError
}'

# Manually trigger reconciliation
curl -H "Authorization: Bearer ${GH_SYMPHONY_HTTP_TOKEN}" \
  -X POST http://localhost:4680/api/v1/refresh
```

### Checking Events and Logs

```bash
# Event log (structured NDJSON)
cat .runtime/e2e/work/test-repo/.runtime/orchestrator/projects/*/runs/*/events.ndjson | jq .

# Worker log (stderr capture)
cat .runtime/e2e/work/test-repo/.runtime/orchestrator/projects/*/runs/*/worker.log
```

### Removing Issues (to stop retries)

```bash
echo "[]" > e2e/fixtures/issues.json
```

### Cleanup

```bash
rm -rf .runtime
```

`.runtime/` is gitignored, so it can be deleted at any time and recreated with `pnpm e2e:init`.

---

## Docker E2E Test Environment

### Architecture

```
AI Agent
    │
    │ ./e2e/run-standalone-project-e2e.sh
    │
    ▼
┌──────────────────────────────────────────────────┐
│  Docker Compose service (symphony-e2e)             │
│                                                   │
│  Orchestrator ──spawn──→ Stub Worker              │
│       │                   (replaces Codex)        │
│  File Tracker                                     │
│  (project-local generated fixture)                │
│                                                   │
│  /e2e/repos/ (pre-seeded local git repo)          │
│  /tmp/standalone-projects (container-local)        │
└──────────────────────────────────────────────────┘
```

- **File Tracker** (`@gh-symphony/tracker-file`): reads issues from a JSON file without the GitHub API. The standalone runner writes a complete fixture before project startup. The adapter still retries one transient JSON syntax failure and surfaces persistent malformed JSON.
- **Stub Worker** (`e2e/stub-worker.ts`): simulates worker behavior without the Codex AI
- **Isolation**: project state and hook-populated issue workspaces are container-local and are destroyed when the container stops. The local `.runtime/` is unaffected
- **Compose isolation**: runner scripts derive `COMPOSE_PROJECT_NAME`, `SYMPHONY_E2E_IMAGE`, and `SYMPHONY_E2E_PORT` from the absolute worktree path. Set `SYMPHONY_E2E_PROJECT`, `SYMPHONY_E2E_IMAGE`, or `SYMPHONY_E2E_PORT` to override a derived value. Containers, networks, volumes, images, and runner host ports are isolated across worktrees; manual Compose keeps host port `4680` by default.
- **Docker preflight**: all Docker E2E runner scripts verify that `docker compose` resolves in the current `HOME`/`DOCKER_CONFIG` environment and that the daemon is reachable before installing cleanup traps or creating a project. An unavailable prerequisite exits with status `69`, distinct from Docker's status `125` and from scenario failures.
- **Event mirroring (optional)**: with the `docker-compose.e2e.events.yml` override, `events.ndjson` is also replicated to the host's `./evidence/`
- **Golden path**: the standalone runner creates two project folders, starts each with `gh-symphony project start --project-dir <path>`, and waits for both file-tracker dispatches to complete.
- **File tracker fixture**: `GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH` is a test-only environment variable used by `tracker.provider.path` in the Docker/local `kind: file` workflows; it remains a compatibility fallback for older fixture workflows.

### Unattended Symphony workers

Unattended Symphony workers must never start, restart, or reconfigure Docker
Desktop or any other host Docker daemon. The host operator starts Docker with
their normal `HOME` and `DOCKER_CONFIG` unset. A worker's isolated `HOME` and
private `DOCKER_CONFIG` can cause Docker Desktop to build a Unix socket path
that exceeds the macOS length limit and prevents startup.

Docker is a host prerequisite. A Docker E2E runner that exits during its
preflight with status `69` because `docker` is missing, `docker compose` cannot
be resolved, or the daemon is unreachable has encountered a known, accepted
prerequisite limitation. Do not report that condition as a defect or open a
follow-up issue for it.

Instead, record in the PR verification notes that Docker black-box confirmation
was not run because the preflight returned status `69`, name the Docker scenario
that would have confirmed the change, and complete the available unit, lint,
typecheck, and build validation. Docker black-box confirmation remains an
operator responsibility for unattended workers. Pull-request CI separately runs
the `Standalone Docker E2E` job from `.github/workflows/ci.yml`, which invokes
`./e2e/run-standalone-project-e2e.sh` and requires its final
`standalone-project Docker E2E passed` confirmation. In CI, every non-zero exit
fails the job: preflight status `69` is reported as a Docker runtime defect and
is not treated as the unattended-worker exception. The independent
`container-smoke` job continues to build the container image and smoke-test its
version and one-shot project startup. The jobs do not share that image because
the standalone runner's Compose build adds the E2E fixtures and stub worker that
the production-oriented `container-smoke` image intentionally excludes.

This exception is narrow: it applies only when a missing `docker` executable,
an unresolvable `docker compose`, or an unreachable Docker daemon causes the
prerequisite preflight to exit with status `69`. When running a scenario
document by hand, run a runner script (or
`assert_docker_runtime_is_available`) first to obtain the preflight status; a
bare `docker compose` failure with no preflight result is not evidence that the
prerequisite was available. Do not pre-emptively skip Docker scenarios when the
daemon is reachable. Docker's own status `125`, and every failure after the
preflight passes (including a scenario failure), remain test failures that must
be investigated and reported.

### Stub Worker Scenarios

Control worker behavior with the `STUB_SCENARIO` environment variable:

| Scenario               | Behavior                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `happy` (default)      | starting(2s) → running(5s) → completed, exit 0                                                                            |
| `usage-limit`          | Docker checks clock reset, pause logs, one worker, zero failures, status and dirty-workspace recovery.                    |
| `fail`                 | starting(2s) → running(3s) → failed, exit 1                                                                               |
| `stall`                | starting(2s) → running(forever), waits for SIGTERM                                                                        |
| `slow`                 | starting(2s) → running(30s) → completed, exit 0                                                                           |
| `prompt-phase`         | validates `phase=planning` and the default runtime in the rendered prompt, then completes                                 |
| `retry-attempt`        | validates `retry_attempt=1` on the continuation worker, then confirms `Done`                                              |
| `recovery-fail`        | dirties the workspace and fails three times, then verifies durable suppression and no later redispatch                    |
| `api-progress`         | confirmed Ready → Done API transition/readback → succeeded, exit 0                                                        |
| `api-progress-unknown` | confirmed Ready → Done, removes the canonical item, then exits successfully so bounded finalization fallback is exercised |

### Worker lifecycle regression cases

| Case                                                                         | Automated coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Docker black-box confirmation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Packaged dashboard (#1258)                                                   | `pnpm --filter @gh-symphony/cli test:package` installs a tarball outside the checkout and checks the launch link, assets, authenticated state, API-only root and missing-file errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | After the Compose build, run the dashboard check below in a disposable container.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Zombie-only worker group (#1244)                                             | lock.test.ts checks Linux thread counts, repeated scans, BSD ps state flags and mixed groups.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | For #1244 run `docker run --rm -i --network none -e ORPHAN_AGENT=zombie "$SYMPHONY_E2E_IMAGE" node -e 'process.exit(require("child_process").spawnSync("bash",["-s"],{stdio:"inherit"}).status ?? 1)' < e2e/old-worker.sh` without init. Node as PID 1 leaves the orphan unreaped. Check that the issue starts again while the child is in state Z.                                                                                                                                                                                                                                                                                  |
| Old worker exit (#1220)                                                      | Service tests cover reactivation, daemon loss, retry capacity and PID reuse.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | After the Compose build run `docker run --rm --init --network none -i "$SYMPHONY_E2E_IMAGE" bash -s < e2e/old-worker.sh`. Repeat with `-e ORPHAN_AGENT=1` before the image name. Use `-e ORPHAN_AGENT=downtime` to kill the daemon before the leader and verify restart recovery. With ps disabled, check the text and JSON status warning and PASS after escalation and redispatch for both a frozen worker and an agent surviving its leader.                                                                                                                                                                                      |
| Interrupted completion (#1242)                                               | `service.test.ts` interrupts the queue write after success and checks two single-slot restarts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | After the Compose build, run `docker run --rm --init --network none -i "${SYMPHONY_E2E_IMAGE:-gh-symphony-e2e:e2e}" bash -s < e2e/completed-slot.sh`. Both restarts must show one completed run, a released claim and a dispatch for the second issue.                                                                                                                                                                                                                                                                                                                                                                               |
| Direct workflow initialization                                               | CLI tests cover custom output refusal and interactive consent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `./e2e/run-standalone-project-e2e.sh` creates a Linear workflow, appends a policy and checks that a second non-interactive init fails with the file byte-for-byte intact. It also runs Claude init with a shim that requires mise directories and the asdf version and rejects operator and Anthropic credentials.                                                                                                                                                                                                                                                                                                                   |
| Convergence lock release and visibility                                      | Orchestrator service tests verify next-poll dispatch after confirmed recovery and suppression without progress. Dispatch eligibility tests distinguish updated and unchanged tracker timestamps in the completion second.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `./e2e/run-standalone-project-e2e.sh` seeds a converged beta run, polls once without tracker changes and checks that packaged `project status` names #102 and explains how to release the lock.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| API-side lifecycle progress at turn boundaries and the convergence threshold | `packages/worker/src/convergence-lifecycle.test.ts` replicates the per-turn exit and threshold terminal branches with production helpers: confirmed non-actionable readback completes, active state converges, and unavailable readback is an orchestrator failure. `packages/orchestrator/src/service.test.ts` exercises the real final classifier mappings: active schedules continuation; confirmed terminal progress succeeds both during finalization after a redundant Git failure and during live-run reconciliation after the exit grace, with workspace cleanup deferred until the process exits; transient unknown recovers; and persistent unknown emits three cause-bearing deferrals before failure retry with truthful tracker diagnostics. State reads do not reload workflow policy.                                                                                                                                                               | `STUB_SCENARIO=api-progress` confirms the successful canonical readback path. `STUB_SCENARIO=api-progress-unknown` specifically removes the canonical item after confirmed progress (the `tracker-item-missing` cause, not an API outage) and requires exactly three persisted `run-finalization-deferred` events with the final event exhausted and its failure retry scheduled.                                                                                                                                                                                                                                                    |
| Planning phase prompt policy                                                 | `packages/worker/src/execution-phase.test.ts`, `packages/core/src/workflow/render.test.ts`, and `packages/cli/src/commands/workflow.test.ts` cover normalized classification and prompt rendering.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `STUB_SCENARIO=prompt-phase` uses a whitespace/case-mismatched `planning_states` entry and fails unless the dispatched prompt contains `phase=planning` and `runtime=default/codex-app-server/.` (empty model).                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GitHub primary reset (#1174)                                                 | `github-rate-limit.test.ts` and `service.test.ts` cover reset parsing, saved waits and failure accounting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | After building the Compose image, run `docker run --rm --network none -v "$PWD/e2e/github-reset-e2e.mjs:/app/e2e/github-reset-e2e.mjs:ro" "${SYMPHONY_E2E_IMAGE:-gh-symphony-e2e:e2e}" node /app/e2e/github-reset-e2e.mjs`. Expect four PASS lines for normal, distant, millisecond and overflowing resets.                                                                                                                                                                                                                                                                                                                          |
| Retry prompt attempt rendering                                               | `packages/orchestrator/src/service.test.ts` covers continuation, queued failure, and recovery retry attempt propagation; `packages/core/src/workflow/render.test.ts` covers integer template rendering.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `STUB_SCENARIO=retry-attempt` completes one actionable turn, then fails unless the continuation worker receives `retry_attempt=1`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| First lease and tracker responses during workspace preparation               | Worker and orchestrator tests cover transport retries, permanent denial, concurrent tracker authorization and failure accounting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `./e2e/run-standalone-project-e2e.sh` requires alpha #101 to obtain a lease, confirm a transition and readback together in under five seconds, and enter its running phase during #103's seven-second after_create hook.                                                                                                                                                                                                                                                                                                                                                                                                             |
| SL01 start records                                                           | CLI start and project tests cover the lock race, cause validation, shared identity and canonical failure records.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `./e2e/run-standalone-project-e2e.sh` checks foreground and daemon causes, child PID, fresh UUID and hook preflight failure without an instance ID.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| SL02 stop intent and exit records                                            | Classifier, CLI and agent tests cover expiry, identity, delivery failure, lease loss, status and redaction.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `./e2e/run-standalone-project-e2e.sh` interrupts a force stop before delivery and checks that graceful retry confirms the matching operator exit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Runtime profile status                                                       | Snapshot and overview tests cover model totals, gate holds and running slots.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `./e2e/run-standalone-project-e2e.sh` checks that beta's empty tick reports zero default and review slots in use and empty model totals.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Runtime profile skills                                                       | `packages/orchestrator/src/skills.test.ts` checks layering, repeat exclusions, tracked collisions and clean staging with both runtimes linked to `.agents/skills` or Claude linked to Codex.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `./e2e/run-standalone-project-e2e.sh` dispatches legacy Codex (alpha) and Codex with a Claude profile (beta). Check only Codex skills for alpha, both directories for beta and clean Git status for both.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| SL03 lifecycle logs                                                          | OTLP wire tests decode event names, attributes and resource identity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `./e2e/run-standalone-project-e2e.sh` captures the restarted daemon export and checks both instance IDs, recovery cause, prior completion and CLI stop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Foreign-branch workspace recovery                                            | `packages/orchestrator/src/service.test.ts` creates both clean and dirty workspaces on another issue's branch, verifies their commits/files and branches remain intact, and proves dispatch uses the stable fresh path and assigned issue branch before worker identity preflight; `packages/core/src/observability/event-formatter.test.ts` verifies the retained dirty path and branch are visible.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `./e2e/run-standalone-project-e2e.sh` pre-populates project alpha's persisted workspace with clean committed work on `fix/2-foreign`, dispatches issue #101 through the real worker identity preflight from the stable recovery path, and verifies the original branch, commit, file, and clean status remain unchanged. `STUB_SCENARIO=recovery-fail` separately exercises repeated dirty recovery; inspect `events.ndjson` for `recovery-dirty-workspace` and confirm retries use the stable recovery path without identity-preflight failures.                                                                                    |
| Failed worker exit retry classification                                      | `packages/orchestrator/src/service.test.ts` verifies non-zero exit, signal termination, failed-turn, and user-input-required classifications; failure paths retain diagnostics, use exponential backoff, increment failure counts, and append one `run-retried` event with retry diagnostics.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `STUB_SCENARIO=fail` confirms the Docker worker failure path exits non-zero and is retried by the orchestrator; inspect `events.ndjson` for one `run-retried` per scheduled retry and `/api/v1/state` for `issueId`, `attempt`, `error`, `retryKind: "failure"`, and a retained failure diagnostic.                                                                                                                                                                                                                                                                                                                                  |
| Interrupted retry exhaustion and runtime (#1189)                             | With one slot, interrupt a failed hook after suppression and check release, same-state suppression and rearming. Advance the clock one hour before recovering current and legacy preparation records and verify accumulated runtime stays at 2,500 ms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `bash e2e/run-standalone-project-e2e.sh` replays an exhausted run against the interrupted queue and checks that the CLI releases ownership without launching another worker.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Interrupted first dispatch (#1208)                                           | `service.test.ts` seeds partial clone and after_create workspaces, a surviving worker and cancellation before queue release.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `bash e2e/run-standalone-project-e2e.sh` kills the daemon in the first before_run, restores a 3.0.3 claim, and checks for exactly one worker log before the continuation starts.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Interrupted retry restart (#1183)                                            | `service.test.ts` stops during `before_run`, between saves (legacy orphan), after preparation, and after a hook or spawn failure before the queue update. Spawn failures cover both restart and later dispatch without a current run ID. Each restart must recover one run at the same attempt with zero new failures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `bash e2e/run-standalone-project-e2e.sh` kills the daemon inside the continuation hook, restarts it unchanged, and checks Done, exactly two worker logs across both starts, and zero failures.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Graceful daemon stop (#1188)                                                 | `service.test.ts` covers stops on either side of the first heartbeat, independent exit before stdio closes, redispatch interrupted in `before_run`, and final publication on restart in Done or Review.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `bash e2e/run-standalone-project-e2e.sh` stops the running continuation with `project stop`, checks attempt 1, then restarts to Done with three worker logs and zero failures.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Restart failure isolation                                                    | `packages/orchestrator/src/service.test.ts` seeds a due retrying run whose restart checkout fails and verifies the failed run/project diagnostics, retained retry backoff, and healthy later-candidate dispatch within the same tick.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | TC-17 seeds the due retrying run with an unavailable clone source, performs one refresh, and checks the failed retry diagnostics, future retry entry, and same-tick healthy dispatch.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Linear MCP runtime credentials                                               | `packages/tool-linear-graphql/src/tool.test.ts`, `packages/runtime-codex/src/runtime.test.ts`, and `packages/runtime-claude/src/mcp-compose.test.ts` verify that resolved Linear credentials reach the built-in MCP server and API keys are used as raw Authorization values.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The standard Docker `happy` scenario verifies the worker/runtime container path remains healthy; Linear network calls stay unit-covered because E2E uses the isolated file tracker and no live Linear credentials.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Codex host-side dynamic tools                                                | `packages/runtime-codex/src/runtime.test.ts`, `packages/worker/src/worker-protocol.test.ts`, `packages/worker/src/codex-dynamic-tools.test.ts`, and `packages/worker/src/codex-initialize.test.ts` cover advertised schemas, the conditional `experimentalApi` initialize capability, conditional `thread/start.dynamicTools`, `item/tool/call` responses, structured failures, and issue-context forwarding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `docker compose -f docker-compose.e2e.yml exec -T symphony-e2e node /app/e2e/host-dynamic-tool-e2e.mjs` runs the built worker helper through the real provider adapter, stubbing only its HTTP boundary, and verifies one host-side call. For a real Codex smoke, replay the captured `initialize` with `capabilities: { "experimentalApi": true }` before the captured dynamic-tool `thread/start`; Codex must return a thread result rather than error `-32600`. Also replay the no-tools shape with `capabilities: {}` and no `dynamicTools` key; it must return a thread result rather than error `-32600`.                      |
| Host-side Codex and Claude tracker tools                                     | `packages/runtime-codex/src/runtime.test.ts`, `packages/worker/src/worker-protocol.test.ts`, `packages/worker/src/codex-dynamic-tools.test.ts`, `packages/worker/src/codex-initialize.test.ts`, `packages/runtime-claude/src/mcp-http-server.test.ts`, and `test/e2e/claude/claude-docker.spec.ts` cover adapter-advertised schemas, conditional `experimentalApi`, `thread/start.dynamicTools`, `item/tool/call` responses, structured failures, normalized issue context, Claude HTTP MCP contract convergence, and child credential stripping.                                                                                                                                                                                                                                                                                                                                                                                                                  | [TC-19](e2e/scenarios/19-host-side-tracker-tools.md) runs the built Codex helper and Claude Docker black-box suite through adapter-owned provider tools with only the HTTP boundary stubbed. Both perform query, comment, and Project-state mutation calls; the established Claude fixture also asserts that the child environment and generated MCP configuration contain no raw provider credential.                                                                                                                                                                                                                               |
| Codex model forwarding (#1164)                                               | `packages/orchestrator/src/runtime-factory.test.ts` checks exact adapter argv with and without a model.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pnpm e2e:claude` checks the worker stub receives a single escaped model override in the Codex transport case and only `app-server` in OT-08/OT-09.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Codex turn silence and approval posture                                      | `packages/worker/src/worker-protocol.test.ts` proves every app-server output resets `turn_timeout_ms`, a silent turn is terminated, and an unhandled approval request receives JSON-RPC `-32601`; `codex-policy.test.ts`, `codex-startup.test.ts`, and `workflow-loader.test.ts` prove only `approval_policy: never` can reach startup.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `./e2e/run-standalone-project-e2e.sh` confirms the Docker worker lifecycle remains healthy after the worker protocol/configuration changes. The actual Codex app-server timing and approval paths are unit-covered because the Docker fixture uses a stub worker.                                                                                                                                                                                                                                                                                                                                                                    |
| Worker lost before final push (#1209)                                        | `service.test.ts` restarts on Done with local commits, untracked work, unreadable Git metadata and a clean checkout. An unreadable checkout still permits another dispatch. A reopened run pushes to a bare remote and permits cleanup.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `bash e2e/run-standalone-project-e2e.sh` restarts the beta project on Done with a local commit. Verify the retained HEAD and `git_unpublished_commits` diagnostic. The real worker also reports the pushed SHA in its final heartbeat after lease failure.                                                                                                                                                                                                                                                                                                                                                                           |
| Deferred workspace checks (#1232)                                            | Service tests check the retry budget on launch success and failure. They cover a due retry releasing the only slot and refreshing saved work, three timed-out checkouts, unrelated dispatch, recovery after the delay and cleanup after Git repair.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `./e2e/run-standalone-project-e2e.sh` checks that project status identifies #102 and `git_unpublished_commits` after a worker disappears before its final push.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Interrupted final push (#1203)                                               | `service.test.ts` restarts the daemon after a pending heartbeat on fresh and retained workspaces and checks cleanup after clean sync.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `pnpm e2e:claude` delays Git receive-pack for 11 seconds. Both built workers must report `finishing` on entry and on the timer heartbeat, then `succeeded` with explicit sync confirmation.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Controlled Codex startup failures                                            | `test/e2e/claude/claude-docker.spec.ts` starts the built worker through the Codex route without `PROJECT_ID` or `CODEX_PROJECT_ID`, then asserts its final failed heartbeat and exit code `1`. CI runs the complete built-worker startup regression config with `pnpm test:worker-startup` after building and type-checking the workspace.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `pnpm e2e:claude` executes the same built-worker scenarios in the Docker-isolated Claude E2E service.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Agent child isolation and host Git transport                                 | `packages/runtime-codex/src/runtime.test.ts`, `packages/runtime-claude/src/{adapter,mcp-compose}.test.ts`, `packages/core/src/runtime/custom-child-env.test.ts`, `packages/worker/src/non-codex-runtime.test.ts`, `packages/tracker-{github,linear}` suites, and `packages/worker/src/git-transport.test.ts` cover operator token, raw and broker credential stripping, isolated HOME/GH config, disabled subprocess MCP, custom-auth forwarding, compatibility mode, direct-token host matching, real bare-remote fetch/push, and a removed post-Land workspace whose empty-stderr spawn failure must retain its `ENOENT` reason.                                                                                                                                                                                                                                                                                                                                 | [TC-20](e2e/scenarios/20-agent-child-isolation.md) runs `pnpm e2e:claude`; real Claude and Codex worker lifecycles publish through an authenticated smart-HTTP remote with only the direct host token while their children receive neither that token nor Git helper configuration. Claude reports sync success in its final heartbeat. Both workers report failed heartbeats and exit non-zero on non-fast-forward pushes. Both Claude turns retain Anthropic auth and exclude OpenAI and custom keys. Custom children keep private HOME/GH config and two workflow-listed keys, excluding a foreign key in both inheritance modes. |
| Tenant-scoped worker tracker credentials                                     | `packages/orchestrator/src/service.test.ts` verifies daemon credential injection, project `.env` precedence, explicit publication endpoint credential selection, and its retained outer timeout; `packages/worker/src/tracker-credential-preflight.test.ts` requires the direct GitHub tracker token while retaining Linear alternatives; `packages/cli/src/commands/doctor.test.ts` covers host auth plus tracker resolution. The GitHub adapter and tool suites prove polling and host tool calls use the declared direct token, while runtime isolation and Git transport suites prove the same selected secret remains host-only and broker-only Git configuration installs no helper.                                                                                                                                                                                                                                                                         | [TC-19](e2e/scenarios/19-host-side-tracker-tools.md) executes host-owned GitHub queries and mutations with a direct token at the HTTP boundary. [TC-20](e2e/scenarios/20-agent-child-isolation.md) confirms both worker-exit publication paths push with that direct credential in a broker-free environment while the child receives no tracker credential or inherited Git helper.                                                                                                                                                                                                                                                 |
| Run-scoped worker cwd and `.env` isolation                                   | `packages/orchestrator/src/service.test.ts` verifies worker cwd equals `WORKSPACE_RUNTIME_DIR`; `packages/runtime-codex/src/launcher.test.ts` verifies cwd `.env` keys are ignored. Existing orchestrator coverage verifies project `.env` values still reach hooks and workers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `./e2e/run-standalone-project-e2e.sh` exercises packaged project dispatch, project `.env` loading, and per-run worker directories. Repository-secret isolation remains unit-covered so no secret-shaped value enters the Docker worker environment.                                                                                                                                                                                                                                                                                                                                                                                  |
| Workflow-hook environment allowlist validation                               | `packages/orchestrator/src/service.test.ts` verifies malformed and unknown `SYMPHONY_WORKFLOW_HOOK_ENV_ALLOWLIST` entries are rejected rather than silently ignored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Deterministic parser behavior is unit-isolated; existing standalone-project E2E coverage exercises valid hook environment forwarding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Isolated child Docker CLI plugin access                                      | `packages/core/src/runtime/child-home.test.ts` verifies executable plugin links resolve into the private child Docker config, refresh when their host target changes, and do not copy host `config.json`; a missing host plugin directory is a no-op. Codex and Claude runtime tests verify their spawned child environments receive the runtime-owned `DOCKER_CONFIG` while direct operator values remain excluded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `pnpm e2e:claude` crosses the real worker child boundary through the built Claude adapter. On Docker Desktop hosts, also launch a minimal Compose service from a spawned child environment to confirm the staged plugin reaches the daemon; hosts without a plugin retain the Docker preflight failure introduced by #840.                                                                                                                                                                                                                                                                                                           |
| Workflow reload revision and copy identity signal                            | `packages/core/src/workflow-loader.test.ts` proves the applied revision is short, content-derived, and non-secret; `packages/core/src/observability/snapshot-builder.test.ts` proves snapshots expose applied and source identities; `packages/orchestrator/src/workflow-source-identity.test.ts` covers symlink, committed-ref comparison, synchronized copy (including CRLF normalization), full-history stale copy, independent policy, no-repository-policy classification, and rejects cwd as evidence for a remote repository; `packages/orchestrator/src/service.test.ts` proves HTTPS-clone projects reuse persisted local issue checkouts, stale copies warn, and repositories without committed policy do not warn; `packages/cli/src/commands/doctor.test.ts` proves the same persisted-checkout fallback works from an unrelated cwd and covers relative local paths, unavailable-comparison warnings, and informational no-repository-policy results. | [TC-25](e2e/scenarios/25-workflow-copy-identity.md) advances the local seed repository after copying its committed workflow into a project directory, then verifies packaged status and doctor output expose distinct `sha256:<12 hex>` revisions and a diverged-copy warning. The normal happy-path run also verifies `workflow.revision` matches its `run-dispatched` event.                                                                                                                                                                                                                                                       |
| Tracker issue URL snapshot rows                                              | `packages/core/src/observability/snapshot-builder.test.ts` covers `activeRuns[].issueUrl` and `retryQueue[].issueUrl`; GitHub and Linear adapter suites cover tracker URL normalization; `packages/tracker-file/src/file-tracker-adapter.test.ts` covers fixture URL preservation; `packages/dashboard/src/server.test.ts` and the control-plane render test cover API and row links.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | No Docker scenario remains for the transient active-run URL assertion; deterministic snapshot, adapter, dashboard, and control-plane tests are authoritative.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Opaque tracker native reference boundary                                     | `packages/tracker-github/src/tracker-github.test.ts` exercises GitHub linked-PR canonicalization through `resolveCanonicalIssues`; `packages/orchestrator/src/dispatch.test.ts` verifies dispatch uses adapter hooks rather than service-level provider payload inspection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | TC-18 runs the Docker `happy` scenario with the file tracker fixture, which derives its opaque item reference and completes dispatch without provider-specific orchestration branches.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Standalone project daemon migration                                          | `packages/cli/src/commands/start.test.ts` asserts daemon respawn uses `project start --project-dir <path>` and no identity environment shortcut. `packages/cli/src/commands/lifecycle.test.ts` verifies `project stop` recognizes a legacy `repo start` daemon even when its recorded identity drifted. `packages/cli/src/index.test.ts` verifies every retired `repo` subcommand returns the same non-zero migration instruction.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Docker E2E uses the installed CLI and cannot safely restart the host daemon under test; argv, liveness, and command routing are deterministic and unit-isolated.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Lost project configuration                                                   | `doctor.test.ts` checks TTY and JSON recovery. `setup.test.ts` checks overwrite protection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `./e2e/run-standalone-project-e2e.sh` customizes a started workflow, deletes project.json, checks the suggested command, runs it and compares the workflow byte for byte.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Tracker-aware doctor smoke reads                                             | `packages/cli/src/commands/doctor.test.ts` verifies a standalone Linear project reads an active issue without GitHub Project metadata, accepts `DEV-54`, and preserves GitHub `owner/repo#number` behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `./e2e/run-standalone-project-e2e.sh` confirms the packaged CLI and tracker-neutral Docker lifecycle remain healthy. Linear GraphQL selection stays unit-isolated because the Docker fixture intentionally uses the file tracker and carries no live Linear credential.                                                                                                                                                                                                                                                                                                                                                              |
| Adapter-owned dispatch eligibility                                           | `packages/orchestrator/src/dispatch.test.ts` verifies the scheduler suppresses `dispatchable: false` issues, while each tracker adapter's suite verifies its own provider-specific derivation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | No Docker scenario remains for this adapter-owned negative path; the deterministic orchestrator and adapter unit tests are authoritative.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| GitHub pickup-label derivation counts                                        | `packages/tracker-github/src/tracker-github.test.ts` exercises excluded labels, missing required labels, assignment precedence, eligible labels, and wildcard repository scope without assigned-only mode (including silent listings without exclusions); each eligible event is emitted once with unchanged context fields.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `./e2e/run-standalone-project-e2e.sh` verifies the packaged tracker-neutral lifecycle. GitHub log categories remain deterministic adapter tests because Docker uses a file tracker without GitHub credentials.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Required-label routability                                                   | `packages/worker/src/turn-lease.test.ts` verifies a confirmed active state with `routable: false` stops before the next turn; `packages/orchestrator/src/dispatch.test.ts` verifies normalized missing-label explanations and active-run cancellation without workspace cleanup; `packages/orchestrator/src/service.test.ts` verifies a due retry losing its required label releases its claim and persists the routability reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | [TC-19](e2e/scenarios/19-required-label-routability.md) verifies that a missing required label prevents dispatch, then removes the label after a deterministic stub's first turn and asserts that its actual worker `state-read` prevents turn two.                                                                                                                                                                                                                                                                                                                                                                                  |
| Tracker refresh capability degradation                                       | `packages/worker/src/turn-lease.test.ts` verifies structured missing-env, HTTP/provider, and exception diagnostics plus warning-once behavior; `packages/worker/src/convergence-lifecycle.test.ts` verifies `403 tracker_state_requests_unsupported` skips the turn-boundary gate but accepts local convergence at the threshold, while transient 5xx failures retain thresholded fail-closed behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `./e2e/run-standalone-project-e2e.sh` confirms the Docker worker lifecycle remains healthy. The unsupported adapter capability is unit-isolated because the Docker file tracker implements state reads.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Hook-owned repository population and configuration faults                    | `packages/cli/src/workflow/default-hooks.test.ts` verifies `workflow init` writes an executable population hook, then executes it against a real bare fixture to prove a non-promisor clone, assigned-branch checkout, and fetchability from an external bare host repository; `packages/orchestrator/src/git.test.ts` verifies the core creates only directories and preserves reused contents; `packages/orchestrator/src/service.test.ts` covers fresh-hook cleanup, one-shot reuse, and missing-hook degradation without changing an issue retry count; `packages/cli/src/commands/{start,doctor}.test.ts` cover absent and non-executable paths.                                                                                                                                                                                                                                                                                                              | `./e2e/run-standalone-project-e2e.sh` first rejects a packaged standalone project with a missing hook, then dispatches two valid projects whose installed `after_create` hooks populate serviceable workspaces. It commits a worker blob in the hook-created beta workspace, performs the host-equivalent fetch into an external bare repository, and reads the fetched blob. A filtered-clone control missing the superseded policy blob must fail with the `lazy fetching disabled` / `bad pack header` signature.                                                                                                                 |
| Profile loops (#1224)                                                        | `service.test.ts` alternates profiles across retries and daemon interruption, checks progress resets, suppression and release on update or Done. `profile-progress.test.ts` checks Git isolation, timeouts, nested commits and dirty submodules.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `pnpm e2e:claude` checks that a clean Claude handoff and idle run with a failed push report no progress and a Codex file write reports progress.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Dispatch and worker runtime profiles                                         | Service tests move a Ready issue from Claude to default Codex on retry and compare each run record with its dispatch event. During a Codex pause, verify Claude and custom dispatch and retry, then switch the retry to Codex and verify it waits. Worker tests reject absent and unknown profile IDs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `pnpm e2e:claude` launches named Claude and Codex profiles against opposite defaults. Edit the selected Claude profile’s kind and model separately after dispatch. Expect a failed heartbeat without a runtime kind before preflight. Restore the workflow and check Claude preflight, reported kind and both stub model arguments. For #1106, verify Claude resumes once within the same profile and stops before turn three on Land. Codex must stop after one turn on a model-only switch. Both exit 0 with `runtime_profile_changed`.                                                                                            |
| Runtime model selection                                                      | Worker and orchestrator factory tests check Claude argv and custom child environments with and without a model, including host inheritance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `pnpm e2e:claude` checks the configured `--model` pair on the first and resumed worker turns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Claude Docker smoke failure diagnostics                                      | `packages/cli/src/claude-docker-runner.test.ts` injects exec 137/128, verifies phase/error/state/resource evidence before cleanup, diagnostic-failure tolerance, build ordering, and extra Compose override arguments (shell cases skip when host `jq` is unavailable).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pnpm e2e:claude` builds before parallel test startup and retains `evidence/claude-docker.*` on failure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| OTLP profile ownership (#1181, #1223)                                        | `exporter-environment.test.ts` and `doctor.test.ts` cover unselected profiles and probe suppression.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Run built `doctor --project-dir /project` in a network-disabled Node 24 container. Mount a workflow with default Codex, custom review (`auth.env: REVIEW_AUTH`), Claude writer and disabled OTLP. For the Authorization header, expect the OTLP check to reject `$REVIEW_AUTH`, `$CLAUDE_CODE_OAUTH_TOKEN` and `$AWS_SECRET_ACCESS_KEY` with `observability.otlp.headers` and the owning profile. Expect `$EXPORT_AUTH` to pass. Leave variables unset.                                                                                                                                                                              |
| OTLP worker provenance and secret-free startup (OT-08/OT-09)                 | `packages/worker/src/token-usage.test.ts` covers measured zero, invalid counts, absolute totals and rejected generic/delta usage; `worker-protocol.test.ts` uses the production parser for all-zero counts. `pnpm test:worker-startup` verifies initialized versus measured zero, session/turn deltas, additive provenance, stripped-reference startup, absent exporter secrets and uninterpreted Claude usage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `pnpm e2e:claude` runs the same OT-08/OT-09 scenario with the built worker and real Codex stub; the separate Codex smoke leg retains pre-cleanup diagnostics for failures (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Codex login isolation (#1113)                                                | `packages/runtime-codex/src/auth.test.ts` uses temporary homes, simulated OAuth and a competing process to verify refresh, atomic replacement, redaction, symlink rejection and recovery after expiry or write failure. Docker checks blank and explicit project overrides.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Run `./e2e/run-standalone-project-e2e.sh`. Alpha must inherit the daemon CODEX_HOME and beta must receive the project override. The stub records only a fixture label.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Direct agent-provider authentication                                         | `packages/runtime-codex/src/{launcher,runtime}.test.ts`, `packages/runtime-claude/src/{adapter,preflight}.test.ts`, and `packages/cli/src/commands/doctor.test.ts` verify direct provider variables and staged local logins remain supported while removed agent-broker variables cannot satisfy Codex launch or bare Claude preflight.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pnpm e2e:claude` exercises the built worker/runtime boundary for both provider routes; provider login material remains unit-isolated because the Docker suite uses stub binaries.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Agent-visible Symphony run context                                           | `packages/runtime-codex/src/runtime.test.ts`, `packages/core/src/runtime/custom-child-env.test.ts`, and `packages/worker/src/non-codex-runtime.test.ts` verify Codex, Claude, and custom children receive the assigned branch and issue context while tracker secrets and the nineteen-name custom-runtime credential backstop remain absent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Runtime child-environment composition is deterministic and unit-isolated; the standard Docker stub does not launch each supported external coding-agent binary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Normalized per-state concurrency limits                                      | `packages/core/src/workflow-loader.test.ts` verifies trimmed/lowercased map keys and ignored invalid entries; `packages/orchestrator/src/dispatch.test.ts` verifies a padded mixed-case key caps matching tracker states.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | No Docker scenario remains for a same-project per-state cap; the deterministic loader and dispatch tests are authoritative. The standalone runner instead proves concurrent isolation between two project folders.                                                                                                                                                                                                                                                                                                                                                                                                                   |

For #1258 the check deletes assets inside the disposable container after exercising both servers.

```bash
{
  cat packages/cli/scripts/dashboard-smoke.mjs
  echo 'import {mkdtempSync} from "node:fs"; await checkDashboard("/app/packages/cli/dist",mkdtempSync("/tmp/web-"));'
} | docker run --rm --init --network none -i "$SYMPHONY_E2E_IMAGE" node --input-type=module
```

| Post-hook project environment snapshot | `packages/orchestrator/src/service.test.ts` verifies a `before_run` hook can refresh the managed project `.env`, the same-run worker and credential resolver observe the late value, hook inputs retain their existing merge behavior, and the run record stores only an environment digest. | `./e2e/run-standalone-project-e2e.sh` exercises the packaged hook-to-worker lifecycle; the credential mutation and digest secrecy assertions remain deterministic unit coverage. |
| Runtime profile readiness | `packages/cli/src/commands/doctor.test.ts` covers missing commands and credentials, local logins and ignored entries. | `./e2e/run-runtime-profiles-e2e.sh` checks that doctor and validation report a healthy default and a missing ship binary by profile. Doctor fails with exit 1 and validation warns with exit 0. It also verifies that `repo explain` resolves both states while the binary is missing. |
| Removed flat tracker keys | `packages/core/src/workflow-loader.test.ts` verifies every removed flat key fails with `workflow_deprecated_key`; `packages/cli/src/commands/doctor.test.ts` verifies doctor retains a copyable provider migration block. | [TC-22](e2e/scenarios/22-flat-tracker-keys-rejected.md) runs the packaged CLI inside the Docker image against a flat-key workflow and confirms the typed migration failure, while the provider-form `happy` seed remains healthy. |

| §17 conformance coverage | Tracker empty-input and malformed-refresh cases are deterministic adapter tests; workspace-file, no-running, and failed supplemental active-run refresh reconciliation cases are deterministic orchestrator tests. The authoritative row-to-test map is in `docs/architecture.md` under “§17 conformance test matrix”; `start.test.ts` host/port/bind coverage belongs to §13.7. | `./e2e/run-standalone-project-e2e.sh` remains the Docker lifecycle confirmation for the file-tracker and workspace path. Run `docker compose -f docker-compose.e2e.yml exec -T symphony-e2e node /app/e2e/host-dynamic-tool-e2e.mjs` for the dynamic-tool boundary. The malformed-provider and regular-file cases remain unit-isolated because the Docker fixture intentionally uses valid file-tracker data and a fresh workspace. |

`docker-compose.e2e.yml` uses `environment.STUB_SCENARIO: ${STUB_SCENARIO:-happy}`, so the scenario can be selected via a shell environment variable.

```bash
STUB_SCENARIO=fail docker compose -f docker-compose.e2e.yml up -d --build
```

### Durable publication regression

| Scenario                                                         | Unit coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Docker confirmation                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local-first publication without backpressure (#992, OT-07/04/12) | `packages/orchestrator/src/publication.test.ts` verifies primary/mirror bytes, integrity, append IDs, immutable redacted offers, no offer on primary failure, mirror warning order and callback failure containment. `service.test.ts` verifies successful status commit before offers, monotonic committed identity despite repeated timestamps, duration/outcome, unchanged coordination health, no status-read offers, and optional provenance retention through legacy updates and recovery finalization. | [TC-25](e2e/scenarios/25-durable-publication.md) uses `./e2e/run-standalone-project-e2e.sh` to confirm normal CLI dispatch and worker completion with default no-op publication. Injected callbacks remain unit-tested because exporter activation is outside this slice. |

### Concurrent project regression

`./e2e/run-standalone-project-e2e.sh` starts two project folders concurrently
against one repository and verifies that both dispatches complete with isolated
project state and workspaces. [TC-23](e2e/scenarios/23-cross-runtime-root-project-lock.md)
also attempts to start one of those live folders through a second runtime root
and verifies that the folder-identity lock rejects the duplicate owner.

## How to Run E2E Tests

Expected-target stop (CP-08) uses
`./e2e/run-expected-target-stop-e2e.sh`: real packaged CLI processes, PID/lock
fixtures derived from their OS identities, replacement replay through both CLI
and local socket, and a forbidden-record assertion probe. Run
`node e2e/expected-target-stop.mjs` after `pnpm build` for separate native
Linux/macOS evidence; Docker Linux results are not native macOS validation.

Run the folder-addressed project lifecycle test directly:

```bash
./e2e/run-standalone-project-e2e.sh
```

It builds the packaged CLI image, creates two independent project folders,
starts both through `project start`, dispatches file-tracker issues, and checks
their runtime state, hook-populated full clones, assigned branches, skills,
foreign-checkout recovery, host publication, and clean shutdown. The runner owns Compose cleanup and returns non-zero on failure.

Run the packaged deprecated-key validation separately:

```bash
./e2e/run-flat-tracker-keys-e2e.sh
```

## Claude Stub Docker E2E

The Claude print runtime's process spawn, stream-json NDJSON parsing, MCP composition,
`claude-session.json` persistence, and `--resume` / `--fork-session` argv injection are
verified inside Docker with a stub `claude` binary.

```bash
pnpm e2e:claude
```

This command builds both images before starting the two Docker paths in parallel,
so the Claude monorepo build does not compete with the running Codex smoke leg.
The Codex workspace tmpfs explicitly uses `exec`: Docker otherwise mounts it with
`noexec`, which makes workflow hook preflight fail even for a mode-755 file.
A health exec interrupted by that container exit can report 137 even when
container State shows `OOMKilled=false` and `ExitCode=1`.
The same executable tmpfs is shared by the OTLP collector, agent executor,
management agent, and expected-target stop runners through `docker-compose.e2e.yml`;
the hook preflight fix applies to those runners too.
Each run prints a unique `evidence/claude-docker.*` directory.
Successful evidence is deliberately retained for comparison with later failures.
These ignored directories accumulate on reused hosts; remove reviewed directories
manually when their evidence is no longer needed. Health, refresh,
and state responses, stderr, and exit statuses are retained there. On failure,
both projects' logs and container State (including `OOMKilled`, `ExitCode`, and
`Error`), best-effort live resource stats, and Codex Docker events are captured
before containers are removed. Diagnostic command failures do not skip cleanup
or replace the original test outcome. Exited-container stats may be unavailable;
use State and events to distinguish OOM from an exec/API failure. Full container
environment inspection is deliberately excluded.

TC: `pnpm --filter @gh-symphony/cli exec vitest run src/claude-docker-runner.test.ts`
uses an isolated fake Docker executable to inject health/state exit 137, refresh
exit 128, and a diagnostic failure, checking evidence-before-cleanup ordering and
successful-run behavior. These deterministic harness tests are also included in
`pnpm test`; they do not establish the cause of a historical Docker failure.

| Path                                 | Verifies                              |
| ------------------------------------ | ------------------------------------- |
| `docker-compose.e2e.yml`             | Existing Codex stub worker regression |
| `test/e2e/claude/docker-compose.yml` | Claude stub binary blackbox spec      |

The Claude stub contract is pinned in the comment at the top of
`test/e2e/stubs/claude.sh`. The spec directly reads the stub's
`invocations.ndjson`, `claude-session.json`, and the run's `events.ndjson`
to verify the following.

- Single-issue `Ready → In progress → In review` transition
- Intra-run continuation includes `--resume <sessionId>` and excludes `--fork-session`
- Worker-level `max_turns` starts a second Claude invocation with continuation guidance and the same resumed session
- Claude read timeout and output-silence turn timeout are unit-covered in `packages/runtime-claude/src/spawn.test.ts`
- Inter-run recover includes `--resume <prevId> --fork-session`, stores a new session id, and preserves the `parentRunId` link
- Resume session rejection records a `session_invalidated` event
- The worker-owned loopback MCP server accepts one Claude-stub `tools/call`,
  uses the host credential, and emits start/stop lifecycle logs while the
  generated child configuration contains only its endpoint capability
- The child receives a runtime-owned `HOME`/`GH_CONFIG_DIR`, no raw GitHub or
  Linear credential, no broker secret, and no inherited Git credential helper
- The successful worker lifecycle fetches and pushes the assigned branch through
  an authenticated smart-HTTP remote after the agent turns complete, observing
  authenticated upload-pack and receive-pack advertisements plus the
  receive-pack RPC. This exercises the shared Codex Git credential helper for
  the Claude runtime; unit fixtures additionally prove a child-mutated `origin`
  and executable pre-push hook cannot affect or observe the credential-bearing
  transport

### 6. Check logs

```bash
# Orchestrator logs
docker compose -f docker-compose.e2e.yml logs symphony-e2e

# Event log (structured NDJSON, tmpfs by default)
docker compose -f docker-compose.e2e.yml exec symphony-e2e sh -c 'cat /e2e/work/test-repo/.runtime/orchestrator/projects/*/runs/*/events.ndjson'

# Host mirror log (when the events override is enabled)
tail -f evidence/runs/*/events.ndjson

# Worker log (only stderr is captured)
docker compose -f docker-compose.e2e.yml exec symphony-e2e sh -c 'cat /e2e/work/test-repo/.runtime/orchestrator/projects/*/runs/*/worker.log'
```

### 7. Cleanup

```bash
docker compose -f docker-compose.e2e.yml down
echo "[]" > e2e/fixtures/issues.json
rm -rf evidence
```

## Understanding Key Behavior

### Worker Lifecycle in E2E

```
idle → [inject issue + refresh]
     → dispatching (git clone ~3-5s)
     → running (stub worker ~7s for happy scenario)
     → retrying/continuation (issue still in active state)
     → [remove issue]
     → retrying/failure
     → [due retry + tracker recheck confirms issue missing/non-actionable]
     → released
     → idle
```

- When a worker exits, the orchestrator checks the issue state to decide the retry kind
  - Issue still in an active state → `continuation` retry
  - Issue missing or in a terminal state → `failure` retry
- The stub worker does not change issue state, so this behavior is expected

### Predefined Fixtures

| File                                       | Purpose                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `e2e/fixtures/happy-path.json`             | Single issue (state: Ready)                                                  |
| `e2e/fixtures/multi-issue.json`            | 3 issues (concurrency test, concurrency_limit=2)                             |
| `e2e/fixtures/blocked-issue.json`          | Adapter-derived non-dispatchable issue with best-effort `blockedBy` metadata |
| `e2e/fixtures/dispatch-start-failure.json` | Poison first candidate followed by a healthy dispatch candidate              |
| `e2e/fixtures/non-dispatchable.json`       | File-tracker issue with `dispatchable: false`; must not dispatch             |
| `e2e/fixtures/terminal-candidate.json`     | Closed source issue left in active Project status                            |

### Predefined Scenario Documents

| File                                                    | Scenario                                                                                                                                                                                                                                                      |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `e2e/scenarios/01-happy-path.md`                        | Issue dispatch → worker completion → lifecycle observation                                                                                                                                                                                                    |
| `e2e/scenarios/02-multi-issue.md`                       | Verify concurrency limit                                                                                                                                                                                                                                      |
| `e2e/scenarios/03-stall-detection.md`                   | stall → SIGTERM → retry                                                                                                                                                                                                                                       |
| `e2e/scenarios/04-fail-retry.md`                        | Failure → retry scheduling, GitHub quota waits, Backlog recovery and partial GitHub state refresh                                                                                                                                                             |
| `e2e/scenarios/05-before-remove-hook-failure.md`        | Verify a `before_remove` hook failure does not block workspace cleanup                                                                                                                                                                                        |
| `e2e/scenarios/06-retry-title-preservation.md`          | Issue title preservation during retry/recovery                                                                                                                                                                                                                |
| `e2e/scenarios/07-release-missing-retry.md`             | Release a missing retry queue instead of restarting                                                                                                                                                                                                           |
| `e2e/scenarios/09-linear-sandbox.md`                    | Verify Linear sandbox lifecycle, confirmed per-turn state reads, dirty-workspace recovery, and reconciliation edge cases                                                                                                                                      |
| `e2e/scenarios/10-http-auth-hardening.md`               | Verify HTTP localhost default binding, bearer auth gating, and state redaction                                                                                                                                                                                |
| `e2e/scenarios/10-orchestrator-tracker-state.md`        | Verify tracker API authorization, rejection, concurrency and retired payload dispatch pause                                                                                                                                                                   |
| `e2e/scenarios/12-transition-comment-race.md`           | Verify transition intent changes tracker state without orchestrator-authored comment metadata                                                                                                                                                                 |
| `e2e/scenarios/13-api-progress-convergence.md`          | Verify confirmed API lifecycle progress persists as a successful run without workspace mutations                                                                                                                                                              |
| `e2e/scenarios/13-standalone-project-model.md`          | Verify first-run doctor guidance and the standalone project model (project `.env`, MCP, skill staging, workspace, branch isolation and runtime caps) — `pnpm e2e:standalone-project`                                                                          |
| `e2e/scenarios/14-dispatch-start-failure-isolation.md`  | Verify one candidate's pre-spawn failure records retry state without starving later candidates                                                                                                                                                                |
| `e2e/scenarios/15-terminal-candidate-reconciliation.md` | Verify a closed issue in active Project status converges to `Done` without worker dispatch                                                                                                                                                                    |
| `e2e/scenarios/16-packaged-runtime-entrypoints.md`      | Verify the built CLI's MCP dispatcher and Git credential helper subprocesses inside Docker                                                                                                                                                                    |
| `e2e/scenarios/19-required-label-routability.md`        | Verify required-label filtering cancels active runs without workspace cleanup and exposes the reason                                                                                                                                                          |
| `e2e/scenarios/20-agent-child-isolation.md`             | Verify first and resumed turn worker-token exclusion, unconditional child credential/config isolation, host-only MCP tools, and worker-exit Git publication                                                                                                   |
| `e2e/scenarios/17-registry-free-project-lifecycle.md`   | Verify packaged project start/status/stop use daemon PID records and project locks without creating an instance registry                                                                                                                                      |
| `e2e/scenarios/24-hook-configuration-fault.md`          | Verify a missing standalone-project hook is rejected before dispatch and its resolved path is reported                                                                                                                                                        |
| `e2e/scenarios/26-expected-target-local-stop.md`        | CP-08: verified graceful stop, replacement/PID-identity replay rejection, preserved ownership records, and forbidden-record assertion probe                                                                                                                   |
| `e2e/scenarios/28-bounded-local-reads.md`               | C09 CP-12/15: contained known-run streams, bounded history/text, append/EOF/reset, unavailable/expired/revoked reads, safe metadata and five assertion probes                                                                                                 |
| `e2e/scenarios/27-local-management-agent.md`            | C03 CP-01–04/14/15: real bundled local adapter, alias restart, invalid-workflow stop, replacement recovery, secret filtering, removal independence and fault probes                                                                                           |
| `e2e/scenarios/25-durable-publication.md`               | Verify durable local publication boundaries and default no-op CLI dispatch                                                                                                                                                                                    |
| `e2e/scenarios/28-fleet-enrollment-security.md`         | Verify private HTTPS/CSRF, durable enrollment, atomic exchange/revocation and reached forbidden-condition probes                                                                                                                                              |
| `e2e/scenarios/29-fleet-command-recovery.md`            | C07 CP-06/07/09/18/19: SQLite claim races, restart/lost-result recovery, ownership fencing, audited closure and 17 reached forbidden-condition probes                                                                                                         |
| `e2e/scenarios/29-otlp-lifecycle.md`                    | OT-03/10/11/12: gated/disabled startup, applied/pending HTTP status, duplicate reload warnings and recovery, health isolation, bounded shutdown, normal CLI YAML activation, safe doctor text/JSON, ambient OTEL startup/reload discard and eight E2E probes. |
| `e2e/scenarios/26-otlp-child-credentials.md`            | OT-09: disabled-policy exporter references stripped from captured workers/hooks/runtimes; shared auth names rejected without value resolution; audited enabled CLI startup completes one tick with code 0, applied telemetry and released locks               |
| `e2e/scenarios/30-agent-outbound-transport.md`          | C05: packaged foreground/TLS enrollment, exclusive sessions, first signal, restart/revocation, real orchestrator continuity and six reached forbidden-condition probes                                                                                        |
| `e2e/scenarios/31-macos-agent-service.md`               | C12 CP-22/23: native LaunchAgent retry, process-group isolation, stop/restart/crash/uninstall preservation, shared lock and five reached assertion probes; login/logout reported separately                                                                   |
| `e2e/scenarios/31-fleet-bounded-reads.md`               | C10 CP-12: HTTPS read admission/detail, actual C09 filesystem reads, history/expiry/offline/reset and nineteen reached forbidden-condition probes                                                                                                             |
| `e2e/scenarios/31-fleet-observations.md`                | C06: atomic inventory revisions, real enrollment/session/command composition, TLS publisher, freshness/restart, paging and tracker-scope warnings; 24 reached assertions and 22 isolated forbidden-condition probes                                           |
| `e2e/scenarios/31-agent-durable-executor.md`            | C08 CP-04–09/18/19: real agent journal, C07 ledger, separate agent/CLI processes, crash boundaries, deferred exit and replacement recovery; 27 reached assertions and nine forbidden-condition probes                                                         |
| `e2e/scenarios/31-linux-agent-user-service.md`          | C11 CP-22/23: retry/lock conflict, isolated project units, CLI continuity through service lifecycle and 20 fault probes; native and simulated evidence separated                                                                                              |
| `e2e/scenarios/35-fleet-environments.md`                | C15 CP-20/21: persisted setup, token fencing, authenticated zero-project success, responsive dialogs and keyboard/clipboard; 12 HTTPS and 25 browser assertions with matching artifact probes                                                                 |

## TC Writing Guide

E2E test cases follow this structure:

```markdown
# TC-XX: Title

## Setup

Start the container, prepare fixtures

## Steps

1. Inject issues
2. Trigger refresh
3. Poll state (with expected values)
4. Additional actions (removing issues, etc.)

## Expected

Expected behavior and state transitions

## Cleanup

Stop the container, reset fixtures
```

### Notes on Writing TCs

- **Timing**: workspace preparation (git clone) takes 3-5 seconds; worker execution takes scenario-dependent time
- **Polling interval**: poll state at 1-second intervals, but set a maximum wait time
- **Issue removal**: after observing worker completion, always remove issues to avoid retry loops
- **STUB_SCENARIO**: pick the worker behavior matching the scenario (e.g. `STUB_SCENARIO=fail docker compose ...`)

### macOS agent service cases (C12)

[TC-31](e2e/scenarios/31-macos-agent-service.md) defines CP-22/23 and the separate
manual login/logout walkthrough. After `pnpm build`, run
`./e2e/run-macos-agent-service-e2e.sh` on macOS for native launchd, real
prepared-project preservation and five reached forbidden-condition probes.
Typecheck the independent peer fixture with the command in TC-31. Portable
`management-agent` tests cover configuration/lifecycle/error contracts and
mutation checks; they do not establish native OS acceptance. C05 Docker
`./e2e/run-agent-transport-e2e.sh` remains the applicable dependency scenario.

### Management protocol contract cases (C01)

These deterministic wire tests do not change integration runtime behavior or add a
Docker scenario. Run `pnpm --filter @gh-symphony/management-protocol test`; the
repository `pnpm test` gate includes the same files. The [package acceptance
matrix](packages/management-protocol/README.md#verification-and-acceptance-scope)
separates protocol evidence from future CP-01–CP-23 runtime/OS validation.

| Case                        | Automated coverage                                                                                                                                                                                                                                                          | Docker black-box confirmation                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| V1 peer wire contracts      | `packages/management-protocol/src/schemas.test.ts`: independent typed peer fixtures, UUID/UTC/sequence validation, inventory/body/run limits, session-scoped polls, claim replay/unknown closure, enrollment/first-signal states, log/read bounds and error/operator shapes | N/A: no HTTP, lifecycle, tracker or CLI runtime implementation in C01 |
| Approved protocol constants | `packages/management-protocol/src/constants.test.ts`: version, capacity/retention and stable HTTP error categories                                                                                                                                                          | N/A: pure constants                                                   |

C01 protocol rework regressions: `pnpm --filter @gh-symphony/management-protocol test` covers foreign/absent claim ownership (CP-19), revoked offline state (CP-20), required terminal evidence, chronological command/read intervals, and the strict submit-read response fixture. These are wire-boundary tests; no runtime or native-service validation is claimed.

### Fleet storage foundation cases (C04)

Run `pnpm --filter @gh-symphony/fleet-control-plane test` (also included in
`pnpm test`). The initial foundation adds no HTTP listener, worker lifecycle,
tracker integration or CLI runtime command. The HTTPS fixture below exercises
the library boundary through a real listener and process restart.

| Case                      | Automated coverage                                                                                                                                                                       | Runtime/OS scope                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| HTTPS configuration       | `foundation.test.ts`: loopback default, canonical HTTPS origin, rejection of insecure/non-origin/relative inputs                                                                         | Pure typed configuration                           |
| User-owned persistence    | Real temporary SQLite files: 0700/0600, symlink and unsafe sidecar rejection, durable reopen; foreign-owner check uses a deliberately mismatched expected UID against real file metadata | Host filesystem only; not native service isolation |
| Migration recovery        | Real SQLite: transactional rollback, contiguous migration ordering, idempotent reopen and future-schema rejection                                                                        | Host SQLite                                        |
| Peer transaction boundary | Real SQLite: commit, failure rollback, asynchronous-work rejection                                                                                                                       | Synchronous peer database ownership contract       |

### Fleet enrollment contract cases (C04)

`pnpm --filter @gh-symphony/fleet-control-plane test` includes these cases.
Peer tables belong only to an independent typed fixture; C04 knows neither their
schema nor their command/session algorithms. No native-process preservation
claim is made from fixture rows. The concurrent case runs actual C04 and C01
sources compiled into a temporary package on two independent SQLite connections
in separate worker threads. It does not require stale repository build output.

| Case                                          | Automated coverage                                                                                                                                                                 | Runtime/OS scope                                                      |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| CP-11 one-use exchange and scoped identity    | Reuse (including same request ID), concurrent exchange, wrong environment/agent/credential, verifier-only persistence                                                              | Real SQLite and actual protocol schemas                               |
| CP-11 transactional revocation                | Independent peer session fencing/unclaimed-command expiry; executing rows retained; rollback on peer failure and rejected asynchronous hook                                        | Library/peer database contract; no native-service claim               |
| CP-20 pending/expiry/regeneration/replacement | Reopen pending state without secret recovery, exact ten-minute expiry, old-token fencing, explicit revoke before replacement, fresh agent identity, awaiting-signal after exchange | Real SQLite                                                           |
| First authenticated signal                    | Current session-owner verification required; wrong/stale session rejected; zero-project environment can become online                                                              | Independent session fixture; session negotiation belongs to its owner |
| Invalid/recovery inputs                       | Invalid name/protocol/UUID/token, unknown environment, malformed credential verifier/token expiry; audit-write failure rolls back exchange and original token permits retry        | Deterministic fault injection on actual database                      |
| Durable audit                                 | Create/regenerate/revoke local-owner identity and exchange agent/request identity, mutation and audit commit together                                                              | Actual audit table; no raw secrets                                    |

### Fleet HTTPS access and restart cases (C04)

`browser-security.test.ts` covers canonical HTTPS configuration, private cookie
attributes, exact origins, malformed/duplicate cookies, cross-session CSRF,
expiry/revocation and bounded registry capacity. [TC-28](e2e/scenarios/28-fleet-enrollment-security.md)
uses a real TLS client with an ephemeral trusted certificate, actual SQLite and
an independent typed session/command fixture. Run `pnpm build`, then
`node e2e/fleet-enrollment-e2e.mjs` and `node e2e/fleet-enrollment-mutations.mjs`,
or `./e2e/run-fleet-enrollment-e2e.sh` for Linux Docker. Every assertion prints a
reached marker; eight copied-artifact mutations must fail their reached assertion.
Native macOS runs and Linux container runs are distinct evidence. Neither claims
native systemd/launchd isolation or preservation of actual managed processes.

### Local intent observation (SL05)

| Scenario                                        | Unit coverage                                                                                           | Docker procedure                                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Offline alias stop and live alias start (#1069) | `intent.test.ts` and `registry.test.ts` cover startup, watch, polling, migration and concurrent writes. | After the Compose build run `docker run --rm --network none -i "$SYMPHONY_E2E_IMAGE" node --input-type=module < e2e/agent-local-intent.mjs`. Expect REACHED and PASS for the two-cache stop and alias watch. Changing the fixture origin to agent must fail at REACHED. |

### Local management adapter contract cases (C03)

Run `./e2e/run-management-agent-e2e.sh` for the isolated Linux Docker contract and
six forbidden-condition assertion probes. Run `node e2e/management-agent-contract.mjs`
after `pnpm build` to report actual host OS evidence separately. See
[TC-27](e2e/scenarios/27-local-management-agent.md) for scope and assertions.
Native service installation/isolation remains outside this local adapter slice.

### Bounded management read cases (C09)

Run `./e2e/run-bounded-read-e2e.sh` for isolated Linux Docker evidence and five
forbidden-result probes with named assertion readback. Run
`node e2e/bounded-read-contract.mjs` after `pnpm build` for actual host OS evidence
separately. [TC-28](e2e/scenarios/28-bounded-local-reads.md) covers CP-12/15 and
applicable U04/U07 retained history and log follow/reset paths through the bundled
CLI factory, an actual daemon and independently persisted store records. Native
service isolation and offline HTTP/UI behavior are outside this slice.

### Agent outbound session cases (C05)

Run `pnpm --filter @gh-symphony/management-agent test` and
`pnpm --filter @gh-symphony/fleet-control-plane test`, included in `pnpm test`.
`transport.test.ts` uses a real trusted TLS peer; `sessions.test.ts` uses actual
C04 enrollment, real SQLite and an independent typed projection table.
`foreground.test.ts` verifies receipt-independent reconnect, concurrent heartbeats,
pacing, sequence reset and bounded paging through an independent v1 peer.
Regression cases also cover restart/expiry before the first authenticated signal
(remaining awaiting-signal) and transient failures in initial/heartbeat snapshots
or delivery handlers (sanitized diagnostics, backoff and fresh snapshot recovery).
The real C05/C07 composition case verifies current-session claim fencing and
ownership transfer; foundation cases preserve populated v2 lifecycle data on the
v3 session upgrade and reject reopening it with version-2 migrations.

After `pnpm build`, run `node e2e/agent-transport-e2e.mjs` for host evidence and
`./e2e/run-agent-transport-e2e.sh` for Linux Docker. TC-30 runs separate foreground
and HTTPS peer processes plus a real prepared-project CLI daemon. Six forbidden
conditions must reach and fail their assertions. Report actual macOS/Linux
container evidence separately; this is not native systemd/launchd isolation or
service lifecycle validation.

### Agent durable executor cases (C08)

`pnpm --filter @gh-symphony/management-agent test` covers real private journal
files, restart of the registry owner, concurrent effect-marker writes, immutable
claim/target/result boundaries, foreign identity and unsafe/corrupted files.
`executor.test.ts` exercises the actual journal and lifecycle adapter against an
independent typed durable claim/result peer. It covers lost responses, duplicate
delivery, authoritative server expiry, agent/server clock skew in both directions,
marker-only crashes, unknown resolution,
readiness/exit/lock evidence, runtime replacement and same-agent ownership
transfer. Foreground tests cover locked-registry handler composition and recovery
on empty polls. [TC-31](e2e/scenarios/31-agent-durable-executor.md) runs the
bundled executor/journal against real C07 SQLite storage and separate real
agent/CLI daemon processes. After `pnpm build`, run
`node e2e/agent-executor-e2e.mjs` and `node e2e/agent-executor-mutations.mjs`,
or `./e2e/run-agent-executor-e2e.sh` for isolated Linux Docker. Nine actual
durable/runtime forbidden conditions must reach and fail their named assertions.
Report actual host OS separately from container results. Session/project truth,
deadline clock advancement and the deferred-exit driver are explicit fixtures;
native-service isolation and fleet HTTP/UI acceptance remain outside C08.

CP-03 regression (#1050): C08 composition also reports an invalid workflow for a
real running daemon, rejects fleet start, rejects an unverified stop without a
signal, and completes verified fleet stop only after exit and released locks.

### Fleet lifecycle command recovery cases (C07)

`pnpm --filter @gh-symphony/fleet-control-plane test` includes real enrolled
credentials, independent typed project/session fixtures, reopen, invalid inputs,
capacity, deadline/replay, explicit closure, history, result conflicts, CP-10
clock-skew reconciliation with authoritative receipt time, audit
rollback and retention (including 90 days after late result receipt).
[TC-29](e2e/scenarios/29-fleet-command-recovery.md) defines CP-06/07/09/18/19.
After `pnpm build`, run `node e2e/fleet-commands-e2e.mjs` and
`node e2e/fleet-commands-mutations.mjs`, or
`./e2e/run-fleet-commands-e2e.sh` for isolated Linux Docker.
Separate processes/SQLite connections race authoritative expiry and claim;
an independent durable agent-journal fixture supplies receipt/effect/result
boundaries. Every assertion prints its reached marker; 18 isolated mutations
prove forbidden conditions fail. Report macOS tests and Linux container tests
separately. These are ledger/protocol integration checks, not native OS
orchestrator lifecycle or production agent-journal acceptance.

### Clean OTLP package boundary cases (OT-03/OT-13)

`pnpm --filter @gh-symphony/cli test:package` installs the built tarball outside
the checkout with `npm install --omit=dev --ignore-scripts`. It imports the lazy
SDK chunks in fresh processes, then uses an ESM loader to reject SDK evaluation
by `--version` and the idle worker entry. Ambient OTLP endpoint configuration is
present; run identity variables are removed from the worker probe. Existing MCP,
management and credential-helper checks execute from that same installation.
This is a package reachability test. The separate
`packages/cli/scripts/otlp-package-audit.mjs` audit adds 30 counterbalanced clean-install
startup/RSS samples per build, healthy/slow/down offer latency, disabled startup SDK and
connection guards, and packed doctor network/credential checks. See the CLI
README for arguments and baseline preparation. `package-performance.test.ts`
guards the review thresholds and `index-otlp.test.ts` guards public probe flag
forwarding. `start.test.ts` checks the capability/release composition;
`status.test.ts` checks applied/pending rendering in single-shot and TTY watch. `otlp-runtime-audit.mjs` exercises the installed H capability, authenticated
Logs/Metrics exports and release Resource, pending disable/endpoint reload,
invalid last-known-good/revert, shared shutdown deadline, and 30 full reconciliation
ticks per disabled baseline/candidate and enabled healthy/slow/down receiver.
The final audit uses `--production-cli` to assert normal YAML-enabled startup.
The default library guard stays off. Collector dogfood receipt is a separate Epic gate.

The packed OTLP audit also starts a TCP peer that stalls TLS and verifies both
probe timeouts and doctor process exit within five seconds (three-second probe
budget plus CLI startup allowance).
Its disabled startup loader rejects diagnostic-module evaluation as well as SDK
evaluation, so status/probe initialization cannot enter the startup benchmark.
Startup sampling counterbalances pair order: thirty fresh processes per build,
with each build first in fifteen pairs. The report records the complete order;
the audit rejects an unbalanced schedule without discarding timing outliers.
`otlp-host-context.test.ts` checks diagnostic CPU/load/memory snapshots. The audit
retains chronological sample timestamps and before/after host context without
using them in gate decisions. For shared-host repeatability and identical-build
negative controls, follow the CLI README's startup repeatability procedure;
retain every failed report and report macOS separately from Linux.

### Fleet observation and inventory cases (C06)

`pnpm --filter @gh-symphony/fleet-control-plane test` includes real C04 enrollment,
C05 sequence/authentication and C07 command invalidation on SQLite; atomic/partial
membership, rejected pages/identities/capacity, rollback, clock skew, snapshot/run
retention, restart, scoped paging and normalized advisory warnings. Publisher
unit cases in `management-agent/src/inventory.test.ts` use the real canonical
registry and independent identity/reader fixtures, including leak canaries and
outage/removal recovery. Protocol tests cover additive optional query projection
fields while accepting prior v1 aggregate fixtures.

[TC-31](e2e/scenarios/31-fleet-observations.md) defines the owned CP and operator
walkthrough cases. After `pnpm build`, run `node e2e/fleet-observations-e2e.mjs`
and `node e2e/fleet-observations-mutations.mjs`, or
`./e2e/run-fleet-observations-e2e.sh` for isolated Linux Docker. The independent
TLS peer and actual bundled publisher reach 24 assertions; 22 isolated artifact
mutations must reach and fail their intended assertion. Actual macOS evidence
must be reported separately from Linux/container simulations, production fleet
HTTP/UI assembly and native-service acceptance.

### Linux agent user-service cases (C11)

Run `node --test e2e/lib/json-journal.test.mjs` to verify that polling retries
missing/truncated fixture journals and observes the next complete result. The
Docker C11 runner includes this deterministic journal-race regression.

Run `pnpm --filter @gh-symphony/management-agent test`; the root `pnpm test`
includes these cases. `linux-service.test.ts` verifies absolute paths and
systemd quoting, linger/user-manager diagnosis, failed-install retry, foreign
unit rejection, vendor type-wide drop-in acceptance versus targeted/user override
rejection, XDG and legacy/hybrid cgroup diagnosis, lifecycle targeting and preserved data. `linux-launcher.test.ts`
uses an independent typed OS-command peer to exercise retained oneshot startup,
cgroup separation, failed execution, deadlines, credential filtering and unique
unit names. Real filesystem cgroup-event fixtures additionally verify empty
retained-unit reclamation, populated/replaced/uncertain unit preservation and
cleanup failure isolation. TC-31 simulation adds two reached cleanup assertions
and matching forbidden-condition probes. The subprocess test runs real Node children for bounded output,
timeout and failed-spawn behavior. These are filesystem/process/OS-contract
simulations on the host; they do not claim native systemd acceptance.

CP-22/23 native acceptance requires a Linux systemd 254+ user manager and unified
cgroup v2: start a real prepared project through the bundled C03 adapter from
inside the actual agent service, read both control groups and project process
identity, then stop/restart/uninstall the agent while verifying the project stays
alive and its identity/registrations/journal remain intact. Exercise the same C05
owner lock from a conflicting foreground process. Keep native OS evidence
separate from ordinary Linux container simulations; a container without a real
user manager cannot establish OS lifecycle isolation. Run `node e2e/linux-agent-service-e2e.mjs --simulate` and
`node e2e/run-linux-agent-service-probes.mjs --simulate` for host contract evidence,
or `./e2e/run-linux-agent-service-e2e.sh` for Docker. The Docker runtime image
includes both C11 programs, so this runner checks the packaged CLI and all
20 forbidden-condition probes inside Linux. Run both Node commands with
`--native` on a prepared Linux operator account for actual systemd acceptance;
the native runner refuses to replace a preexisting agent service.
[TC-31](e2e/scenarios/31-linux-agent-user-service.md) specifies all normal, invalid,
recovery and reached-probe cases. Docker preflight 69 is the documented worker
exception; native preflight 69 records unavailable native acceptance, which must
be confirmed separately before release.

### Fleet bounded read service cases (C10)

`pnpm --filter @gh-symphony/fleet-control-plane test` covers independent read
capacity alongside an actual lifecycle command, exact expiry, receipt-time
completion, detail/run matching, UTF-8 request limits, reset preservation,
canonical nested JSON replay (array order preserved), serialized log metadata
bounds, detached detail methods, offline/restart outcomes, retained-registry admission and
fail-closed synchronous authentication. `read-routes.test.ts` exercises actual
C04 CSRF sessions with independent SQLite project/session tables and structured
202/200/400/401/409 responses. No native service isolation claim follows from
these tests. [TC-31](e2e/scenarios/31-fleet-bounded-reads.md) adds actual C09
filesystem composition through trusted HTTPS plus twenty copied-artifact probes.
Run `node e2e/fleet-reads-e2e.mjs` and `node e2e/fleet-reads-mutations.mjs`
after `pnpm build`; `./e2e/run-fleet-reads-e2e.sh` supplies isolated Linux Docker.
Report native host and container evidence separately.

## C16 fleet projects and runtime detail

| Case                                                                                                                               | Executable evidence                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TC-33 — fleet identity, filtered paging, fresh-only totals, historical detail, offline actions, escaped inventory and local assets | `node e2e/fleet-projects-e2e.mjs` (11 reached assertions), `node e2e/fleet-projects-mutations.mjs` (11 isolated forbidden-outcome probes); `./e2e/run-fleet-projects-e2e.sh` for Linux Docker |

After building, the C16 black-box fixture mounts the actual read-only dispatcher
on a loopback HTTP test listener with actual C04 enrollment, C05 sessions and
C06 SQLite inventory. It covers the C16 presentation portion of CP-01/03/05/10/17
and U01/U04. Fixture host labels are not native OS acceptance. Production HTTPS,
native process exit/recovery, command history and log reading remain owned by
their consuming slices. Unit route tests additionally cover invalid workflow
with eligible Stop, empty/error/loading output, invalid IDs and input rejection.
For visual verification, check fleet and detail at 1440/1024/390px, including
keyboard form submission, no horizontal overflow, readable paths, local SVG
geometry, filter reset and historical offline labels. Native forms retain browser
keyboard behavior; no custom menu or focus trap is introduced.

## C17 fleet lifecycle confirmation and recovery

| Case                                                                                                   | Executable evidence                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TC-34 — stop impact, command states, stale eligibility, unknown closure, history and browser contracts | `node e2e/fleet-command-ui-e2e.mjs` (21 reached assertions), `node e2e/fleet-command-ui-mutations.mjs` (21 artifact probes); `./e2e/run-fleet-command-ui-e2e.sh` for Linux Docker; `node e2e/fleet-command-ui-browser.mjs` and `node e2e/fleet-command-ui-mutations.mjs --browser` for native Chromium (13 assertions/probes) |

[TC-34](e2e/scenarios/34-fleet-command-ui.md) specifies test-only Playwright setup,
all approved command/recovery states and extra admission/error scenes at 1440/1024/390, focus/validation/announcement checks,
local asset geometry, and exact reached-assertion mutation requirements. Dialog
changes require Linux Chromium evidence as well as any macOS run; TC-34 documents
the container setup. Route regressions cover stable multi-tab sessions and
UTF-8 closure limits before the second confirmation. Actual
C04/C05/C06/C07 HTTPS/SQLite composition uses independent process/result protocol
fixtures and a separately advanced C07 clock. Report actual host/browser OS
separately from Linux Docker. Neither run proves native lifecycle isolation.

### Shared CLI guided agent setup (C13)

| Scenario                                                                                                                                                                            | Executable evidence                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [TC-34 — guided agent setup](e2e/scenarios/34-agent-guided-setup.md): help/version, private token enrollment/resume, foreground lock, registration and Linux/macOS service recovery | `node e2e/agent-setup-e2e.mjs`, `node e2e/agent-setup-probes.mjs` (11 reached forbidden-outcome probes), `./e2e/run-agent-setup-e2e.sh` for Linux Docker |

`agent-input.test.ts` covers hidden raw-terminal input, cancellation/raw-mode
restoration and bounded stdin without echo. `agent-config.test.ts` uses actual
private files and rejects unsafe/symlinked configuration. `commands/agent.test.ts`
uses the real command parser and registry for public routing, token-argument
rejection and foreground conflicts. `agent-service.test.ts` composes actual native
service adapters and setup against independent typed OS peers for both platforms;
`agent-runtime.test.ts` composes actual inventory and bounded reads with a typed
independent peer. The added Linux service test proves deferred start under setup
ownership. Full `pnpm test` includes these cases.

After building, the black-box scenario runs actual compiled CLI processes,
HTTPS trust/enrollment and private persisted registry, then OS-command simulations
of both native adapters. Native host evidence must be distinguished from Linux
Docker simulation. This does not establish native OS lifecycle isolation,
complete fleet allocation/route assembly, browser interaction, or release dogfood
acceptance; see the TC and CLI composition-limit documentation.

## C18 run history and bounded logs

| Case                                                                                                                                     | Executable evidence                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [TC-34 — project/run/stream identity, bounded reads, rotation/truncation, Unicode, offline and recovery](e2e/scenarios/34-fleet-runs.md) | `node e2e/fleet-runs-e2e.mjs` (17 reached assertions), `node e2e/fleet-runs-mutations.mjs` (17 forbidden-outcome probes); `./e2e/run-fleet-runs-e2e.sh` for Linux Docker       |
| TC-34 browser — C14 keyboard/focus, historical text, read/session expiry and 1440/1024/390 layouts                                       | `node e2e/fleet-runs-browser.mjs` (23 reached assertions), `node e2e/fleet-runs-mutations.mjs --browser` (23 copied-browser/output probes); external Playwright setup in TC-34 |

C18 composes real enrollment/session/inventory/read services on a test HTTPS
listener with real registered filesystem logs. No API/read implementation is
mocked. Native host/Chromium evidence is reported separately from Linux Docker
composition, accelerated browser deadline and injected offline/cache lifecycle
events. Native service isolation, human assistive-technology and production
listener deployment remain outside this slice.

### OT-14 Collector receipt and outage

| Case                                                                                                              | Runnable scenario                                                                   | Evidence                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TC-34 / OT-14 — plain/authenticated Collector receipt, restart identity, endpoint interruption and graceful flush | `./e2e/run-otlp-collector-e2e.sh` ([procedure](e2e/scenarios/34-otlp-collector.md)) | Pinned Collector protobuf-derived Logs/Metrics JSON, per-phase dispatch/file/worker records, image/commit/config identity and 17 copied-evidence rejection probes; output directory printed by runner |

The runner uses standalone project/file-tracker/stub fixtures and no real agent
credentials. `node e2e/otlp/receipt-self-test.mjs` is a synthetic verifier test,
not receipt evidence. Only prerequisite preflight status 69 qualifies for the
unattended-worker exception above; post-preflight failures and status 125 do not.
Operator/CI receipt confirmation remains required before Epic closure, separately
from dogfood delivery proof.

C13 review regression: unknown local project removal must fail with
`project_unmanaged`, emit no success record, and preserve the allowlist.
The `unknown` forbidden-outcome probe reaches and rejects that assertion.

## C15 environments and connection UI

| Scenario                                                                                                                      | Executable evidence                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [TC-35 — persisted connection, token fencing, CP-20/21, zero projects and revocation](e2e/scenarios/35-fleet-environments.md) | `node e2e/fleet-environments-e2e.mjs` (13 reached assertions), `node e2e/fleet-environments-mutations.mjs` (13 compiled-artifact probes); `bash e2e/run-fleet-environments-e2e.sh` for isolated Linux Docker     |
| TC-35 browser — create/reopen/expiry/error/revoked, keyboard, clipboard and 1440/1024/390                                     | `node e2e/fleet-environments-browser.mjs` (26 reached assertions), `node e2e/fleet-environments-mutations.mjs --browser` (26 probes); `C15_BROWSER=1 bash e2e/run-fleet-environments-e2e.sh` adds Linux Chromium |

Use external Playwright and a local Chromium binary as described in TC-35. Test-only
`C15_*` variables do not configure the product. Report actual host OS, container
simulation and native service validation separately. This verifies the library
route/browser/service composition, not production listener assembly or native
systemd/LaunchAgent acceptance owned by C13.

### C23 production fleet listener composition

`pnpm --filter @gh-symphony/fleet-control-plane test` includes real HTTPS
composition in `src/server.test.ts`: browser environment creation, TLS trust,
agent enrollment/session/zero-project CP-21, restart fencing and durable
records; configured Host/Origin and missing-CSRF rejection; duplicate JSON;
occupied-port failure without fallback, unsafe storage and TLS diagnostics;
scoped command recovery and shutdown during an idle poll, plus bounded
shutdown of peers stalled before TLS negotiation;
real command claim/result and independent bounded-read delivery. The sole seeded
project record is C06's trusted mapping, since authenticated allocation belongs
to #1061. No server, authentication or service implementation is mocked.

`pnpm --filter @gh-symphony/cli test` includes fleet root/namespace help and
required file routing while preserving the per-project configuration directory.
Run `pnpm --filter @gh-symphony/cli test:package` to check a clean packed install;
the build must preserve prefix-only `node:sqlite` and ship local SVG assets and
the bounded-log browser script. The runnable fleet entry is `/runtime`, so pure
service imports retain their dependency boundary. Run
`bash e2e/run-fleet-environments-e2e.sh` to verify C15 compatibility and its
thirteen reached assertions/artifact mutations on Linux Docker. Report native
Linux/macOS foreground evidence separately from Docker and from native service
installation/lifecycle acceptance. The dedicated [TC-36 production listener scenario](e2e/scenarios/36-fleet-listener.md)
adds built CLI setup, real HTTPS/SQLite, first signal, shutdown/restart and trusted
reverse-proxy assembly:

| Scenario                                                                                     | Executable evidence                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TC-36 — production fleet listener and CLI, including exact unsafe data directory diagnostics | `node e2e/fleet-listener-e2e.mjs` (24 assertions); `node e2e/fleet-listener-mutations.mjs` (24 reached forbidden observations and twelve copied-artifact behavior probes); `bash e2e/run-fleet-listener-e2e.sh` for Linux Docker |

Actual built `agent setup` uses an isolated native OS-command peer, followed by
the actual installed agent entry against the production listener. This is
transport/setup composition evidence, not native systemd/LaunchAgent lifecycle
acceptance. The proxy fixture terminates TLS only; it never replaces fleet APIs.
The scenario prints actual platform and binary identity and deletes private test
credentials. See TC-36 for every named assertion, mutation and OS boundary.

### OT-09 disappearing exporter auth (#1095)

| Case                                                                                                      | Coverage                                                                                 | Docker confirmation                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enabled exporter auth removed after startup: invalid reload, LKG dispatch and stripped worker credentials | `service.test.ts`: `OT-09 %s dispatches with LKG after enabled exporter auth disappears` | [Auth removal TC](e2e/scenarios/34-otlp-collector.md#ot-09-auth-removal-regression-1095); `bash e2e/run-otlp-collector-e2e.sh` checks Collector transport and dispatch |

### Authenticated project identity allocation (#1061)

`pnpm --filter @gh-symphony/fleet-control-plane test -- src/project-identities.test.ts`
checks two enrolled environments with identical local IDs, repeated allocation,
credential/environment mismatch, expired/superseded sessions, reconnect stability,
revocation, unchanged awaiting-signal state, strict duplicate/foreign-field
validation and request bounds. These service tests do not establish installed
CLI acceptance. TC-37 supplies clean installed-package/fleet allocation evidence;
keep it separate from native service acceptance. Existing listener regression:
`node e2e/fleet-listener-e2e.mjs`; Docker: `bash e2e/run-fleet-listener-e2e.sh`.

| Scenario                                                                                            | Executable evidence                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [TC-37 — authenticated registered-project allocation](e2e/scenarios/37-agent-project-allocation.md) | `node e2e/agent-allocation-installed.mjs` (clean production install, actual fleet HTTPS peer, four allocation assertions); `C1061_ALLOCATION=1 bash e2e/run-fleet-listener-e2e.sh` for bundled Linux Docker variant |

TC-37 evidence is registered-project fleet integration; native service acceptance
remains separate. The C13 setup/service tests alone do not establish this gate.

### C21 multi-environment release gate

| Scenario                                                                                                                                   | Commands                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [TC-38 — two enrolled agents, prepared projects, listener crash and recovery, native service isolation](e2e/scenarios/38-fleet-dogfood.md) | After `pnpm build`, run `C21_DOGFOOD=1 node e2e/agent-allocation-installed.mjs` on both hosts and `bash e2e/run-fleet-dogfood-e2e.sh` for Linux Docker. |

TC-38 maps CP-01–23 and walkthroughs 1–10 to their evidence. Require a
successful installed run and the separate native service suite on each OS.
A simulator, Docker, a skipped prerequisite or a UI screenshot cannot satisfy
the native requirement. Keep release on hold until the session and operator
checks in TC-38 are recorded.

### State-scoped runtime profiles

| Scenario                            | Docker procedure                                                                                                                                                                    | Required evidence                                                                                                                                                                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TC-39 — state-scoped runtime switch | Run `./e2e/run-runtime-profiles-e2e.sh` with Docker. The file tracker moves a Claude issue from Ready to In progress during its turn while another issue holds the only Codex slot. | Check `runtime_profile_changed`, a continuation held by `runtime_concurrency_limit` with no second run, then a new `default` Codex run after the holder moves to Done. Both skill trees must be ignored and the same checkout clean before and after the switch. |
