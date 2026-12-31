# Architecture Map

Living document — maps the components (§3.1) and layers (§3.2) of the upstream
spec [symphony-spec.md](symphony-spec.md) to this repository's packages and
modules. When code moves, update the matching slice. The "why" lives in
[adr/](adr/), the "what to build" in [designs/](designs/); this document only
answers "where is it now".

The CLI exposes standalone orchestration through `project start`, `status`, and
`stop`. The former `repo` namespace is retained only as a non-zero deprecation
stub. Daemon respawn launches `project start` with an explicit project
directory; shared dispatch eligibility remains internal to the orchestrator in
`dispatch-eligibility.ts`.

As a local lifecycle extension, CLI `commands/start.ts` records the lock owner
and `OrchestratorService.instanceId` before daemon readiness. The service uses
that same UUID for publication and OTLP resources. CLI `local-project-runtime.ts`
resolves the canonical lifecycle directory for starts and preflight failures,
including workflow errors during standalone project derivation.
For enabled OTLP, CLI `project-lifecycle.ts` reads the prior instance before
replacement and supplies the classified stop reason. Orchestrator
`observability/lifecycle.ts` offers the records after provider creation and
before shutdown through the bounded queue in `observability/log-pipeline.ts`.

## Spec components → implementation (spec §3.1)

In the mandate columns, **none (extension)** identifies repository functionality
outside the upstream spec's scope; unlike **Implementation-defined**, the spec
does not require an implementation to select or document such functionality.
**Documented divergence** identifies behavior that the spec does cover but this
repository intentionally implements differently, with the cited rationale.

| Spec component       | Spec mandate                                                                                                                                                                                                        | Implementation                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workflow Loader      | **MUST** — discover, parse, validate, and reload `WORKFLOW.md` (§§5.1–5.2, 5.5, 6.2)                                                                                                                                | `packages/core` (`workflow/parser`, `workflow/loader`)                                                                                                                                    |
| Config Layer         | **MUST** — validate the effective configuration before dispatch (§6.3)                                                                                                                                              | `packages/core` (`workflow/parser` resolves per-field runtime/legacy timeout precedence, `workflow/config` exposes effective values), `packages/cli` (`config.ts`, global/project config) |
| Issue Tracker Client | **MUST** — provide the required adapter operations (§11.1); provider-native agent tools are **MAY** by inference because §11.5 does not require first-class orchestrator write APIs (no RFC 2119 keyword)           | `packages/tracker-github`, `packages/tracker-linear`, `packages/tracker-file` — contract is core's `OrchestratorTrackerAdapter`                                                           |
| Orchestrator         | **MUST** — enforce dispatch eligibility and concurrency (§§8.2–8.3)                                                                                                                                                 | `packages/orchestrator` (`OrchestratorService` dispatch loop, leases, retry, recovery)                                                                                                    |
| Workspace Manager    | **MUST** — create/reuse safe per-issue directories and run hooks (§§9.2, 9.4–9.5); population is **MAY** (§9.3); skill injection is **none (extension)**, retained to provide repository-defined agent tooling      | `packages/orchestrator` (`service.ts` directory lifecycle and hook dispatch, `git.ts` safety/branch helpers, `skills.ts` skill injection); project `after_create` hooks own population    |
| Agent Runner         | **MUST** — launch and drive the targeted Codex app-server protocol in the issue workspace (§§10.1–10.3); Claude print-mode support is **none (extension)**, retained to support an additional coding-agent provider | `packages/worker` + `packages/runtime-codex` / `packages/runtime-claude`                                                                                                                  |
| Status Surface       | **MAY** — human-readable status is optional (§13.4); the HTTP control surface is an optional extension (§13.7)                                                                                                      | `packages/control-plane` (HTTP API + auth), `packages/dashboard` (React SPA handlers)                                                                                                     |
| Logging              | **MUST** — expose failures and required issue/session context (§§13.1–13.2)                                                                                                                                         | `packages/core` (observability events and snapshots), `runs/<run-id>/events.ndjson`                                                                                                       |

## Layer slices (spec §3.2)

Each slice points at the current sources of truth for that layer. When a PR
touches a layer, check that its slice (and the linked documents) still holds.

| Layer         | Spec mandate                                                                                                                                                                                                                                                                                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Policy        | **Implementation-defined** — the repo-defined `WORKFLOW.md` prompt and team-specific ticket handling, validation, and handoff rules are the Policy Layer (§3.2); selected policy still **MUST** be documented where the spec leaves a choice (Normative Language)                                                                                                            |
| Configuration | **MUST** — parse, resolve, validate, and dynamically re-apply workflow configuration (§§5–6); tracker credentials **SHOULD NOT** reach agent children (§3.3), and adapters **MUST** declare authentication environment names (§5.3)                                                                                                                                          |
| Coordination  | **MUST** — apply the orchestration, polling, scheduling, reconciliation, and recovery contracts (§§7–8, 14); scheduler-state persistence and run finalization are **documented divergences** from §§14.3 and 8.6, retained for restart safety and bounded recovery                                                                                                           |
| Execution     | **MUST** — enforce workspace safety (§9) and, for Codex, the targeted app-server launch/turn contract (§10); Claude print-mode, workspace population, and skill injection are respectively **none (extension)**, **MAY** (§9.3), and **none (extension)**, retained to support an additional provider, implementation-owned population, and repository-defined agent tooling |
| Integration   | **MUST** — provide and document a normalized tracker adapter (§11); provider-native tools are **MAY** by inference because §11.5 does not require first-class orchestrator write APIs (no RFC 2119 keyword), while GitHub planning/approval behavior is **none (extension)**, retained for this repository's GitHub workflow                                                 |
| Observability | **MUST** — provide operator-visible failures and structured logging (§§13.1–13.2); runtime snapshots are **SHOULD** (§13.3), and human-readable/HTTP status surfaces are **MAY** (§§13.4, 13.7)                                                                                                                                                                              |

### Cross-layer Linear recovery safeguards

The Linear recovery fixes span several layers rather than belonging solely to
the tracker adapter:

- **Coordination:** `packages/orchestrator/src/service.ts` consumes the durable
  retry budget for dirty-workspace recovery, preserves recovery context on
  exhaustion, and releases the claim. Poll reconciliation persists a reset
  on any observed state change. Suppressed issues missing from the candidate
  list share the workspace state refresh by ID.
- **Observability:** The orchestrator includes exhausted issues in the
  suppression total and snapshot warnings rendered by `project status`.
- **Execution:** `packages/worker/src/turn-lease.ts` distinguishes permanent
  unsupported state reads from transient provider failures and retains
  diagnostics for the latter. This capability behavior is focused-test coverage
  because the Docker file tracker implements state reads.
- **Core and coordination:** `packages/core/src/workflow/issue-identity.ts`
  recognizes normalized `TEAM-123` branch and workpad evidence for safe
  dirty-workspace attribution; `packages/orchestrator/src/service.ts` consumes
  that evidence. Core and orchestrator unit suites are the authoritative
  coverage for this attribution boundary.
- **Configuration, execution and observability** — `packages/cli/src/runtime-readiness.ts`
  checks local commands and credentials for workflow validation and multi-profile
  doctor reports. Validation treats missing prerequisites as warnings.
  Doctor uses `packages/runtime-claude/src/preflight.ts` for bounded Claude
  version probes and the shared MCP configuration check. `packages/cli/src/commands/repo-explain.ts` uses the core
  `resolveRuntimeForState` resolver to display local policy without probing
  runtimes. These checks leave parsing and dispatch unchanged.
- **Configuration and execution** — CLI `doctor --fix` reuses the managed project
  check’s recovery choice. A lost local cache with valid policy goes through
  `project start --once`. Doctor leaves invalid policy for manual repair. Setup requires
  explicit consent to replace policy.
- **Configuration and integration:** `packages/cli/src/commands/doctor.ts`
  selects the Linear adapter for standalone `doctor --smoke` reads without a
  GitHub Project binding. This provider selection is focused-test coverage;
  [the Linear sandbox guide](../e2e/scenarios/09-linear-sandbox.md) is the
  separate live-provider acceptance procedure.

### 1. Policy — defined by the repo/project

- `WORKFLOW.md` (project folder) — prompt body and team rules
- Coordination passes the runtime profile selected at dispatch to the Policy layer. Prompt templates receive only its profile ID, kind, and model through `runtime`.
- Prompt policy can branch on the normalized lifecycle `execution_phase`; phase classification alone does not impose agent behavior.
- Land reads `WORKFLOW.md` and `.agent/skills/land/SKILL.md` at the verified base branch tip. The workflow controls CI, approval and merge rules. A successful lookup with no workflow selects the host-rendered prompt. A missing base skill selects the Land instructions embedded in the host prompt. The CLI generates these from the same template as the skill for Land and Merging states. Local skill files are never trusted. Land evaluates every page of head checks, requires all when none are marked required, and treats cancellations as failures unless a later attempt of the same job is verified. The CLI GitHub client reads default branch protection and rulesets for the `doctor` warning.
- Skill layers: global `~/.gh-symphony/skills/` + project `.agent/skills/`, with one set of resolved, repository-relative destinations across the default and named runtime kinds. Before copying, injection combines live worktree manifests under a lock and atomically replaces shared Git exclusions for the manifest and injected names (see Skill Layering in [configuration.md](configuration.md))
- Examples: [examples/](examples/)

### 2. Configuration — typed parsing and validation

- C23 runnable fleet file configuration: `packages/fleet-control-plane/src/runnable-config.ts` owns strict YAML loading, TLS material paths, fixed backend port and the loopback-only trusted-proxy boundary (#1089). It does not add a dependency to orchestration core.
- Fleet HTTPS origin, explicit private bind and absolute user-owned persistence configuration: `packages/fleet-control-plane/src/config.ts` (C04, #1008). This is independent of workflow configuration.

- C11 Linux service configuration: `packages/management-agent/src/linux-service.ts` owns absolute paths, user-unit rendering, identity-preserving installation recovery and linger/XDG/unified-cgroup diagnosis. C13 routes these commands through `cli/src/agent-service.ts`, using deferred install/start so the registry lock is released before native startup.

- macOS management service configuration: `management-agent/src/macos-service.ts` validates trusted absolute host paths/current UID and owns a private user LaunchAgent definition (C12, #1016).
- C13 guided setup: `management-agent/src/setup.ts` sequences enrollment and native service installation through a typed service port, preserves identity on partial failure and releases the registry lock before service startup. This repository-local Configuration/Integration extension leaves upstream orchestration unchanged.
- C13 host CLI configuration: `cli/src/agent-config.ts` owns strict private host-path JSON and `agent-input.ts` owns hidden/piped bounded token input; `commands/agent.ts` routes setup/enrollment, registrations and native services. `agent-entry.ts` is the bundled native foreground entry, distinct from the project web server. `agent-runtime.ts` composes existing session, journal/executor and bounded-read adapters. Its typed `AgentRuntimePorts.resolveIdentities` preserves the fleet-owned UUID allocation boundary; the default resolver calls the authenticated fleet allocation endpoint with the active foreground session, including after reconnect.

- Local management allowlist and enrollment persistence: `packages/management-agent` (C03, #1007), with canonical folder IDs and a user-only registry; the CLI remains responsible for workflow validation.
- The Integration Layer validates optional project supervision and command
  origins in `management-protocol`. Its session-specific schemas gate autostart
  delivery. The bundled agent journal preserves command origin and rejects
  unsupported operations on receipt and recovery.
- Management v1 identity, capacity, wire contracts and strict runtime schemas: `packages/management-protocol`, a dependency-free repository-local extension (C01, #1005; Epic #983). It preserves upstream workflow configuration ownership.

- Direct workflow creation and overwrite confirmation for both tracker types live in `packages/cli/src/commands/workflow-init.ts`.
- `WORKFLOW.md` front matter parsing and validation: `packages/core/src/workflow/`
  checks default and named runtime `auth.env` settings for empty lists, duplicate
  keys and malformed names, then checks each name against the child
  environment names defined in `packages/core/src/runtime/custom-child-env.ts`.
  Launch, exporter ownership, CLI readiness and doctor share credential name
  handling in `packages/core/src/runtime/credentials.ts`.
- Runtime kinds and their shared validation guard: `packages/core/src/workflow/config.ts`; the workflow parser and worker-channel provenance validator reuse the same catalog.
- CLI workflow validation: `packages/cli/src/commands/workflow.ts` reuses the
  core workspace-hook path diagnostics so local validation and execution
  preflight apply the same path syntax, resolution, and executable-file rules.
- Workflow `server.port` configuration and the `project start --port` / `--http`
  status-API options: `packages/core/src/workflow/`,
  `packages/cli/src/commands/start.ts`
- SDK-free owner-side OTLP resolution: `packages/core/src/workflow/otlp-resolver.ts`; explicit effective-environment input, precedence and transport validation, with secret-free diagnostics. Ambient resources are filtered through the shared
  resource identity policy, with key/reason discard notices; YAML remains strict
  and blank transport environment values fall through precedence. The orchestrator invokes it during startup and workflow reload validation; shared loaders never resolve credentials and exporter activation remains separate.
- Structural OTLP policy and reference provenance: `packages/core/src/workflow/otlp.ts`; shared parsing never reads exporter environment values or activates export.
- Shared lifecycle state normalization and execution-phase classification: `packages/core/src/workflow/lifecycle.ts`
- MCP declarations are resolved at the host boundary. Codex advertises adapter tools through dynamic-tool schemas without `config.mcp_servers`; Claude's worker starts a loopback HTTP MCP service and generates an `mcp.json` containing only its URL and ephemeral session capability. Repository/project subprocess entries are not exposed to either coding-agent child.
- Agent-child launchers share the core `AGENT_VISIBLE_SYMPHONY_CONTEXT_ENVIRONMENT_NAMES` allowlist for non-secret run and repository identity. Codex, Claude, and custom runtimes compose that context consistently, then remove adapter-declared tracker secrets and generic host credential plumbing at the final child boundary. Adapter declarations are authoritative for identifying the active tracker's credentials. As a deliberate defense-in-depth divergence from strict tracker-name ownership, core also retains the legacy GitHub and Linear names as an unconditional custom-child backstop: removing them would make previously unreachable credentials reachable when a declaration is absent or belongs to another tracker. New tracker integrations remain declaration-driven and do not require extending that compatibility backstop.
- State-based runtime selection is a repository extension. The core workflow parser validates `runtimes`, models, `agent.runtime_by_state` and `agent.max_concurrent_agents_by_runtime`. The resolver matches normalized active states and falls back to the top-level runtime (`default`). See [runtime profile configuration](configuration.md#runtime-profile-validation).
- The workflow parser preserves the default runtime’s credential names across profile selection. Worker and orchestrator factories pass those names, named profile declarations and configured provider variables to Claude and custom adapters. Claude keeps its provider sign-in names across collisions. The worker converts the single workflow `auth.env` name to a one-element list. After merging turn inputs, custom and Claude adapters preserve each selected name subject to host and tracker restrictions. Codex selects its OpenAI variables through the core allowlist.
- The orchestrator removes the operator API token from the worker environment at dispatch. Core filters the same token and worker-only `SYMPHONY_*` names before agent launch. Claude preflight restricts executable lookup and version checks to search and system paths, version manager directories and the asdf Claude version. It redacts shim failures with the core observability redactor. For mise, it retains known version messages and fully masked diagnostics. It maps common trust, installation, version, shim, parse and template errors to fixed guidance and uses a generic message for unknown errors. This keeps quoted source out of worker logs, doctor and workflow init. As a repository extension to §11.5, `packages/worker/src/worker-socket.ts` accepts tracker-state and assigned-branch publication requests on a per-run Unix socket. It supplies the worker identity and token upstream. Tracker decisions and Git publication remain orchestrator-owned.
- Both the worker and orchestrator pass the selected runtime model to Claude argv construction or set `SYMPHONY_AGENT_MODEL` after filtering the custom command environment. They remove any inherited value when the model is unset.
- Runtime launchers share the core child-home resolver and credential-strip contract, then prepare a private workspace-contained `HOME`/`GH_CONFIG_DIR`. Codex and Claude both apply that contract at their agent-child boundary; boundary tests verify every declared name is removed, while an injection-sourced test detects newly introduced Git-helper credentials without a stripping rule. GitHub polling, the host-owned `github_graphql` tool, and host Git publication consume the adapter-resolved direct `GITHUB_GRAPHQL_TOKEN`; legacy GitHub broker-only configuration does not enable publication. Provider authentication is direct: Codex accepts OpenAI variables or stages local `auth.json` with an empty refresh token. The orchestrator inherits the daemon’s `CODEX_HOME` unless the project overrides it. The Codex adapter serializes near-expiry host refreshes with an OS-backed lock and atomically replaces the host file, while Claude requires `ANTHROPIC_API_KEY` in bare mode and otherwise may stage local `claudeAiOauth`. Runtime launchers also link host Docker CLI plugins into a runtime-owned `DOCKER_CONFIG` without copying Docker credential configuration. Default custom commands receive only their declared `runtime.auth.env`. Host agent configuration, Claude MCP OAuth, tracker credentials, Docker registry credentials, and `gh auth` remain outside the child boundary.
- CLI global/project config, folder-addressed project runtime commands,
  project derivation, and cwd-first
  diagnostic selection: `packages/cli/src/config.ts`, `packages/cli/src/project-selection.ts`,
  `commands/project.ts`; doctor smoke diagnostics route Linear live issue selection through
  the Linear adapter while retaining the GitHub Project read path for GitHub-backed projects,
  where Project binding checks remain confined; `workspaceDir` is the
  issue-workspace root
- Folder-addressed project lifecycle commands: `packages/cli/src/commands/project.ts`, `commands/start.ts`, `commands/status.ts`, and `commands/stop.ts`. Daemon PID records and project locks remain the runtime liveness and ownership authorities; there is no separate host-global instance index. `packages/cli/src/project-start-lock.ts` composes the existing per-runtime-root lock with a `.gh-symphony-start.lock` identity lease in the canonical project folder, preventing starts through different runtime roots or process namespaces from owning the same accessible folder without restoring a mutable instance registry.
- Environment variables and `.env` loading order: [configuration.md](configuration.md)
- Workers start with the run directory as their process cwd. Runtime
  launchers do not discover `.env` from cwd; only the managed project `.env`
  enters the orchestrator's documented environment merge. The orchestrator
  snapshots that file after workspace hooks and uses the same snapshot for
  worker credential resolution, the missing-credential diagnostic, worker
  spawn, and a value-free persisted environment digest.
- `packages/core/src/observability/snapshot-builder.ts` copies that opaque
  project-environment digest into active-run status contracts, and the CLI
  status renderers label it without exposing environment names or values.

### 3. Coordination — the orchestrator

- For candidates and due retries, the orchestrator resolves the current tracker state to a profile and checks its cap alongside global and per-state limits. Running agents count against their recorded profile. A full profile leaves the issue waiting with `runtime_concurrency_limit`. Dispatch pins the profile ID, kind and model in the run record.
- When the worker reports `runtime_profile_changed`, the orchestrator records the event and schedules the standard continuation retry on clean exit. The tracker adapter supplies the state and owns no routing rules.
- The runtime profile extension persists state visits across retries and restarts.
  A switch that would revisit a state for the third time without progress
  suppresses dispatch until the issue changes. A progress report clears the history.
- The supervised lifecycle extension uses `packages/management-protocol/src/lifecycle.ts`
  to classify local exits from start, stop and exit records at a supplied observation
  time. This shared function owns no I/O and leaves upstream scheduling unchanged.
  The CLI owns atomic lifecycle files in `project-lifecycle.ts`. It records
  intent on a best-effort basis before delivery. A failed signal only removes
  the caller's request. A short-lived PID symlink serializes intent replacement
  and cleanup across processes. Signal delivery runs outside this lock.
  A failed preflight leaves a verified live owner's
  history intact. A later matching stop takes precedence over an earlier
  preflight failure. The CLI writes best-effort exits before
  releasing locks. The local management driver forwards the journal command
  UUID to the expected-stop socket. Status exposes only recognized reasons and
  start causes. A normal one-shot completion uses the local `completed` reason.

- Repository extension to dispatch eligibility (§8) for the GitHub transition contract (§11.5).
  The CLI checks local instructions in `tracker-payload-diagnostics.ts` and reports authenticated
  retired-field requests to `OrchestratorService`. The service verifies current run ownership
  and pauses new work and retries after consecutive rejections on distinct issues in a repository.
  The pause lasts for the daemon lifetime and appears in project snapshot warnings.
  Reconciliation continues. Tracker comments remain agent-owned.

- C23 fleet service assembly is a separate management-plane extension: `packages/fleet-control-plane/src/server.ts` composes enrollment, session, observation, command and read peers on one SQLite connection. It adapts C06 transaction-requiring target reads for C10 consumers and performs session recovery after successful bind. The observation service owns current inventory counts and retains unmanaged projects for historical listings. Startup recovers commands across the fleet. Each authenticated poll checks command deadlines through the environment/state index for that environment only. Neither fleet service nor agent becomes an orchestrator dependency.

- Fleet management command coordination is a separate repository extension:
  `packages/fleet-control-plane/src/commands.ts` (C07, #1011) coordinates
  lifecycle submission, atomic claims/expiry, per-project fencing and recovery.
  CP-03 workflow readiness gates start only; stop retains enrollment/session and
  availability gates plus C03 local process/expected-target verification.
  It neither schedules issue work nor enters the orchestrator dispatch loop.

- Dispatch loop, concurrency, retry, reconciliation: `packages/orchestrator/src/service.ts`.
  The effect-owning façade delegates bounded finalization and retry-record
  calculations to the pure, explicitly typed decisions in
  `packages/orchestrator/src/retained-decisions.ts`; queue ownership,
  persistence, events, metrics, and provider access remain in the façade.
- Before spawn, the orchestrator commits the running issue and its run ID.
  Turn leases and tracker authorization read that snapshot outside the reconcile
  queue. Dispatch and tracker diagnostic writes remain serialized.
  The worker reports exhausted first-lease transport retries through the
  `first-lease-unavailable` session exit classification. This repository's
  failure budget excludes that exit while retaining failure backoff.
- Worker spawn isolation: each worker process uses its persisted run directory
  as cwd while `WORKING_DIRECTORY` continues to identify the issue repository.
- Run records pair the spawning orchestrator's owner token with its project-lock
  process-start identity. Reconciliation protects a foreign-owned run only when
  the owner PID is live and that identity still matches; legacy records and
  unavailable identity probes remain fail-closed.
- A `retry_queued` orchestration record with a non-null `currentRunId` retains its
  concurrency reservation until it is restarted, released, or suppressed. Due
  reservations are reconciled after non-due active runs, then oldest due time
  first with stable issue-identity tie-breaking. A capacity-only requeue
  retains its original due time, so an already-waiting retry ages ahead of a
  retry that just ran; it still consumes neither failure budget nor retry
  backoff. Due reservations are excluded from retry-fire capacity accounting
  and count as running immediately after restart.
- The original retry remains active through `before_run`. Coordination retires
  it before saving the replacement, which stays retryable until the worker
  PID is saved. If a stop separates those writes, reconciliation restores
  the failed run named by the queued reservation. A failed launch can also
  leave the issue pointing to a prepared replacement as running. Recovery
  requeues that replacement if launch failed before acquiring a PID. This
  includes later retries that use normal dispatch after a previous failure
  cleared the current run ID. Both paths require no active successor and
  retain normal tracker and capacity checks.
- If the current run already records retry exhaustion, reconciliation
  releases its stale reservation and restores the recorded failure count
  and tracker state. It leaves the suppressed run terminal. Prepared runs
  have no start time until launch. Recovery ignores legacy start times on
  PID-less preparation records and retains accumulated execution time.
- The repository intentionally diverges from the upstream `on_retry_timer`
  pseudocode for rate limits only. Instead of incrementing the attempt on
  every failed refresh, Coordination treats a typed
  `TrackerRateLimitError` during retry refresh or worker-exit checks as a
  wait. It persists `trackerRateLimited` and `nextRetryAt` on the current run,
  aligning the due time of any existing retry reservation. Coordination
  caps both new and restored quota waits at 65 minutes and persists any
  correction so subsequent polls keep the same deadline. A completed worker
  resumes finalization without spending a deferral or accruing worker runtime.
  The GitHub adapter routes GraphQL quota errors inside HTTP 200 responses
  through the same rate-limit policy as HTTP 403 and 429 responses. The status retry queue
  surfaces both waits while preserving the original worker error on disk.
- This reservation behavior is an intentional repository-local scheduler
  divergence. After a confirmed transition out of an active state, the worker
  also receives a fixed 30-second clean-exit grace before reconciliation acts.
- The Codex usage pause is a repository-local extension to §8 dispatch
  eligibility and retry timing. Execution preserves the structured error code
  on the worker channel. Coordination records it on the run before final
  publication diagnostics can replace the error. `orchestrator/src/usage-limit.ts`
  stores a pause per login under the shared configuration root and uses an
  OS-backed SQLite lock to serialize pause replacement, probe claims and
  cleanup. Minute-precision messages expire after the displayed minute. A
  five-minute lookback keeps delayed clock-only reports on the correct date
  across midnight. A limit reported after its reset schedules a single shared
  probe in one minute. The daemon timestamps pause starts, reset changes
  and ends and warns once per unreadable record until a valid or missing
  file is observed.
  Only eligible workers claim a check. Any successful check since
  the latest exhaustion can clear the pause. This gate covers fresh
  and queued workers while reconciliation continues. The interrupted issue
  retains its attempt, failure budget and dirty-workspace recovery context.
  Project snapshot warnings report the reset and next check independently
  of tracker rate limits.
- Other failed runs with dirty-workspace recovery consume the same durable
  `max_failure_retries` budget as other worker failures. Exhaustion preserves
  the recovery context, releases the claim, and suppresses redispatch until an
  explicit tracker state change re-arms the issue; fresh polls and same-state
  tracker writes cannot silently reset the counter. Healthy continuation
  retries remain outside this circuit breaker. This bounded failure handling
  conforms to the upstream retry-safety model; its restart-persistent storage
  follows the repository-local persistence divergence documented below.
- Before counting slots, reconciliation releases legacy `claimed` entries
  without a run ID. If a saved `succeeded` run still owns a running or queued
  entry, reconciliation releases it and resets the failure budget just as normal
  completion does. It also finishes queue release for a matching suppressed run
  marked `canceled_by_reconciliation`. A canceled retry after a failed push
  retains phase `failed` and the `git_transport_failed` diagnostic. In either
  phase, an exhausted failure budget takes precedence over cancellation.
  Recovery restores the final count and suppresses redispatch until the
  tracker state changes, even when a worker reported cancellation. Active runs
  take precedence, and normal tracker eligibility gates redispatch.
- During graceful shutdown the orchestrator reserves the same attempt for
  workers it signals. The reservation retains the process ID until the worker
  group exits. Reconciliation runs `after_run` first so the final push includes
  commits created by the hook, even if the issue is now inactive. It publishes
  the assigned branch, reloads the result and records unfinished work before
  clearing the process ID. This lets
  terminal cleanup use the latest Git diagnostics. The orchestrator observes
  process exit independently of stderr closure
  so a prior failure follows normal backoff. Dispatch retains the queued
  retry through `before_run` and persists a retryable run before spawn. This
  uses the existing local persistence extension to Symphony §14.3.
- Tracker cancellation and confirmed completion release the tracker claim.
  The orchestrator keeps a surviving process ID on the run until group exit
  and counts it against dispatch and retry capacity. A replacement daemon
  asks a verified worker of a dead owner to stop and saves a shutdown retry.
  Stall and supersession also retain a surviving group. Stall failure accounting
  waits for exit. The last active state continues to count against its limit.
  The ten-second grace starts at the saved SIGTERM request time, falling back
  to shutdown retry or completion time for older records. Before SIGKILL,
  reconciliation checks group liveness, owner protection and the leader’s
  start identity. Linux uses boot ID and start ticks from procfs when available.
  A group signal probe includes unreaped children. Linux procfs and BSD
  `ps` state checks exclude zombies from child identities and release a group
  only when all observed members are zombies and the scan succeeded. Linux
  requires two zombie-only scans and treats a Z leader with surviving threads
  as live. The scans reduce the chance of missing a newly forked child.
  Existing ps records retain their format. While the leader matches, polls
  persist changes to child PIDs and start identities in the detached group.
  The daemon saves the stop time and children before SIGTERM, then merges
  children observed at leader exit. An unverifiable group after daemon loss
  stays visible as waiting without receiving a signal.
  After leader exit, escalation requires a direct probe confirming its absence
  and a matching saved member in the same group. A prior stop flag alone
  cannot authorize a signal after a restart.
  Snapshot warnings expose the wait through `project status`. This uses the
  same local persistence extension and preserves Symphony’s single-worker rule.
- Project workflow and polling policy load before tracker candidates are fetched. When workflow-hook execution is explicitly trusted, path-like `after_create` hooks resolve relative to the workflow source and are validated there; absolute hooks are also validated immediately. Relative run/remove hooks resolve from the populated issue workspace, so pre-start checks surface them as deferred and reconciliation validates them before a retained run restarts. A failure found by pre-dispatch or reconciliation validation is a project-level configuration fault rather than an issue retry; an initial workspace-relative hook execution can consume one retry because its populated path does not exist earlier. Without hook trust, enforcing validation is skipped because execution is a no-op, while `doctor` remains available as an advisory diagnostic. The scheduler then applies only the normalized `TrackedIssue.dispatchable` gate before loading issue-specific workflow or starting a worker. It does not encode provider assignment, repository-scope, label, or fork rules; each tracker adapter derives those rules and supplies an explainable `dispatchReason` with non-dispatchable candidates.
- Initial prompt rendering receives the execution phase derived from the configured planning and active states.
- Confirmed tracker transitions outside the configured active states are recorded on the active run with both their timestamp and independently persisted confirmed state; polling may update the run's current `issueState` but cannot rewrite which transition that run confirmed. When the canonical item becomes non-actionable, reconciliation gives the worker a bounded clean-exit grace only for that confirmed state; successful finalization then re-reads the current canonical state and preserves `succeeded` while it still matches the run's confirmation, even if a redundant exit-time Git publication reports a transport failure after the lifecycle transition. An unavailable final read persists a warning-level `run-finalization-deferred` event with a discriminated cause and defers classification for up to three consecutive reconciliation ticks; the third unknown read enters the existing failure-retry path so the run cannot remain pinned. The tick counter intentionally follows reconciliation opportunities rather than wall-clock time, so adaptive polling can stretch the elapsed grace window by up to the configured 10× poll multiplier while preserving a deterministic provider-read budget. A known active or non-actionable result resets the streak. This failure-retry treatment after a successful worker exit intentionally diverges from the upstream specification's normal-exit continuation retry: the repository prioritizes bounded finalization and eventual suppression when canonical state cannot be established, and retains the tracker cause in retry diagnostics instead of reporting a worker failure. Per-turn `state-read` requests do not reload or rewrite workflow snapshots.
- Before dispatch, active candidates carrying an adapter-provided terminal fact are converged to the workflow terminal state and suppressed from worker startup.
- Filesystem state store (`OrchestratorFsStore`), leases: `packages/orchestrator/src/fs-store.ts`.
  Claims, retry entries, and run records survive daemon restart; upstream
  Symphony §14.3 does not restore scheduler state. This is an intentional
  repository-local persistence divergence. Run inventory ownership is exposed
  through the core `OrchestratorStateStore`: new callers can query one
  `projectId`, while the legacy global inventory remains available during the
  staged caller migration. The filesystem implementation reads the requested
  project's encoded `projects/<project-id>/runs` directory plus compatible
  records from the legacy flat `runs` directory, filters authoritative
  `run.json` contents by project identity, and prefers the scoped record when a
  run exists in both layouts. Run-record inventory I/O is capped at eight
  concurrent reads for both APIs. This compatibility lookup does not migrate,
  rewrite, or delete legacy records; JSON remains the authoritative storage
  format.
- The repository's convergence lock is a coordination safeguard. A confirmed
  clean-workspace retry records its release on the completed run. For tracker
  updates in the same whole second as completion, dispatch requires the
  timestamp to advance from the last observation on the active run. Older
  records without that observation retain the strict timestamp check. Held
  candidates appear in project snapshot warnings with recovery instructions.
  Dispatch excludes claimed issues, including queued retries with a current
  run, before checking for locks.
- `OrchestratorService` owns run-query freshness during reconciliation. Each
  project tick takes one project-scoped historical inventory for cumulative
  token metrics, retry/convergence recovery, and unpublished-work evidence.
  After asynchronous reconciliation, dispatch, and post-suppression cleanup
  boundaries it reloads only
  known active/current run IDs and merges those records into the tick snapshot,
  so worker events remain visible without repeating history scans. Terminal
  cleanup consumes that scoped evidence snapshot, falls back to one
  project-scoped inventory when no snapshot is supplied, and re-reads only
  live-run candidates before applying identity-checked process liveness. The
  post-suppression refresh
  ensures publication failures and dirty-worktree evidence persisted during the
  same tick are visible before terminal workspace removal; startup cleanup similarly
  takes one project inventory. This deliberately avoids treating one immutable
  snapshot as fresh across asynchronous worker updates.
- Issue workspace records and directory lifecycle remain in orchestrator state. On first creation the orchestrator creates `<workspace.root>/<issue-key>/repository`, then runs the configured `after_create` hook before any Git-dependent setup. The project hook owns cloning, synchronization, and branch checkout; the generated default script implements a full clone plus assigned-branch checkout so the workspace can serve every reachable object to the host publication transport. The trusted population hook receives the host Git credential-helper environment for private clones, and the orchestrator verifies its resulting branch equals `SYMPHONY_ASSIGNED_BRANCH` before dispatch. Workflow regeneration migrates only the exact legacy generated no-op hook and preserves customized scripts. A failed fresh hook may remove the partially prepared workspace, while a reused workspace is never destructively repopulated. Terminal cleanup runs `before_remove` and removes the workspace directory without VCS-specific cache or worktree bookkeeping. This responsibility boundary follows upstream Symphony §§9.2–9.4. The repository-local hook runner still uses the `repository` subdirectory as its working directory instead of the workspace root described by §9.4; hook scripts should use the injected absolute workspace and repository paths rather than relying on cwd.
- The authenticated `/api/v1/assigned-branch/publish` action authorizes the current run and invokes the worker-owned Git transport from the orchestrator host, allowing the agent to publish before pull-request creation; worker exit invokes the same transport as a backstop. Once a worker has confirmed its issue's current terminal state, active-run reconciliation records success and skips its redundant host publication; terminal cleanup is deferred while that worker process remains live so exit transport cannot lose its cwd. Spawn failures fall back from empty stderr to the process error so transport diagnostics always state a concrete reason. A successful assigned-branch push is not a complete-publication claim when the worktree still has tracked or untracked changes: the worker records a bounded, dedicated `unpublishedWorktree` publication outcome with the pushed branch/commit and file lists while preserving successful transport status. Terminal and startup cleanup retain a workspace carrying either this outcome or a Git transport failure until recovery. This retention is an intentional repository-level divergence from upstream Symphony §8.6: unrecoverable unpublished agent work must not be destroyed by otherwise unconditional terminal cleanup.
- Worker convergence, identity, and profile checks share the worker’s Git environment allowlist with orchestrator workspace inspections and skill lookups. These commands use a temporary HOME and disable global and system Git configuration, hooks, and filesystem monitors. Repository clean filters can still run during status checks, so the allowlist excludes worker and daemon credentials. Publication uses the separate worker transport.
- `packages/orchestrator/src/git.ts` reads NUL-delimited Git status records for dirty-workspace recovery. Recovery records retain raw paths and use the destination for renames and copies. The Git summary shows both paths. Prompts, text status and the worker environment use `formatRecoveryPath` to quote names containing controls or line separators.
- Before worker startup, the orchestrator inspects every persisted checkout's current branch. When either a clean or dirty checkout names another issue, it leaves that checkout untouched and persists a stable fresh recovery workspace as the issue's active workspace for this and later dispatches, so worker identity preflight remains fail-closed without returning to the foreign branch or risking committed user work. Routing the same `workspaceKey` to a stable `<workspaceKey>-recovery` path is an intentional repository-local divergence from the upstream §§9.1–9.2 per-issue path and reuse contract: preserving a foreign-issue checkout takes precedence over reusing its configured path. Dirty-workspace recovery additionally emits a warning-level `recovery-dirty-workspace` event containing the retained path and branch. If the orchestrator-owned recovery checkout is later left on another issue's branch, it is repopulated in place; the operator-owned original remains untouched and recovery paths never chain. Dirty recovery inspection follows the persisted run workspace, while project status keeps warning about the original path and branch until it is clean. The prompt distinguishes that operator-visible retained workspace from the active checkout. The orchestrator does not attribute, quarantine, rename, delete, or fail the run because of the retained original's dirty state. Terminal cleanup removes the persisted active recovery workspace; the original dirty workspace deliberately remains operator-owned and requires manual cleanup after its contents are reviewed.
- Reload diagnostics in `service.ts` retain only the latest failed revision, one-line summary and warning time per repository. An unchanged failure gets a reminder after 60 seconds. A valid resolution clears the entry. Verbose stacks stay on stderr and never enter the workflow snapshot.
- Workflow source resolution (declared external/repo sources): `service.ts` + core workflow config. The file is defensively re-read on every reconciliation tick; no filesystem watcher is installed (an explicit upstream divergence documented in [ADR 2026-08-26](adr/2026-08-26-workflow-reload-divergence.md)).

### 4. Execution — worker and agent subprocess

The worker looks up the pinned profile in its own workflow parse. A kind or
model mismatch stops startup before the worker reports a runtime kind or
starts preflight. The dispatch record stays intact. After a successful turn, both worker loops check the
confirmed active state against that workflow. A different profile ends the
run cleanly with `runtime_profile_changed`, even for a model-only switch.
Starting a fresh session on continuation is a repository exception to the
same-thread recommendation in §7.1.

For state-based profiles the worker compares Git status, dirty file contents
and branch refs at run boundaries, including failed runs. It inspects nested
repositories and dirty submodules with the same restricted Git environment
and shared ten-second inspection budget. Before publication it reports whether
the daemon should clear the visit history. Failed comparisons clear it too.

The local `packages/management-agent` registry holds a process-identity heartbeat
lock for its canonical data directory, reusing the orchestrator lock contract.
On startup, before connecting, the foreground agent awaits the local lifecycle
scan. The CLI enumerates every runtime cache for the canonical folder. The
adapter watches each lifecycle directory and polls every five seconds even
during network outages. It selects the latest action before writing. A matching
stop takes precedence over its start across clock rollback, retaining the
original request time in the journal. Only a local CLI start allows an older
local stop to override a future desired timestamp. Starts from the agent CLI
or control plane retain timestamp ordering. Unusable stop evidence suppresses replay
of that start. Under the owner lock, the registry compares
event times against the latest desired state and persists accepted changes with
their local journal entries in one atomic rename. They stay outside the command
delivery queue and v1 inventory.
Configuration removal does not signal or delete project processes or runtimes.
`packages/management-agent/src/lifecycle.ts` serializes per-project operations,
requires consumer-owned durable stop-target persistence and independently verifies
readiness/exit/lock release through the CLI driver. `cli-process.ts` bounds calls
and strips management credentials from child environments.
C11 `linux-launcher.ts` implements the C03 native-service callback using a separate
retained systemd oneshot unit, reclaims empty retained units with invocation/cgroup
checks before launch, verifies disjoint cgroup v2 ownership and startup
execution status, and never propagates agent lifecycle operations to project units.
`linux-systemd.ts` owns bounded local OS subprocess calls.

On macOS the CLI driver creates
a separate project CLI process group. C12 `macos-service.ts` supplies the
structural C03 isolated-launcher port and disables launchd process-group cleanup
with `AbandonProcessGroup`. Service stop/restart/uninstall retain registry/journal
and project lifetimes; native launchd evidence is separate from portable tests.

C08's `management-agent/src/executor.ts` joins the journal to this adapter and
the typed command client. Receipt precedes claim; a synced marker precedes
invocation; saved results precede upload. Read-only reconciliation uses readiness,
the journaled stop target and exit/lock evidence. Per-project serialization keeps
effects isolated, and registry shutdown retains its lock through durable writes.
The foreground delivery factory supplies the locked registry/current-session
client and runs even on empty polls. Core dispatch and workflow policy remain
outside this management executor.

- Exporter credential ownership: `packages/orchestrator/src/exporter-environment.ts`
  uses core OTLP auth-reference provenance to strip final worker/hook environments.
  The orchestrator and `doctor` check tracker, default runtime and all named
  profile credential names even for disabled OTLP. Credential resolution stays
  outside worker parsing and shared workflow caches.
  Owner validation faults enter the invalid reload path before last-known-good
  persistence, allowing other active runs to reconcile.

The CLI owns expected-target local project shutdown in
`packages/cli/src/expected-stop.ts`, with lifecycle wiring in `commands/start.ts`
and `commands/stop.ts`. This Execution/Integration boundary is the explicit
repository-local management extension approved for Epic #983, C02 (#1006), not
an upstream Symphony scheduler change. Strict PID/OS identity, canonical-folder
and current PID/project/folder-lock checks reject replacements without effects.
The command router binds expected stop to the caller-selected folder and runtime
ID; cached project metadata cannot redirect it to a different process.
A private Unix socket binds the request to the live target; the server repeats
ownership checks and sends SIGTERM to itself through the existing graceful
shutdown handler. This avoids a caller-side check/kill PID reuse race.
New process titles carry a lifetime UUID before lock acquisition, making the
recorded OS identity unique even with second-resolution `ps` start timestamps.
Older daemons lacking the endpoint fail closed. Caller-side expected stop does not
remove records or declare remote completion after signaling; exit/lock-release
and replacement observation belong to the C03 local management adapter.
No management protocol, tracker policy, or fleet behavior is added to
`packages/control-plane` or orchestration core.

- Single-issue execution, approval workflow, hooks: `packages/worker`. The
  control-plane routes, including `/api/v1/state`, are served by
  `packages/cli/src/commands/start.ts` through `packages/control-plane`.
  The CLI build copies the Vite output into `dist/client`. Both foreground and
  daemon `--web` starts check the module-relative dashboard files before launch.
  API-only starts do not require the client.
- Worker run metadata uses the same core lifecycle phase resolver as orchestrator prompt rendering.
- When Git cannot inspect a due retry’s saved work, the orchestrator suppresses the run with its recovery context and releases the reservation. Candidate dispatch rechecks that checkout after the delay before starting a replacement. If the tracker state is unchanged, the replacement keeps the failure count. A failed launch increments it.
- The orchestrator orders tracker-state requests independently of reconciliation. Tracker and assigned-branch publication diagnostics merge into the latest run under a per-run write queue shared with lifecycle saves. Within a tick, lifecycle saves retain the resolved tracker item and the latest persisted event unless the lifecycle event has a strictly later timestamp and was absent from the tick’s prior snapshots. Completion preserves the latest Git transport failure across ticks, even when confirmed tracker progress makes the run successful. Tracker errors remain in the event log and cannot mask the failure. The daemon records publish results on both the run and its workspace. Before starting its final push, the worker emits a `finishing` heartbeat and stays in that phase until Git returns. The daemon persists `gitSyncPending` on the workspace before saving that heartbeat so startup cleanup can protect the checkout even when the worker exit was lost. The repository’s §8.6 retention exception also covers workers lost before the first push heartbeat. Before removal, the daemon checks for tracked and untracked changes and requires HEAD to match the workspace’s last confirmed `publishedHead` or be reachable from a local origin tracking ref. Inspection errors defer cleanup. Each Git inspection command has a ten-second timeout. Recovery and cleanup run `git --no-optional-locks status` so killing a slow check cannot strand an index lock. If the recovery status check fails, the daemon logs the unknown status and continues scheduling other issues without inferring dirty files. A failed recheck defers redispatch of the suppressed issue so its saved recovery context survives. Project status warnings identify the issue and reason for deferred cleanup or recovery, including unreadable retained checkouts. The service shares a 60-second delay across failed Git checks of the same resolved repository path. The delay starts when inspection fails and lives only in memory. A skipped check preserves the checkout and pending recovery. A successful check grants no permission for later removal. Cleanup always verifies Git again. Both explicit publication and the worker’s successful heartbeat (`gitSyncHead`) supply the pushed commit because the bare transport does not update tracking refs in the checkout. A clean publish or explicit worker sync clears stale workspace evidence. A successful run phase alone cannot clear it. Forced completion copies any remaining Git diagnostics to the workspace so reopening the issue and losing a second worker before sync cannot allow cleanup. Worker updates preserve that evidence until a heartbeat explicitly reports `gitSyncSucceeded: true` with the worker’s own worktree result. Older workers without this signal can leave a workspace retained until the next daemon publish. An inherited worktree snapshot yields to the latest publication evidence so terminal cleanup skips workspaces with unpublished files. A new lifecycle error or later event takes precedence over the tracker error. An unchanged snapshot error cannot roll it back just by changing status or advancing `updatedAt`. The tick uses in-memory write history without extra store reads. Finalization waits for pending writes for that run and applies any progress persisted during the tick before classifying the exit.
- Multi-turn convergence compares local workspace/HEAD progress and reads canonical tracker state through `/api/v1/tracker-state` before each turn after the first and again at the failure threshold. A confirmed state outside the workflow's active states completes the worker at the next boundary. Transient or malformed reads retain HTTP, provider, or exception diagnostics and fail closed only after the configured consecutive-failure threshold. A `403 tracker_state_requests_unsupported` response is a permanent adapter capability result: the worker warns once, excludes it from failure accounting, and skips between-turn tracker gates while continuing turns. At the convergence threshold, this permanent capability gap causes the worker to accept the local non-productive signal rather than continue indefinitely. Comments, PR pushes, and active-to-active transitions do not reset the local non-productive-turn counter. Each supported read uses the tracker adapter and may consume a live provider request (up to 19 per default 20-turn session, plus the threshold read).
- Runtime adapters: `packages/runtime-codex` (app-server protocol), `packages/runtime-claude` (print mode)
  - The orchestrator runtime factory and worker pass the optional Codex model separately from the command. The shared Codex launch plan appends the quoted override after tokenization.
- SDK-free token measurement origin: `packages/worker/src/index.ts` attributes the configured runtime kind after structural workflow parsing and starts with `tokenUsageMeasured: false`. Only a valid absolute token event changes that flag to true, including explicit zero; missing/invalid counts, generic `usage` maps and `last_token_usage` deltas do not qualify. `token-usage.ts` parses absolute counters; channel updates, heartbeats and turn outcomes carry additive provenance alongside existing session/turn deltas. Current Claude print result usage remains uninterpreted. Workers never resolve OTLP endpoint/header references or load an exporter SDK; stripped exporter secrets are not restored to start an agent. Legacy consumers may ignore these optional fields.
- Codex provider-native tools are snapshotted at worker session start, advertised through `thread/start.dynamicTools`, and executed in-process by the worker after `item/tool/call`; tool credentials and opaque issue context remain on the host side.
- Runtime-neutral GraphQL implementations: `packages/tool-github-graphql`, `packages/tool-linear-graphql`

### 5. Integration — tracker adapters (tracker-specific code lives only here)

- C23 `@gh-symphony/fleet-control-plane/runtime` owns the private HTTP(S) listener, trusted-proxy boundary, agent credentials, browser Host/Origin/CSRF route composition and bounded connection/store shutdown (including unfinished TLS handshakes). CLI `commands/control-plane.ts` only forwards the file; its build packages local browser assets. The per-project `control-plane` listener remains independent.

- C05 outbound runtime: `packages/management-agent/src/transport.ts` validates verified HTTPS messages, bounds bodies and correlates identity; `foreground.ts` holds the local registry lock and runs independent observation/poll loops with capped reconnect jitter. The published `@gh-symphony/cli/management-agent` entry is built from `packages/cli/src/management-agent.ts`. C06 `management-agent/src/inventory.ts` supplies the redacted current registry snapshot and consumes a typed server UUID resolver; command/read delivery remains a sibling port.

- C12 macOS OS adapter: `management-agent/src/macos-service.ts` executes absolute `/bin/launchctl` in the current GUI user domain, confirms load/removal and keeps user diagnostics; C13 `agent-service.ts` composes this adapter through the shared public commands.
- C10 bounded read integration: `packages/fleet-control-plane/src/reads.ts` uses
  synchronous project/session peers and C01 schemas, independently of lifecycle
  slots. `src/read-routes.ts` resolves C04 CSRF for read admission and dispatches
  browser read/detail routes; the private listener and shared agent transport
  remain consumer-owned. C09 supplies local filesystem reads.
- C05 fleet session owner: `packages/fleet-control-plane/src/sessions.ts` owns exclusive sessions, receipt-based renewal, sequence fencing and migration 3 on the C04 transaction boundary. Startup recovery fences persisted sessions without project process effects; its synchronous observation hook belongs to C06.

- Fleet lifecycle command integration: `CommandPeers` supplies synchronous
  project identity/readiness and authenticated current-session checks on C04's
  shared SQLite transaction. C07 composes unclaimed command invalidation with
  enrollment revocation; HTTP routing, inventory and agent journal/process
  effects remain consumer-owned.

- Fleet SQLite schema migrations, private filesystem checks and transaction boundaries: `packages/fleet-control-plane` (C04, #1008). Atomic one-use enrollment, credential authentication and revocation invoke peer-owned session/command writes in the same SQLite transaction. First-signal updates require the current session owner's verifier. HTTP consumers remain separate; this package does not dispatch workers or stop orchestrators.
- `packages/management-protocol` defines validated agent/fleet and operator transport boundaries without tracker, scheduler, HTTP or storage dependencies. The existing `packages/control-plane` remains the per-project server. The local `packages/management-agent` registry adds canonical allowlist inventory and typed lifecycle/reader boundaries. `packages/cli/src/management-local.ts` implements the concrete local driver and `createLocalReadAdapter` canonical-runtime read factory; `local-project-runtime.ts` resolves canonical folders through existing cached aliases and runtime ownership evidence. The CLI bundles this driver under the `management-local` module entry. C05 bundles `management-agent` with enrollment and the foreground HTTPS runtime; C04/C05 fleet services retain a separate store/session boundary. C06 `fleet-control-plane/src/observations.ts` owns server UUID allocation and inventory projection; route assembly and delivery execution remain sibling-owned. C11 adds the Linux user-service adapter and isolated launch context to the bundled `management-agent` export. C03 still rejects a service context without an explicit isolation boundary; C12 supplies the macOS user-service adapter and isolated launch context.

- Workspace cleanup and exhausted retry recovery opt into partial state observations with `allowPartialStateRefresh`. This repository extension to Symphony §11.1 reports unreadable records in `skippedItems` and project warnings. Only positive observations can trigger either action. GitHub accepts indexed missing or forbidden null nodes and skips cards missing their configured state. Request and pagination failures remain atomic. Scheduler, retry and active-run ID lookups retain the upstream strict contract because omission there can release a claim.
- GitHub Project V2: `packages/tracker-github` (including the adapter-owned linked-PR canonical-subject extension; opaque `nativeRef` data never crosses into orchestration). Source issue state and linked-PR metadata remain distinct from Project workflow status; candidate polling excludes terminal states and can include other non-terminal items. It derives GitHub assignment, repository-scope, pickup-label, and fork-PR eligibility as `dispatchable` with an explainable reason. Candidate listing applies the core pickup-label resolver after provider and blocker rules, before emitting the single `tracker-dispatchability-derived` event; label-only exclusions use `pickupLabel`, preserving earlier reason precedence. A nonempty reason breakdown also emits the event for wildcard repository scope without assigned-only mode; unscoped listings without exclusions remain silent. State lookups omit pickup policy, and candidate cache keys include it. State-list filtering preserves the exact malformed-item count and bounded diagnostic samples so startup cleanup remains observable.
- The GitHub tracker and GraphQL tool share Retry-After parsing in `packages/tool-github-graphql`. Numeric and HTTP-date delays are capped at one hour, including positive numeric overflow. Delays beyond the inline wait budget (60 seconds by default) yield a deferred retry deadline. A later exhausted primary quota reset still takes precedence.
- Tracker adapters expose state reads and mutations to the Coordination layer, but the orchestrator does not author issue comments. Status reports, blocker notices, and other tracker comments are worker-owned operations; GitHub approval-workflow comments remain in `packages/extension-github-workflow`.
- Linear: `packages/tracker-linear`; it derives provider-native assignment eligibility as the normalized `dispatchable` contract, serves adapter-native CLI smoke reads (`listIssues` / `fetchIssueStatesByIds`) for projects, confirms per-turn `state-read` requests from a fresh issue query, and exposes normalized Linear `branchName` values for dirty-workspace attribution without treating them as checkout refs. State-list normalization isolates recognized malformed-record failures with bounded `skippedItems` samples plus an exact `skippedItemCount`, while unexpected normalization failures and requested-ID refresh, transport, authentication, and pagination remain atomic; list metadata survives pickup-label filtering. The coordination layer treats a failed supplemental active-run refresh as cycle-local and continues dispatching valid list candidates without weakening the adapter's strict refresh contract. Candidate polling and startup cleanup report the exact omitted total and bound rendered identifier/reason samples. Optional malformed blocker identifiers fall back to `null` without hiding an otherwise valid issue. Its pickup labels still filter label-ineligible candidates from the list before dispatch, so they are not retained for explain surfaces as `dispatchable: false` records. This adapter-side label filtering is a repository-level divergence from the upstream scheduler-owned label boundary and differs from the GitHub adapter's retained, reason-bearing records. Linear transition requests are explicitly rejected because state mutation remains worker-owned through `linear_graphql`.
- File-based (E2E only): `packages/tracker-file`; fixtures may set `dispatchable` and `dispatchReason` directly to exercise the adapter-neutral scheduler gate.
- GitHub-specific planning/approval/PR-reporting extensions: `packages/extension-github-workflow`
- Compact adapter profiles: [GitHub Project](trackers/github-project.md),
  [Linear](trackers/linear.md), and [file](trackers/file.md). GitHub's
  synthetic `Archived` state is a GitHub-specific implementation choice, not
  normalized Symphony core behavior.
- Host-side tracker tools: provider adapters own advertised schemas and credentials,
  and receive normalized active-issue context that stays host-internal. Callers are
  responsible for narrowing documents; adapters do not infer or rewrite a target.
  Codex snapshots those schemas in its runtime plan; Claude snapshots them when its
  loopback Streamable HTTP MCP server starts.
- Tracker adapters also resolve tenant-scoped worker credentials from separate
  project and daemon scopes. The orchestrator injects only the selected values
  into the worker's explicit environment; adapter-declared secret names preserve
  the agent-child stripping boundary. Initial dispatch is skipped when adapter
  credential resolution is empty and the project status snapshot carries an
  operator warning; the worker repeats the provider-aware check before runtime
  launch as a defense-in-depth startup failure.
- Workflow-hook environment expansion is validated at the orchestrator boundary:
  allowlist entries must be valid uppercase environment names already present in
  the effective hook environment. Invalid or unknown entries fail the hook
  instead of being silently discarded; the allowlist does not cross the
  independently constructed agent-child boundary.

### 6. Observability — events and status surfaces

- Resource validation in `packages/orchestrator/src/observability/resource-validation.ts`
  uses the core resource identity policy for strict owner checks. Core filters
  ambient conflicts and overflow before these checks; lifecycle status refreshes
  discard diagnostics even when effective exporter settings stay unchanged.

- C23 fleet foreground startup emits `fleet-ready` and serves configured-Host `/healthz` only after successful bind and recovery. Configuration, storage, TLS and bind failures exit with contextual diagnostics, without port fallback. These fleet signals do not change orchestrator status or telemetry contracts.

Release measurement policy is repository-local: CLI audit scripts retain raw
startup/RSS/offer observations; `packages/cli/scripts/otlp-series.mjs` evaluates
the predeclared six-run platform series under the owner-approved #1084 median
startup policy. This tooling does not activate exporters or alter Symphony core
scheduling. macOS and Linux acceptance remain independent.

The orchestrator’s `@gh-symphony/orchestrator/otlp-validation` subpath exports
`validateExporterCredentialNames`, `resolveProjectResourceAttributes`, and typed
`OtlpValidationError` reasons. This SDK-free Observability boundary is shared by
runtime startup/reload and CLI doctor; it does not evaluate the signal SDKs or
network transports. Doctor maps typed failures to value-free remediation and
keeps unknown failures generic. This repository OTLP extension does not change
the upstream Symphony specification.

- CLI OTLP diagnostics: `packages/cli/src/otlp-diagnostics.ts` validates with the SDK-free core resolver and performs only explicitly requested enabled HTTP probes with a three-second budget per signal. `doctor.ts` exposes safe descriptors and outcomes; `status.ts` renders applied/pending settings and restart requirements. `logs.ts` consumes the shared event severity contract, preserving existing filters.

The [accepted OTLP ADR](adr/2026-10-19_workflow-owned-otlp-export.md) fixes this
Configuration/Observability extension boundary. The
[release checklist](reports/2026-10-19-otlp-release-verification.md) links OT-14
receipt, OT-15 delivery and owner-approved performance acceptance independently.

- Internal lifecycle owner: `packages/orchestrator/src/observability/lifecycle.ts` freezes startup transport settings, compares validated reload candidates privately (including header values), and exposes safe applied/pending descriptors. Disable edits retain the active startup provider until restart; revert clears pending state. Publication and shutdown failures remain isolated from coordination health. Shutdown stops offers and gives the owned pipeline one five-second deadline. The service initializes the SDK-free owner before dispatch and installs Logs at the existing post-append FS store boundary and Metrics at the committed snapshot/tick boundary. `observability/resource-validation.ts` applies provider resource limits before last-known-good persistence without loading the SDK. `observability/pipeline.ts` lazily composes both providers with one resource UUID, samples Logs loss deltas once into Metrics, and projects bounded per-signal diagnostics. Status uses an orchestrator-owned additive field preserved by existing readers; no core contract changes. The library production capability defaults off; audited CLI startup supplies the capability and its release version through H’s existing input. Tests may inject providers.

- C10 read observability: the ephemeral result registry retains terminal results
  for 60 seconds, marks pending reads expired at 30 seconds, and reports offline,
  removed, restarted or unknown results as unavailable. Receipt timestamps label
  cached content age; raw log text never enters fleet persistence. Historical
  views and no-store HTTP headers preserve the v1 result body. A synchronous
  transactional summary hook supplies validated newest-first summaries to the
  C06 projection owner; C06 retains merge/pruning ownership. Registry and payload
  caps bound retained memory without shortening accepted result retention.
- C15 environment UI (Integration/Observability): `fleet-control-plane/src/environment-routes.ts` delegates create/regenerate/revoke to C04 after browser session/Origin/CSRF validation. `environment-presentation.ts`, `environment-pages.ts`, `environment-styles.ts` and `environment-browser.ts` compose Graphite EnvironmentRow, ConnectionCard and SetupPanel over protocol records and inventory-owned counts. Inventory count failures degrade to unknown after mutations; C04 transaction policy owns regeneration/replacement. Tokens remain ephemeral; reads never recover them. C05 authenticated current-session signals own online state, independent of project count. The shared C16 page shell selects navigation/assets by workspace area. No per-project listener or scheduling behavior changes.
- C17 lifecycle presentation: `fleet-control-plane/src/command-pages.ts` renders typed command history, progress, recovery and confirmation compositions using C07 records separately from C16 process observations. Service-provided admission reasons supplement observation guidance. Closure keeps unknown outcome and audit metadata; superseded targets never imply replacement-process termination. The `command-routes.ts` private fleet dispatcher authenticates C04 CSRF, rechecks current admission guidance, delegates all durable mutations to C07 and enforces a separate expiring receipt for unresolved-closure review. `command-browser.ts` enhances native dialog focus, cancellation, announcements and validation. Forms carry intent, not an execution queue. This approved repository-local Observability extension leaves upstream orchestration unchanged. C07 validation blocks Start for an invalid workflow while preserving eligible Stop; C17 native forms use same-origin referrer policy without relaxing exact-Origin CSRF.
- C16 fleet project presentation: `fleet-control-plane/src/project-presentation.ts` maps C06 observations to environment-qualified widget data, historical labels, fresh-only workspace totals and advisory scope warnings. `project-pages.ts` and `project-styles.ts` render responsive Graphite fleet/detail widgets; `project-routes.ts` adapts the C06 inventory and enrollment directory to read-only routes on a consuming private fleet listener. Optional local links are explicit C17/C18 UI boundaries. Action reasons are presentation guidance; command authorization remains in C07/C17. This repository-local Observability extension adds no scheduler policy.
- C18 run/log UI: `fleet-control-plane/src/run-routes.ts` adapts C06 retained run inventory to Graphite history/log pages and a read-only connection projection; `run-pages.ts` reuses the C16 shell. The local `run-log-client.ts` browser bundle uses `log-read-client.ts` to submit/poll C10 reads with CSRF, one in-flight read and a total 30-second deadline. Native selection, explicit follow/reset, session-expiry reload guidance and historical offline content are browser concerns; no new listener or lifecycle actions are installed.
- C18 run/log state: `fleet-control-plane/src/run-log-model.ts` validates bounded C10 log results against a known run/stream selection, retains bounded Unicode text and historical timestamps, fences disconnected requests and requires explicit rotation reset. This browser-local Observability model adds no persistence or scheduler behavior; the consuming read transport owns request deadlines.
- C05 management connection observability: `management-agent/src/foreground.ts` emits sanitized online/retrying state and `fleet-control-plane/src/sessions.ts` records receipt-based first signal, sequence and host/version metadata. Agent clocks cannot determine freshness; core scheduling is untouched.
- C08 durable local execution evidence: `management-agent/src/journal.ts` persists command receipt, claim, effect marker, expected stop target, result and acknowledgment under the registry owner lock. Synced private-file replacement preserves replay fences across agent restart. This Execution/Integration/Observability management extension leaves dispatch and tracker policy in their existing layers.

- Bounded local management reads: `packages/management-agent/src/local-read.ts` (C09, #1013) projects run metadata and reads fixed contained streams through a trusted canonical-runtime resolver, with signed generation/byte cursors and a 256 KiB wire limit. This Integration/Observability management extension does not alter orchestration or the upstream specification.
- Fleet durable audit schema: `packages/fleet-control-plane/src/migrations.ts`. C07 (#1011) adds lifecycle command storage with actor-scoped idempotency, a project fence covering unresolved unknown outcomes, claim/result timestamps and explicit closure metadata. `src/commands.ts` owns management-only command submission, claims, deadline recovery, same-agent ownership transfer, unknown closure, history and retention with transactional audits. Typed synchronous peer hooks supply project/session truth; agent journals and HTTP routing stay with their consumers. `src/enrollment.ts` commits create/regenerate/revoke local-owner audits and agent exchange audits with their mutations. `src/browser-security.ts` resolves local-owner browser mutations only after exact HTTPS Origin and session-bound CSRF validation. HTTP/TLS routing remains consumer-owned.

- Internal Logs SDK ownership: `packages/orchestrator/src/observability/log-provider.ts` creates an isolated official `LoggerProvider` with an injected processor and explicit resource identity. Each owner generates a process UUID; no global provider, resource detector, ambient trace context or SDK batch queue is installed. Resource identity carries release version, stable project-folder ID, repository slug and tracker kind. At most 16 custom scalar attributes are permitted; conflicting reserved identity and issue/run/session/turn resource keys are rejected with value-free errors. The SDK-free activation guard rejects production partial enablement. These modules are internal and loaded lazily by the audited complete-pipeline owner on enabled CLI startup.
- Bounded internal Logs pipeline: `observability/log-pipeline.ts` implements the post-append offer without awaiting transport. Core normalization feeds the owned SDK provider and a single custom processor; singleton requests from the official protobuf serializer are joined as repeated `resource_logs` fields. Queue reservation includes retries/in-flight records: at most 2,048 records and 8 MiB encoded bytes, dropping newest once. One drain sends up to 256 records / 1 MiB per batch, triggered after the offer stack at threshold or every second; no second SDK queue is installed. Each record repeats its full Resource and Scope on the wire to preserve exact pre-admission byte accounting; this increases payload size and ResourceLogs count compared with grouping. This trade-off is a rollout transport-review item, with wire validity verified by an independent decoder.
- `observability/transport.ts` owns the only retry loop and a cancellable one-shot HTTP/protobuf request. Explicit owner-resolved endpoints/headers are used without exporter environment fallback. Attempts time out after 3s, expire within a 10s total lifetime and retry at most twice with 0.5s/1s exponential jitter; only connection failures and 429/502/503/504 retry. Retry-After is honored within the remaining lifetime. Partial rejection counts rejected records without retry; response bodies are capped at 64 KiB and receiver messages are never logged. Repeated shutdown callers share one completion promise. Flush/shutdown cap the supplied shared deadline at 5s and abort requests on expiry, discarding and counting the remainder exactly once. Ordinary flush expiry preserves admission and periodic draining for subsequent records; only shutdown stops the processor timer and admission. Shutdown emits one final summary including losses from earlier expired flushes. Oversized responses are permanent local protocol failures and are never retried.
- Local loss counters distinguish queue-full, mapping, timeout, permanent, partial and shutdown loss. Fixed-field diagnostics go directly to stderr (or an internal injected sink), never the SDK logger or `appendRunEvent`; throwing/rejecting sinks are contained. Transient warnings begin at the first failed attempt, including failures recovered by retry. Warning episodes summarize suppressed losses at most once per category per 60s; successful requests reset transport/permanent episodes, and queue recovery additionally requires occupancy below half. Shutdown loss has one local final summary. These values do not set coordination `lastError`, alter retry budgets or replay local files. `observability/activation.ts` keeps disabled initialization SDK-free and rejects production enabled initialization; only explicit internal injection can create this preparatory pipeline. Audited CLI startup now composes the complete Logs/Metrics pipeline; the partial activation helpers retain their guards.
- Pinned Logs baseline: API `1.9.1`, Logs API/SDK and official protobuf transformer `0.223.0`, resources `2.12.0`. The transformer is a direct dependency because the adapter needs encoded-byte accounting and decoded partial-success responses. The SDK batch processor exposes count and attempt-timeout settings, but lacks byte limits, in-flight queue accounting and a shared cancellable lifecycle deadline; its stock exporter owns internal retries. A bounded owner processor and focused transport adapter are required rather than stacked SDK/adapter queues or retries. Replacing stock transport is a concrete SDK limitation subject to review before rollout, as required by the approved design. The unused stock exporter is not installed; serialization uses the pinned transformer directly. Metrics SDK `2.12.0` is pinned alongside this baseline; its self-observability is disabled to keep the approved metric catalog fixed. Logs APIs remain experimental; upgrades require wire/fault regression checks.

- Internal Metrics ownership: `observability/metric-provider.ts` creates an isolated `MeterProvider`, a pull-only reader and the fixed catalog below. Its single immutable projection cache copies only catalog fields from the existing committed publication boundary. Successful, strictly increasing sequences for the bound project/process add each tick's decisions once; duplicate/stale offers and other project/process identities are ignored. Collection performs no history scan, status refresh or tracker/store access. Tick timing is recorded at the existing façade measuring point; failed ticks record duration without committed decisions. New owners generate a fresh resource UUID and reset process counters/start times, without loading/replaying historical decisions. SDK self-observability and ambient exemplars are excluded.
- `observability/metric-pipeline.ts` collects every 10 seconds, with one in-flight immutable protobuf batch and one coalesced pending collection. Snapshot replacement is normal sampling, not a dropped-record event. The shared transport uses Metrics partial-success decoding and retries the same serialized points/timestamps; collection/retry never re-records outcomes, tokens or runtime. Pipeline losses add once to the bounded `symphony.telemetry.dropped` counter, and fixed local diagnostics never trigger immediate recursive export. The composed pipeline supplies Logs loss accounting through the provider’s loss hook. `initializeMetrics` remains explicit internal injection only; normal CLI startup uses the audited complete pipeline through H’s existing capability input.

| Metric                       | Unit         | Instrument / wire temporality | Bounded attributes / meaning                                                              |
| ---------------------------- | ------------ | ----------------------------- | ----------------------------------------------------------------------------------------- |
| `symphony.runs.active`       | `{run}`      | ObservableGauge / N/A         | none; current reservations                                                                |
| `symphony.runs.retrying`     | `{run}`      | ObservableGauge / N/A         | none; current retry queue, subset of active                                               |
| `symphony.health`            | `1`          | ObservableGauge / N/A         | `state=idle,running,degraded`; one-hot, exporter failure excluded                         |
| `symphony.poll.interval`     | `ms`         | ObservableGauge / N/A         | none; omitted when absent                                                                 |
| `symphony.tick.outcomes`     | `{decision}` | Counter / cumulative          | `outcome=dispatched,suppressed,recovered,skipped`; each committed tick once               |
| `symphony.tokens.total`      | `{token}`    | ObservableGauge / N/A         | `direction=input,output,total`, `runtime=codex`; measured retained-history session totals |
| `symphony.tokens.supported`  | `1`          | ObservableGauge / N/A         | `runtime=codex,claude`; capability 1/0, independent of measured usage                     |
| `symphony.runtime.total`     | `s`          | ObservableGauge / N/A         | none; authoritative retained-lifecycle plus live elapsed total                            |
| `symphony.tick.duration`     | `s`          | Histogram / cumulative        | `outcome=success,failure`; bounds 0.01, 0.05, 0.1, 0.5, 1, 5, 10, 30, 60, 120 seconds     |
| `symphony.telemetry.dropped` | `{record}`   | Counter / cumulative          | `signal=logs,metrics`, `reason=queue_full,timeout,permanent,shutdown,mapping,partial`     |

The status and metric projections share the same bounded reasons. For both
signals, `timeout` includes all non-HTTP transport failures that exhaust retries
(including refusal, DNS and reset), request deadlines and exhausted retries on
HTTP 429, 502, 503 or 504. The transient diagnostic category is `transport`.

History gauges can decrease after correction or retention; they are never added as counter deltas. Missing/unknown/Claude token provenance omits token series; valid measured Codex zero is observed. `total` is an alternative aggregate, not additive with input/output. The JS SDK reader uses delta **internally for observable gauges only** to remove stale unobserved series; protobuf gauges have no temporality field. Counter/histogram points stay cumulative with stable process start timestamps. No issue/run/session/turn IDs, model names or arbitrary labels enter metric attributes. This is a repository-local OTLP projection extension allowed by upstream §§13.2–13.3, not a change to the upstream spec; dashboards select the latest incarnation per project rather than summing retained-history gauges across UUIDs.

The OTLP owner initializes once from the first usable workflow resolution, defers
only an unusable initial workflow, and retains construction/capability rejection
for the service lifetime. Its SDK-free resource identity helper is shared by
reload validation and production provider construction. Escaping startup errors
terminate CLI foreground startup with code 1; continuous tick retries remain
owned by the orchestrator run loop.
The orchestrator and `doctor` check OTLP headers against the same profile
ownership map that core uses for agent environment isolation
(`packages/core/src/runtime/credentials.ts`). It includes implicit sign-in
variables for the default runtime and every declared profile.
Worker startup retains name-only credential validation without resolving OTLP
values. An unresolved exporter auth reference on reload preserves dispatch through
the last-known-good workflow and retains credential-name stripping.

- Structured events and snapshot builder: `packages/core/src/observability/`; the project snapshot exposes the short SHA-256-derived workflow revision and load time applied during its latest tick, and `run-dispatched` records that revision. For external standalone workflows, `packages/orchestrator/src/workflow-source-identity.ts` gives the orchestrator and CLI doctor one repository resolver, compares the loaded path against a configured local repository or the project's newest persisted issue checkout/run directory (never an unrelated operator cwd), and walks reachable base-ref history. It classifies linked/current/stale/independent/no-repository-policy/unavailable policy and adds non-secret source and committed revisions to the snapshot. A historically related stale copy warns, as does an unavailable comparison that could not verify the committed ref; independent policy and a repository with no committed policy remain informational. Retry scheduling emits `run-retried` with the run and issue IDs, attempt, retry kind, due time, and error summary; a capacity-postponed reservation emits one `retry-postponed` signal per distinct (attempt, retained due time, capacity reason) reservation instead of repeating it on every reconciliation poll, while preserving the original retry error in the queue row. Retry queue rows expose the issue ID, attempt, and error. Completed-run reconciliation emits `run-finalization-deferred` with the discriminated unknown cause, diagnostic error, consecutive count, bound, and exhaustion flag, while candidate-level reconciliation emits `tracker-terminal-candidate-reconciled` before any run exists.
- Core owns the SDK-free export projection in `packages/core/src/observability/event-export.ts`, exported through `@gh-symphony/core`. `getEventSeverity` preserves the CLI's ERROR/17, WARN/13 and INFO/9 classification for all 27 structured kinds; unknown kinds default to INFO. `normalizeEventForExport` accepts structured append events and caller-supplied observed time, project/run fallback IDs and optional integrity. Nested issue IDs take precedence over legacy flat fields; absent session/turn IDs are omitted and incomplete issue context is marked without tracker reads. The caller supplies the immutable event after append-owner secret redaction; payload and extracted event values are preserved without a second redaction pass. Caller-supplied append context is redacted by the mapper. Known context/outcome/error scalars retain their types. Only structured-event schema fields enter the payload, excluding raw worker text, agent params and trace/span fields.
  Export strings are UTF-8 bounded: ordinary scalar strings and body at 1 KiB, the JSON payload at 16 KiB (with an explicit truncation marker; a truncated prefix need not remain valid JSON). The fixed scalar catalog stays below 64 attributes; the mapper reserves one of those slots for the payload. Invalid event/observed timestamps and JSON-incompatible payloads return a mapping-failure result for the owner to count; this pure function performs no I/O or clock reads and changes neither append input nor local NDJSON/integrity/mirror behavior. The projection is an additive repository-local remote-sink contract under upstream §§13.1–13.3, with no intentional spec divergence. SDK/transport ownership resides in the orchestrator; the library default remains gated while the audited CLI supplies its internal startup capability. The orchestrator now supplies optional post-persistence offers through the SDK-free publication contract below; audited CLI exporter activation uses explicit YAML enablement.
- Local-first publication: `packages/core/src/observability/publication.ts` defines optional synchronous `offerEvent`, `offerSnapshot` and `observeTick` callbacks; absence is a no-op. `packages/orchestrator/src/fs-store.ts` retains the existing order: redact once, serialize/hash, durable primary append, best-effort mirror (including its existing warning), then offer the recursively frozen redacted event with append-owner run/project IDs, integrity and observed time. Primary failure propagates and offers nothing; mirror failure still permits one offer. NDJSON serialization and integrity are unchanged, and neither startup replay nor mirror ingestion is introduced.
- Coordination commit boundary: `packages/orchestrator/src/service.ts` offers a frozen metric projection only after `saveProjectStatus` succeeds, using the same retained run set as the authoritative snapshot. A random service-instance ID scopes a strictly increasing committed sequence; failed commits consume no sequence, and status reads publish nothing. This identity is independent of wall-clock timestamp collisions and does not alter persisted status schema. A monotonic timer measures each serialized reconciliation invocation (success or failure), including durable work and excluding queue wait, awaited `onTick` and poll sleep. Publication is separate from the existing awaited `onTick` callback.
- Failure containment: `packages/orchestrator/src/publication.ts` contains callback throws and accidental async rejections without awaiting promises, emitting diagnostic payloads, appending diagnostic events or setting coordination `lastError`. Callbacks must only enqueue bounded work synchronously; SDK mapping/drain/network export remains outside the append/tick stack. No runtime SDK, provider, exporter activation or network transport is introduced here. These additive logging/snapshot hooks conform to upstream §§13.1–13.3 with no intentional divergence; extracted coordination decisions remain pure.
- SDK-free metric inputs: `packages/core/src/observability/metric-projection.ts` builds a frozen, read-only projection from a committed project snapshot and the same retained run set. Active/retrying gauges and one-hot health reflect current reservations; tick outcomes remain per-tick decisions for a future consumer to count once. Token and runtime totals are absolute retained-history gauges, never increments on collection. Shared `run-accounting.ts` keeps snapshot arithmetic and recovery lifecycle runtime authoritative; attached per-issue cumulative tokens are not summed again. Projection tokens include only `codex-app-server` records with `tokenUsageMeasured: true` and non-null token data, preserving valid measured zero and omitting absent measurements. Capability flags are constant for this release (Codex 1, Claude 0). Optional run and worker-channel provenance contracts leave legacy records readable and unknown; the worker emits runtime kind and measurement provenance on token-bearing updates, heartbeats, and turn outcomes; the orchestrator persists supplied provenance and retains it during recovery without inferring it from current runtime configuration. Heartbeat and codex_update usage is cumulative; turn_completed and turn_failed carry per-turn deltas that remain in events.ndjson. Saving turn provenance advances the run update timestamp without replacing its cumulative token usage. Existing persisted snapshot numeric totals still include all token-bearing records. Projection fields contain no tracker-native identifiers or labels. This preparatory slice adds no exporter, counters, CLI command or status API fields.
- Gated snapshot Metrics consumer: `packages/orchestrator/src/observability/metric-provider.ts` records each committed sequence once into cumulative process outcome counters and duration histograms; retained-history values remain absolute gauges. Outcome counts must be non-negative safe integers before entering the cumulative stream; invalid counts are omitted without preventing later committed snapshots. Collection reads only the cached projection. Local Metrics diagnostics maintain bounded reason-specific failure episodes, warn immediately on first failure, aggregate suppressed losses into at-most-once-per-60-second warnings, and emit pending-loss summaries when recovering or closing. The provider owns fixed Codex/Claude capability flags; cached source time is metadata, while SDK observation time supplies wire timestamps. The internal library guard remains off by default; audited CLI startup enables the complete pipeline.
- Operator HTTP control plane (bearer auth, redaction): `packages/control-plane`
- Runtime visibility follows Symphony §13.3. The orchestrator supplies gate holds and the effective workflow to the core snapshot builder. The builder counts running agents by their recorded profile and groups retained usage by model. The dashboard API masks individual token usage and the control-plane browser overview displays profiles, slots and holds.

- Browser dashboard: `packages/dashboard` — details in [../packages/control-plane/README.md](../packages/control-plane/README.md)
- Runtime state files: `.runtime/orchestrator/` (`workspaces/<id>/`, `runs/<run-id>/`)
- Project daemon PID records: `${GH_SYMPHONY_CONFIG_DIR:-~/.gh-symphony}/projects/<project-id>/daemon.pid`; per-runtime-root project locks live beside the runtime state. A second lock under the OS temporary directory is keyed by a SHA-256 digest of the canonical project-folder path. Both retain heartbeat leases and process-owner identity verification.

## §17 conformance test matrix

The rows below are owned by the focused conformance suites rather than a
single implementation package. They map the upstream test matrix to the
authoritative tests for repository behavior.

| Spec row                                         | Spec mandate                                                                                                                                                                                                                     | Test mapping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §17.2 workspace safety and hooks                 | **MUST** — Core Conformance tests are required (§17 introduction); optional population is tested because this implementation ships it (§§9.3, 17.2)                                                                              | `packages/orchestrator/src/service.test.ts` covers rejecting an existing regular file at the issue workspace path and running `after_create` only for a newly created workspace; `packages/core/src/workspace-safety.test.ts` covers path containment; `packages/cli/src/workflow/default-hooks.test.ts` verifies the shipped hook creates a non-promisor workspace whose assigned branch can be fetched by the host transport.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| §17.3 empty tracker lookup and malformed refresh | **MUST** — Core Conformance tests are required (§17 introduction; §17.3)                                                                                                                                                         | `packages/tracker-{github,linear,file}/src/*test.ts` assert empty state/ID lookups make no provider call. GitHub and Linear suites assert that malformed requested records fail and that malformed state-list records are omitted with diagnostics; Linear additionally covers mixed and all-invalid lists, bounded diagnostics, unexpected-normalization and paging atomicity, optional-field fallback, metadata preservation through pickup-label filtering, and startup-cleanup diagnostic emission. `packages/orchestrator/src/service.test.ts` verifies a failed strict refresh for an omitted active-run record does not suppress dispatch of valid list candidates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| §17.4 reconciliation with no running issues      | **MUST** — Core Conformance tests are required (§17 introduction; §17.4)                                                                                                                                                         | `packages/orchestrator/src/service.test.ts` proves reconciliation does not invoke per-run reconciliation when there are no active runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| §17.5 child credential and tool boundary         | **MUST** — shipped provider-tool extensions require Extension Conformance tests (§17 introduction; §17.5); tracker credentials **SHOULD NOT** be inherited (§3.3), and adapter environment-name declarations are **MUST** (§5.3) | `packages/runtime-{codex,claude}` build their host-constructed child assignments through `packages/core/src/runtime/agent-child-env.ts`; runtime and core tests prove the shared assignments stay aligned and cannot reintroduce names removed by the secret boundary. Adapter declarations identify active tracker credentials and are unioned into both runtime strip sets. Core separately keeps seven pre-declaration GitHub/Linear names as a documented custom-child defense-in-depth backstop so no historically stripped credential becomes reachable when declarations are empty or belong to another tracker; `isDeclaredTrackerSecretEnvironmentName` makes declaration provenance independently testable. Custom runtimes retain their separate least-privilege constructor in `packages/core/src/runtime/custom-child-env.ts`; it intentionally does not yet share the agent-runtime assignment set. `packages/core/src/runtime/custom-child-env.test.ts` and `packages/worker/src/non-codex-runtime.test.ts` prove provider subprocesses/default custom commands exclude adapter-declared GitHub/Linear tokens, host HOME/GH config, and Git credential helpers while custom auth is explicitly forwarded; parser coverage rejects adapter-declared custom auth names and a non-custom compatibility flag. Orchestrator workflow-loading coverage proves adapter-declared reserved names are supplied to that parser boundary before dispatch. `packages/worker/src/codex-dynamic-tools.test.ts` covers structured rejection of unsupported dynamic tools. The Docker runtime black-box repeats the default and compatibility custom-child environment assertions alongside the Claude generated-config assertions. `runtime.isolation.inherit_environment` and the seven-name custom-child credential backstop are documented repository divergences. |
| §13.7 host, port, and bind lifecycle             | **MUST** — the shipped optional HTTP surface requires Extension Conformance tests (§17 introduction; §§13.7, 17.7)                                                                                                               | `packages/cli/src/commands/start.test.ts` covers explicit ports and loopback versus `--bind-all` host selection. §17.7 positional workflow-path behavior remains a documented divergence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

The CLI Observability composition adds SDK-free `doctor` validation and explicit
bounded probes, applied/pending `status` rendering, and shared core event severity
for existing log filters. Its public Commander entry forwards `--otlp-probe` to
the doctor handler. HTTP/TLS probe transports load only when an enabled explicit
probe connects, keeping status rendering and validation free of probe transport
initialization. CLI packaging audits run from production-only tarball installs
and measure disabled startup/RSS and synchronous offer thresholds separately from
package bytes, and measure full reconciliation ticks under healthy/slow/down
receivers. Startup pairs counterbalance which build runs first, retaining all
thirty samples per build and recording the complete order. Audit-only host
load/memory/CPU snapshots and per-sample timestamps provide scheduling context;
these observations never filter samples or change activation gates. Slice I passed those gates before supplying H’s existing startup
capability and CLI release version; independent library owners keep the guard. These diagnostics follow upstream observability expectations without
changing coordination or tracker contracts.

## Package dependency graph

`packages/cli` is the published entrypoint that bundles the rest at build time
(referenced via devDependencies). In addition to `dist/index.js` and the worker
entry, its package build emits `dist/mcp-server.js`, which dispatches exactly one
built-in GraphQL MCP implementation from an explicit server argument, and
`dist/git-credential-helper.js`, which supplies the direct host GitHub credential
only to host Git subprocesses and performs no network credential resolution.
Agent-triggered publication, bounded
orchestrator teardown backstops, and the worker-exit backstop transfer the
checked-out assigned ref into a temporary host-owned bare repository, fetch and
verify fast-forward ancestry against the orchestrator-owned clone URL, and push
that exact branch with hooks disabled before reporting success. The
credential-bearing commands never read the child-controlled checkout's remote
or hook configuration.

```
cli (bundles: orchestrator, worker, control-plane, dashboard, runtime-claude, tracker-github, core)
orchestrator ──→ core, worker, runtime-claude, runtime-codex, tracker-file, tracker-github, tracker-linear
worker ────────→ core, extension-github-workflow, runtime-claude, runtime-codex, tool-github-graphql, tracker-github, tracker-linear
control-plane ─→ core, dashboard
dashboard ─────→ core
runtime-claude ─→ core, tool-github-graphql, tool-linear-graphql, tracker-github, tracker-linear
runtime-codex ──→ core, tool-github-graphql, tool-linear-graphql
tracker-github ─→ core, tool-github-graphql
tracker-linear ─→ core, tool-linear-graphql
tracker-file ───→ core
extension-github-workflow ─→ core
tool-github-graphql ─→ core
tool-linear-graphql ─→ (none)
core ─→ (none; no external dependencies either)
```

## Releases

The single publish unit is `@gh-symphony/cli`. Behavior-changing PRs add a
changeset under `.changeset/`; merging the changeset-release bot PR publishes
to npm.

## Explicit non-goal

Appendix A's SSH worker transport is not implemented and is out of scope for
this repository at present; local worker execution is the supported model.

### C06 aggregate observation ownership (Integration and Observability)

`packages/fleet-control-plane/src/observations.ts` projects C05 authenticated
observations in the same SQLite transaction. Migration 4 owns project identity,
complete inventory revisions and bounded page staging. Migration 5 scopes UUIDs
to enrollment generations and preserves unowned v4 history behind a stale fence.
Identity allocation transactionally caps outstanding unpublished mappings. Its synchronous
invalidation peer belongs to lifecycle command storage; its command-target reader
contains no scheduler policy. Operator queries add receipt-based freshness,
retained snapshots, deterministic filter-scoped paging and normalized non-secret
cross-environment scope warnings. Each query caches environment lookups and indexes
normalized tracker identity/filter groups; related-project warnings are bounded.
Different reported tracker identities do not warn, while unknown scopes and
differing filters within an identity remain unverified. No orchestration-core
behavior changes.

### Authenticated fleet project allocation

Integration: `management-protocol` owns strict allocation envelopes and bounded
identity arrays; `fleet-control-plane/project-identities` composes C05 session
authentication inside C06 allocation's synchronous transaction. The private
fleet listener mounts `POST /api/v1/agents/projects/identify`; canonical local
folder authority stays in the management agent registry. This is a repository
fleet extension; upstream scheduler behavior is unchanged.
