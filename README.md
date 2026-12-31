# GitHub Symphony

> **CLI migration:** `The 'repo' command has been removed. Use 'gh-symphony
project start --project-dir <path>'.` See the
> [CLI migration note](packages/cli/README.md#repository-command-migration),
> including how to stop daemons before upgrading. The local
> `repo explain` command remains available for inspecting workflow profiles.

[![CI](https://github.com/hojinzs/github-symphony/actions/workflows/ci.yml/badge.svg)](https://github.com/hojinzs/github-symphony/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@gh-symphony/cli?logo=npm)](https://www.npmjs.com/package/@gh-symphony/cli)
[![Node.js 24+](https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Code of Conduct](https://img.shields.io/badge/code%20of%20conduct-active-blueviolet.svg)](CODE_OF_CONDUCT.md)

GitHub Symphony is a multi-tenant AI coding agent orchestration platform built on the [OpenAI Symphony specification](https://github.com/openai/symphony). A CLI-first orchestrator polls GitHub Projects for open issues, dispatches worker runs per repository, and resolves workflow policy from the project folder's `WORKFLOW.md` at runtime.

GitHub Symphony is an MIT-licensed open source project. Contributions are welcome: start with the [contributing guide](CONTRIBUTING.md), follow the [Code of Conduct](CODE_OF_CONDUCT.md), use the GitHub issue templates for bug reports and feature requests, and report security issues through [SECURITY.md](SECURITY.md). For setup or orchestration failures, include a redacted support bundle from `gh-symphony doctor --bundle` when opening a bug report.

## Requirements

- **[Node.js](https://nodejs.org/)** v24+ with npm
- **[Git](https://git-scm.com/)**
- One existing GitHub Project for the repositories you want Symphony to manage
- One AI agent runtime on `PATH` before `gh-symphony project start --project-dir <path>`:
  - **[Codex CLI](https://developers.openai.com/codex/cli/)** (`codex`) - install from the official Codex CLI guide, then authenticate with `codex login`. For a separate Symphony login, run `CODEX_HOME="$HOME/.codex-symphony" codex login` and set the same absolute `CODEX_HOME` for the daemon or project. Symphony refreshes the host login before dispatch when less than 48 hours remain and clears the refresh token in each worker copy.
  - **[Claude Code](https://code.claude.com/docs/en/quickstart)** (`claude`) - install from the official Claude Code quickstart, then authenticate with `ANTHROPIC_API_KEY` or a local Claude login for non-bare runs.
- One GitHub auth source with required scopes (`repo`, `read:org`, `project`):
  - **[GitHub CLI (`gh`)](https://cli.github.com/)**:
    ```bash
    gh auth login --scopes repo,read:org,project
    ```
  - Or `GITHUB_GRAPHQL_TOKEN` for CI, containers, or token-only shells:
    ```bash
    export GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token
    ```

## Quickstart

Prerequisites: Node.js 24+, Git, GitHub auth with `repo`, `read:org`, and `project` scopes, one authenticated runtime such as `codex` or `claude`, and an existing GitHub Project.

```bash
npm install -g @gh-symphony/cli
mkdir my-symphony-project && cd my-symphony-project
gh-symphony doctor
gh-symphony setup
gh-symphony project start --project-dir "$PWD" --once
```

Before the first start, `doctor` checks Node.js, Git, GitHub CLI, authentication, and scopes. It suggests `gh-symphony setup` to create `WORKFLOW.md` or `gh-symphony project start --once` if the workflow is already valid. If the workflow references a missing runtime or hook, fix it before starting. Run `doctor` again after starting for full project checks. Claude preflight suggests fixes for common mise trust, installation, version and shim errors. For parse or template errors, check configuration and env files locally. Preflight omits source excerpts that could contain secrets.

For a configured GitHub repository, `gh-symphony doctor` warns when the default branch has no required checks. In that case Land waits for every check on the PR head. Land reads required check names from the PR base branch’s protection rules and rulesets on every poll. Missing checks, incomplete rules reads, unexplained GitHub blocks after approval and passing checks, and merge refusals citing missing checks share a five-minute registration window per head commit. Land defers expiry while checks run so dependent jobs can appear. A consistently empty head with no expected checks can proceed. Missing expected checks return to review. Pending CI gets one continuation and returns to review after 30 minutes total or by the end of turn two.

Land reads merge rules from the expected base branch tip. Standalone projects without a committed workflow use the host-rendered workflow. When upgrading, refresh separately maintained host workflows. Generated workflows embed the Land skill for `Land` and `Merging` so approval and CI checks still apply without either base file. Custom merge states need equivalent host instructions. The repository default branch applies when no base or Epic branch is specified.

If `doctor` reports missing prerequisites, run `gh-symphony doctor --fix` for safe local remediation guidance. After the one-shot run succeeds, start continuous orchestration with:

```bash
gh-symphony project start --project-dir <path>
```

Each start that acquires the project locks records its cause and process ID in
`lifecycle/start.json` under the project runtime. If workflow validation fails,
check `lifecycle/last-exit.json` for the diagnostic code.
If a crash leaves a completed run in the queue, the next start releases its slot before dispatching eligible issues.
After an interrupted turn, `gh-symphony project status` and the recovery prompt show renamed files under their new paths. They quote names containing control characters so each name stays on one line.

Run `gh-symphony project status` to see the start cause and last recorded exit
reason. `project stop` records the intended target before sending a signal,
including when `--force` prevents the daemon from writing an exit record.
If the intent cannot be saved, the CLI warns and still attempts the stop.
A graceful `project stop` preserves the current attempt and failure count for
active issues. Workers that already failed still consume a retry.
If a worker is still exiting, `project status` names the waiting issue. The
worker keeps its workspace and concurrency slots until its process group exits,
even after a stall timeout or when only the agent remains. After ten seconds,
the daemon can force the group to stop if the original worker or a recorded
child still matches its process identity. If the daemon missed the worker’s
exit and cannot verify a surviving child, it shows the wait without signaling.
A failed second start leaves a running project's exit history intact.

## Shared CLI command tree

The published package is `@gh-symphony/cli`; its executable is `gh-symphony`.
Use one Node.js 24+ installation per operator on Linux/macOS:

```bash
npm install -g @gh-symphony/cli
gh-symphony --version
gh-symphony version
gh-symphony --help
gh-symphony project start --help
gh-symphony agent setup --help
```

Help is available on each command group and leaf. `--version` and `version`
report the installed package version; source-built features may precede the
published npm release. **Stop project daemons before installing the upgrade.**
Older daemons omit `SYMPHONY_RUNTIME_PROFILE`, so new workers fail to start even
for workflows without profiles. Check the installed version and start the daemons
again as described in the [CLI migration note](packages/cli/README.md#repository-command-migration).

On restart, the daemon releases stale claims left during first-run preparation
or cancellation, including claims from 3.0.3. Eligible issues can start again
without manual queue edits. After a crash, the restarted daemon stops
any verified worker still running from the previous daemon and starts the issue
again if it remains eligible. Unreaped zombies do not block recovery.

If the daemon stops during a queued retry, the next start resumes eligible
retries. Time offline before worker launch does not count toward execution
time. An exhausted retry releases its slot and stays stopped until a
qualifying tracker state change resets the failure budget.

```text
gh-symphony
  setup
  workflow init | validate | preview
  doctor
  config show | set | edit
  project list | start | status | stop
  control-plane run --config <file>
  agent setup | enroll | run
  agent service install | start | stop | restart | status | uninstall
  agent project add <folder> | list | remove <local-project-id>
  upgrade
  completion <shell>
  version
  help [command]
```

### Current project and management compatibility

| Surface               | Current scope                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `project`             | Local orchestration of an existing project folder; `--project-dir <path>` selects the folder.                                                                |
| `project start --web` | Existing per-project dashboard and API; separate from aggregate fleet management.                                                                            |
| `agent`               | Host enrollment, user service and allowlist registration of existing prepared folders. It does not provision project folders or replace their `WORKFLOW.md`. |
| `control-plane run`   | Runs the [fleet HTTPS service](docs/control-plane.md) in the foreground. It rejects public and wildcard binds and has no human login.                        |

Existing local commands remain valid:

```bash
gh-symphony project start --project-dir /srv/projects/prepared --once
gh-symphony project start --project-dir /srv/projects/prepared --web
gh-symphony project status --project-dir /srv/projects/prepared
gh-symphony project stop --project-dir /srv/projects/prepared
```

For an agent, use a separately supplied private HTTPS fleet endpoint and its
one-use enrollment token. Setup prompts for the token without echo; automation
may use `--token-stdin`. Never place the token in a command argument.

```bash
gh-symphony agent setup --server https://symphony.lan
gh-symphony agent service status
# Stop the agent before changing the folder allowlist.
gh-symphony agent service stop
gh-symphony agent project add /srv/projects/prepared
gh-symphony agent project list
gh-symphony agent service start
```

Registration does not validate a folder into a runnable project. An invalid or
unstarted folder can be inventoried; fix its workflow before attempting start.
Unknown removal IDs return `project_unmanaged`; obtain the ID from
`agent project list`. If service installation fails after enrollment, repeat
setup against the same server to resume the saved identity. Service
stop/restart/uninstall preserve project orchestrators, registration and journal
data. Linux requires systemd 254+ and unified cgroup v2; linger governs
boot/logout persistence. macOS LaunchAgents start at login and stop at logout.
Use `agent enroll` plus foreground `agent run` where native service prerequisites
are unavailable.

Default agent composition allocates server project UUIDs through authenticated
`POST /api/v1/agents/projects/identify` before publishing registered folders.
The current session fences allocation; reconnect preserves environment-scoped
mappings. Canonical local registrations remain the allowlist. The installed
package/fleet scenario verifies publication; static UI samples alone do not. Full native Linux/macOS acceptance is a separate release
gate. Fleet management is a repository-local extension to Symphony, with no
global scheduler, Docker management deployment, public/OIDC deployment or UI
project provisioning in this release.

The [management protocol](packages/management-protocol/README.md#supervision-and-v1-peers)
supports optional supervision reports. The bundled agent still executes only start and stop.

For agent configuration and recovery details, see the
[CLI host agent guide](packages/cli/README.md#host-management-agent-c13).

## Getting Started

### 1. Install Package

```bash
npm install -g @gh-symphony/cli
```

Or use the official container image:

```bash
docker pull ghcr.io/hojinzs/github-symphony:latest
docker run --rm ghcr.io/hojinzs/github-symphony:latest gh-symphony --version
```

Verify the installation:

```bash
gh-symphony --version
```

The npm package also ships the internal `dist/mcp-server.js` and
`dist/git-credential-helper.js` subprocess entry points used by worker runtimes.
They are implementation details of the CLI and are validated from the packed
tarball during release testing.

Validate the local prerequisites before setup:

```bash
gh-symphony doctor
gh-symphony doctor --fix
gh-symphony doctor --json
gh-symphony doctor --smoke
gh-symphony doctor --bundle
```

Token-only validation works without `gh`:

```bash
GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token gh-symphony doctor --json
```

For the full list of operator knobs, runtime credentials, GHES overrides, and
auto-injected worker variables, see
[Configuration: Environment Variables](docs/configuration.md#environment-loading-order).

### 2. Run Setup

Create a project folder outside the target repository, then run:

```bash
mkdir my-symphony-project && cd my-symphony-project
gh-symphony setup
```

The one-command setup flow will:

1. Authenticate via `GITHUB_GRAPHQL_TOKEN` or fall back to `gh` CLI
2. Let you select a **GitHub Project**
3. Map project status columns to workflow phases (active / wait / terminal)
4. Configure the project folder for the orchestrator
5. Generate the following files:

| File                                    | Description                                                       |
| --------------------------------------- | ----------------------------------------------------------------- |
| `WORKFLOW.md`                           | Workflow policy — the agent prompt template with lifecycle config |
| `.codex/skills/` (or `.claude/skills/`) | Agent skill definitions, including `/gh-symphony` references      |

Before writing anything, the interactive wizard shows a final summary of the
project folder and generated workflow.

When the selected GitHub Project links multiple repositories, setup outside a
repository checkout selects the first linked repository. Verify
`repository.slug` in the generated `WORKFLOW.md` and correct it before starting
Symphony if the project should target a different repository.

Non-interactive mode:

```bash
gh-symphony setup --non-interactive
```

If non-interactive setup needs an explicit GitHub Project selection, run the two setup commands directly:

```bash
GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token gh-symphony workflow init --non-interactive --project PVT_xxx --output WORKFLOW.md
GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token gh-symphony setup
```

### 3. Run a Smoke Tick

Run one production-like orchestration tick before starting a long-lived poller:

```bash
gh-symphony doctor --smoke
gh-symphony project start --project-dir <path> --once
```

`doctor --smoke` validates the configured tracker, repository workflow, runtime command, workspace root, and hook paths without dispatching a worker. GitHub projects validate their Project binding; Linear projects read through the Linear adapter without requiring one. `project start --once` then performs startup cleanup plus one poll/reconcile/dispatch tick and exits.

Use an explicit issue when you want a deterministic preflight:

```bash
gh-symphony doctor --smoke --issue owner/repo#123
# Linear: gh-symphony doctor --smoke --issue DEV-54
```

### 4. Run the Orchestrator

```bash
gh-symphony project start --project-dir <path>                   # Start (foreground)
gh-symphony project start --project-dir <path> --daemon          # Start (background)
gh-symphony project stop --project-dir <path>                    # Stop the daemon
gh-symphony project stop --project-dir <path> --force            # Force stop with SIGKILL
gh-symphony project start --project-dir <path> --web             # Browser control-plane dashboard at http://127.0.0.1:4680/
gh-symphony project start --project-dir <path> --web --bind-all  # Explicitly bind the dashboard to all interfaces
```

For automation with a persisted process target, use
`gh-symphony --json project stop --project-dir <path> --expected-pid <pid> --expected-process-identity <identity>`.
Supply both values from the verified target's PID/lock record; pass the identity
as one quoted argument. This mode rejects replacement owners (`superseded_target`)
and missing evidence (`process_unverified`) without signaling or deleting their
records. `--force` is incompatible. `signal_sent` acknowledges graceful SIGTERM
delivery; verify process exit, released locks, and absence of a replacement before
claiming stop completion. `already_stopped` requires verified exit and released
locks. Older daemons without the local endpoint must be restarted with this CLI
before expected-target stop is available.
Expected-target stop supports Linux/macOS daemons, or foreground processes
started from the selected project folder. Foreground starts from another CWD
with `--project-dir` fail closed in this mode. If endpoint setup fails, ordinary
startup continues with a warning and expected-target stop returns
`process_unverified`. Ordinary startup on other platforms skips the endpoint.

Monitor from the terminal:

```bash
gh-symphony project status --project-dir <path>                  # Show current status
gh-symphony project status --project-dir <path> --watch          # Live terminal status
```

For each active run that has a recorded digest, the status view labels and displays the opaque
`sha256:...` project-environment digest. Compare this value across runs to
detect project `.env` changes; Symphony never exposes environment names or
values through this surface.

### Observability Surfaces

An invalid workflow reload produces one warning and at most one reminder per
minute while the same error persists. Use `--verbose` to see available validation
stacks. Project status keeps a one-line summary.

Doctor shares the runtime’s SDK-free OTLP credential ownership and resource validation.
Remediation reports fixed validation reasons without endpoint or header values; unknown
errors retain generic guidance. Custom resource values must be finite scalars, and
`service.instance.id` is reserved for the runtime. Disabled checks never probe OTLP.
Ambient resource conflicts, secrets and overflow are discarded with key/reason
notices in doctor and status; YAML remains strict. Blank OTLP transport environment
values fall through precedence, and `OTEL_SDK_DISABLED=" TRUE "` vetoes export.

Optional `observability.otlp` workflow policy defaults to disabled. Set
`enabled: true` with an HTTP/protobuf endpoint to export Logs and Metrics through
the audited CLI pipeline. Ambient `OTEL_*` settings alone do not activate export.
The orchestrator validates enabled transport settings before dispatch and excludes
exporter credentials from workers and hooks. Exporter auth references must use
separate names from tracker credentials and all runtime credentials, including
unselected named profiles, even when OTLP is disabled. This includes implicit
sign-in variables such as `CLAUDE_CODE_OAUTH_TOKEN` for Claude. Run
`gh-symphony doctor` to identify the conflicting header field and profile.
`workflow validate` skips this ownership check.
Durable local events and committed status remain authoritative; publication
failures cannot fail a tick or mark coordination unhealthy. CLI startup supplies
the internal capability and release version after clean-install/performance gates;
independent library owners retain the default rejection guard. Construction
failures report once and exit with code 1, releasing locks and stopping the service.
If an exporter auth reference stops resolving after startup, reload diagnostics
report the invalid policy while dispatch continues with the last-known-good
workflow and exporter credentials remain stripped from child environments.
Valid OTLP edits require
restart; additive JSON status reports applied versus pending settings and safe
exporter health separately from coordination errors. See the
[OTLP configuration contract](docs/configuration.md#otlp-workflow-policy).

With OTLP enabled, filter logs by `symphony.orchestrator.started` and
`symphony.orchestrator.stopping` to see why a process started or stopped.
Match `service.instance.id` to the UUID in `lifecycle/start.json`.

OTLP release references: [accepted extension ADR](docs/adr/2026-10-19_workflow-owned-otlp-export.md) · [release checklist and independent evidence](docs/reports/2026-10-19-otlp-release-verification.md) · [token support, cardinality and loss expectations](docs/configuration.md#otlp-token-support-and-cardinality).

Use `gh-symphony project start --project-dir <path> --web` when you want the browser-based
control-plane dashboard. It starts the orchestrator and serves the React SPA at
`http://127.0.0.1:4680/` by default. The dashboard includes the project
overview at `/` and per-issue detail pages at `/issues/<encoded-identifier>`,
where issue identifiers such as `acme/web#42` are URL-encoded as
`acme%2Fweb%2342`. It is backed by the same JSON API used for status snapshots
and refresh.

The CLI includes the dashboard client. If its HTML, script or stylesheet is missing,
`--web` reports the missing file before starting. Reinstall `@gh-symphony/cli`
or run `pnpm build:cli` from a source checkout. Use `--http` for the JSON API alone.

The browser overview shows the runtime profile, kind and model for each active
run. Runtime slots show running agents against each profile's cap. An infinity
symbol means the profile has no separate cap. Global and state limits still apply.

HTTP servers bind to `127.0.0.1` unless `--bind-all` is explicitly supplied.
Every `/api/v1/*` request requires the bearer token printed by `project start`.
Set `GH_SYMPHONY_HTTP_TOKEN` to provide a stable shared secret; otherwise the
CLI generates one for the process. The `--web` launch URL carries the token in
the URL fragment, moves it to session storage, and removes it from the visible
URL before API requests begin.

Use `gh-symphony project start --project-dir <path> --http` when you only need the JSON status API, for
example from CI, scripts, or another monitoring process. It exposes
`/api/v1/state`, `/api/v1/<encoded-identifier>`, and
`POST /api/v1/refresh`, but `/` is not a browser dashboard. Use
`project status --watch` for an interactive terminal view. For scripts, send
`Authorization: Bearer $GH_SYMPHONY_HTTP_TOKEN`.

## End-to-End Walkthrough

This walkthrough shows the default happy path for one repository after
`gh-symphony setup` has generated a project folder with `WORKFLOW.md`.

1. Create or pick one issue in the managed repository, for example `acme/web#42`.
2. Add that issue to the GitHub Project selected during setup.
3. Move the Project item into a status that `WORKFLOW.md` maps to an active phase, such as `Ready` or `In progress`.
4. Run one orchestration tick:

   ```bash
   gh-symphony project start --project-dir <path> --once
   ```

5. Symphony reads the Project item, checks that the repository and issue are dispatchable, creates an issue workspace under `workspace.root` (by default `<project-dir>/.runtime/workspaces`), and starts the configured worker runtime.
6. The worker receives the rendered issue prompt, follows the project folder's `WORKFLOW.md`, makes the requested change on a feature branch, and opens a draft PR linked back to the issue.
7. Inspect the result:

   ```bash
   gh-symphony project status --project-dir <path>
   gh pr list --repo acme/web --search "42"
   ```

The expected first success is an opened PR for the managed issue. After that, the lifecycle continues through the statuses and handoff rules encoded in the project `WORKFLOW.md`.

If GitHub reports that the source issue is already closed, or that a linked closing PR is merged, Symphony does not dispatch a worker even when the Project item was accidentally left in an active status. It reconciles that Project item to the first terminal status configured in `WORKFLOW.md` and emits a `tracker-terminal-candidate-reconciled` event.

If the issue does not dispatch, inspect `project status --watch`, the dashboard, and the run events under the configured runtime directory.

## Advanced Setup Options

### Workflow Only

Use `workflow init` when you want to generate or update project workflow files
without running the full setup:

```bash
cd my-symphony-project
gh-symphony workflow init
```

Preview and validate generated files without writing anything:

```bash
gh-symphony workflow init --dry-run
gh-symphony workflow validate
gh-symphony workflow preview --issue owner/repo#123
gh-symphony doctor --smoke --issue owner/repo#123
```

The interactive wizard will:

1. Authenticate via `GITHUB_GRAPHQL_TOKEN` or fall back to `gh` CLI
2. Let you select a **GitHub Project** to bind
3. Map project status columns to workflow phases (active / wait / terminal)
4. Generate the following files:

| File                                    | Description                                                       |
| --------------------------------------- | ----------------------------------------------------------------- |
| `WORKFLOW.md`                           | Workflow policy — the agent prompt template with lifecycle config |
| `.codex/skills/` (or `.claude/skills/`) | Agent skill definitions, including `/gh-symphony` references      |

Project discovery is pagination-aware for larger GitHub accounts, so personal projects, organization pages, and organization-owned projects are fetched across multiple API pages before selection. If the CLI hits a discovery safety cap, it keeps the partial list and prints a warning before you choose a board.

If a Claude wrapper needs extra environment variables, bypass it during
`workflow init` by putting the real binary’s directory first on `PATH`
(for example, `PATH="/opt/claude/bin:$PATH" gh-symphony workflow init`).
Then set `runtime.command` to the absolute binary path, such as
`/opt/claude/bin/claude`, for workers and `doctor`.

If `workflow init` would change an existing `WORKFLOW.md` or `--output` file,
it asks before replacing it and defaults to **No**. With `--non-interactive`,
it exits with code 1 before writing any files. Use `--dry-run` to preview
changes or choose a new `--output` path. Identical files are left in place.

`gh-symphony workflow init --dry-run` resolves the same generated outputs, shows whether each path would be created, updated, or left unchanged, and prints the detected environment inputs that shaped the preview.

Those detected inputs are also threaded into the generated artifacts themselves: `WORKFLOW.md` and the runtime skill templates include repository-aware validation guidance based on the detected package manager, monorepo shape, and explicit validation entry points when present.

`workflow init` is not limited to Node repositories. The detector now recognizes conservative validation signals for:

- JavaScript / TypeScript lockfiles and `package.json` scripts
- Python repositories with `uv.lock`, `poetry.lock`, `pyproject.toml`, `pytest.ini`, and `requirements*.txt`
- Go repositories with `go.mod`
- Rust repositories with `Cargo.toml`
- Top-level command runners such as `Makefile` and `justfile`

When the repository exposes an unambiguous entry point, the generated guidance will prefer commands such as `make test`, `just lint`, `uv run pytest`, `go test ./...`, or `cargo test`. When signals conflict at the same confidence level, the generator intentionally falls back to generic validation guidance instead of guessing.

Token-only interactive setup is supported:

```bash
export GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token
gh-symphony workflow init
```

### Customizing Agent Behavior

The generated skill files (under `.codex/skills/` or `.claude/skills/`) define how the AI agent handles commits, pushes, pulls, and project status transitions. The generated `/land` skill gives merged PRs precedence over failure classification and treats review threads created before a qualifying approval on the current PR head as absorbed by that approval. Ready-state review classification remains policy owned by the project folder's `WORKFLOW.md`; it is not part of the Land-triggered skill. The `/gh-symphony` skill also includes `references/` files for workflow schema details and prompt-body postures (`implement`, `review`, and `maintain`) that can be composed when designing or refining `WORKFLOW.md`.

The generated `/push` skill requests the run-scoped host publication action
after a commit. The credential remains in the worker host, while the assigned
branch becomes available for pull-request creation during the same run. Worker
exit repeats the same fast-forward-only transport as a backstop.

You can further customize the agent's behavior by editing `WORKFLOW.md` or by adding repository-specific reference markdown under the `/gh-symphony` skill's `references/` directory. `WORKFLOW.md` remains the policy layer that controls what the agent does at each workflow phase.

For Codex, set `runtime.model` in the project’s `WORKFLOW.md` to select the model at launch. Omit it to keep the existing command arguments. See [runtime configuration](docs/configuration.md#runtime-profile-validation).

> Currently supported runtimes: **[Codex CLI](https://developers.openai.com/codex/cli/)** and **[Claude Code](https://code.claude.com/docs/en/quickstart)**. The selected runtime command must be installed and authenticated before `gh-symphony project start --project-dir <path>` can dispatch worker runs.

### Explicit GitHub Priority Mapping

GitHub Project V2 priority is repository policy in `WORKFLOW.md`. The runtime uses exactly one configured source and never falls back or guesses renamed labels, Project fields, or option values. Anything unmapped resolves to `priority = null`.

Use a Project single-select field:

```yaml
tracker:
  kind: github-project
  provider:
    project_id: PVT_kwDOxxxxxx
    state_field: Status
    priority:
      source: project-field
      field: Priority
      values:
        Urgent: 0
        High: 1
        Medium: 2
        Low: 3
```

Or use exact repository labels:

```yaml
tracker:
  kind: github-project
  provider:
    project_id: PVT_kwDOxxxxxx
    state_field: Status
    priority:
      source: labels
      labels:
        P0: 0
        P1: 1
        P2: 2
```

Or disable priority dispatch explicitly:

```yaml
tracker:
  kind: github-project
  provider:
    priority:
      source: disabled
```

Lower numbers dispatch first. If an issue has multiple configured priority labels, Symphony uses the lowest numeric value and emits `priority.label_conflict_resolved`. If an active issue carries an unmapped configured-source value, it resolves to `priority = null` and emits `priority.unmapped`.

Flat tracker keys such as `tracker.priority_field` are rejected in this major release. Use `tracker.provider.priority.source: project-field`, copy the exact field name, and write explicit option-name-to-number mappings. `gh-symphony doctor` prints a copyable provider block for migration.

Before upgrading to 3.x, run `gh-symphony doctor` or `gh-symphony workflow validate` in the checkout. Both warn when `WORKFLOW.md` or a local `gh-project` or `land` skill still sends `comment_body`. If two different issues trigger consecutive rejections, `gh-symphony project status` and `/api/v1/state` report a dispatch pause. Remove the field, publish comments separately after confirmed transitions, then restart the project.

Use `gh-symphony repo explain [--file <path>] [--json]` to inspect the profile, kind, model and concurrency limit for each active state in `WORKFLOW.md`. This local command works before installing the runtimes. The old issue argument and other retired `repo` commands still show the migration message.

`workflow validate` checks local runtime binaries and credentials. With named profiles, `doctor` and `workflow validate` check the default and every profile, even unused ones. A missing binary or required credential fails `doctor`. It produces a warning in `workflow validate`, so CI can validate a workflow without installing or signing in to an agent. Ignored mappings and limits only produce warnings.

`gh-symphony workflow validate` reports local configuration errors, including `workflow_deprecated_key` for removed flat tracker keys, plus warnings for ignored per-state concurrency entries. Each concurrency warning names the ignored `agent.max_concurrent_agents_by_state` path and reason, while valid entries in the same map remain active. With `--json`, `workflow validate` includes both `error.code` and `error.path`. `gh-symphony doctor` additionally checks live Project/repository drift and prints a provider migration block for removed flat keys.

### Token-Only Setup

Token-only setup is supported when exactly one GitHub Project is visible to the token:

```bash
export GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token
gh-symphony setup
```

### Project Commands

```bash
gh-symphony doctor                   # Validate local prerequisites, auth, config, WORKFLOW.md, and runtime command
gh-symphony doctor --fix             # Create safe missing paths and print/run remediation follow-ups
gh-symphony doctor --smoke           # Final preflight: validate a live issue without dispatching work
gh-symphony doctor --bundle          # Export a redacted support bundle for bug reports
gh-symphony setup                # Generate the cwd project configuration
gh-symphony project status --project-dir <path>              # Show project orchestration status
gh-symphony project start --project-dir <path>               # Start this project
gh-symphony project start --project-dir <path> --once        # Run one orchestration tick
gh-symphony project stop --project-dir <path>                # Stop this project
```

### Projects

A project folder is an independent orchestration instance, decoupled from the
repository it targets. The folder owns `WORKFLOW.md` (which must declare
`repository.slug: owner/name`), plus optional `.mcp.json`, `.env`, and
`.agent/skills/`; the referenced repository itself stays unmodified. Issue
workspaces are created under the project's `workspace.root`, relative to the
project folder and defaulting to `<project-dir>/.runtime/workspaces`. They are
populated by the configured `after_create` hook; `setup` ships a default hook
that fully clones the target and checks out the project-scoped issue branch so
the host publication transport can fetch the branch from the workspace. The
orchestrator itself creates and removes directories without cloning repositories
or maintaining Git worktrees.

When a workflow combines Codex and Claude profiles, Symphony copies layered
skills into both `.codex/skills/` and `.claude/skills/` in each issue workspace.
If the directories link to the same location inside the checkout, Symphony
prepares it once. Symphony excludes only injected skill names and its manifest
from Git. Linked worktrees share exclusions for names injected in any of
them. `git add -A` stages new skills and additions to tracked skills under
other names.

Workers already running in the project can read and transition tracker state
while another issue’s `after_create` hook runs.

```bash
cd <projectDir> && gh-symphony project start   # Start the project in this folder
gh-symphony project start --project-dir <dir>  # ...or name the folder explicitly
gh-symphony project status                     # Status for the project in this folder
gh-symphony project stop                       # Stop its daemon
gh-symphony project list                       # List cached projects
```

The project folder is the runtime source of truth and the address: every command derives the runtime from the folder's `WORKFLOW.md` on each start, so editing the workflow takes effect on the next start with no registration step. Status exposes both the loaded project workflow identity and the current committed repository-policy identity when a configured local checkout or persisted issue checkout is available. `doctor` warns when a regular-file project workflow is a stale copy of an older reachable repository revision, and both surfaces warn when the committed comparison cannot be determined; symlinks, current copies, and deliberately independent policies remain distinct non-stale identities. For remote clone URLs, status and doctor share the project's newest persisted checkout as their local comparison source instead of using the operator's current directory. The comparison never fetches. `project start --help` lists its runtime flags, including `--once`, `--daemon`, `--assigned-only`, `--bind-all`, `--http`, `--web`, `--log-level`, and `--project-dir`. `--assigned-only` is input to the tracker adapter's `dispatchable` derivation; the scheduler consumes that normalized eligibility result rather than interpreting provider-specific assignment rules. Starting refuses a tracker mapping that overlaps a project already running against the same repository, and asks for confirmation when the overlapping project is stopped. Two projects on one repository stay disjoint through `tracker.provider.pickup_labels.include`, which GitHub and Linear apply as an any-match candidate pre-filter. `tracker.required_labels` is separate: every configured label must remain present for an issue to be routable, including between worker turns. Label comparison is case-insensitive and ignores surrounding whitespace, so `Agent`, `agent`, and `" AGENT "` are the same label. `repository.clone_url` overrides the derived clone URL for mirrors, Enterprise hosts, or local paths. See [docs/configuration.md](docs/configuration.md) for the project `.env` loading order and skill layering details.

### Official Container Deployment

The official image is designed for headless orchestration and defaults to:

- image: `ghcr.io/hojinzs/github-symphony:<tag>`
- project folder mount: `/var/lib/gh-symphony/repo`
- default command: `gh-symphony project start --project-dir /var/lib/gh-symphony/repo`
- runtime user: `symphony` (`UID:GID 1000:1000`)

Supported container environment variables:

- `GITHUB_GRAPHQL_TOKEN`: recommended auth source inside containers; requires `repo`, `read:org`, `project`
- `GH_SYMPHONY_CONFIG_DIR`: optional override for the runtime config directory; defaults to `/var/lib/gh-symphony`

See
[Configuration: Environment Variables](docs/configuration.md#auth-and-api-endpoints)
for GHES endpoints, token brokers, runtime credentials, and tuning knobs used by
containerized workers.

The container writes to two directories:

- The project folder (`/var/lib/gh-symphony/repo`) holds `WORKFLOW.md`, `.env` and optional skills. Setup writes here, and startup creates `.gh-symphony-start.lock`. For setup, long-running Docker and the first Compose example below, the host project folder must be writable by `1000:1000`. Otherwise startup can fail repeatedly under `unless-stopped`.
- The config directory (`/var/lib/gh-symphony`) holds `project.json`, status and lifecycle records. With only the project mounted, Docker keeps these in an anonymous volume across restarts of the same container. After you remove the container, a new container will not automatically reuse that volume. To reuse this state, mount a named volume or a host directory writable by the container user.

Add `/data/` to the project’s `.gitignore` to keep local runtime state out of Git. To run an initialized project as your host user, create `./data` as that user and make sure both the project and `./data` are writable by that UID/GID:

```bash
mkdir -p ./data
docker run --rm -it \
  --user "$(id -u):$(id -g)" \
  -v "$(pwd)/data:/var/lib/gh-symphony" \
  -e GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token \
  -v "$(pwd):/var/lib/gh-symphony/repo" \
  ghcr.io/hojinzs/github-symphony:latest \
  gh-symphony project start --project-dir /var/lib/gh-symphony/repo --once
```

The image always starts the project at `/var/lib/gh-symphony/repo` by default.
If you mount the project elsewhere, pass `gh-symphony project start --project-dir /your/mount`
after the image name. Changing the working directory alone leaves the default command unchanged.

Initialize the mounted project folder once:

```bash
docker run --rm -it \
  -e GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token \
  -v "$(pwd):/var/lib/gh-symphony/repo" \
  -w /var/lib/gh-symphony/repo \
  ghcr.io/hojinzs/github-symphony:latest \
  gh-symphony setup --non-interactive
```

Then start the long-running orchestrator from the initialized project folder.
The mounted directory must already contain the generated `WORKFLOW.md`.

```bash
docker run -d \
  --name gh-symphony \
  --restart unless-stopped \
  -e GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token \
  -v "$(pwd):/var/lib/gh-symphony/repo" \
  -w /var/lib/gh-symphony/repo \
  ghcr.io/hojinzs/github-symphony:latest
```

Example `docker compose` deployment:

```yaml
services:
  gh-symphony:
    image: ghcr.io/hojinzs/github-symphony:latest
    restart: unless-stopped
    working_dir: /var/lib/gh-symphony/repo
    environment:
      GITHUB_GRAPHQL_TOKEN: ${GITHUB_GRAPHQL_TOKEN}
    volumes:
      - ./:/var/lib/gh-symphony/repo
```

Run `gh-symphony setup` once before starting the service so the mounted project
folder has `WORKFLOW.md`.

To also persist the configuration directory on the host, align the container user with the host directory owner:

```yaml
services:
  gh-symphony:
    image: ghcr.io/hojinzs/github-symphony:latest
    working_dir: /var/lib/gh-symphony/repo
    user: "${HOST_UID:?Set HOST_UID}:${HOST_GID:?Set HOST_GID}"
    environment:
      GITHUB_GRAPHQL_TOKEN: ${GITHUB_GRAPHQL_TOKEN}
    volumes:
      - ./:/var/lib/gh-symphony/repo
      - ./data:/var/lib/gh-symphony
```

From the project folder, create `./data` and pass your numeric user and group IDs to Compose. Your user needs write access to both folders. Repeat the `export` in each new shell before running Compose commands.

```bash
mkdir -p ./data
export HOST_UID="$(id -u)" HOST_GID="$(id -g)"
docker compose up -d
```

For a first-run smoke check against an existing mounted config directory:

```bash
docker run --rm \
  -e GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token \
  -v gh-symphony-data:/var/lib/gh-symphony \
  ghcr.io/hojinzs/github-symphony:latest \
  gh-symphony doctor --smoke --project-id your-project-id
```

Create a shareable support bundle when reporting setup or orchestration
failures:

```bash
gh-symphony doctor --bundle
gh-symphony doctor --bundle ./tmp/support-bundle
gh-symphony doctor --bundle --project-id your-project-id
```

The bundle includes `manifest.json`, `doctor.json`, redacted config and project
metadata, `WORKFLOW.md`, runtime status files when present, and bounded tails of
recent run logs/events. Optional missing files are recorded in the manifest
instead of failing the export.

### Why Is My Issue Not Running?

Use `gh-symphony project status --project-dir <path> --watch`, `gh-symphony doctor --smoke`, and `gh-symphony workflow preview` to inspect an idle Project issue.

If `gh-symphony project status` reports a Codex usage limit, Codex dispatch pauses across projects sharing that login and configuration directory. The warning shows the reset time when available and the next check. When Codex reports a reset such as `11:24 AM` without seconds, with or without a date, dispatch resumes at the first poll at or after 11:25 AM. If Codex still reports a limit with an elapsed reset, one worker can check again after a minute. The daemon logs pause starts and ends and warns if it ignores an unreadable pause file. During longer pauses, every 15 minutes one eligible worker can check for new credits. A successful check resumes dispatch even if another check has started. Interrupted issues keep their failure counts and unpublished work and resume automatically. No board change or daemon restart is needed.

If `gh-symphony project status` reports a convergence lock, it names the affected issue. Move the issue out of its current tracker state and back to an active state to retry, or wait for the lock to expire (24 hours by default). A confirmed automatic retry releases the lock immediately. Issues with a queued retry do not trigger this warning.

### Project Runtime

Use `agent.runtime_by_state` in `WORKFLOW.md` to select a named entry in `runtimes` at dispatch. A retry uses the current issue state. Unmapped states use the default runtime. If the selected runtime’s kind or model changes before startup, the worker fails that attempt before launching an agent. If a turn ends in an active state that selects another profile, even one that changes only the model, the run ends with `runtime_profile_changed`. The retry starts a fresh session. Symphony suppresses a third visit to the same state during profile switches without file changes or commits. This limit is fixed. Tracker comments, ignored untracked files and tags alone do not count as progress. Retries in the same state do not add visits. Update the issue to resume.

Set `agent.max_concurrent_agents_by_runtime` to cap running agents per profile, including `default`. When a profile is full, candidates and retries wait for that profile while other profiles can still dispatch.

Set `runtime.model` in `WORKFLOW.md` to select a model. Model names in both the default runtime and named profiles cannot start with `-` or contain control characters. Claude receives `--model <value>`. Custom commands can read `SYMPHONY_AGENT_MODEL` when a model is configured.

`gh-symphony setup` generates `WORKFLOW.md` and its support files in the cwd project folder. `project start --project-dir <path>` derives and refreshes runtime configuration from that folder on every start.

For Linear tracker projects, `WORKFLOW.md` remains the source of truth:

```yaml
tracker:
  kind: linear
  provider:
    api_key: $LINEAR_API_KEY
    project_slug: symphony-0c79b11b75ea
    pickup_labels:
      include:
        - agent
        - dev-ready
      exclude:
        - no-agent
        - needs-spec
```

`gh-symphony setup` validates that `tracker.provider.project_slug` is present and that the optional `tracker.provider.api_key` reference resolves when supplied. Without it, Linear uses `LINEAR_API_KEY`. Flat tracker keys are rejected; run `gh-symphony doctor` for a normalized provider migration block. The legacy `.gh-symphony/config.json` file is not used as the Linear source of truth.

`gh-symphony project start --project-dir <path> --assigned-only` also applies to Linear trackers. It is an input to the Linear adapter's `dispatchable` derivation: the adapter keeps candidate issues observable, compares each returned `assignee.id` with the authenticated viewer, and marks nonmatching or unassigned issues non-dispatchable. With a personal API key this viewer is that person; with a service-account key it is the service account. Symphony does not fail fast because Linear does not expose enough token metadata in the issue query path to distinguish those cases reliably.

GitHub and Linear workflows may configure `tracker.provider.pickup_labels.include` and `tracker.provider.pickup_labels.exclude` as candidate filters. Excluded labels always win; when include labels are configured, an issue needs any one include label before it is considered for dispatch. On GitHub, this pre-filter does not terminate an already-running worker when its labels change. Linear applies the pickup filter to ID refreshes too, so removing the sole included label can make an active worker stop during reconciliation. By contrast, `tracker.required_labels` is an all-of routability gate: removing one blocks new dispatches and due retries, and the worker stops before its next turn after a refreshed tracker read reports the issue is no longer routable. Label comparison is case-insensitive and ignores surrounding whitespace, so labels that differ only by case or outer whitespace cannot be used as separate gates.

Linear orchestration is polling-only. There is intentionally no Linear webhook setup command; state transitions, workpad comments, and PR handoff policy belong in `WORKFLOW.md`. See `docs/examples/linear-WORKFLOW.md` for a complete example.

Workers log structured diagnostics when a between-turn tracker refresh fails, including the HTTP status, provider error, or exception message. Transient failures retain the configured consecutive-failure threshold. If an adapter permanently rejects state reads with `tracker_state_requests_unsupported`, the worker emits one capability warning and continues turns without the unavailable tracker gate.

### Configuration

```bash
gh-symphony config show             # Show configuration
gh-symphony config set <key> <val>  # Set a configuration value
gh-symphony config edit             # Open config in $EDITOR
```

### Diagnostics

`gh-symphony doctor` runs a single first-run diagnostic pass and exits non-zero if any required prerequisite is missing. `gh-symphony doctor --fix` adds a remediation pass on top of the same checks. `gh-symphony doctor --smoke` is the recommended final preflight before `gh-symphony project start --project-dir <path> --once`: it resolves the active managed project, reads a target issue through the configured tracker integration, renders `WORKFLOW.md` for that issue, verifies the runtime command, workspace root, and configured hook paths, and exits without dispatching a worker. GitHub projects retain the GitHub Project read path and require `owner/repo#number` for explicit issues; Linear projects read through the Linear adapter, use identifiers such as `DEV-54`, and do not require a GitHub Project binding.

When cwd is a project folder whose runtime config was cached by `project start`,
`doctor` and live `workflow preview` resolve that project. Explicit
`doctor --project-dir <path>` or `workflow preview --project-id <projectId>`
selection wins over cwd. Outside a cached project folder, diagnostics select
only a sole configured project; with multiple projects, pass an explicit
selection. Diagnostics do not use the removed instance registry or a legacy
`activeProject` value as a fallback.

Use an explicit issue when you want a deterministic check:

```bash
gh-symphony doctor --smoke --issue owner/repo#123
gh-symphony doctor --smoke --issue owner/repo#123 --json
gh-symphony doctor --smoke --issue DEV-54
```

Without `--issue`, doctor auto-selects one active live issue from the managed project. If none is suitable, the report explains which active states it expected and suggests re-running with `--issue`.

`gh-symphony doctor --fix` can:

- create missing config, runtime, and workspace directories
- launch `gh auth login` / `gh auth refresh` in TTY environments, or print the exact command in non-interactive environments
- launch `gh-symphony workflow init` only for a missing local `WORKFLOW.md`. If validation fails, doctor reports the error and leaves the file unchanged.
- recover a lost `project.json` from the project folder with `gh-symphony project start --once` when `WORKFLOW.md` is valid. Interactive recovery in the current folder runs one orchestration cycle and may start workers on ready issues. JSON, non-interactive mode and recovery from another folder print the command for manual use. An explicit `--project-dir` stays in the recovery command.
- offer `gh-symphony setup` for a new project or missing GitHub Project binding. Setup asks before replacing a workflow and defaults to keeping it. `setup --non-interactive` stops if `WORKFLOW.md` exists.
- print environment-specific runtime install guidance when the configured command is missing from `PATH`

The diagnostic checks cover:

- the active GitHub auth source (`GITHUB_GRAPHQL_TOKEN` first, otherwise `gh`) and required scopes (`repo`, `read:org`, `project`)
- Node.js runtime version against the documented minimum (`v24+`) and the current `process.version`
- Git installation availability on `PATH`, including `git --version` when available
- project runtime resolution and GitHub Project binding lookup
- runtime root and workspace writability
- project `WORKFLOW.md` presence and parse validity
- configured runtime command availability on `PATH`
- with `--smoke`: linked repository readiness, live issue readability, strict prompt rendering, and hook path resolution

Use `--json` for setup automation and smoke checks. When combined with `--fix`, the JSON report also includes a structured remediation step list with `applied`, `skipped`, or `manual` outcomes.

```bash
gh-symphony doctor --json
gh-symphony doctor --fix --json
gh-symphony doctor --smoke --json
gh-symphony project start --project-dir <path> --once
```

JSON output includes the resolved auth source as `env` or `gh`.

### Shell Completion

```bash
gh-symphony completion bash         # Print bash completion script
gh-symphony completion zsh          # Print zsh completion script
gh-symphony completion fish         # Print fish completion script
```

## Concepts

- **Project** — one GitHub Project bound to a set of repositories. Each project gets its own config, leases, and status snapshot. A single orchestrator manages multiple projects.
- **WORKFLOW.md** — the project folder's workflow policy file. Contains YAML front matter for lifecycle config and a Markdown body used as the agent prompt template.

## Authentication

GitHub Symphony supports two authentication paths.

1. `GITHUB_GRAPHQL_TOKEN` for local shells, containers, and CI-like environments
2. `gh` CLI for interactive developer machines

Run `gh` setup once if you want to use the CLI-managed path:

```bash
gh auth login --scopes repo,read:org,project
```

Or if you need to add scopes to an existing login:

```bash
gh auth refresh --scopes repo,read:org,project
```

Use `GITHUB_GRAPHQL_TOKEN` when `gh` is unavailable or undesirable:

```bash
export GITHUB_GRAPHQL_TOKEN=ghp_your_classic_token
```

`GITHUB_GRAPHQL_TOKEN` takes priority over `gh` CLI. Interactive `gh-symphony workflow init` and `gh-symphony setup` will use the env token first when it is present and valid, and only fall back to `gh` when no usable env token is available. `gh-symphony doctor` also reports the resolved auth source as `env` or `gh`.

### GitHub GraphQL Rate Limits

GitHub GraphQL rate limits are shared by every orchestrator process using the
same token. If one host runs several repository orchestrators, prefer a
separate `GITHUB_GRAPHQL_TOKEN` per repository or per runtime identity when
that is operationally practical. Shared-token deployments still degrade
gracefully: GitHub tracker polling slows down as remaining GraphQL budget falls,
and the cached pre-request guard only hard-stops after the cached budget is
exhausted.

### GitHub Enterprise Server

For GitHub Enterprise Server, configure the GraphQL endpoint in `WORKFLOW.md`
so the orchestrator, doctor checks, and dispatched worker all use the same
host:

```yaml
tracker:
  kind: github-project
  provider:
    endpoint: https://github.example/api/graphql
    project_id: PVT_xxx
```

Then initialize and validate the project:

```bash
export GITHUB_GRAPHQL_TOKEN=ghp_your_enterprise_token
gh-symphony setup
gh-symphony doctor
gh-symphony doctor --smoke --issue owner/repo#123
```

`GITHUB_GRAPHQL_API_URL` remains an optional process-level override. If both
`tracker.provider.endpoint` and `GITHUB_GRAPHQL_API_URL` are set, keep them identical;
`doctor` reports the resolved endpoint and warns when they disagree. During
dispatch, the GitHub tracker injects the configured `tracker.provider.endpoint` into the
worker as `GITHUB_GRAPHQL_API_URL`, so worker-side `github_graphql` calls do not
fall back to `https://api.github.com/graphql`.

## WORKFLOW.md

`WORKFLOW.md` contains YAML front matter for lifecycle configuration and a Markdown body used as the agent prompt template.

### Live reload and applied revision

You do **not** need to restart a running daemon after editing `WORKFLOW.md`.
The orchestrator defensively reads and resolves the file at every reconciliation
tick, so a valid edit takes effect at the next tick. The normal polling delay is
configured by `polling.interval_ms` and capped at five minutes; reducing that
value still waits for the already-scheduled tick before the shorter interval is
used. `agent.max_concurrent_agents` and lifecycle policy follow the same
next-tick rule, while future worker prompts use the newly resolved policy.

The daemon does not use a filesystem watcher. This is an intentional
repository-local divergence from the upstream Symphony specification's watch
requirement, documented in
[ADR 2026-08-26](docs/adr/2026-08-26-workflow-reload-divergence.md). Inspect
`project status` for `workflow.revision`, `workflow.loadedAt`, and
`workflow.source` to identify the policy currently applied by the latest tick
and compare it with committed local repository policy; dispatch events also
include `workflowRevision`.

The generated file includes:

- **Lifecycle**: core `tracker.active_states` and `tracker.terminal_states`, plus provider-owned `blocker_check_states` and `planning_states`, derived from the status column mapping. Lifecycle state names are matched case-insensitively after trimming. Missing blocker configuration defaults to the first active state; an explicit `tracker.provider.blocker_check_states: []` disables blocker gating as an intentional spec divergence. Planning remains disabled unless configured explicitly.
- **Tracker provider**: adapter-owned settings are generated under `tracker.provider`. Flat tracker keys are rejected in this major release; run `gh-symphony doctor` for a copyable migration block.
- **Runtime**: `agent_command` derived from `gh-symphony workflow init`
- **Hooks**: `after_create` hook path
- **Scheduler**: `poll_interval_ms`
- **Retry**: `base_delay_ms`, `max_delay_ms`
- **Status Map**: visual mapping of status columns to roles
- **Agent Instructions**: prompt template with `{{issue.*}}` and `{{guidelines}}` variables

Available template variables:

| Variable                | Description                              |
| ----------------------- | ---------------------------------------- |
| `{{issue.identifier}}`  | e.g. `acme/platform#42`                  |
| `{{issue.title}}`       | Issue title                              |
| `{{issue.state}}`       | Current tracker state                    |
| `{{issue.description}}` | Issue body                               |
| `{{issue.url}}`         | Issue URL                                |
| `{{issue.repository}}`  | `owner/name`                             |
| `{{issue.number}}`      | Issue number                             |
| `{{attempt}}`           | Retry attempt number (null on first run) |
| `{{execution_phase}}`   | `planning`, `implementation`, or null    |
| `{{runtime.profile}}`   | Selected profile ID or `default`         |
| `{{runtime.kind}}`      | Runtime kind, e.g. `claude-print`        |
| `{{runtime.model}}`     | Configured model or an empty string      |
| `{{guidelines}}`        | Prompt guidelines from WORKFLOW.md       |

`tracker.provider.planning_states` classifies matching states as `planning`; it does not
impose a built-in plan-only gate or make a state eligible for dispatch.
Use `execution_phase` in the prompt body when policy should change agent
behavior, for example:

```liquid
{% if execution_phase == "planning" %}
Produce a plan and move the issue to human review. Do not implement yet.
{% else %}
Implement and validate the requested change.
{% endif %}
```

Planning-state matching uses the same trimmed, case-insensitive comparison as
active and terminal state matching. It is evaluated independently of dispatch
eligibility and takes precedence over active-state classification, including
when a state appears in both lists.

### Generating WORKFLOW.md

`gh-symphony workflow init` generates a `WORKFLOW.md` in the current directory.

With a project already registered:

```bash
cd my-repo
gh-symphony workflow init        # generates ./WORKFLOW.md from active project config
gh-symphony workflow init --dry-run
gh-symphony workflow validate
gh-symphony workflow preview --issue owner/repo#123
```

`--dry-run` resolves the same generated `WORKFLOW.md` and runtime skill files,
then prints whether each path would be created, updated, or left unchanged
without writing anything.

When `gh-symphony workflow init` detects repository validation entry points, it bakes that information back into the generated policy files so the out-of-the-box workflow already tells agents which test/lint/build commands to prefer and whether workspace-aware validation is expected. That includes non-Node repositories when the detector can prove a conservative command from `Makefile`, `justfile`, Python tooling, `go.mod`, or `Cargo.toml`.

With an explicit output path:

```bash
gh-symphony workflow init --non-interactive --project PVT_xxx --output WORKFLOW.md
gh-symphony workflow init --non-interactive --project PVT_xxx --dry-run
```

`gh-symphony workflow validate` parses the target file, strictly renders the prompt body and continuation guidance with canonical sample variables, validates hook path syntax and any immediately resolvable hook scripts, and prints a compact runtime/lifecycle summary. Repository-relative run hooks are reported as deferred until an issue workspace is available. Its `runtime.timeouts.*` values are the effective runtime settings: each explicit runtime timeout takes precedence over its legacy `codex.*_timeout_ms` counterpart, omitted runtime fields inherit legacy values, and documented defaults apply when neither is configured. The source printed beside each field reflects that field's precedence result, including mixed-source timeout blocks.

`gh-symphony workflow preview --issue owner/repo#123` is the fastest validation step after `workflow init`: it resolves the active managed project (or `--project-id`) and renders the exact worker prompt from the live GitHub Project issue. Linear workflows can preview a single issue with `gh-symphony workflow preview ENG-123`, which routes through the configured Linear tracker adapter and `LINEAR_API_KEY`. Keep `--sample <path-to-json>` for fixture-based debugging, and use `--attempt <n>` to inspect retry prompts before changing policy files.

### Workflow policy source

The project folder's `WORKFLOW.md` is the workflow policy source. If it is
absent, Symphony uses built-in defaults (`Todo`, `In Progress` as active;
`Done` as terminal; blocker checks enabled for `Todo`; planning states
disabled). A `WORKFLOW.md` in the target repository is not used as a fallback
for a folder-addressed project. When the repository is local, Symphony compares
it with the project policy for operator visibility: an older historically
matching regular-file copy warns, while a never-related independent policy does
not. A target repository with no committed `WORKFLOW.md` is also reported as an
intentional non-warning layout.

### Environment Variables

This section covers the project `.env` file and hook context merge order. For a
single reference of every environment variable read by the CLI, orchestrator,
worker, and runtimes, see
[Configuration: Environment Variables](docs/configuration.md#environment-loading-order).

#### Project `.env` File

For project-specific secrets or staging settings, place a `.env` file in the
project folder instead of committing values into `WORKFLOW.md` or repository
scripts. Symphony never loads the target repository's `.env`; it is reserved
for the application. The project `.env` is the base environment for workspace
hooks and worker processes.

Symphony reads the project `.env` when each hook or worker consumes it.
Therefore an approved `after_create` or `before_run` hook may refresh the file
for the worker spawned in the same run; credential checks and worker launch use
one post-hook snapshot.

```bash
# /path/to/project/.env
STAGING_API_HOST=https://staging.example.com
PLAYWRIGHT_BASE_URL=http://localhost:3000
API_SECRET_KEY=sk-secret-xxx
```

#### Merge Order

Environment variables are merged from three sources (later overrides earlier):

| Priority    | Source             | Description                                 |
| ----------- | ------------------ | ------------------------------------------- |
| 1 (lowest)  | Project `.env`     | `~/.gh-symphony/projects/<project-id>/.env` |
| 2           | System environment | Orchestrator process's `process.env`        |
| 3 (highest) | Symphony context   | Auto-injected `SYMPHONY_*` variables        |

In CI, regular process env can override the project `.env` without changing `WORKFLOW.md`.

#### Auto-injected Hook Variables

All hooks (`after_create`, `before_run`, `after_run`, `before_remove`) automatically receive the following variables in addition to the merged environment above:

| Variable                        | Description                                      |
| ------------------------------- | ------------------------------------------------ |
| `SYMPHONY_PROJECT_ID`           | Orchestrator project ID                          |
| `SYMPHONY_ISSUE_WORKSPACE_KEY`  | Workspace key for the issue                      |
| `SYMPHONY_ISSUE_SUBJECT_ID`     | Issue subject ID (tracker-specific)              |
| `SYMPHONY_ISSUE_IDENTIFIER`     | e.g. `acme/platform#42`                          |
| `SYMPHONY_WORKSPACE_PATH`       | Absolute path to the issue workspace             |
| `SYMPHONY_REPOSITORY_PATH`      | Absolute path to the cloned repository           |
| `SYMPHONY_REPOSITORY_CLONE_URL` | Clone source for repository population hooks     |
| `SYMPHONY_REPOSITORY_OWNER`     | Target repository owner                          |
| `SYMPHONY_REPOSITORY_NAME`      | Target repository name                           |
| `SYMPHONY_ASSIGNED_BRANCH`      | Issue branch (present for fresh `after_create`)  |
| `SYMPHONY_BASE_BRANCH`          | Optional configured or pull-request base ref     |
| `SYMPHONY_RUN_ID`               | Current run ID (absent in `after_create`)        |
| `SYMPHONY_ISSUE_STATE`          | Current tracker state (absent in `after_create`) |

#### Example: External Script File

Hooks are an opt-in, repository-local divergence from the upstream shell-command
model. Set `SYMPHONY_ALLOW_WORKFLOW_HOOKS=1` in the host environment, and point
each hook at a committed executable script. Inline shell, `bash` prefixes, and
shell operators are rejected; Symphony executes no implicit shell. Startup and
dispatch enforce script-path validity only when hook execution is enabled;
`doctor` reports invalid declared paths regardless of that trust setting.

```yaml
# WORKFLOW.md
hooks:
  after_create: hooks/after_create.sh
```

```bash
# hooks/after_create.sh
#!/usr/bin/env bash
set -euo pipefail

# cwd is the repository root
# Project .env variables are available as environment variables

echo "API_HOST=$STAGING_API_HOST" >> .env.development
echo "SECRET=$API_SECRET_KEY" >> .env.development

# Use auto-injected SYMPHONY_* variables
echo "Setting up workspace at $SYMPHONY_WORKSPACE_PATH"
echo "Issue: $SYMPHONY_ISSUE_IDENTIFIER"
```

> Hooks run with `cwd` set to the repository root after population. Because a
> fresh checkout does not exist yet, relative `after_create` script paths are
> resolved from the directory containing the loaded `WORKFLOW.md`.

`gh-symphony workflow init` provisions the default executable
`hooks/after_create.sh` beside the generated `WORKFLOW.md`. For a project folder
assembled by hand, copy that script into the same relative location or use a
symlink to an executable regular file. Both `project start` and the default
`doctor` run reject absent, non-file, or non-executable `after_create` and
absolute hook paths and print the resolved absolute path before issue dispatch.
They explicitly report relative run/remove hooks as deferred because those
paths resolve from the populated issue workspace; the orchestrator validates
them during run reconciliation before a retry restarts. An initial
workspace-relative hook execution can still be the first point at which an
invalid path is observable and can consume one retry.

The trusted `after_create` hook also receives the daemon's host Git credential
helper environment, including the token consumed by that helper, so its clone
can authenticate to private repositories. Token-broker minting credentials are
excluded, and the shipped hook removes the GitHub token before dependency
installation and build. Coding-agent children still receive no host Git or
tracker credentials. After population, Symphony requires the checkout to be on
`SYMPHONY_ASSIGNED_BRANCH` before dispatch.

Running `gh-symphony workflow init` again automatically replaces only the exact
legacy generated no-op `hooks/after_create.sh`. Customized hook files remain
untouched.

If you customized `WORKFLOW.md`, run `gh-symphony workflow init` from the
project root with your usual options and `--output WORKFLOW.new.md`. Choose
an unused filename. This lets init upgrade the legacy hook and install missing
skills while keeping your workflow intact. Compare the new file with
`WORKFLOW.md`, then remove it when you're done. Refusing replacement stops
init before it updates hooks or skills.

Existing workspaces created as linked worktrees remain reusable, but their Git
metadata still depends on the legacy bare cache. Keep that cache in place until
those workspaces finish or remove the workspaces explicitly so the next
dispatch recreates them as standalone clones.

## Headless orchestration

The orchestrator runs independently as long as the project folder has been initialized with `gh-symphony setup`.

```bash
# Via the CLI daemon
gh-symphony project start --project-dir <path>                    # continuous polling
gh-symphony project start --project-dir <path> --once             # run startup cleanup + one poll/reconcile/dispatch tick
gh-symphony project start --project-dir <path> --http             # continuous polling + JSON status API on 127.0.0.1:4680
gh-symphony project start --project-dir <path> --port 4800        # preferred alias for --http with an explicit port
gh-symphony project start --project-dir <path> --once --http      # keep the JSON status API available after the one-shot tick until Ctrl+C
gh-symphony project start --project-dir <path> --web              # continuous polling + browser dashboard on 127.0.0.1:4680

# Via the orchestrator package directly
pnpm --filter @gh-symphony/orchestrator start -- run
pnpm --filter @gh-symphony/orchestrator start -- run-once
pnpm --filter @gh-symphony/orchestrator start -- dispatch --project-id <id>
pnpm --filter @gh-symphony/orchestrator start -- run-issue --project-id <id> --issue <owner/repo#number>
pnpm --filter @gh-symphony/orchestrator start -- recover
pnpm --filter @gh-symphony/orchestrator start -- status
```

Cached runtime state lives under the configured Symphony directory:

| Path                          | Contents                                     |
| ----------------------------- | -------------------------------------------- |
| `project.json`                | Project runtime metadata                     |
| `config.json`                 | Active project runtime pointer               |
| `leases.json`                 | Active or released issue-phase leases        |
| `status.json`                 | Latest repository status snapshot            |
| `runs/<run-id>/run.json`      | Run snapshot, retry state, worker assignment |
| `runs/<run-id>/events.ndjson` | Structured orchestration events              |

Failed workers, including failures that retain dirty-workspace recovery
context, consume `agent.max_failure_retries`. When that budget is exhausted,
the claim is released and the issue remains suppressed across restarts,
fresh polls, and same-state tracker writes. `gh-symphony project status` lists
each exhausted issue with its state and recovery hint. After fixing the cause,
move the issue to Backlog and wait for a poll to observe it before returning
it to Ready. Observing any different state resets the budget durably, even
when that state is inactive. A round trip between polls can go unnoticed.
Healthy continuations and runs that exhaust connection or timeout retries
before acquiring their first turn lease leave the failure budget unchanged.
Workers retry a lease twice on transport failure. A denial ends the run immediately.

If GitHub cannot return an issue or its Project status is empty,
`gh-symphony project status` lists skipped workspace refreshes. The poll
preserves the affected workspace and retry count while processing readable
issues.

A run can finish successfully while its workspace still holds unpublished work.
The daemon keeps the workspace if the worker stops during its final push
(`git_sync_pending`), the push fails (`git_transport_failed`), or uncommitted
files remain (`unpublishedWorktree`). This protection survives a daemon restart.
If the worker stops before its final push, the daemon also checks the checkout.
It keeps local commits reachable from HEAD (`git_unpublished_commits`), tracked or untracked changes
(`git_unpublished_worktree`), and checkouts it cannot inspect (`git_inspection_failed`).
A later successful publish with a clean worktree allows terminal cleanup.
`gh-symphony project status` shows the issue and reason when Git defers cleanup
or recovery. The daemon waits 60 seconds after a failed inspection before
checking that checkout again. A retry waiting for this check releases its slot
so other issues can start. The daemon keeps the recovery details and refreshes
the file list before resuming work. If the tracker state stays the same, the
retry keeps its failure count and a failed launch adds one to that count.
Restarting the daemon clears the delay. Recovery and cleanup skip optional
Git locks so a timed-out status check leaves the index available for new commits.

Recovery and cleanup disable Git hooks and filesystem monitors. Repository
clean filters can still run during status checks. They must work without
daemon credentials or global and system Git configuration.

Cleanup does not check stashes or commits reachable only from other local
branches. Push or back up that work separately. After an upgrade, older runs
may lack a recorded push SHA (`publishedHead`), so the daemon may keep a
workspace even if the worker pushed its commits.

A finished run rejects publish requests with `run_not_current`. Reopen the
issue and move it to an active state so a new run can publish the work.
For manual recovery, wait until no worker is using the workspace, inspect
`git status`, commit any files you want to keep and push the branch. Verify
the remote commit and back up any remaining files before removing the folder.
After a restart, the workspace record can stay active even after manual
removal. The daemon may continue logging `workspace-cleanup-deferred` on
each poll until a new run confirms publication.

When a tracker read hits a rate limit, `gh-symphony project status` shows
the wait and its UTC deadline in the retry queue. The orchestrator resumes
the read automatically without advancing the attempt or failure count.
Each quota wait is capped at 65 minutes, including after a restart.

Read orchestration state via the status API (`/api/v1/state`) rather than reading status files directly.

Run `gh-symphony doctor --smoke` before the first `start --once` when you want a safe pre-dispatch readiness check. `gh-symphony project start --project-dir <path> --once` is the first production-like run: it validates the real GitHub Project binding, project `WORKFLOW.md`, and dispatch eligibility, then performs one poll/reconcile/dispatch tick instead of starting a long-lived poller. Add `--port [port]` when you want the JSON status API available; `--http [port]` remains a supported alias. With `--once --port`, the one-shot tick still completes, but the HTTP server stays up afterward and the process keeps the project lock until you stop it with `Ctrl+C`. `server.port` in `WORKFLOW.md` enables the same API when no CLI port is supplied. Add `--web` instead when you want the browser dashboard at `/` plus the JSON API.

Project start also holds a `.gh-symphony-start.lock` identity lease in the
canonical project folder. Consequently, pointing separate `--config` runtime
roots, temporary directories, users, or mount namespaces at the same accessible
project folder cannot start duplicate orchestrators. A dead or
identity-mismatched owner is reclaimed using the same lease and process-identity
checks as the per-runtime-root project lock.

## Verification

Before shipping a change:

```bash
pnpm lint
pnpm test
# Clean production tarball, lazy SDK chunks and worker boundary
pnpm --filter @gh-symphony/cli test:package
pnpm typecheck
pnpm build
```

## Security posture

GitHub Symphony is intended for trusted, operator-controlled environments.
Codex, Claude, and default custom coding-agent children receive no raw GitHub
or Linear tracker credential and no token-broker secret, including in
brokerless deployments. Their runtime-owned `HOME` and `GH_CONFIG_DIR` do not expose the operator's
`gh auth` store or credential-helper configuration. Codex provider tools execute
through host dynamic tools; Claude's generated MCP configuration contains only
the worker-owned loopback endpoint and its per-run capability. The host-owned
transport is described in
[ADR 2026-08-28](docs/adr/2026-08-28_agent-tool-isolation.md).
At dispatch, tracker adapters resolve host-only direct credentials from the
tenant's project `.env` before the daemon environment. Workers use that
daemon-resolved tracker identity for polling and host tools without restoring
blanket environment inheritance. Host Git publication uses that direct
credential and fails closed when it is unavailable; reserved GitHub broker
variables are not a publication fallback.
GitHub and Linear workers fail startup before launching an agent when this
effective environment has no provider credential. Candidate dispatch is also
skipped when the orchestrator can determine the credential is missing, and
`project status` expose the remediation in `warnings`.
When no direct provider API key is configured, a non-bare runtime stages only
the provider login into this private home. It stages sanitized Codex `auth.json` or Claude's
`claudeAiOauth` entry without `mcpOAuth`. Host agent configuration and GitHub
CLI credentials remain outside the child boundary.

Claude excludes OpenAI variables and credentials declared by the default
runtime or named profiles, except for Claude provider sign-in variables.
Custom commands receive only their declared provider keys by default. Set [`runtime.auth.env`](docs/configuration.md#agent-runtime-authentication)
on a Claude or custom profile to one name or a non-empty list such as
`[AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY]`. Omit the field for no extra
keys. Names must be unique within the list even when case differs, and
cannot contain whitespace, control characters or `=`. `gh-symphony doctor` lists withheld provider
and profile credentials by name only. Before the first start, it reads
`.env` beside `WORKFLOW.md` when checking credentials. Workflow
validation rejects reserved names such as `PATH` and `HOME` for all runtimes.
Custom `runtime.isolation.inherit_environment: true`
can expose undeclared secrets. It filters declared credentials from other
profiles and built-in credentials for configured providers. Standalone custom
commands retain inherited provider settings. Tracker and broker filters still apply.

Codex, Claude and custom agents receive only the documented Symphony context
and runtime inputs. The worker keeps the orchestrator token, URL and run ID.
Set `GH_SYMPHONY_HTTP_TOKEN` in the managed project’s `.env` or override it
in the process environment. The operator API uses this token. Agent processes
never inherit it, even with custom environment inheritance enabled.
Generated `/gh-project` and `/push` skills use `curl --unix-socket` with
`SYMPHONY_WORKER_SOCKET`. Update existing copies that still send authentication
headers using the [worker socket example](docs/configuration.md#agent-visible-symphony-context).
Environment filtering is not a security boundary when the worker and agent
share an operating system user.

Codex supports only `approval_policy: never` and uses the
`danger-full-access` thread sandbox; Claude uses `bypassPermissions`.
Other Codex approval policies fail workflow validation because operator approval
handling is not implemented. Operators can configure the Codex sandbox settings,
but must use least-privilege credentials, dedicated workspaces, and controls
appropriate to their environment. The target transport keeps credentials in the Symphony host
or a host-side broker, returns only bounded issue-aware tool results to agents,
uses loopback-only local services with scoped session capabilities, and gives
the child an isolated home/configuration directory rather than a host `gh auth`
store. After a successful agent run, the worker copies the assigned ref into a
temporary host-owned bare repository, fetches and fast-forward checks the
orchestrator-owned target URL, and performs the authenticated push with
repository hooks disabled. Child changes to `origin`, Git hooks, or repository
Git configuration cannot redirect or extend that credential-bearing operation.

This trust posture is an intentional repository-local divergence: Codex defaults
to `approval_policy: never` with `danger-full-access`, Claude defaults to
`bypassPermissions`, and untrusted user-input approval requests fail
immediately rather than pausing for interactive confirmation.

## Community and security

- [Contributing guide](CONTRIBUTING.md) — development setup, validation, and pull request expectations.
- [Security policy](SECURITY.md) — supported reporting path for vulnerabilities and sensitive disclosures.
- [Code of Conduct](CODE_OF_CONDUCT.md) — community expectations for issues, discussions, and pull requests.
- [MIT License](LICENSE) — project license terms.

## Management protocol

The internal [management protocol](packages/management-protocol/README.md) package defines the v1 agent/fleet
transport boundary for the planned management extension. It adds no CLI commands;
existing project commands and the per-project web server retain their behavior.

The internal [fleet services](packages/fleet-control-plane/README.md) adds private SQLite migrations
and typed HTTPS-origin configuration for C04 (#1008). C07 (#1011) adds the
internal lifecycle command ledger and recovery library: durable idempotency,
claim deadlines, project fences, result reconciliation and audited unknown
closure. Consumers supply authenticated session/project peers; fleet listener
installation and new CLI commands remain separate. Its enrollment service
provides atomic one-use tokens, scoped credential verifiers and transactional
revocation, plus bounded same-origin browser sessions and CSRF validation. Fleet CLI commands and listener composition belong to later consumers;
per-project `--web` retains its existing behavior.

## License

This project is released under the [MIT License](LICENSE).

The internal [local management adapter](packages/management-agent/README.md) adds canonical folder allowlists,
private enrollment persistence and typed lifecycle operations (C03, #1007).
`project status` and `project stop` resolve a folder's existing alias-started
runtime while retaining its runtime ID. Configured project/workflow paths establish
folder ownership; a process's working directory cannot select an unrelated runtime.
Unreadable or ambiguous runtime lookup produces a diagnostic and exit code 1.
A missing/invalid workflow remains
visible and does not prevent verified expected-target stop. The bundled
`@gh-symphony/cli/management-local` module supplies the local driver; this does
not itself add public commands or change the per-project `--web` server into a fleet
service. Native service launchers remain a separate implementation boundary.

Opening the local agent registry upgrades it to version 2. New and existing
registrations start with `supervision.desired` set to `unset`, visible in
`gh-symphony agent project list`. For supervised projects, the running agent
reads local starts and stops across all matching runtime caches, including
actions taken while it was offline. Observation alone never launches or stops
a project.

The bundled `@gh-symphony/cli/management-local` module also exports
`createLocalReadAdapter(registry, configDir)` (C09, #1013). It resolves the
registered folder's existing runtime and returns bounded recent run history,
projected run detail and fixed `orchestrator`/`worker`/`events` log streams.
Responses contain at most 256 KiB of UTF-8 log text with a scoped byte cursor;
rotation/truncation reports reset, and missing or escaping selections report
unavailable. Read access survives invalid workflow and has no process effects.
Raw logs may contain sensitive text and are restricted to trusted operator access.

OTLP operational diagnostics are available through `gh-symphony doctor` and
`gh-symphony doctor --otlp-probe` (explicit, bounded enabled connectivity check).
`gh-symphony project status` shows applied versus pending exporter settings.
See [CLI OTLP diagnostics](packages/cli/README.md#otlp-diagnostics) for credential
safety, restart semantics and the production activation gate.

For reproducible clean-install startup/RSS and healthy/slow/down offer measurements,
see the [packed OTLP performance audit](packages/cli/README.md#packed-otlp-performance-audit).
Release acceptance uses separate predeclared macOS and Linux series, median
startup gates and identical-artifact noise controls under the
[release decision procedure](packages/cli/README.md#startup-repeatability-on-shared-hosts).
Approval of measurement evidence does not change exporter defaults.

Shared-host investigations use the [startup repeatability procedure](packages/cli/README.md#startup-repeatability-on-shared-hosts),
which retains failed runs and separates native macOS from Linux evidence.
The audited CLI enables the complete Logs/Metrics pipeline through normal YAML policy.

OTLP doctor probes own their HTTP sockets and destroy stalled connections at the
three-second deadline, allowing the command to exit after reporting the result.

The bundled `@gh-symphony/cli/management-agent` module provides C05 enrollment
and foreground outbound HTTPS transport for application/service composition.
C08 adds `CommandJournal` and `CommandExecutor` for durable claim replay,
verified lifecycle execution and read-only restart reconciliation:

```ts
import {
  AgentRegistry,
  createAgentTransport,
  enrollAgent,
  runForegroundAgent,
  CommandJournal,
  CommandExecutor,
} from "@gh-symphony/cli/management-agent";
```

Enrollment persists a user-only identity and resumes without another token.
Foreground consumers supply an AbortSignal and typed inventory/delivery adapters;
heartbeats and polling run independently with bounded reconnect backoff.
Transient inventory/delivery adapter failures retry with sanitized diagnostics and
fresh snapshots. Enrollment stays awaiting-signal through expiry or fleet restart
until its first authenticated observation.
This module adds no command or listener. Guided setup (C13, #1017) and fleet
route assembly retain their sibling boundaries; C06 supplies inventory projection.
Use `createDeliveryHandler` to compose command and read handlers while the
foreground runtime holds the registry lock. The factory handler receives empty
polls too, allowing durable result retry and recovery without redelivery.
Existing `gh-symphony project` and per-project `--web` commands keep their behavior.

The same bundled module exports C11 `LinuxAgentService` and
`createLinuxProjectLaunchContext` for trusted Linux service composition. Install,
start/restart/stop/status/uninstall manage only the user-owned agent unit; project
daemons launch in separate retained systemd units. Before launch, empty retained
units are reclaimed with identity/cgroup checks; live units remain untouched.
Diagnosis rejects non-default manager XDG configuration and legacy/hybrid cgroups. Linux requires systemd 254+,
a reachable user manager and cgroup v2 for isolated launch. Missing linger limits
boot/logout startup; diagnosis explains `loginctl enable-linger` without changing
privileges. See the [Linux adapter contract](packages/management-agent/README.md#linux-user-service-packaging-c11)
for absolute paths, the C13 entrypoint boundary and installation recovery. Native
OS validation remains separate from command-fixture evidence.

The internal [fleet observation service](packages/fleet-control-plane/README.md) provides C06 cached inventory
queries, receipt-based offline/stale state, paged project lists and advisory
tracker-scope warnings. Complete uploads change membership atomically; partial
uploads retain unseen projects. These library boundaries are separate from the
existing `gh-symphony project` commands and per-project `--web` server; fleet HTTP
and UI assembly is supplied by the separate `control-plane run` command (C23).

The bundled `@gh-symphony/cli/management-agent` module exports
`createInventorySnapshot` for the foreground runner and its authenticated
`ProjectIdentityResolver` composition port. It publishes current redacted
allowlist data after recovery; it does not buffer old inventory across outages.

Fleet project UUIDs follow enrollment generations: replacement agents allocate new
identities while earlier observations remain stale history. Same-agent reconnects
retain UUIDs. Allocation caps outstanding unpublished identities at 100 per
environment; see the fleet service README for migration and recovery behavior.

The [C10 fleet read lane](packages/fleet-control-plane/README.md#bounded-read-lane-c10) supplies bounded
run/detail/log requests and route dispatch for a consuming private fleet service.
It has no new CLI command; existing project and per-project web usage is unchanged.

### macOS management-agent user service (C12)

The bundled `@gh-symphony/cli/management-agent` module now exports
`MacOSAgentService` and `launchMacOSProject` for local service composition.
Install/start/status/stop/restart/uninstall operate only on the current user's
LaunchAgent and preserve management identity and managed orchestrators. Public
agent command routing is provided by the shared CLI (C13). Login startup requires the real OS user
home; no pre-login boot or logout survival is promised. See the management-agent
package README for the typed configuration and TC-31 native validation.

The repository-local [fleet project UI extension](packages/fleet-control-plane/README.md#project-presentation-boundary-c16)
provides responsive project inventory and runtime detail routes for a consuming
private fleet HTTPS listener. It preserves historical offline observations and
uses fresh data for workspace totals. Fleet listener composition is separate
from the shipped per-project `--web` server.

The C17 fleet lifecycle UI composition adds Stop confirmation, durable command
history and reviewed unknown-outcome closure with a required reason. Current
process observations remain independent from command outcomes. The internal
fleet package exports a private-listener dispatcher; this adds no CLI command
and preserves `gh-symphony project` and per-project `--web` behavior.

### Host management agent

The shared Node.js 24+ CLI also routes host management commands:

```bash
gh-symphony --version
gh-symphony agent --help
gh-symphony agent setup --server https://symphony.lan
gh-symphony agent service status
```

Setup reads a one-use token through a hidden prompt (or piped `--token-stdin`),
saves enrollment and installs/starts the current user's Linux systemd service or
macOS LaunchAgent. Partial setup resumes saved identity without another token.
Service stop/restart/uninstall preserve managed orchestrators and agent data.
Linux boot/logout persistence needs linger; macOS startup is at user login.
Use `agent enroll` and `agent run` for foreground recovery. See the
[CLI agent commands and current composition limits](packages/cli/README.md#host-management-agent-c13)
and [private host configuration](docs/configuration.md#guided-agent-cli-configuration-c13).
The existing `project` commands and per-project `--web` server retain their role;
the fleet service is a separate management package. Use CLI 3.0.2 or later on
both the fleet server and agent hosts for project identity allocation.

The [C18 run/log view](packages/fleet-control-plane/README.md#runlog-presentation-state-c18)
adds known-run history and allowed-stream selection through the bounded read
lane. Follow pauses on disconnect and rotation requires explicit cursor reset;
fetched content stays historical. Expired browser sessions pause follow and
show reload guidance. Mount the run routes and browser assets beside
the project and read dispatchers in the private fleet service. No fleet CLI
command or per-project web behavior changes.

The internal [C15 environment UI](packages/fleet-control-plane/README.md#environment-connection-ui-c15)
provides a Graphite host list and connection dialog for a consuming private fleet
listener. Name-only creation persists the host record; setup commands and
single-use tokens are copied separately. Enrolled hosts wait for their first
authenticated signal, and an online host with zero projects is a successful
connection. Existing per-project commands and `--web` behavior remain available.

### Fleet control plane

Follow the [Control Plane installation and startup guide](docs/control-plane.md)
for Linux and macOS, from private HTTPS through enrollment, inventory and backup.
Run the private management plane independently of per-project web servers:

```bash
gh-symphony control-plane run --config ./control-plane.yaml
```

If startup rejects unsafe storage, check ownership and permissions at the
reported data directory. The Environments page shows the managed project count after
the current agent session reports a complete inventory.

The [fleet configuration example](packages/fleet-control-plane/README.md#runnable-configuration-contract-c23)
selects direct TLS or an explicit trusted HTTPS reverse proxy, with a default
loopback backend `127.0.0.1:4690` and private data directory
`~/.gh-symphony-control-plane/`. Open the configured HTTPS origin for
Environments, Projects and Runs after the `fleet-ready` event. `/healthz` supplies
readiness; occupied ports fail without fallback. SIGINT/SIGTERM closes the
listener and storage before exit. This first release relies on private-network
access rather than human login. See the [CLI guide](packages/cli/README.md#fleet-control-plane-c23)
for Host/Origin forwarding, CA trust and backup requirements.
