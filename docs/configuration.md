# Configuration Reference

This page is the operator-facing reference for environment variables that
GitHub Symphony reads directly or injects into worker runtimes. Prefer
committed `WORKFLOW.md` settings for workflow policy, and use environment
variables for host-specific authentication, Enterprise endpoints, local paths,
and operational overrides.

The retired `repo` namespace no longer initializes or selects repository-local
runtime state. Use `gh-symphony project start --project-dir <path>`; daemon
children receive the same explicit directory on respawn. The former internal
`GH_SYMPHONY_DAEMON_PROJECT_ID` environment handoff is no longer used.

The internal `project start --start-cause` option accepts `operator` (default),
`control_plane`, `agent_cli`, `boot_recovery` or `crash_recovery`. Daemon parents
forward it to the child. It labels the start in
`<runtimeRoot>/projects/<projectId>/lifecycle/start.json` and grants no privileges.

Expected-target stop uses the paired CLI options `--expected-pid` and
`--expected-process-identity`; no new environment variables or workflow settings
are required. The identity is the exact recorded OS process identity, not a
command name. Linux/macOS process verification requires `ps`; macOS CWD
verification also requires `lsof`. Missing evidence fails closed.
The management agent passes its command UUID as the internal `--command-id`
option with the expected target. The socket owner records that UUID and
`requestedBy: agent` in the stop intent. Local requests use `local-cli`.
A separate local request UUID identifies which provisional record a failed
stop can remove. This metadata grants no authority to bypass identity checks.
New project processes include a random lifetime token in their OS-visible
process title before recording lock/PID identities. This distinguishes rapid
same-command PID reuse even when `ps` start-time timestamps share a second.
New standalone project processes host a private Unix socket beneath
`/tmp/gh-symphony-stop-<uid>/` (directory mode `0700`, socket mode `0600`). Its
short filename hashes the canonical runtime configuration directory and project
ID, avoiding platform socket path-length limits. This is a local CLI lifecycle
endpoint, separate from `--web` and the per-project HTTP API. It is not exposed
over the network. Stale endpoints are replaced only while holding the existing
project and canonical-folder start locks. Existing daemons must be restarted
with the new CLI to provide the endpoint. Endpoint setup is optional on
Linux/macOS: failure emits a warning and startup continues; expected-target stop
then fails closed with `process_unverified`. Other platforms skip this endpoint.
Expected-target stop supports daemons and foreground processes started from the
selected project folder; a foreground process started from another CWD is
unverified even with `--project-dir`.

The shared `/tmp` directory may be removed by OS temporary-file cleanup during a
long daemon lifetime. A removed endpoint makes expected-target stop unavailable
until the daemon is restarted. Keep this fixed discovery path consistent across
caller and daemon environments; it does not depend on `TMPDIR` or
`XDG_RUNTIME_DIR`. Folder-only stop remains available for operator recovery.

## WORKFLOW.md Reload Semantics

The orchestrator does not need a restart to apply a valid `WORKFLOW.md` edit.
It defensively reads and resolves the file during every reconciliation tick;
the next tick applies updated polling, concurrency, lifecycle, runtime, path,
hook, and future-prompt configuration. The current tick completes using its
already-resolved policy. Because polling is capped at five minutes, the maximum
normal delay before an edit is observed is five minutes. A change that lowers
`polling.interval_ms` first waits for the outstanding tick at the old interval,
then uses the new interval.

For each repository the orchestrator reports a reload failure immediately,
then repeats it on the first failing tick at least 60 seconds after the last
warning. A different workflow revision or message triggers a new warning.
A valid reload clears suppression. Normal stderr and the reload error in
`status.json` use a one-line summary with absolute paths redacted. Only
`--verbose` stderr includes available validation stacks.

There is intentionally no `fs.watch`/`chokidar` watcher. This is a
repository-local divergence from upstream Symphony §6.2 and §16.1: the
repository meets the defensive detection/re-read acceptance behavior but does
not provide immediate event-driven re-application. The status snapshot records
the effective `workflow.revision` (a short SHA-256-derived identifier) and
`workflow.loadedAt`; `run-dispatched` structured events record the same
`workflowRevision`. For standalone projects backed by a local checkout,
`workflow.source` also records the source path, relationship (`linked`,
`synchronized-copy`, `stale-copy`, `independent`, `no-repository-policy`, or
`unavailable`), normalized-content
revision, and the configured base ref's committed repository path, commit, and
content revision. These values contain no workflow contents or environment
values. See [ADR 2026-08-26](adr/2026-08-26-workflow-reload-divergence.md) for
the reload decision and scope.

Human-readable `gh-symphony project status` and its `--watch` dashboard show
the applied and source-of-truth revisions; `--json` exposes the same metadata
for automation. `doctor` warns when a regular-file project workflow matches an
older reachable revision of the repository workflow. A symlink or current copy
is healthy, while a policy that never matched repository history is reported as
deliberately independent rather than repeatedly warned about. An unavailable
committed ref or checkout is also a warning because the comparison could not be
verified. Status and `doctor` use the same repository resolver: for an HTTPS
clone URL they fall back to the newest usable live issue checkout or run
working directory for that project. Removed, missing, and non-Git persisted
paths are skipped, and repository identity is never inferred from the
operator's current directory. The comparison reads local Git data and never
fetches.

### Tracker provider binding and live reload

`project start` derives the runtime's selected tracker adapter and repository
binding from the project folder. Changing that binding — for example, switching
`tracker.kind` or changing a runtime-owned provider path — requires restarting
the project. A `WORKFLOW.md` edit never rewrites cached runtime configuration.

The workflow policy passed to the already-selected adapter is live-reloaded on
every reconciliation tick: core `tracker.active_states`,
`tracker.terminal_states`, `tracker.state_field`, and the provider-owned
`blocker_check_states` and `planning_states` apply on the next tick. The
remaining provider settings — `project_id` or `project_slug`, `endpoint`,
`priority`, `priority_field_name`, and `pickup_labels` — are read from the
cached project record, so editing them in `WORKFLOW.md` has no effect until the
project restarts. Existing
workers keep the policy and tracker dependencies captured for their own run.
This is the same tick-based reload boundary described above, not a
watcher-driven update.

## Runtime, Retry, and Hook Divergences

`codex.command` is tokenized and must resolve to the `codex` executable. This
repository does not invoke it through `bash -lc`; shell syntax, expansions, and
arbitrary executables are rejected as an intentional command-execution
divergence.

`runtime.isolation.strict_mcp_config` is retained as a compatibility field for
existing workflows. Claude workers now always launch with
`--strict-mcp-config` and a host-composed MCP file, regardless of the configured
boolean, so provider-native MCP auto-discovery cannot expose agent-owned
subprocesses. Codex workers likewise receive only host-advertised dynamic tools.

`agent.max_failure_retries` is the failed-attempt budget, including the
initial failed run and abnormal exits that retain dirty-workspace recovery
context. Once the counter reaches this value, the issue is released and
suppressed with a manual-intervention diagnostic rather than scheduling
another retry. That suppression and its counter survive fresh tracker polls,
daemon restarts, claim releases, and same-state tracker updates.
`project status` counts exhausted issues under `Suppressed` and lists each
issue, state, failure count, and recovery hint. A poll that observes a different
state clears the suppression and persists a zero count before redispatch.
For example, leave an issue in Backlog until its warning disappears before
returning it to Ready. Missing tracker results do not reset the budget.
A missing GitHub Project state field or inaccessible node during workspace
refresh also leaves the affected budget unchanged. Check the skipped items
in `project status` before moving the issue back to Ready.
Rate-limited retry and worker-exit reads preserve the attempt and failure
count. The next read uses the provider's retry deadline (including
`Retry-After`). If none is supplied, the primary reset applies only when
the remaining quota is zero or unknown.

GitHub `Retry-After` is capped at 60 minutes. The primary reset
(`X-RateLimit-Reset`, in Unix seconds) is capped at 65 minutes to allow
five minutes of clock skew. An invalid date supplies no deadline. Without
a valid future deadline the orchestrator waits one project poll interval.
Tracker quota waits, including those loaded after a restart, are limited
to 65 minutes per response. Ordinary retry backoff is unchanged.

Codex `usageLimitExceeded` preserves the issue failure count. Daemons using
the same configuration directory share a pause by effective `CODEX_HOME`
(default `~/.codex`) or API key when supplied. Separate login directories
and distinct keys are treated as separate accounts. Dispatch resumes on
the first poll at or after the reported reset. A clock-only time such as
`11:24 AM` means the next occurrence in the daemon’s local time zone.
Every 15 minutes, one eligible
worker can check for early recovery or a reset with no known time. A successful
turn clears the pause. `project status` shows these deadlines in UTC.

Healthy continuation retries do not
consume this failure budget. The worker retries lease transport failures after
250 ms and 500 ms, with a fresh five-second deadline per attempt. Exhaustion
on the first lease preserves the counter and uses normal failure backoff,
even when the next run must recover uncommitted workspace changes.
Later lease failures still count. `agent.retry_base_delay_ms` is the initial retry
delay; later delays use exponential backoff bounded by
`agent.max_retry_backoff_ms`.

`codex.stall_timeout_ms` detects inactivity when positive. When it is zero or
negative, that threshold is disabled, but the orchestrator still applies a hard
30-minute elapsed-run fallback to prevent an indefinitely stuck worker. This is
an intentional implementation-defined safety limit.

`runtime.timeouts` is the preferred timeout configuration. Each explicitly set
field takes precedence over the matching legacy `codex.*_timeout_ms` field;
omitted fields inherit their legacy values before documented defaults apply.
`gh-symphony workflow validate` prints the effective values under
`runtime.timeouts.*`, matching the values the orchestrator injects into a
worker. It reports the source per field, and JSON output exposes the same map as
`summary.runtimeTimeoutSources`, so partial runtime blocks retain accurate
provenance.

Hooks are opt-in repository-local extensions, not shell snippets. Each hook
value must be a path to an executable script; shell syntax and inline commands
are rejected. Set `SYMPHONY_ALLOW_WORKFLOW_HOOKS=1` (or `true`) in the host
environment to permit hook execution. The gate and path-only rule intentionally
diverge from the upstream shell-command hook model. Startup and reconciliation
enforce hook-path validity only when this trust flag enables execution; `doctor`
still reports invalid declared paths when hooks are disabled.

Hook children receive portable process variables (`HOME`, `LANG`, `LOGNAME`,
`PATH`, `PWD`, `SHELL`, `TERM`, `TMPDIR`, `USER`, and `LC_*`) plus Symphony's
injected `SYMPHONY_*` hook context. To expose additional project variables, set
`SYMPHONY_WORKFLOW_HOOK_ENV_ALLOWLIST` in the managed project `.env` to a
comma-separated list of names, for example `STAGING_API_HOST,FILE_ONLY`, and
define those names in the same file. A daemon-only allowlist setting or target
variable is not a source for hook forwarding because hooks inherit only the
portable process variables listed above from the daemon. Every entry must use
uppercase shell-name syntax (`[A-Z_][A-Z0-9_]*`). Hook execution fails when the
list contains a malformed entry or names a variable absent from the effective
hook environment; empty separators are ignored and duplicate names are folded
together. Validation occurs only when a configured, trusted hook will execute,
so an unused or trust-disabled hook remains skipped. This allowlist affects hooks
only and does not expose its entries to the coding-agent child.

### Runtime profile validation

Each dispatch, including a retry or restart, selects a profile from the issue's
current state using `agent.runtime_by_state`. The choice stays fixed for that
run. Unmapped states use `default`, meaning the top-level `runtime` or legacy
`codex` settings. In the example below, Ready selects Claude (`plan`) and In progress
falls back to Codex (`default`).

After each successful turn, the worker checks the confirmed, routable active
state against the same workflow. States mapped to the same profile can share
a session. Selecting a different profile, including a model-only change,
causes the worker to exit cleanly. Look for `runtime_profile_changed` in
`runtimeSession.exitClassification` and the matching event in `events.ndjson`.
The usual continuation retry selects the current profile and starts a fresh
session. The branch and workpad carry context across the boundary.

The daemon persists profile visits in `profileSwitchStates` across restarts,
failures and turn limits. Resuming the same state does not add a visit.
Changes to tracked or untracked files, HEAD, local branches or remote-tracking
refs during a run clear the history. The comparison includes untracked nested
repositories and dirty submodules. Tracker comments, ignored untracked files
and tags alone do not count. If inspection fails or times out, Symphony clears
the history because it cannot establish that the workspace was idle.
The limit is fixed. Before a third visit to the same state, Symphony
suppresses the retry and reports a runtime profile loop in status, the run
record and logs. A new tracker update timestamp or state releases the hold.
This guard is independent of the failure retry budget.

The orchestrator records `runtimeProfile`, `runtimeKind` and `model` in
`run.json` and the `run-dispatched` event. Each retry emits its own event, so
event counts include repeat attempts for the same issue. A Codex usage pause
applies only to dispatches and retries that select Codex. Claude and custom runs
leave that pause in place.

The orchestrator passes `SYMPHONY_RUNTIME_PROFILE`, `SYMPHONY_RUNTIME_KIND`,
`SYMPHONY_RUNTIME_MODEL` (empty for an unset model),
`SYMPHONY_AGENT_COMMAND`, `SYMPHONY_READ_TIMEOUT_MS` and `SYMPHONY_TURN_TIMEOUT_MS`
to the worker. The worker looks up that profile in its own copy of `WORKFLOW.md`.
Startup fails before agent launch if the ID is missing, the named profile was
removed, or the kind or model differs from dispatch. This includes adding or
removing a model on the default runtime. The failed attempt retains the original
dispatch metadata. A worker launched by an older daemon that passes only the
profile ID can check only whether that profile exists.

For `codex-app-server`, the selected profile's `model` appends `-c` and one quoted `model="<value>"`
argument to the launch command. Omitting it preserves the command arguments.

```yaml
runtime:
  kind: codex-app-server
  model: main-model
runtimes:
  plan:
    kind: claude-print
    model: planning-model
agent:
  runtime_by_state:
    Ready: plan
  max_concurrent_agents_by_runtime:
    default: 1
    plan: 1
```

The example allows one agent per profile within the project. If another
issue occupies the Codex slot when planning finishes, the continuation waits
until that slot opens. Global and per-state limits still apply. Omit a profile
to leave it without a separate cap. Declare `runtime` to enable the `default`
profile limit.

Each running agent counts against its recorded profile until it stops, even
if its issue changes state. A due retry checks the profile for the current
state. When that profile is full, the issue record shows
`holdReason: runtime_concurrency_limit`. The retry keeps its attempt, due
time and failure budget. Candidates and retries wait for the selected
profile without switching to another one.

In `status.json` and `/api/v1/state`, `runtimeSlots` lists each profile's
`running` count and `limit` (null for no separate cap). `heldIssues` pairs
each waiting issue identifier with its gate reason. Active runs include
`runtimeProfile`, `runtimeKind` and `model`. Older records without a profile
count toward `default`. Missing kind and model values appear as null.
`tokenTotalsByModel` groups input, output and total tokens from retained runs,
using `unknown` for missing model names. The API still masks per-run `tokenUsage`.

Both `runtimes` and `agent.runtime_by_state` require a top-level `runtime`.
Its reserved name is `default`. Other names must match `^[a-z0-9][a-z0-9-]*$`.
Profiles use the same schema as `runtime`. A missing or null
`timeouts` block (including a bare `timeouts:` key) inherits the default
profile's timeouts. An explicit mapping uses the usual Codex fallbacks for
missing fields.

If supplied, `model` must be a non-blank string that does not start with
`-` or contain control characters. Names such as `provider/model-1.2:latest`
and `sonnet[1m]` are valid. Choose either `model` or a
model argument in `args`, such as `-c model=...` for Codex or `--model ...`
and `--model=...` for Claude.

Claude receives `--model <value>`
on initial and resumed turns. Custom commands receive `SYMPHONY_AGENT_MODEL`
only when the workflow specifies a model. Even with `inherit_environment: true`,
the host cannot supply a default for this variable.

Unknown routing targets fail validation. State names are trimmed and lowercased.
Inactive states and earlier duplicate mappings produce `state_runtime_entry_ignored`.
Unmapped states resolve to `default`. Limits for unknown profiles or values
other than positive YAML integers produce `runtime_concurrency_entry_ignored`
and are discarded. Both `doctor` and `workflow validate` report these warnings
with the ignored entry path and reason. In JSON, look for `details.code` and
`details.path` in doctor checks or validation warnings.

`gh-symphony repo explain` reads `WORKFLOW.md` in the current directory or
the path supplied with `--file`. It lists the resolved profile, kind, model
and `max_concurrent_agents_by_runtime` limit for each active state.
An unset limit means there is no profile-specific cap. The global and
per-state limits still apply. With `--json`, the `states` array uses
`null` for an unset model or limit.

`workflow validate` checks local binary and credential availability. With
named profiles, both `doctor` and `workflow validate` check every profile,
including `default` and unused profiles. Look for `details.profile` in
`doctor --json` checks or `workflow validate --json` under `checks.runtimes`.
A missing prerequisite fails `doctor`. Workflow validation reports it as
`warn` and exits successfully when the workflow itself is valid. Before registration, both
commands read `.env` beside the workflow. After registration, `doctor` uses
the managed project environment.
Process variables take precedence except for `CODEX_HOME`, which uses the
first nonblank value from the project file and then the shell. A key in the
shell alone can pass diagnostics even if the worker never receives it.
Relative executable paths resolve from the workflow directory. Even without
named profiles, `doctor` checks a custom command and its credentials when
`runtime.auth.env` is set. It lists withheld credentials by name only.

Codex needs `OPENAI_API_KEY` or a local login in `CODEX_HOME/auth.json`
(default `~/.codex/auth.json`). Bare Claude requires `ANTHROPIC_API_KEY`. Non-bare
profiles also accept a local login in `~/.claude/.credentials.json`,
`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_AUTH_TOKEN` or `AWS_BEARER_TOKEN_BEDROCK`.
When macOS Keychain or a configured cloud provider could supply credentials,
doctor warns if it cannot verify them offline. Doctor probes each Claude
binary with `--version` and checks the shared `.mcp.json` once. Custom
commands need every variable named by `auth.env` when configured.
These checks inspect credential presence without contacting providers or
refreshing logins. They do not verify whether a token has expired.

## WORKFLOW.md Front-matter Validation

`gh-symphony workflow validate` and `gh-symphony doctor` use the same
strict parser as workflow loading. Failures include a stable error code; the
`workflow validate --json` error also exposes its field path separately.

Workflow validation also reuses the runtime hook-path diagnostics. It rejects
shell syntax and reports immediately resolvable missing, non-file, or
non-executable scripts. Repository-relative run hooks are reported as deferred
because they resolve from an issue workspace that does not exist during local
validation. This declaration check runs regardless of whether workflow hook
execution is trusted; trust controls whether runtime hooks execute, not whether
an explicitly declared path is valid.

| Rule                      | Required value                                                                                                                     | Error code/path                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Front matter syntax       | Optional; when present it must be a valid YAML mapping                                                                             | `workflow_parse_error` or `workflow_front_matter_not_a_map` at `front_matter`                       |
| Numeric fields            | YAML integers; quoted numeric strings and fractions are rejected. Invalid per-state concurrency entries are ignored with warnings. | `workflow_validation_error` at other invalid numeric field paths; warnings name ignored entry paths |
| `hooks.timeout_ms`        | A positive integer when provided                                                                                                   | `workflow_validation_error` at `hooks.timeout_ms`                                                   |
| `agent.max_turns`         | A positive integer when provided                                                                                                   | `workflow_validation_error` at `agent.max_turns`                                                    |
| `codex.command`           | A non-empty string when provided                                                                                                   | `workflow_validation_error` at `codex.command`                                                      |
| `tracker.kind`            | One of `github-project`, `linear`, or `file`                                                                                       | `workflow_validation_error` at `tracker.kind`                                                       |
| `tracker.required_labels` | An array of strings; comma-separated strings are rejected                                                                          | `workflow_validation_error` at `tracker.required_labels`                                            |
| `server.port`             | An integer from `0` to `65535`; `0` requests an ephemeral local port                                                               | `workflow_validation_error` at `server.port`                                                        |

Without front matter, the complete trimmed file is used as the workflow prompt
and all configuration uses defaults; tracker selection is then checked by the
dispatch preflight. `workspace.root` expands `~`, `$VAR`, `${VAR}`, and
`env:VAR`, resolves relative paths from the selected `WORKFLOW.md` directory,
and stores the normalized absolute path. Tracker configuration values (including
provider values) resolve documented environment references before adapter
validation; hook scripts and Codex/runtime command strings remain unchanged. A
missing or empty referenced secret returns a typed error at that specific field
rather than rewriting unrelated configuration.

Omitted optional values retain their documented defaults. Per-state concurrency
maps remain supported through `agent.max_concurrent_agents_by_state`. State keys
are trimmed and lowercased before storage and dispatch lookup, so for example
`" In Progress "` and `in progress` configure the same limit. Entries whose
values are non-positive or not YAML integers are ignored; valid entries in the
same map remain effective. `gh-symphony workflow validate` and `gh-symphony
doctor` warn with the ignored entry path and reason so the configuration
can be corrected without changing dispatch behavior.

## Optional HTTP Server

Set `server.port` in `WORKFLOW.md` to enable the HTTP status API on that port.
`0` requests an ephemeral port. `gh-symphony project start --port [port]` is the
preferred CLI form and overrides `server.port`; `--http [port]` remains a
supported alias. A configured or explicit CLI port fails startup when it is
already occupied. A bare `--port` or `--http` keeps the legacy default-port
auto-increment behavior, while omitting both options and `server.port` uses an
ephemeral internal listener.

`tracker.required_labels` defaults to `[]`. It is an ALL-of routability gate:
labels are compared after trimming and lowercasing, and every configured label
must be present before an issue can be routed. A blank configured label is
preserved and therefore matches no issue. Removing a required label blocks new
dispatches and due retries; a worker also stops before its next turn when its
authenticated tracker-state read returns a refreshed, non-routable snapshot.
Reconciliation still terminates an active worker on its next tick without
workspace cleanup so its work remains available for recovery.

`tracker.provider.pickup_labels.include` is separate from
`tracker.required_labels`. For GitHub and Linear it is an ANY-of candidate
pre-filter: an issue needs at least one include label to enter the dispatch
candidate set. `exclude` always wins. Pickup-label changes affect future
candidate listing only; they do not make an already-running issue non-routable
or stop its worker. Use `required_labels` when the label must remain true
throughout a run.

GitHub logs pickup-label exclusions as `pickupLabel` in the single
`tracker-dispatchability-derived` event, including with repository scope `"*"`
and assigned-only mode disabled. Earlier eligibility reasons keep precedence.

## Label and Timestamp Normalization

Core normalizes workflow pickup labels and tracker-provided labels before label
matching: it trims surrounding whitespace, lowercases values, drops blanks, and
deduplicates while keeping the first occurrence. Thus `" Agent "`, `"agent"`,
and `"AGENT"` are the same label. `tracker.required_labels` deliberately uses
a separate normalization path: it retains blank configured labels so they match
no issue, as required by Symphony specification §5.3.1.

`parseTrackerTimestamp` accepts RFC 3339 timestamps, including lowercase `t` /
`z` designators and leap seconds, and returns a canonical ISO 8601 UTC string;
malformed values return `null`. It is intentionally a core
utility only in this change: tracker-adapter adoption is deferred, so existing
adapter behavior is unchanged.

For dispatch priority, see [ADR 2026-08-28](adr/2026-08-28_priority-mapping-documented-different-mapping.md).
The repository intentionally keeps numeric priorities, including non-integers,
in ascending order and places `null` last, a documented different mapping under
Symphony specification §8.2 and §11.3. Linear priority `0` ("No priority") is
normalized to `null` by the adapter, so it sorts after numeric priorities; this
adapter normalization shipped in [#660](https://github.com/hojinzs/github-symphony/issues/660).

## Workflow Lifecycle Policy

`tracker.provider.blocker_check_states` selects the workflow states where the GitHub and
Linear adapters derive `dispatchable: false` from unresolved `blocked_by`
dependencies. The orchestrator consumes that normalized result and does not
interpret provider blocker semantics. When the field is omitted, the default is
`["Todo"]`, matching the Symphony candidate-selection rule. Set an explicit
empty list (`blocker_check_states: []`) only when adapter blocker derivation
should be disabled. This opt-out is an intentional repository-level divergence
from the vendored Symphony specification's unconditional blocker rule.

GitHub source-closed blockers and blockers whose Project workflow state is in
`tracker.terminal_states` are resolved. Linear uses its workflow-state relation
data directly. In both adapters, `blocked_by` remains best-effort metadata and
`dispatchReason` identifies an unresolved dependency. Omitting
`tracker.provider.planning_states` keeps planning disabled; blocker defaults do not enable the
planning/human-review execution phase. Linear `blocked_by` metadata is derived
from inverse relations of type `blocks`; source-side relations describe issues
blocked by the current issue and are not blockers of it.

## Linear and file tracker providers

Tracker-specific configuration belongs in `tracker.provider`. Flat tracker
keys are rejected with the typed `workflow_deprecated_key` error. Run
`gh-symphony doctor` for a copyable normalized provider block before updating
the workflow.

```yaml
tracker:
  kind: linear
  provider:
    endpoint: https://api.linear.app/graphql # optional
    api_key: $LINEAR_API_KEY # optional environment reference
    project_slug: platform # required Linear project slug
    pickup_labels:
      include: [agent]
      exclude: [blocked]
```

Linear scopes polling with `project_slug`; it does not accept `project_id`,
`projectId`, `teamId`, or `team_id` as aliases. When provided, `api_key` must
be an environment reference so secrets remain outside committed workflow policy;
when omitted, the runtime uses `LINEAR_API_KEY`. Its documented
lifecycle default is `Todo`/`In Progress` active, `Done` terminal, `Todo`
blocker-check, and no planning states.

```yaml
tracker:
  kind: file
  provider:
    path: $GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH
    project_id: e2e-test
```

The file adapter is for local and Docker E2E fixtures. `provider.path` is the
required JSON fixture path unless `GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH` is set
as the documented compatibility fallback; its defaults are `Ready`/`In Progress` active,
`Done`/`Cancelled` terminal, `Ready` blocker-check, and no planning states.
To tolerate a transient partial read while a bind-mounted fixture is being
replaced, the adapter retries one JSON syntax failure once. A persistently
malformed fixture still fails loudly rather than being treated as an empty tracker.

## Standalone Projects

`gh-symphony project start` runs the project folder in the working directory as
an independent orchestration instance; `--project-dir <path>` names a different
folder. The folder owns `WORKFLOW.md`, optional `.mcp.json`, `.env`, and
`.agent/skills/`; the referenced repository remains unmodified. `WORKFLOW.md`
must declare `repository.slug`. Configuration is derived
from the folder on every start and cached under
`<config-dir>/projects/<project-id>/`, where the project id is a stable function
of the folder path — there is no registration step, and folder-addressed lifecycle does not rely
on active-project state.
Folder-addressed lifecycle commands do not consult `activeProject`. Diagnostics have a separate
selection rule: an explicit selector wins, then an exact registered `projectDir` match for the
working directory, then the global registry's `activeProject` as a fallback.
The cached `projectDir` is always absolute; persisted relative values are
rejected instead of being resolved against the daemon working directory. Issue workspaces are
created under the project's `workspace.root` (spec 9.1), resolved relative to
the project folder and defaulting to `<project-dir>/.runtime/workspaces`; the
directory is created with mode `0700` when it does not exist. Issue workspaces
live at `<workspace.root>/<sanitized-issue-identifier>`. For a fresh workspace,
the orchestrator creates its `repository` directory and invokes `after_create`;
the generated default hook clones the configured target and checks out
`symphony/<project-slug>/<sanitized-issue-id>` (or the configured branch
template). Repository population and synchronization are hook policy, not
orchestrator behavior. The project `.env` is loaded first
for project hooks and workers, then host process values override it; keep it
mode `0600` and do not commit it. Workflow reload caching compares a SHA-256
digest of the effective environment so project and host secret values are not
retained in plaintext cache metadata. An explicit `--config <dir>` is exported
to `GH_SYMPHONY_CONFIG_DIR` for the process so spawned workers use the same
directory as the rest of the CLI state.

If `workflow init` would change an existing `WORKFLOW.md` or `--output` file,
it asks before replacing it and defaults to **No**. With `--non-interactive`,
it exits with code 1 before writing any files. Use `--dry-run` to preview
changes or choose a new `--output` path. Identical files are left in place.

`gh-symphony workflow init` creates the referenced
`hooks/after_create.sh` as an executable file. A manually assembled standalone
folder must copy it, provide its own executable file, or symlink the configured
path to an executable regular file. Relative `after_create` paths resolve from
the directory containing `WORKFLOW.md`; relative `before_run`, `after_run`,
and `before_remove` paths resolve from the populated issue workspace.
`project start` and default `doctor` validate `after_create` and absolute
hook paths immediately. They report workspace-relative hooks as deferred
because no issue workspace exists yet; the orchestrator validates those hooks
during run reconciliation once their workspace is available. A validation
failure before dispatch or restart is a project configuration fault and does
not alter the per-issue failure retry count. On an initial run, executing a
workspace-relative hook is the first opportunity to discover that its path is
invalid, so that execution failure can consume one retry; reconciliation
validates the retained workspace before any subsequent restart.

Changing `workspace.root` emits a `workspace-root-relocated` event and a stderr
warning naming the previous and new paths before replacing the workspace
record; inspect the previous path for work to recover or delete.

When a local project targets a repository that also commits its own
`WORKFLOW.md`, the status surface reports a shadow warning naming the repository.
For a remote-only target, the orchestrator does not clone merely to inspect a
possibly shadowed workflow; only the explicit project-folder policy is loaded.

## Workflow Lifecycle Phases

Tracker-specific settings belong in `tracker.provider`. Core preserves every
provider key without interpreting it, while the selected tracker adapter
validates that block. Flat tracker keys are rejected with
`workflow_deprecated_key`; run `gh-symphony doctor` for the copyable provider
migration block. `active_states` and `terminal_states` must be YAML lists (not
comma-separated strings) and must be configured explicitly unless the selected
adapter supplies lifecycle defaults.

`tracker.active_states` controls dispatch eligibility, while
`tracker.provider.planning_states` classifies states for prompt policy and status
surfaces. Classification is independent of dispatch eligibility: a matching
planning state resolves to `planning` even when it is absent from
`active_states`. Both lists use trimmed, case-insensitive state matching.
Planning matching is evaluated before the active-state check; other matching
active states resolve to `implementation`, and unmatched states have no
execution phase.

The resolved value is exposed to the `WORKFLOW.md` prompt body as
`{{ execution_phase }}`. This field is classification, not an orchestration
gate: configure a Liquid conditional in the prompt when planning runs must not
implement. Existing prompts that do not reference the variable keep their
current behavior.

### Runtime prompt variables

Dispatch selects a runtime for the current issue state. A retry can select a
different profile if the state changes. `workflow preview` uses the preview
issue's state for the same selection.

For the Ready issue in the [profile example](#runtime-profile-validation),
`{{ runtime.profile }}/{{ runtime.kind }}/{{ runtime.model }}` renders
`plan/claude-print/planning-model`. The In progress continuation renders
`default/codex-app-server/main-model`.

- `{{ runtime.profile }}` is the selected profile ID or `default` when no route matches.
- `{{ runtime.kind }}` is the selected runtime's kind (`codex-app-server`, `claude-print`, or `custom`). Legacy `codex` workflows use `codex-app-server`.
- `{{ runtime.model }}` is the configured model or an empty string when unset.

```liquid
{% if runtime.kind == "claude-print" %}
Use the Claude skill invocation syntax.
{% endif %}
```

### GitHub Project provider profile

For `tracker.kind: github-project`, configure GitHub-specific settings in
`tracker.provider`. The adapter owns `project_id`, `endpoint`, `state_field`,
`priority`, `pickup_labels`, `blocker_check_states`, and `planning_states`.
Unknown provider keys are preserved so provider extensions remain forward
compatible. `project_id`, `endpoint`, and `state_field` are non-empty strings
when supplied; `endpoint` must be an HTTP(S) URL; state lists contain only
non-empty strings.

```yaml
tracker:
  kind: github-project
  provider:
    project_id: PVT_kwDOxxxxxx
    endpoint: https://api.github.com/graphql
    state_field: Status
    blocker_check_states: [Todo]
    planning_states: []
    pickup_labels:
      include: [agent-ready]
      exclude: [blocked]
    priority:
      source: disabled
  active_states: [Todo, In Progress]
  terminal_states: [Done]
```

The documented GitHub Project lifecycle profile is `Status`, active states
`Todo` and `In Progress`, terminal state `Done`, blocker-check state `Todo`,
and no planning states. These defaults apply only when the corresponding list
or field is omitted. Flat `tracker.project_id`, `tracker.endpoint`,
`tracker.state_field`, `tracker.priority`, `tracker.pickup_labels`,
`tracker.blocker_check_states`, and `tracker.planning_states` aliases are no
longer accepted. `gh-symphony workflow validate` reports
`workflow_deprecated_key`; run `gh-symphony doctor` to obtain a copyable
`tracker.provider` migration block. See
[ADR 2026-08-29](adr/2026-08-29_tracker-provider-alias-deprecation.md).

## Skill Layering

Before each worker attempt the orchestrator injects agent skills into the
issue worktree, merged from two layers with later layers overriding earlier
ones by skill directory name:

| Layer   | Source directory               | Notes                                     |
| ------- | ------------------------------ | ----------------------------------------- |
| Global  | `~/.gh-symphony/skills/`       | Shared across every project on the host   |
| Project | `<project-dir>/.agent/skills/` | Standalone project folder (or repository) |

With named profiles, the orchestrator prepares one directory per supported
kind across the default runtime and all entries in `runtimes`. Codex uses
`.codex/skills/` and Claude uses `.claude/skills/`. Custom profiles add no
directory. Without profiles, the agent command still selects a single
destination and unrecognized commands skip injection.

Symphony checks that linked destinations stay inside the checkout before
creating missing directories. If Git cannot check a skill, injection stops.
Symphony preserves tracked skills and records injected names in
`.gh-symphony-injected-skills.json` for cleanup on the next attempt.

During preparation, Symphony replaces its previous directory-wide rule in
Git’s `info/exclude` with rules for the manifest and each injected name.
Linked worktrees share this file. Symphony locks the update and combines
injected names from live worktree manifests at each resolved skills path.
A name injected in any worktree hides untracked files under that name in
all checkouts, even where the skill is tracked. Other names stay visible.
Preparing the path again drops names that no worktree needs. On Git
versions that reject `worktree list --porcelain -z`, Symphony retries with
line-delimited output. If a peer manifest is unreadable, Symphony warns
with its path and retains existing rules for that directory until the
peer is repaired. If preparation times out waiting for `info/exclude.lock`,
remove the reported lock only after verifying that no writer is active.

If you downgrade to 3.0.3 and upgrade again, check `git rev-parse --git-path
info/exclude` for a directory rule such as `.codex/skills/`. Once a managed
block exists, Symphony preserves rules outside it. Remove the extra rule
if the downgrade added it. If a previously injected skill becomes tracked,
Symphony removes untracked copies that still match the source. Review any
remaining files before staging if the source changed or disappeared.

<a id="environment-loading-order"></a>

## Worker And Agent-Child Environment Boundary

Worker and hook environments are merged in this order, with later values taking
precedence:

| Priority | Source                           | Applies to                                        |
| -------- | -------------------------------- | ------------------------------------------------- |
| 1        | Project `.env` file              | Hooks and worker processes                        |
| 2        | Orchestrator process environment | CLI, orchestrator, worker, runtime adapters       |
| 3        | Symphony-injected context        | Worker identity, issue metadata, runtime settings |

The worker, workflow hooks, and coding-agent child are three distinct
environment boundaries. Codex and default custom commands start from
allowlists. Claude and custom commands with environment inheritance enabled
start from the worker environment and filter it before launch.

| Source                             | Agent-child result                                                                                                                                                                                                                |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portable runtime variables         | Codex copies its runtime-safe process allowlist, including `LC_*` locale variables. Default custom commands include `LANG`. Claude and inheriting custom commands can also receive other locale variables.                        |
| Symphony run context               | Only the non-secret names in the [agent-visible Symphony context](#agent-visible-symphony-context) are copied.                                                                                                                    |
| Runtime-managed values             | `HOME`, `USERPROFILE`, and `GH_CONFIG_DIR` point into the private child home. Codex and Claude also receive a private `DOCKER_CONFIG`; provider access follows the [runtime authentication rules](#agent-runtime-authentication). |
| Credentials and host configuration | Tracker-declared secrets, broker controls, Git/SSH credential plumbing, and operator `gh` configuration are stripped or replaced. Custom compatibility mode can inherit `DOCKER_CONFIG`.                                          |

Project `.env` entries can reach Claude and inheriting custom commands,
including undeclared secrets. Keep unrelated secrets out of the worker
environment. See [agent runtime authentication](#agent-runtime-authentication)
for the names filtered across profiles.

At dispatch, the tracker adapter resolves a tenant-scoped credential
from the project `.env` first and the daemon environment second, then injects it
only into the worker host environment. The credential remains excluded from the
coding-agent child. GitHub tracker polling and host-owned tools require
`GITHUB_GRAPHQL_TOKEN`. Linear likewise treats
each scope atomically: when either `LINEAR_AUTHORIZATION` or `LINEAR_API_KEY`
is present in the project `.env`, only values from that project scope are
forwarded and daemon values are not mixed into the credential set.
The worker validates this effective credential set before runtime launch.
GitHub requires `GITHUB_GRAPHQL_TOKEN`;
Linear requires `LINEAR_AUTHORIZATION` or `LINEAR_API_KEY`. `doctor` applies
the GitHub adapter's same project-first selection and reports the managed
project `.env` path when remediation is required.

The project `.env` lives in the project folder and is Symphony's only `.env`
file source. Symphony does not load `<repository>/.env`; that file remains
application-owned. Each worker host is spawned from its run-scoped runtime
directory rather than inheriting the daemon's working directory.

The project `.env` is read at each consumption point. In particular,
`after_create` and `before_run` hooks run before the worker environment is
resolved, so an approved hook may update the project `.env` for the worker
spawned in that same run. Credential resolution and the missing-credential
diagnostic use the same post-hook snapshot as that worker. The persisted run
record stores only a SHA-256 digest of that project environment snapshot, never
its variable names or values. The digest excludes run-scoped worker metadata so
operators can compare whether the project environment changed between runs.

### Auth And API Endpoints

These variables are user-facing and are safe to set in local shells, CI, or
container environments.

| Variable                 | Default                                                                                                          | Read by                                                                | Audience                                            | Notes                                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_GRAPHQL_TOKEN`   | unset                                                                                                            | CLI, orchestrator, GitHub tracker, worker host tools and Git transport | User-facing                                         | Token-only GitHub auth source. Requires `repo`, `read:org`, and `project` scopes. Not inherited by agent children by default.                                       |
| `GITHUB_GRAPHQL_API_URL` | unset; GitHub tooling falls back to the public GitHub GraphQL endpoint unless tracker config injects an endpoint | CLI doctor, Codex runtime, Claude runtime                              | User-facing, GHES                                   | Process-level GraphQL endpoint override. For GHES, prefer `tracker.provider.endpoint` in `WORKFLOW.md`; if both are set, keep them identical.                       |
| `GITHUB_PROJECT_ID`      | unset; injected from project config for workers                                                                  | Codex runtime, Claude runtime                                          | Internal unless running a runtime launcher manually | Passed to GitHub GraphQL tooling so agent tools can target the active Project.                                                                                      |
| `LINEAR_API_KEY`         | unset                                                                                                            | CLI, Linear tracker, worker host tools                                 | User-facing for Linear tracker projects             | Required for Linear project startup. Retained at the host boundary and not inherited by agent children by default.                                                  |
| `LINEAR_AUTHORIZATION`   | unset                                                                                                            | Linear tracker, worker host tools                                      | Advanced                                            | Optional raw Linear authorization value for host-side Linear operations; it takes priority over `LINEAR_API_KEY` and is not inherited by agent children by default. |
| `LINEAR_GRAPHQL_URL`     | `https://api.linear.app/graphql` when the Linear tool is enabled                                                 | Codex runtime, Claude runtime                                          | User-facing for Linear Enterprise/proxy setups      | Overrides the Linear GraphQL endpoint.                                                                                                                              |

### Git Access

The Git host and username settings support Git traffic targeting a
non-`github.com` host. Retired GitHub broker names, including
`GITHUB_TOKEN_BROKER_SECRET`, remain reserved only in the child-boundary
denylist; they are not configuration inputs and host Git publication does not
use them.

| Variable                                                     | Default          | Read by                   | Audience          | Notes                                                                                                                                                  |
| ------------------------------------------------------------ | ---------------- | ------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GITHUB_GIT_HOST`                                            | `github.com`     | Git credential helper     | User-facing, GHES | Git host matched by the direct-token credential helper, for example `github.example`; retained at the host boundary.                                   |
| `GITHUB_GIT_USERNAME`                                        | `x-access-token` | Git credential helper     | User-facing       | Username emitted by the credential helper for HTTPS Git auth.                                                                                          |
| `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_n`, `GIT_CONFIG_VALUE_n` | unset            | Worker host Git transport | Advanced          | Process-level Git configuration entries honored by host Git operations. `GIT_CONFIG_COUNT` must be a non-negative safe integer or the transport fails. |

When host Git credentials are available, Symphony appends its
`credential.helper` entry after the caller-supplied indexed Git configuration.
Git therefore consults caller-supplied credential helpers first, and a helper
that returns complete credentials can shadow Symphony's tenant-scoped helper.
Treat `GIT_CONFIG_*` values from the process or project `.env` as trusted host
configuration.

Workspace Git inspections use a separate environment. The daemon passes only
`LANG`, `LC_ALL`, `LC_CTYPE`, `PATH`, `PATHEXT`, `SYSTEMROOT`, `TMPDIR` and
`WINDIR` from its environment. It sets `HOME` to the temporary directory,
disables global and system Git configuration and turns off terminal prompts.
Indexed host Git settings and credentials stay out of these checks.

### Agent Runtime Authentication

These variables are inputs to the selected built-in runtime's authentication
contract. The CLI also uses them during setup and doctor checks where
applicable; provider credentials are not part of the general child environment
allowlist.

| Variable            | Default | Read by                                    | Audience             | Notes                                                                                                                                    |
| ------------------- | ------- | ------------------------------------------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `OPENAI_API_KEY`    | unset   | Codex runtime                              | User-facing          | Direct Codex/OpenAI credential.                                                                                                          |
| `OPENAI_BASE_URL`   | unset   | Codex runtime                              | User-facing/advanced | Optional OpenAI-compatible endpoint override passed to Codex.                                                                            |
| `OPENAI_ORG_ID`     | unset   | Codex runtime                              | User-facing/advanced | Optional OpenAI organization value passed to Codex.                                                                                      |
| `OPENAI_PROJECT`    | unset   | Codex runtime                              | User-facing/advanced | Optional OpenAI project value passed to Codex.                                                                                           |
| `ANTHROPIC_API_KEY` | unset   | CLI setup/doctor, Claude preflight/runtime | User-facing          | Direct Claude credential. Required for bare Claude runtimes.                                                                             |
| `CODEX_HOME`        | unset   | Codex runtime launcher                     | User-facing/advanced | Host-side source for Codex `auth.json`. The child always receives a workspace-contained `CODEX_HOME`; host configuration is not exposed. |

The worker applies these rules to the selected runtime on every turn.

- Codex receives only the four OpenAI variables above for direct provider access.
- Claude drops the four OpenAI variables and credentials declared by the
  default runtime or named profiles. Claude retains its own sign-in variables
  even when another profile declares them.
- Custom commands receive only their declared `auth.env` credentials by default.
  With environment inheritance enabled, they exclude other profiles' declared
  credentials, the four OpenAI variables when Codex is configured, and the
  Claude sign-in variables below when Claude is configured. A standalone
  custom command with inheritance enabled keeps its provider settings.

The following Claude sign-in variables are shared across Claude profiles.

| Provider  | Variables                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic | `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`                                                                      |
| Bedrock   | `AWS_BEARER_TOKEN_BEDROCK`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_PROFILE`, `AWS_SHARED_CREDENTIALS_FILE` |
| Vertex    | `GOOGLE_APPLICATION_CREDENTIALS`                                                                                                            |
| Foundry   | `ANTHROPIC_FOUNDRY_API_KEY`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_FEDERATED_TOKEN_FILE`                      |

Other provider settings such as `ANTHROPIC_BASE_URL` pass through unless
another profile declares them. `auth.env` accepts a single name or a list, for
example `env: [AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY]`. Each name is
validated even when unset. An invalid second entry in the `ship` profile is
reported at `runtimes.ship.auth.env[1]`. Both `doctor` and `workflow validate`
check every declared custom credential. For each runtime, `doctor` also lists
the names of configured profile and known provider variables that are set
but withheld by credential isolation. It never prints their values.

For both default and named runtimes, omit `auth.env` or set it to `null` to
declare no additional keys. Workflows that used `[]` must now omit the field
or supply at least one name. Scalar names and list entries must be non-empty
strings without whitespace, control characters or `=`. Replace assignments
like `KEY=value` with the name alone and supply the value in the environment.
Custom commands can still read names like `1.Acme-key` directly even if a
shell cannot export them as identifiers.

Remove repeated entries within a list. Validation compares uppercase spellings
on every host to avoid Windows key collisions, so even `[Token, TOKEN]` now
fails on case-sensitive systems. Rename one key if both are needed. Lookup
keeps the original spelling, and separate profiles can declare the same name.

For every runtime kind, `runtime.auth.env` and `runtimes.<name>.auth.env` reject
the following names. Declaring one as a credential could remove it from another
profile's environment and prevent the runtime from starting.

- Process and terminal variables: `COLORTERM`, `LANG`, `PATH`, `SHELL`, `SYSTEMROOT`,
  `TEMP`, `TERM`, `TMP`, `TMPDIR`, `USER`.
- Child directories: `HOME`, `USERPROFILE`, `GH_CONFIG_DIR`.
- Worker context: `SYMPHONY_ASSIGNED_BRANCH`, `SYMPHONY_ISSUE_ID`,
  `SYMPHONY_ISSUE_IDENTIFIER`, `SYMPHONY_ISSUE_STATE`, `SYMPHONY_TRACKER_KIND`,
  `SYMPHONY_WORKER_SOCKET`, `TARGET_REPOSITORY_CLONE_URL`, `TARGET_REPOSITORY_NAME`,
  `TARGET_REPOSITORY_OWNER`, `TARGET_REPOSITORY_URL`.

To share one otherwise excluded variable, name it in the selected Claude or
custom profile. For example, a Claude tool that calls OpenAI can use this
configuration when the worker already has the key.

```yaml
runtime:
  kind: claude-print
  auth:
    env: OPENAI_API_KEY
```

Use the variable name, never its value. This does not bypass tracker, broker
or host credential restrictions. Claude and custom compatibility mode can
still inherit unrelated worker variables. Declare each custom credential on
its owning profile so the worker can identify it.

When a direct provider API key is absent, the non-bare Codex and Claude
runtimes copy only the provider login needed by the selected agent into a
private child home. Codex stages `auth.json`; Claude stages only
`claudeAiOauth` from `.claude/.credentials.json` and excludes `mcpOAuth`. For
those two runtimes, child `HOME`, `CODEX_HOME`, and `GH_CONFIG_DIR` stay inside
the workspace runtime directory, with no host `gh` configuration or tracker
credential files. Available host Docker CLI plugins are linked into the private
child `.docker/cli-plugins` directory, and the runtimes set `DOCKER_CONFIG` to
that private directory. Symphony never copies the operator's Docker
`config.json`, registry auth, credential store, or credential-helper settings;
`DOCKER_CONFIG` is runtime-managed rather than inherited from operator input.
When the host has no CLI plugin directory, nothing is staged and Docker
availability remains unchanged.

### Dedicated Codex login

Run `CODEX_HOME="$HOME/.codex-symphony" codex login` and configure the daemon
with that absolute path. A managed project `.env` can override the daemon's
`CODEX_HOME`. An explicit runtime override takes precedence over both. The
default is `~/.codex`. Blank values are ignored. Relative paths are rejected.
Use a regular `auth.json` file. For a symlink, point `CODEX_HOME` directly at
the directory containing the original login instead. Keep the host directory private and writable on a local
filesystem. With `OPENAI_API_KEY`, Symphony skips file staging and refresh.

At worker startup, Symphony checks the access JWT expiry. With less than 48
hours left, it takes an OS-backed SQLite lock on `.symphony-auth-refresh.lock`
in the selected home, rereads the login and refreshes it if still needed.
Leave the empty lock file in place. Process exit releases ownership. Other
Codex clients do not participate in this lock, so use a dedicated login.
Symphony replaces host `auth.json` atomically with mode `0600`. The worker
receives a separate `0600` file with `tokens.refresh_token` set to `""`.
Sessions and application databases remain private to each run.

Opaque access tokens lack a usable expiry and skip proactive refresh.
If refresh fails, Symphony warns and uses the current login while valid.
If saving a refreshed login fails, sign in again immediately because the provider
may have rotated the refresh token. After expiry, repeat `CODEX_HOME="$HOME/.codex-symphony" codex login` with the
affected path and retry. Running agents cannot renew their own login.

### Custom Runtime Authentication And Compatibility

Custom commands are untrusted children. By default they receive portable
execution variables, a private workspace-contained `HOME` and `GH_CONFIG_DIR`,
`GIT_TERMINAL_PROMPT=0`, the rendered prompt, and stdin. Unlike the built-in
runtimes, they do not receive a runtime-managed `DOCKER_CONFIG`.

Declare the provider credentials a custom command needs with `runtime.auth.env`:

```yaml
runtime:
  kind: custom
  command: acme-agent
  auth:
    env: ACME_AGENT_TOKEN
```

Only `ACME_AGENT_TOKEN` is copied into the default child environment when it is
present in the worker environment. Use a dedicated least-privilege provider
token; do not declare a tracker or broker credential as custom runtime auth.
`runtime.auth.env` fails workflow validation when it names a reserved GitHub,
Linear, or credential-broker value, or a tracker-declared secret name. This
prevents a security-sensitive configuration from silently starting an
unauthenticated custom command. The selected tracker adapter supplies those
names during workflow loading, so the result is the same in the orchestrator
and the dispatched worker.

`runtime.isolation.inherit_environment: true` is a compatibility escape hatch
for commands that cannot yet operate under the explicit contract. It inherits
worker variables, including undeclared secrets, subject to the runtime
credential filters above. It overrides `HOME` and
`GH_CONFIG_DIR` and removes tracker credentials, broker/authentication controls,
and host Git credential-helper settings. Compatibility mode does not install a
private `DOCKER_CONFIG`; an operator-provided value can therefore be inherited
from the worker environment. Starting with the #812 runtime
context fix, compatibility inheritance no longer passes raw tracker or broker
credentials through to the custom agent; commands that relied on those inherited
values must declare a dedicated least-privilege provider credential with
`runtime.auth.env`.
This is an intentional repository-local divergence from upstream Symphony
§10.5, §15.3, and §17.5. Use compatibility inheritance only during migration
and remove it as soon as the command's required inputs can be declared.
It is valid only with `runtime.kind: custom`; other runtime kinds fail workflow
validation rather than silently ignoring it.

### CLI And Project Runtime

These variables affect the local `gh-symphony` process or project runtime
layout.

| Variable                               | Default                                                                                       | Read by                       | Audience           | Notes                                                                                                                                                                                                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GH_SYMPHONY_CONFIG_DIR`               | CLI default config directory; official container sets `/var/lib/gh-symphony`                  | CLI                           | User-facing/ops    | Overrides the global runtime config directory. `--config <dir>` takes precedence and selects project runtime state, including daemon PID records.                                                                                                                                       |
| `GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH` | unset                                                                                         | CLI file tracker              | Internal/E2E       | Compatibility fallback for a file workflow without `tracker.provider.path`; provider paths may also use this variable or another environment reference. Not needed for GitHub or Linear trackers.                                                                                       |
| `GH_SYMPHONY_HTTP_TOKEN`               | random per `project start` process                                                            | CLI HTTP servers              | User-facing/ops    | Shared bearer secret for all `/api/v1/*` routes. Set this for scripts, daemon clients, or a stable dashboard URL.                                                                                                                                                                       |
| `SYMPHONY_EVENTS_DIR`                  | runtime-managed event storage                                                                 | Orchestrator package CLI      | User-facing/ops    | Optional override for where orchestrator events are written.                                                                                                                                                                                                                            |
| `SYMPHONY_LOG_LEVEL`                   | `normal`                                                                                      | CLI, orchestrator package CLI | User-facing/ops    | Supports `normal` and `verbose`. CLI flags override the env value.                                                                                                                                                                                                                      |
| `SYMPHONY_WORKER_COMMAND`              | auto-resolved `@gh-symphony/worker`, bundled worker entry, then `gh-symphony-worker` fallback | Orchestrator                  | User-facing/ops    | Shell command used to start worker processes. Useful for local E2E, debugging, or custom worker wrappers. The command runs from the run-scoped runtime directory, so use an absolute path or one derived from `$WORKING_DIRECTORY`; repository-relative wrapper paths are not resolved. |
| `SYMPHONY_E2E_PROJECT`                 | `symphony-e2e-<worktree-path-hash>`                                                           | Docker E2E runner scripts     | Internal/E2E       | Optional Compose project-name override. The runner derives a stable name from the current worktree and uses it for isolated containers, networks, volumes, and image tags.                                                                                                              |
| `NO_COLOR`                             | unset                                                                                         | CLI                           | User-facing        | Set indirectly by `--no-color`; honored by terminal output rendering.                                                                                                                                                                                                                   |
| `EDITOR` / `VISUAL`                    | `vi` fallback                                                                                 | CLI `config edit`             | User-facing        | Selects the editor for interactive config editing.                                                                                                                                                                                                                                      |
| `PATH` / `PATHEXT`                     | inherited from shell                                                                          | CLI doctor, child processes   | User-facing/system | Used for prerequisite and command discovery.                                                                                                                                                                                                                                            |

### Tuning Knobs

Prefer `WORKFLOW.md` runtime and agent settings for committed policy. These
environment variables are useful for host-level overrides or are injected from
workflow config into the worker.

| Variable                             | Default                                          | Read by                             | Audience          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------ | ------------------------------------------------ | ----------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SYMPHONY_MAX_NONPRODUCTIVE_TURNS`   | `3`                                              | Orchestrator, worker, Codex runtime | User-facing/ops   | Maximum consecutive turns without local workspace/HEAD progress before convergence handling. Canonical tracker state is read before each turn after the first and again at the threshold; a confirmed state outside the workflow's active states completes the run, while transient/unconfirmed reads fail closed after `SYMPHONY_REFRESH_FAILURE_THRESHOLD`. Permanently unsupported state reads warn once and skip between-turn tracker gates; at the convergence threshold, the worker accepts its local non-productive signal. These reads may consume live provider requests. Comments, PR pushes, and active-to-active transitions do not reset this counter. |
| `SYMPHONY_REFRESH_FAILURE_THRESHOLD` | `3`                                              | Worker                              | User-facing/ops   | Consecutive transient or malformed tracker-state refresh failures allowed before a worker fails closed. Confirmed reads reset the count. `tracker_state_requests_unsupported` is a permanent capability result and is excluded from this counter.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `SYMPHONY_CONVERGENCE_LOCK_TTL_MS`   | `86400000`                                       | Orchestrator                        | User-facing/ops   | Maximum lock age in milliseconds. Expiry records `convergence-lock-expired`. Confirmed clean-workspace retries release the lock immediately.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SYMPHONY_READ_TIMEOUT_MS`           | `5000`                                           | Worker                              | Internal/injected | JSON-RPC read timeout for Codex app-server. Claude print mode uses `stall_timeout_ms` for the slower initial CLI/MCP/first-output wait. Sourced from `runtime.timeouts.read_timeout_ms` or legacy `codex.read_timeout_ms`.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `SYMPHONY_TURN_TIMEOUT_MS`           | `3600000`                                        | Worker                              | Internal/injected | Maximum silence interval for the active turn: Codex app-server output and Claude print-mode stdout/stderr chunks each reset it. It does not cap total turn duration. The orchestrator reclaims inactive workers after 30 minutes, so values above that have an effective 30-minute ceiling. Sourced from `runtime.timeouts.turn_timeout_ms` or legacy `codex.turn_timeout_ms`.                                                                                                                                                                                                                                                                                      |
| `SYMPHONY_MAX_TURNS`                 | `20` from workflow defaults                      | Worker                              | Internal/injected | Maximum turns for one worker session, including Claude print-mode session-resumed continuation turns. Configure through `WORKFLOW.md` agent settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SYMPHONY_APPROVAL_POLICY`           | `never` in worker policy resolution              | Worker                              | Internal/injected | Codex approval policy. Only `never` is supported: workflows using another value fail validation before a worker can issue an unhandled approval request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SYMPHONY_THREAD_SANDBOX`            | `danger-full-access` in worker policy resolution | Worker                              | Internal/injected | Codex thread sandbox. Configure through `WORKFLOW.md`; injected into workers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `SYMPHONY_TURN_SANDBOX_POLICY`       | unset                                            | Worker                              | Internal/injected | Optional per-turn sandbox policy. Configure through `WORKFLOW.md`; injected into workers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SYMPHONY_AGENT_COMMAND`             | workflow runtime command                         | Codex runtime launcher              | Internal/injected | Shell command used by the runtime launcher. Configure through `WORKFLOW.md` instead of setting directly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Worker Host Context

The orchestrator injects these into worker processes. They are documented for
debugging, custom worker wrappers, and hook authors; operators usually should
not set them manually.

| Variable                          | Default                                      | Read by                                           | Audience          | Notes                                                                                                                                                                                                                                                                         |
| --------------------------------- | -------------------------------------------- | ------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROJECT_ID` / `CODEX_PROJECT_ID` | active project ID                            | Codex runtime launcher                            | Internal/injected | Runtime project identity. One of these is required when running the launcher directly.                                                                                                                                                                                        |
| `WORKING_DIRECTORY`               | issue repository checkout path               | Worker, Codex runtime launcher                    | Internal/injected | Worker cwd / repository workspace path. Required when running a launcher directly.                                                                                                                                                                                            |
| `SYMPHONY_ASSIGNED_BRANCH`        | orchestrator-captured checkout branch        | Worker host Git transport                         | Internal/injected | Immutable per-run publication target captured before the coding-agent child starts. The host refuses to publish when the child moves the worktree to another branch.                                                                                                          |
| `WORKSPACE_RUNTIME_DIR`           | issue runtime directory                      | Worker, Codex runtime, Claude runtime             | Internal/injected | Stores worker runtime artifacts such as token usage and MCP config. Claude's generated `mcp.json` uses only the worker-owned loopback Streamable HTTP URL plus an ephemeral per-run session capability; excluded HTTP, SSE, and subprocess declarations are reported by name. |
| child `HOME` / `GH_CONFIG_DIR`    | `<WORKSPACE_RUNTIME_DIR>/child-home`         | Codex, Claude, and default custom child processes | Internal/injected | Isolates agent configuration from the operator's home, `gh auth` store, and global Git credential helpers.                                                                                                                                                                    |
| child `DOCKER_CONFIG`             | `<WORKSPACE_RUNTIME_DIR>/child-home/.docker` | Codex and Claude child processes                  | Internal/injected | Points at runtime-staged Docker CLI plugin links only. Host `config.json`, registry credentials, credential stores, and helper configuration are not copied.                                                                                                                  |
| `SYMPHONY_RENDERED_PROMPT`        | rendered issue prompt                        | Worker                                            | Internal/injected | Prompt sent to the agent runtime.                                                                                                                                                                                                                                             |
| `SYMPHONY_RUN_ID`                 | current run ID                               | Worker, hooks                                     | Internal/injected | Unique run identifier.                                                                                                                                                                                                                                                        |
| `SYMPHONY_ORCHESTRATOR_URL`       | internal worker API URL                      | Worker                                            | Internal/injected | Used for authenticated worker-state, turn-lease, run-scoped tracker state, and assigned-branch publication requests.                                                                                                                                                          |
| `SYMPHONY_ORCHESTRATOR_TOKEN`     | process-random secret                        | Worker                                            | Internal/injected | Authenticates worker-only orchestrator API calls, including `POST /api/v1/assigned-branch/publish`; never exposed through status APIs.                                                                                                                                        |
| `SYMPHONY_CONTINUATION_GUIDANCE`  | workflow continuation guidance               | Worker                                            | Internal/injected | Prompt guidance used on continuation turns.                                                                                                                                                                                                                                   |
| `SYMPHONY_TRACKER_ADAPTER`        | active tracker adapter                       | Worker                                            | Internal/injected | Tracker adapter name, for example `github-project`, `linear`, or `file`.                                                                                                                                                                                                      |
| `SYMPHONY_TRACKER_KIND`           | active tracker kind                          | Codex runtime, Claude runtime, worker routing     | Internal/injected | Enables Linear tooling when set to `linear`.                                                                                                                                                                                                                                  |
| `SYMPHONY_TRACKER_BINDING_ID`     | tracker binding ID                           | Worker                                            | Internal/injected | Tracker binding metadata.                                                                                                                                                                                                                                                     |
| `SYMPHONY_TRACKER_ITEM_ID`        | tracker item ID                              | Worker                                            | Internal/injected | Tracker item metadata.                                                                                                                                                                                                                                                        |
| `SYMPHONY_ISSUE_ID`               | tracker issue ID                             | Worker                                            | Internal/injected | Tracker-native issue identifier.                                                                                                                                                                                                                                              |
| `SYMPHONY_ISSUE_IDENTIFIER`       | `owner/repo#number` or tracker equivalent    | Worker, hooks                                     | Internal/injected | Human-readable issue identifier.                                                                                                                                                                                                                                              |
| `SYMPHONY_ISSUE_TITLE`            | issue title                                  | Worker                                            | Internal/injected | Used for turn titles and context.                                                                                                                                                                                                                                             |
| `SYMPHONY_ISSUE_STATE`            | tracker state                                | Worker, hooks                                     | Internal/injected | Current tracker state at dispatch time.                                                                                                                                                                                                                                       |
| `SYMPHONY_ISSUE_SUBJECT_ID`       | tracker subject ID                           | Worker, hooks                                     | Internal/injected | Subject ID used for tracker-specific mutations.                                                                                                                                                                                                                               |
| `SYMPHONY_ISSUE_WORKSPACE_KEY`    | workspace key                                | Worker, hooks                                     | Internal/injected | Stable workspace key; sanitized identifiers add a 16-hex SHA-256 suffix.                                                                                                                                                                                                      |
| `SYMPHONY_WORKFLOW_PATH`          | workflow file path                           | Worker                                            | Internal/injected | Path to the resolved workflow policy file.                                                                                                                                                                                                                                    |
| `TARGET_REPOSITORY_CLONE_URL`     | target repo clone URL                        | Worker host Git transport                         | Internal/injected | Orchestrator-owned fetch/push target for the issue repository. Host transport does not resolve the mutable checkout's `origin`; authenticated commands run from a temporary bare repository with hooks disabled.                                                              |
| `TARGET_REPOSITORY_OWNER`         | target repo owner                            | Worker                                            | Internal/injected | Repository owner.                                                                                                                                                                                                                                                             |
| `TARGET_REPOSITORY_NAME`          | target repo name                             | Worker                                            | Internal/injected | Repository name.                                                                                                                                                                                                                                                              |
| `TARGET_REPOSITORY_URL`           | target repo URL                              | Worker                                            | Internal/injected | Browser URL for the repository.                                                                                                                                                                                                                                               |

<a id="agent-visible-symphony-context"></a>

### Agent-Visible Symphony Context

Every Codex, Claude, and custom coding-agent child receives the same explicit,
non-secret run context. The allowlist is defined by
`AGENT_VISIBLE_SYMPHONY_CONTEXT_ENVIRONMENT_NAMES` in `@gh-symphony/core`:

| Variable                      | Agent-visible meaning                                          |
| ----------------------------- | -------------------------------------------------------------- |
| `SYMPHONY_ASSIGNED_BRANCH`    | Immutable branch assigned to this run.                         |
| `SYMPHONY_ISSUE_ID`           | Tracker-native issue ID.                                       |
| `SYMPHONY_ISSUE_IDENTIFIER`   | Human-readable issue identifier.                               |
| `SYMPHONY_ISSUE_STATE`        | Tracker state captured for dispatch.                           |
| `SYMPHONY_TRACKER_KIND`       | Active tracker kind.                                           |
| `SYMPHONY_WORKER_SOCKET`      | Local socket for this run when the worker has API credentials. |
| `TARGET_REPOSITORY_CLONE_URL` | Repository clone URL with URL userinfo removed.                |
| `TARGET_REPOSITORY_OWNER`     | Repository owner.                                              |
| `TARGET_REPOSITORY_NAME`      | Repository name.                                               |
| `TARGET_REPOSITORY_URL`       | Repository browser URL.                                        |

The operator API reads `GH_SYMPHONY_HTTP_TOKEN` from the managed project’s
`.env`. After upgrading, an existing value becomes the live API token on
restart. The process environment takes precedence, even when blank (which
generates a random token). Write the value without quotes in `.env` because
the parser preserves quote characters. The orchestrator removes the token
before dispatch. If a login profile exports `GH_SYMPHONY_HTTP_TOKEN`, the
worker still receives it when the login shell loads that profile. The worker
filters it out before launching any agent, even with custom environment
inheritance enabled.

Claude binary lookup and `claude --version` receive `PATH`, `HOME`, `VOLTA_HOME`,
`ASDF_DATA_DIR`, `ASDF_CLAUDE_VERSION`, `MISE_DATA_DIR` and `MISE_CONFIG_DIR`.
Set custom version manager directories and `ASDF_CLAUDE_VERSION` in the project
`.env` for workers and export them in the shell for `doctor` and `workflow init`.
Windows also passes `USERPROFILE`, `SystemRoot` and `PATHEXT`. Profile
credentials are excluded. If a shim exits unsuccessfully, preflight reports
the exit status and a redacted excerpt of its standard error (or standard output
if standard error is empty). When mise reports a dotenv parse error, preflight
hides the quoted input and keeps the line index when available.

For wrappers that need other variables, set `runtime.command` to the absolute
path of the real Claude executable (for example, `/opt/claude/bin/claude`).
Workers and `doctor` use that setting. `workflow init` checks `claude` before
writing the workflow, so run `PATH="/opt/claude/bin:$PATH" gh-symphony workflow init`
and then set `runtime.command` in the generated file.

Only the listed `SYMPHONY_*` names pass through to agent processes, including
on resumed turns and with custom `inherit_environment: true`. This keeps
`SYMPHONY_ORCHESTRATOR_TOKEN`, `SYMPHONY_ORCHESTRATOR_URL`, `SYMPHONY_RUN_ID`,
tracker binding and item IDs, recovery metadata, policy and turn limits with
the worker. Use names outside the reserved Symphony namespace for custom
authentication. Codex and Claude receive prompts through their protocols.
The custom adapter sets `SYMPHONY_RENDERED_PROMPT` from the current turn and
`SYMPHONY_AGENT_MODEL` only when a model is configured, after filtering.

The worker creates a Unix socket in a private temporary directory. The
`/gh-project` and `/push` skills can request only `POST /api/v1/tracker-state`
and `POST /api/v1/assigned-branch/publish` through it. The worker sets the
destination, run ID and token. Existing skills should remove both Symphony
headers and use the socket with the same request body. For example, read
the current issue state with

```bash
curl --fail-with-body --silent --show-error --unix-socket "$SYMPHONY_WORKER_SOCKET" \
  -X POST http://localhost/api/v1/tracker-state \
  -H 'Content-Type: application/json' --data '{"type":"state-read"}'
```

Anyone with socket access can request those two operations for this run.
Environment filtering prevents accidental inheritance. It is not a security
boundary when the agent and worker run as the same operating system user.

Tracker-declared secret environment names and reserved broker/authentication
variables are removed after environment composition, even if a runtime enables
process-environment compatibility inheritance. Runtime authentication explicitly
configured for the coding agent remains separate from this context allowlist.

### Workflow Hook Context

Workspace hooks receive the merged project/process environment plus these
context variables:

| Variable                        | Default                  | Read by | Audience          | Notes                                       |
| ------------------------------- | ------------------------ | ------- | ----------------- | ------------------------------------------- |
| `SYMPHONY_PROJECT_ID`           | active project ID        | Hooks   | Internal/injected | Orchestrator project ID.                    |
| `SYMPHONY_ISSUE_WORKSPACE_KEY`  | workspace key            | Hooks   | Internal/injected | Stable workspace key for the issue.         |
| `SYMPHONY_ISSUE_SUBJECT_ID`     | tracker subject ID       | Hooks   | Internal/injected | Tracker-specific subject ID.                |
| `SYMPHONY_ISSUE_IDENTIFIER`     | issue identifier         | Hooks   | Internal/injected | Example: `acme/platform#42`.                |
| `SYMPHONY_WORKSPACE_PATH`       | issue workspace root     | Hooks   | Internal/injected | Absolute path to the issue workspace.       |
| `SYMPHONY_REPOSITORY_PATH`      | repository checkout path | Hooks   | Internal/injected | Absolute path to the cloned repository.     |
| `SYMPHONY_REPOSITORY_CLONE_URL` | target clone URL         | Hooks   | Internal/injected | Repository source used by population hooks. |
| `SYMPHONY_REPOSITORY_OWNER`     | target owner             | Hooks   | Internal/injected | Repository owner.                           |
| `SYMPHONY_REPOSITORY_NAME`      | target name              | Hooks   | Internal/injected | Repository name.                            |
| `SYMPHONY_ASSIGNED_BRANCH`      | issue branch             | Hooks   | Internal/injected | Present for fresh `after_create`.           |
| `SYMPHONY_BASE_BRANCH`          | checkout base            | Hooks   | Internal/injected | Optional configured or PR base ref.         |
| `SYMPHONY_RUN_ID`               | current run ID           | Hooks   | Internal/injected | Absent for `after_create`.                  |
| `SYMPHONY_ISSUE_STATE`          | tracker state            | Hooks   | Internal/injected | Absent for `after_create`.                  |

An approved `after_create` hook additionally receives the host Git credential
helper variables needed to clone private repositories, including the GitHub
token consumed by that helper. Token-broker minting credentials are not
exposed. This credential-bearing environment is supplied only to the trusted
population hook; the shipped script removes the token before dependency
installation and build, and these values remain excluded from `before_run`,
`after_run`, `before_remove`, and coding-agent children.
After the hook succeeds, the orchestrator rejects the workspace unless its
current branch equals `SYMPHONY_ASSIGNED_BRANCH`.

## GitHub Tracker Transition Extension

GitHub Project state writes are a repository extension to upstream Symphony SPEC §11.5. Workers send issue-scoped intent to the internal orchestrator API; the orchestrator authorizes the current `SYMPHONY_RUN_ID`, uses its persisted canonical tracker item, serializes requests against the shared GraphQL budget, and confirms an exact-item readback.

**Upgrading to CLI 3.x.** Check `WORKFLOW.md` and the repository’s `gh-project` and `land` skills before restarting dispatch. Remove `comment_body` from every `POST /api/v1/tracker-state` payload. Even a null value returns HTTP 400 with `error: tracker_state_comment_body_retired` and a remedy in `reason`. The tracker receives no request.

Run `gh-symphony workflow validate --file WORKFLOW.md` to check the selected workflow and adjacent `.agent/skills`, `.codex/skills`, and `.claude/skills` directories. `gh-symphony doctor` also checks a resolved local repository when a separate project folder owns the workflow. These warnings use static checks for payload keys and affirmative instructions. They cannot detect every dynamically constructed request.

Two consecutive authenticated rejections from current runs of different issues pause new dispatches and retries for that repository. Repeated calls for one issue count once. A valid transition request clears a pending first rejection. State reads leave it intact. Already running workers can finish. Look for `tracker_state_comment_body_retired` in `gh-symphony project status` or the `warnings` array of `/api/v1/state`. After correcting the files, restart the project to clear the in-memory pause.

Send `type: "transition-request"` with only `expected_state`, `target_state`, and `reason`. Keep the prepared comment separate. Publish it through the host-side GitHub tool only when `ok` is true, `outcome` is `confirmed`, and `state` matches the requested target.

This follows the upstream spec's agent-tool ownership of tracker comments. The GitHub extension is limited to orchestrator-authorized Project state changes and exact-item readback; lifecycle and comment-body policy remain in `WORKFLOW.md`, and Symphony core does not contain GitHub comment mutation semantics.

## Workspace-Key Migration

New issue workspaces preserve readable sanitized identifiers and append a stable
64-bit SHA-256 suffix whenever sanitization changes the identifier, for example
`acme/platform#42` becomes `acme_platform_42-cbb20472b0ece3db`. Existing
suffixless workspace directories are checked after the new key and are reused
in place; Symphony does not rename directories. `gh-symphony project status`
displays `workspace key: legacy` when a suffixless directory is being reused.

The `In review` → `Land` move is a human-owned project-board transition that happens before the Land worker is dispatched. The worker must not synthesize a no-op `Land` → `Land` request or publish a duplicate comment for that external trigger; the orchestrator-owned publication guarantee applies to transitions requested through `/gh-project`.

## Recovery And Resume Context

These variables are internal worker context. The orchestrator clears legacy
budget/resume values on fresh worker sessions to prevent stale process-level
values from leaking into new runs.

| Variable                              | Default                       | Read by        | Audience          | Notes                                                     |
| ------------------------------------- | ----------------------------- | -------------- | ----------------- | --------------------------------------------------------- |
| `SYMPHONY_RECOVERY_KIND`              | unset                         | Worker         | Internal/injected | Recovery mode metadata.                                   |
| `SYMPHONY_RECOVERY_DIRTY_FILES`       | unset                         | Worker         | Internal/injected | One path per line, with control characters escaped.       |
| `SYMPHONY_RECOVERY_SUGGESTED_COMMAND` | unset                         | Worker         | Internal/injected | Suggested recovery command.                               |
| `SYMPHONY_SESSION_STARTED_AT`         | unset on fresh worker start   | Worker/runtime | Internal          | Reserved session metadata.                                |
| `SYMPHONY_GLOBAL_MAX_TURNS`           | cleared on fresh worker start | Worker/runtime | Legacy internal   | Legacy budget context.                                    |
| `SYMPHONY_MAX_TOKENS`                 | cleared on fresh worker start | Worker/runtime | Legacy internal   | Legacy token budget context.                              |
| `SYMPHONY_SESSION_TIMEOUT_MS`         | cleared on fresh worker start | Worker/runtime | Legacy internal   | Legacy session timeout context.                           |
| `SYMPHONY_RESUME_THREAD_ID`           | cleared on fresh worker start | Worker/runtime | Legacy internal   | Resume thread ID.                                         |
| `SYMPHONY_CUMULATIVE_TURN_COUNT`      | `0` on fresh worker start     | Worker/runtime | Internal          | Cumulative turn counter.                                  |
| `SYMPHONY_CUMULATIVE_INPUT_TOKENS`    | `0` on fresh worker start     | Worker/runtime | Internal          | Cumulative input tokens.                                  |
| `SYMPHONY_CUMULATIVE_OUTPUT_TOKENS`   | `0` on fresh worker start     | Worker/runtime | Internal          | Cumulative output tokens.                                 |
| `SYMPHONY_CUMULATIVE_TOTAL_TOKENS`    | `0` on fresh worker start     | Worker/runtime | Internal          | Cumulative total tokens.                                  |
| `SYMPHONY_LAST_TURN_SUMMARY`          | cleared on fresh worker start | Worker/runtime | Internal          | Last turn summary used for continuation/recovery context. |

<a id="otlp-workflow-policy-exporter-support-pending"></a>

### OTLP workflow policy

Enabled CLI sessions emit `symphony.orchestrator.started` with `start.cause`
(`operator`, `control_plane`, `agent_cli`, `boot_recovery` or `crash_recovery`)
and, when available, `previous_instance.id` and `previous_exit.reason`.
An ID without a reason means no matching exit or signaled stop was found.
This can happen after a crash or when a later workflow check overwrites the
exit record before an instance starts.

On shutdown, `symphony.orchestrator.stopping` carries `stop.reason` and
`stop.requested_by` for a matched operator stop (`local-cli` or `agent`).
Both reason fields use `operator_stop`, `signal`, `lease_lost`, `fatal_startup`,
`fatal_runtime` or `completed` (one-shot success). Each restart gets a fresh
`service.instance.id`. A hard kill can prevent the stopping record from
reaching the collector.

Release decision: [accepted ADR](adr/2026-10-19_workflow-owned-otlp-export.md).
Independent delivery, Collector and performance evidence is indexed in the
[release verification record](reports/2026-10-19-otlp-release-verification.md).

The optional `observability.otlp` mapping is parsed structurally by the shared
workflow parser. It defaults to disabled; ambient `OTEL_*` variables do not
enable export. The orchestrator contains a pinned official Logs SDK and bounded
HTTP/protobuf Logs and Metrics pipelines. The audited CLI startup supplies H's
existing internal production capability and the CLI release version, permitting
normal YAML enablement. Independent library owners still default to rejection
before SDK loading; no runtime interface changed. A release with a failing packed
or performance gate must retain the CLI rejection behavior. Startup construction
failures report once, drain the service, release locks and exit with code 1.
There is no user-facing activation flag or environment override. Tests can inject
providers without enabling production.

```yaml
observability:
  otlp:
    enabled: true
    endpoint: http://127.0.0.1:4318
    headers:
      Authorization: $COLLECTOR_AUTH
```

Signal endpoints are exact URLs. For a Collector behind a path prefix, use:

```yaml
observability:
  otlp:
    enabled: true
    logs:
      endpoint: https://collector.example.net/tenant/v1/logs
    metrics:
      endpoint: https://collector.example.net/tenant/v1/metrics
```

This does not append another signal suffix. With a general endpoint of
`https://collector.example.net/tenant`, the paths become `/tenant/v1/logs` and
`/tenant/v1/metrics`. Configure authentication with dedicated references as in
the first example; never place secrets in committed URLs.

Set `COLLECTOR_AUTH` in the project's protected `.env` or process environment;
use a dedicated name distinct from tracker/agent credentials. Logs and Metrics
share the general endpoint, appending `/v1/logs` and `/v1/metrics`. `OTEL_SDK_DISABLED=true`
vetoes enabled policy. Omitted policy or omitted/false enablement never loads the SDK.
The SDK-free owner resolver remains a separate helper; shared loading never calls
it. Optional
SDK-free post-persistence publication hooks default to no-op and add no CLI
flags or environment variables; they do not enable network export.

The project owner freezes resolved transport, credentials and resource settings
at the first usable workflow resolution. Normally this is startup; if the
initial workflow is invalid and there is no last-known-good workflow, exporter
initialization is deferred until a tick loads a usable workflow. Construction
or capability failures are retained and never retried by that service instance.
This preserves the repository's existing invalid-workflow recovery behavior
(a local choice relative to the upstream startup-validation rule).
Valid reloads continue applying reloadable workflow policy but stage
changed OTLP settings as pending restart. Applied providers, resources and
destinations remain unchanged, including when disabling export. The warning
explicitly says the applied destination remains active until restart. Repeated
identical candidates suppress warnings; reverting to applied settings clears
pending state. Credential value changes participate in private memory comparison;
no secret comparison digest is persisted or published. Invalid reloads keep the
last-known-good workflow and leave applied/pending exporter settings unchanged.
If an exporter auth variable is removed from the project `.env` after startup,
the reload reports the unresolved reference while dispatch continues using that
last-known-good workflow. Worker startup validates credential names without
resolving exporter values; previously registered exporter credential names remain
stripped from worker, hook and publish environments until restart.

Committed project status and `/api/v1/state` have an additive `telemetry` field:
`enabled`, `state`, `supportedSignals`, safe `applied`/`pending` descriptors,
`restartRequired`, and per-signal `state`, `lastSuccessfulExportAt`, and bounded
`dropped` counts. Endpoint/protocol/header names and validated resource metadata
are visible; header values and remote error bodies are excluded. Exporter health
never changes coordination `lastError`. Existing CLI JSON status preserves the
extension; single-shot and TTY-watch CLI status render applied/pending settings and restart warnings.

For both logs and metrics, a `transport` diagnostic signals a transient failure.
The `timeout` drop counter covers exhausted attempts or an expired retry budget,
including non-HTTP transport failures (connection refused, DNS errors and
resets), request timeouts and repeated HTTP 429, 502, 503 or 504 responses.
An immediate refusal can therefore increment `timeout` even on a fast network.

Shutdown closes offers and stops both signal timers, flushing providers
concurrently with one shared deadline of at most five seconds. Expired requests
are aborted and remaining telemetry discarded. Nothing replays persisted events
or historical decisions after restart. Applied and pending exporter credential
names remain excluded from workers/hooks for the lifetime of the project owner.
Reload cannot repurpose an applied exporter name as agent/tracker authentication
until restart; such a conflict follows the invalid-workflow reload path.

Supported fields are `enabled` (boolean), `endpoint` (non-empty string),
`protocol` (`http/protobuf`), `headers`, `resource_attributes`, and signal
mappings `logs`/`metrics` with endpoint/protocol/headers. Headers accept a map
of names to secret references or a whole header-list reference; empty maps are
preserved. Resource attributes accept string, boolean and finite numeric values.
Unknown fields in the observability block are rejected.

Whole-value references use `env:NAME`, `$NAME`, or `${NAME}`; interpolation is
unsupported. Parsing preserves references and records referenced names, including
header auth provenance, without reading their values. Enabled policies therefore
parse in workers without exporter variables. Resolved credentials never enter
the shared parsed workflow cache. This is an additive repository Configuration
Layer extension to the upstream Symphony specification.

The owner helper accepts a caller-supplied effective environment (project `.env`
overlaid by process values). Transport precedence is signal YAML, general YAML,
signal environment, general environment, then default. Endpoint defaults are
absent; protocol defaults to `http/protobuf`, headers to empty. General endpoints
append `/v1/logs` or `/v1/metrics`; signal endpoints are complete URLs. Header
maps replace the whole lower-precedence map. Empty or whitespace-only ambient
`OTEL_EXPORTER_OTLP_*` values are unset and fall through to the next precedence
level. Empty YAML transport strings (including resolved references) and invalid
selected protocols remain errors. URLs reject credentials, queries
and fragments; headers reject reserved names, duplicate names and CR/LF.

The orchestrator invokes the owner resolver during startup and workflow reload
validation. Worker spawn validates exporter credential names only and does not
resolve exporter values again. Owner validation faults follow the
invalid-workflow reload path: they are reported without interrupting other run
reconciliation or replacing the last-known-good workflow. It strips
header auth reference names from final worker and hook environments after project `.env`,
process, and explicit merges. Arbitrary names such as `COLLECTOR_AUTH` are covered,
along with `OTEL_EXPORTER_OTLP_*HEADERS`, `*CLIENT_KEY`, and
`*CLIENT_CERTIFICATE` names (general and logs/metrics/traces variants). Non-secret
project environment policy stays unchanged; no agent OTEL inheritance is added.

Exporter auth references must use distinct names from agent, tracker, and reserved
child-boundary credentials, including `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `runtime.auth.env`, and
every `runtimes.<id>.auth.env`, including unselected profiles. The orchestrator
and `doctor` reject a shared name before OTLP value resolution,
even when export is disabled or vetoed by `OTEL_SDK_DISABLED`. The check covers
implicit runtime credentials as well as explicit names. For example, declaring
a Claude profile reserves `CLAUDE_CODE_OAUTH_TOKEN` and `AWS_SECRET_ACCESS_KEY`.
A Codex-only workflow can still use those names for export if no other owner
reserves them. Use a dedicated exporter variable to avoid conflicts when adding
profiles. Diagnostics identify the header field (for example,
`observability.otlp.logs.headers`) and the owning runtime profile without
displaying credential values. `workflow validate` skips this ownership check.

Disabled policies need no exporter values for ownership checks or stripping. Existing agent and
tracker credentials remain available to their established consumers. This adds no
credential broker and does not activate network export.

`OTEL_SDK_DISABLED` is trimmed and compared case-insensitively with `true` to
veto enabled policy. Disabled policy resolves no references and ignores invalid
ambient transport settings. YAML `resource_attributes` stay strict: secret-like
attributes, reserved identity conflicts, forbidden issue/run/session/turn key
segments and more than 16 custom keys remain validation errors.

Ambient resources cannot invalidate otherwise valid workflow policy. A malformed
`OTEL_RESOURCE_ATTRIBUTES` list (including trailing commas, duplicate keys or
invalid percent encoding) is discarded in full; blank values are unset. Individual
ambient attributes from that list or `OTEL_SERVICE_NAME` are discarded when they
use runtime-reserved identity keys, forbidden key segments, or trigger secret
redaction. YAML attributes take precedence and reserve their share of the 16-key
custom limit; remaining ambient entries are admitted in list order up to that
limit. Overflow entries are discarded. Runtime `service.name` stays `gh-symphony`.
Doctor and status report discarded key names and fixed reasons, never discarded
values. Diagnostic-only reloads refresh these notices without requiring restart.

This intentionally aligns empty-environment and malformed-resource handling with
the [OpenTelemetry environment-variable specification](https://opentelemetry.io/docs/specs/otel/configuration/sdk-environment-variables/).
Workflow precedence, opt-in activation and the stricter resource identity/secret
policy remain repository extensions; this does not alter the upstream Symphony
specification. SDK-free owner validation runs before last-known-good persistence
and is rechecked by orchestrator-owned providers (see the
[design’s Resource identity section](designs/2026-10-04-otlp-export-design.md#resource-identity)).
Safe diagnostics contain only
endpoint, protocol, header names, resource metadata, auth-reference names and
unsupported environment names, never header values. Resolved transports belong
in owner-local memory. The shared loader retains its hashed environment digest
and last-known-good structural policy, without resolving exporter credentials.

### OTLP token support and cardinality

Codex measured absolute token totals, including valid zero, are eligible for
export. Missing/unknown provenance omits token series; it is not a measured zero.
Claude print usage is not interpreted and does not create token series. The
`symphony.tokens.supported{runtime="codex"}=1` and
`symphony.tokens.supported{runtime="claude"}=0` gauge points distinguish runtime
support from observed usage; see the
[metric projection catalog](architecture.md#6-observability--events-and-status-surfaces).

Metric attributes use fixed bounded enums rather than issue/run/session/turn IDs,
model names or arbitrary tracker labels. For example, aggregate running counts
by project/process resource identity rather than adding `issue_id=998` as a
metric label. Put correlation IDs in structured Logs. At most 16 custom scalar
resource keys are allowed; reserved identity keys do not count toward this limit.
Reserved identity keys are accepted when they match the runtime-owned value and
rejected when they conflict; `service.instance.id` is always rejected.
Issue/run/session/turn resource keys are always rejected. Each owner has a fresh
process UUID: select the latest incarnation per project for history gauges rather than summing across UUIDs.
`total` tokens are an alternative aggregate; do not add them to input/output.

Graceful shutdown is a bounded best effort, not a delivery acknowledgement.
The shared five-second deadline may discard queued/in-flight telemetry; forced
termination may lose all pending export. Durable local records survive according
to local storage policy, but they are never replayed into OTLP on restart.

The internal [management protocol](../packages/management-protocol/README.md)
package exports fixed v1 wire/capacity contracts. It introduces no runtime
configuration or environment variables. Agent allowlists and fleet service
configuration remain owned by their separate implementation slices.

## Fleet service configuration and enrollment (C04)

The internal [fleet package](../packages/fleet-control-plane/README.md) accepts
typed `dataDir` (absolute canonical user-owned path), `publicOrigin` (HTTPS
origin, without credentials/path/query/fragment), and optional `bindAddress`
(default `127.0.0.1`). A private remote interface must be selected explicitly.
No environment variables or CLI flags are added by this foundation.

Storage is `<dataDir>/fleet.sqlite`. The service user owns the directory (0700),
database (0600) and any SQLite sidecars. Unsafe existing permissions, foreign
ownership, symlinks and hardlinked database files fail closed. Backup only a
closed database or a SQLite-consistent snapshot. This management metadata is
separate from project runtime state and remote workspaces. Use a realpath-resolved
absolute data path: symlinked parents such as macOS `/var`/`/tmp` or some Linux
`/home` paths must be resolved before opening storage.

Enrollment tokens expire after ten minutes. Environment names are trimmed and
limited to 256 UTF-8 bytes. Regeneration preserves environment ID and invalidates
old tokens; replacing an enrolled identity requires explicit revocation.
Exchange creates an agent ID and returns a credential once, keeping the
environment awaiting its first authenticated signal. The SQLite store persists
only SHA-256 secret verifiers.

The consuming session/command service must supply a synchronous transactional
revocation invalidator and a current-session verifier for first-signal updates.
These are internal typed interfaces, not configuration/environment variables.
Neither enrollment nor revocation controls local orchestrator processes. Operator
mutation audits store NULL request IDs when no request identity is available;
enrollment exchange retains its supplied request ID.

Browser access uses `createBrowserSecurity(config, options?)`. The default session
lifetime is eight hours and maximum registry size is 256; typed overrides permit
one second through seven days and 1 through 10,000 sessions. These are internal
options, with no new CLI flags or environment variables. Origins reject whitespace
and paths even when URL normalization would remove them. Mutations require exact
Origin, a unique Secure/HttpOnly/SameSite=Strict `__Host-` session cookie and its
CSRF token. Sessions expire at the deadline, can be revoked, and disappear on
restart. At capacity, issuance evicts the oldest live session, which becomes
unauthenticated. Consumers should control or rate-limit issuance to prevent
repeated requests from invalidating the operator session. Consumers own TLS,
private read access, no-store responses and no
permissive CORS; forwarded headers cannot authorize a different origin.

### Lifecycle ledger options (C07)

`createCommandService(store, { peers, now? })` requires synchronous project and
authenticated-current-session readers on the shared SQLite connection.
Agent result `observedAt` is evidence only: clock skew does not reject a claimed
result, and terminal `completedAt` uses the first Control Plane receipt time.
Replayed results compare outcome/evidence/diagnostic and preserve that receipt time.

`now` is an internal clock injection, not a CLI flag or environment variable.
C01 defines the fixed 30-second claim deadline, 60-second execution observation
timeout, four-command per-agent capacity and 90-day terminal retention.
The hosting service schedules `recover()` and `prune()`, marks environments
offline on restart and composes `invalidateEnvironment` with C04 revocation
inside the same transaction. Unknown commands remain fenced until reconciled
or explicitly closed. See the fleet package README for method contracts.

### Local management registry and adapter (C03)

The internal [management agent](../packages/management-agent/README.md) accepts
an explicit user-owned data directory through `AgentRegistry.open`. It stores
`registry.json` at mode `0600` in a canonical mode `0700` directory and holds
`agent.lock` while open. Enrollment identity and the explicit project allowlist
are preserved across restarts. The server must be an HTTPS origin. There is no
new environment variable or user-facing agent command in this slice. Removing
a project registration does not stop its existing orchestrator. Keep backups
private because the registry contains the environment-scoped credential.

Opening a v1 registry migrates it in place to v2 with supervision disabled
(`desired: unset`). Migration creates no backup. Manually copy the private file
before upgrading if you need to restore it for a v1 agent. The registry keeps
the latest 256 accepted local intents across projects. Older agents can leave stops without a command ID
marked `local-cli`. These are honored as local stops to avoid unintended restarts.

The bundled `@gh-symphony/cli/management-local` factory accepts trusted local
`configDir`, an absolute `executable`, optional `argumentPrefix`, and an explicit
`launchContext`. Foreground launch uses the existing noninteractive daemon command.
A native-service context requires `launchIsolatedProject`; OS-specific service
packaging must independently verify that agent service stop/restart/uninstall
preserves orchestrators. The default effect/observation deadline is 60 seconds.
Fleet execution claim expiry uses the server clock. After an authoritative
executing claim response, the agent bounds local observation using its own clock,
without comparing the server's claimedAt to local time. The embedder schedules
`CommandJournal.prune()` (for example, daily) under the registry owner lock to
remove eligible acknowledged terminal/retired records after 30 days; unresolved
effects and unknown outcomes remain retained.
Management/broker variables beginning `GH_SYMPHONY_MANAGEMENT_`,
`GH_SYMPHONY_AGENT_`, `GH_SYMPHONY_CONTROL_PLANE_`, or `SYMPHONY_ORCHESTRATOR_`
are excluded from CLI subprocess environments. Any variable whose value contains
the persisted or explicitly supplied management credential is also excluded.
Project/runtime credentials continue to resolve locally; prompt and environment
contents are never included in inventory. CLI/protocol versions stay distinct;
inventory adds only a workflow digest and normalized non-secret tracker scope.

### Agent outbound sessions (C05)

C05 outbound transport accepts a canonical HTTPS origin, optional private CA trust,
an AbortSignal and an absolute request deadline (default 30 seconds). It reads the
saved credential from the management registry at request time, sends it only as
an Authorization bearer header, and rejects redirects. The registry requires
current-user ownership and exact 0700/0600 directory/file permissions; unsafe
existing paths fail closed. No enrollment token is retained after exchange.
The C08 command journal stores `commands.json` in the same private agent data
directory as `registry.json`, with exact mode `0600`. Keep journal backups private:
they include canonical paths and raw expected process identities, but no copied
management credential. A malformed or unsafe journal fails closed; do not delete
effect markers to retry an unresolved operation.
Acknowledged terminal/retired journal records are eligible for pruning after
30 days; unresolved entries remain. C08 consumers compose `CommandExecutor`
through the foreground `createDeliveryHandler` option; a full command client is
required for claims/results. There are no new environment variables or flags.

See the [management agent boundary](../packages/management-agent/README.md#c05-outbound-enrollment-boundary).

C05 foreground consumers provide a private registry directory, agent version,
AbortSignal, HTTPS client factory and typed current-inventory/delivery adapters.
The fixed default heartbeat is five seconds, poll maximum 25 seconds, receipt-based
session lifetime 30 seconds, fast-poll pacing one second and reconnect ceiling
30 seconds with exponential jitter. No environment variables are added.
Fleet consumers call the C05 session expiry tick and startup recovery before
serving requests; restart fences saved sessions but preserves enrollment.

The CLI ships the runtime as `@gh-symphony/cli/management-agent`; C13 owns user
command routing. Malformed registry JSON reports a fixed diagnostic without
echoing credential bytes. Private CA trust never disables certificate verification.

### Bounded management reads (C09)

`createLocalReadAdapter(registry, configDir)` from the bundled management-local
module accepts the existing local registry and trusted CLI configuration root.
It resolves canonical runtime ownership using the same cached alias records as
local lifecycle operations. No new environment variable, HTTP port or CLI command
is required. Remote requests select a registered local project ID, known run ID
and fixed stream; arbitrary filesystem paths are not a wire input.

History returns the latest requested window (1–100 summaries); cursor pagination
is not supported for this bounded window. Run detail projects only run identity,
status and timestamps. Log requests accept 1–262144 bytes; UTF-8 boundaries may
produce shorter chunks, and a limit too small for the next character reports
unavailable. Signed cursors expire when the adapter instance restarts: retry
without a cursor. Rotation/truncation resets to offset zero with `reset: true`.
Symlinked runtime/read targets are rejected. Missing runtime/history/log data
reports unavailable rather than false empty success. The first-release raw-log
trust boundary applies; metadata projection does not redact arbitrary log text.

Doctor shares the runtime’s SDK-free OTLP credential ownership and resource validation.
Remediation reports fixed validation reasons without endpoint or header values; unknown
errors retain generic guidance. Custom resource values must be finite scalars, and
`service.instance.id` is reserved for the runtime. Disabled checks never probe OTLP.

OTLP CLI validation uses the managed project's effective environment with the
same resolver as startup. `doctor --otlp-probe` connects only when
`observability.otlp.enabled` is true and `OTEL_SDK_DISABLED` does not veto it;
plain `doctor` validates without OTLP connections. Credential ownership is checked
before reading values, including disabled policies; shared agent/tracker auth
references fail. Resource bounds and reserved metadata match startup validation. Probe requests have a 3s budget
per signal and report HTTP outcomes, never credentials or Collector response
bodies. Pending settings reported by `project status` require restart; the
applied exporter continues until then. The audited CLI supplies the internal startup capability; the library default remains off.

### Linux agent service adapter (C11)

`LinuxServiceConfig` supplies absolute `homeDirectory`, `nodePath`, `entryPath`,
`configPath` and `dataDirectory`. The trusted shared composition entry implements
`--config`, `--data-dir` and `--native-service=linux`; C13 owns public CLI routing.
No credential is serialized into the unit. The data directory must already exist
with mode 0700. Unit/parent paths reject symlinks, foreign ownership and writable
group/other directories; an existing definition must exactly match the requested
configuration. Installation resumes saved identity and never reenrolls.

`LinuxAgentService` defaults to absolute `/usr/bin/systemctl` and
`/usr/bin/loginctl`; alternative absolute tool paths are trusted local options.
Systemd 254+, a reachable user manager and unified cgroup v2 are required.
Diagnosis rejects legacy/hybrid or unreadable hierarchy evidence and a manager
`XDG_CONFIG_HOME` differing from `homeDirectory/.config`; unset/empty values
use the default. Unsupported hosts use foreground recovery before unit creation.
Entry/config paths must be regular files; pass `realpath` results for symlinked
global CLI installations. Disabled/unknown linger
limits startup after boot/logout; enabling linger is an explicit operator action.
The agent unit uses five-second failure restart delay and five-start/minute limits.

`createLinuxProjectLaunchContext` defaults to `/usr/bin/systemd-run`, requires
cgroup v2 and execution from inside the agent unit, and consumes the C03 trusted
launch request/deadline. Pass saved credentials through `managementCredentials`
to strip value aliases as well as management/broker names. Sanitized project
environment values are transferred by name; manager-only variables are explicitly
unset. No new environment-variable configuration is introduced. The runner,
platform and control-group readers are OS fixture seams; production must use
actual host defaults. Uninstall preserves all agent and project runtime data.

The Linux agent unit uses raw `WorkingDirectory=/` so the native parser receives
an absolute path; configured entry/data/config paths remain absolute arguments.
Lifecycle effects additionally require the manager's loaded `FragmentPath` to
match the owned definition, `Transient=no`, and only OS-vendor type-wide
`service.d/*.conf` drop-ins under `/usr/lib/systemd/user` or `/lib/systemd/user`.
These OS-vendor directories are trusted; user and unit-specific overrides fail
closed. Same-name
transient units, alternative fragments and overrides are configuration conflicts
requiring local repair, even when the filesystem definition is unchanged.

Before a project launch, the Linux launcher attempts empty retained-unit
reclamation within one second, inspecting at most eight UUID-named units.
Transient oneshot/exited metadata, invocation identity, separated cgroup path
and `populated 0` are required and rechecked before stop; uncertain or live units
remain untouched. Cleanup failure does not change the requested launch result.
The cgroup filesystem root and self-cgroup reader are trusted OS fixture seams;
production uses `/sys/fs/cgroup` and `/proc/self/cgroup`.

### Fleet cached observation query defaults (C06)

The independent fleet observation library uses the C05 authenticated receipt and
30-second exclusive-session timeout, never the agent's wall clock, for connection
and project freshness. Project queries default to 25 rows and reject limits above
100; cursors are tied to environment, process and connection filters. Complete
inventory revisions contain at most 100 projects per agent; the publisher splits
requests below the v1 4 MiB limit. A partial revision cannot remove unseen projects.
These are v1 protocol defaults, not workflow policy or new environment variables.
The existing per-project CLI/web configuration is unchanged. Consumer composition
must authenticate server UUID allocation and share the SQLite transaction for
observation acceptance and unclaimed-command invalidation.

## Fleet read service limits (C10)

The internal fleet read factory takes `maximumEntries` (default 1024, range
1–10000), bounding pending and retained result records together. This is a
library composition option; it adds no workflow field, CLI flag or environment
variable. The v1 limits remain four pending reads per agent, one per project,
30-second lifetime, 60-second terminal retention, 100 cached run summaries per
project, and 256 KiB log chunks. Serialized log payloads (including cursors) are capped at 256 KiB plus 1 KiB
of metadata overhead, in addition to the request-specific text bound.
Non-log result payloads also have a 256 KiB JSON
retention bound. A full registry returns `read_busy` without early eviction.
The private listener enforces its existing request body bound and forwards
historical/no-store headers from the detail dispatcher.

### macOS agent service configuration (C12)

The bundled `MacOSAgentService` accepts trusted absolute `nodePath`, `entrypoint`,
`configPath`, `dataDirectory`, `home` and the current `uid`. `entrypoint` runs
foreground and consumes `--config <configPath>`; command routing/setup is C13's
boundary. Resolve the login user's home with `node:os.userInfo().homedir`, since
worker `HOME` can be overridden. Alternate staging homes disable the reported
login auto-start capability. Data directories require exact 0700 ownership;
plist files are 0600 in `home/Library/LaunchAgents`. Existing symlinks/conflicting
content fail closed. The default label is `com.github-symphony.management-agent`;
a trusted local label override supports isolated embedding/OS fixtures.

No new environment variables or project HTTP defaults are added. The plist
contains only executable/config paths, logs to `agent.stdout.log` and
`agent.stderr.log` in the private data directory, restarts unsuccessful exits
with a ten-second throttle and allows twenty seconds for exit. Unload polls for
removal within a twenty-five-second window; in-flight launchctl queries have
their own ten-second command timeout. Embedders supply private CA/client/snapshot
and journal ports to the existing foreground runtime. Uninstall retains all
agent data; rotation and credential revocation are separate owner actions.

Service actions require `gui/<uid>` login-session support. Auto-start covers
user login, not pre-login boot or persistence after logout. Foreground execution
is the supported alternative without a GUI session. Native C03 composition uses
`launchIsolatedProject: launchMacOSProject`; Linux isolation remains C11-owned.

A Node upgrade or moved CLI entrypoint can leave a conflicting saved definition.
All adapter actions fail closed on that conflict, including stop and uninstall.
To repair explicitly, use the current user's GUI session and first inspect the
saved plist with `plutil -p "$HOME/Library/LaunchAgents/com.github-symphony.management-agent.plist"`
and `launchctl print "gui/$(id -u)/com.github-symphony.management-agent"`.
Confirm the label and loaded path match your agent, and that the plist is a
regular, non-symlink file owned by your UID with mode 0600. Use the real login
home if `HOME` is overridden; substitute the configured label for an override.
Do not remove or unload a foreign or unsafe definition.

Run `launchctl bootout "gui/$(id -u)/com.github-symphony.management-agent"`
if the job is loaded. Wait until `launchctl print` for that exact target reports
that the service could not be found; a missing GUI domain or another command
error does not confirm removal. Only then remove the inspected plist with
`rm "$HOME/Library/LaunchAgents/com.github-symphony.management-agent.plist"`.
Call `install()` and `start()` with the updated absolute executable and
entrypoint paths. Keep the existing config and private data directory: this
repair preserves enrollment, allowlist and journal data and does not stop
managed project orchestrators. Installation requires an executable `nodePath`.

### Fleet lifecycle UI composition (C17)

C17 adds no workflow setting, product environment variable or CLI flag. The
private fleet listener composes `createCommandRoutes` with C04 browser security,
C07 command storage and a trusted context provider for C06 observations and
backend admission reasons; `commandProjectLinks` connects C16 navigation. Serve
both dispatchers and preserve their response headers. Parse bounded form bodies
and reject duplicate keys before dispatch. Command pages use same-origin
referrers for native form Origin verification; cross-origin mutation remains
rejected. Command GETs reuse unexpired browser sessions without renewing their
deadline; closure review rejects reasons over 2048 UTF-8 bytes before issuing
a receipt. Short-lived closure review receipts are discarded on restart without
changing durable unknown outcomes. See the fleet package README and TC-34.

### Guided agent CLI configuration (C13)

`gh-symphony agent setup --server https://symphony.lan` creates
`~/.gh-symphony-agent/config.json` once. `agent enroll` creates the same defaults
without installing a service. Every agent leaf command accepts
`--agent-config <file>` to select a different private local configuration.
The file is JSON, version 1, rejects unknown fields, and contains host paths only:

```json
{
  "version": 1,
  "dataDirectory": "/home/operator/.gh-symphony-agent",
  "projectConfigDir": "/home/operator/.gh-symphony",
  "nodePath": "/usr/bin/node",
  "cliPath": "/usr/local/lib/node_modules/@gh-symphony/cli/dist/index.js",
  "caFile": "/home/operator/private-ca.pem"
}
```

All paths must be absolute without control characters. `caFile` is optional;
when omitted, normal Node.js CA trust applies. A private CA never disables TLS
verification. The generated executable paths resolve the actual Node binary and
CLI file, rather than relying on the service PATH. The service entry is the
bundled `agent-entry.js` next to `cliPath`. On macOS, use the actual user home and
installed Node/CLI paths; the same JSON schema applies. No environment variables
are added. The global `--config` is used for `projectConfigDir` only when creating
defaults; edit this saved local config explicitly for later host changes.

The config file must be a user-owned, single-link regular 0600 file (symlinks
rejected), bounded to 16 KiB. Its generated containing directory and the agent
data directory are 0700. `registry.json` retains server-assigned environment/agent
identity and credential; `commands.json` retains the durable journal. Back up
these private files together. Never delete journal effect markers to retry work.
The enrollment token is neither persisted nor accepted as a command-line value.

`setup` checks service prerequisites, resumes/enrolls, installs without starting
under the owner lock, releases that lock, then starts the service. Installation
and startup failures retain enrollment for retry. Lower-level `service install`
only installs; `service start` starts it. Linux/macOS service adapters keep their
existing absolute-path, ownership and isolation checks. Stop the service before
editing registrations with `agent project add/list/remove` or running foreground
recovery: all these commands intentionally share the C03 single-writer lock.
A conflicting foreground invocation reports the existing owner rather than
starting a second agent. Service uninstall preserves identity, registrations
and journal; revocation is a separate server operation.

`AgentRuntimePorts` is a trusted local typed composition port, not a field in this
file. The default resolver allocates UUIDs through authenticated
`POST /api/v1/agents/projects/identify` using the active session. Zero-project
first signal and registered inventory use the same configured HTTPS origin/CA.
No additional configuration or identity map is required. The canonical local
registry remains authoritative; UUID allocation grants no filesystem access.

After a Node.js or CLI upgrade, saved agent `nodePath` and `cliPath` may point
to removed version-specific files. Re-running setup preserves these paths.
Stop the agent service, edit only these two absolute paths in the private
`config.json` (preserving mode 0600 and the data directory), then rerun
`agent setup --server <existing-origin>` to reinstall and start the service.
Keep the registry and journal intact so enrollment and registrations resume.
An unknown `agent project remove <id>` fails with `project_unmanaged`;
use `agent project list` to find the registered ID.

### Environment connection UI composition (C15)

`createEnvironmentRoutes` consumes the existing fleet `publicOrigin` and C04
browser security service. It adds no environment variables or workflow keys.
The private HTTPS listener supplies bounded JSON (reject duplicate keys), exact
Origin, cookie and `X-CSRF-Token`; mutations require a valid session-bound CSRF
token. Serve the returned no-store/CSP/security headers without weakening them.
Use the configured HTTPS origin for the shell-quoted setup command; never put an
enrollment token in an argument, URL, log or persistent browser storage.
Inventory-owned project counts are independent from authenticated connectivity;
a missing count means unknown, while a reported empty inventory is zero.
Counts require a complete inventory from the current session. They include
published projects with observations that the agent still manages. The project
list also retains unmanaged history. A failed `projectCounts()` read leaves the count
unknown and does not block enrollment mutations
or connection/list reads.
The dispatcher is a library boundary and is not mounted on per-project `--web`.

### Fleet runnable configuration (C23)

Follow the [installation and startup guide](control-plane.md) for a working
Linux/macOS configuration and private CA setup. The YAML accepts only the
following keys. Unknown or duplicate fields fail validation.

| Key                                       | Required value or default                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `publicOrigin`                            | Required HTTPS origin including any non-default external port, without credentials, path, query or fragment |
| `dataDir`                                 | Absolute canonical directory owned by this user, default `~/.gh-symphony-control-plane`                     |
| `bindAddress`                             | Literal loopback, RFC1918 IPv4 or IPv6 ULA, default `127.0.0.1`                                             |
| `port`                                    | Integer 1–65535, default `4690`                                                                             |
| `transport.mode`                          | Required, either `tls` or `trusted-proxy`                                                                   |
| `transport.certFile`, `transport.keyFile` | Required PEM paths for `tls`                                                                                |
| `transport.caFile`                        | Optional CA path for `tls`. Configure trust separately on clients.                                          |

Unsafe persistence errors start with the resolved `dataDir` path.

`trusted-proxy` requires `127.0.0.1` or `::1` and rejects all TLS file fields.
The proxy must preserve the public Host and browser Origin.

The fleet management plane has a separate YAML configuration contract owned by
`@gh-symphony/fleet-control-plane` (`loadRunnableFleetConfig` from its `/runtime` entry); it is independent
of workflow configuration and the per-project `:4680` server. See the
[fleet package configuration example](../packages/fleet-control-plane/README.md#runnable-configuration-contract-c23).
TLS paths resolve relative to the YAML file. No environment variable overrides are introduced. Start the listener with
`gh-symphony control-plane run --config <file>`. The fleet command scopes
`--config` to this file; it does not change the per-project configuration directory.
The ready event and `/healthz` response are emitted only after successful bind
and session recovery. SIGINT/SIGTERM drains the listener and closes SQLite.
