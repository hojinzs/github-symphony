/**
 * Stub Worker — Simulates a Symphony worker without a real AI runtime.
 *
 * Controlled via the STUB_SCENARIO env var:
 *   happy (default) — starting(2s) → running(5s) → completed, exit 0
 *   fail            — starting(2s) → running(3s) → failed, exit 1
 *   stall           — starting(2s) → running(∞), waits for SIGTERM
 *   slow            — starting(2s) → running(30s) → completed, exit 0
 *   prompt-phase    — validates the rendered planning phase, then completes
 *   retry-attempt   — validates attempt=1 on the continuation dispatch, then completes
 *   recovery-fail   — dirties the workspace and fails until the recovery budget suppresses it
 *   transition-race — requests Ready → In review without a comment, then stalls
 *   api-progress    — requests Ready → Done, confirms readback, then completes
 *   api-progress-unknown — confirms Done, removes the canonical item, then completes
 *   required-label-removed — completes turn one, then proves a routability
 *                            refresh prevents turn two after its label is removed
 *   linear-dirty-recovery — leaves DEV-54 dirty mid-turn, then verifies the
 *                           same Linear workspace is reused on recovery
 *   dirty-unpublished-worktree — simulates a successful host branch push
 *                           while tracked and untracked workspace edits remain
 *   assigned-branch-publish — commits, requests host publication twice, and
 *                           verifies the remote ref before the worker exits
 */

import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// ── Environment ──────────────────────────────────────────────────

const RUN_ID = process.env.SYMPHONY_RUN_ID ?? "unknown";
const ISSUE_ID = process.env.SYMPHONY_ISSUE_ID ?? null;
const ISSUE_IDENTIFIER = process.env.SYMPHONY_ISSUE_IDENTIFIER ?? null;
const ISSUE_STATE = process.env.SYMPHONY_ISSUE_STATE ?? null;
const RENDERED_PROMPT = process.env.SYMPHONY_RENDERED_PROMPT ?? "";
const WORKSPACE_RUNTIME_DIR =
  process.env.WORKSPACE_RUNTIME_DIR ?? "/tmp/stub-worker";
type Scenario =
  | "happy"
  | "usage-limit"
  | "fail"
  | "stall"
  | "slow"
  | "prompt-phase"
  | "retry-attempt"
  | "recovery-fail"
  | "transition-race"
  | "api-progress"
  | "api-progress-unknown"
  | "required-label-removed"
  | "linear-dirty-recovery"
  | "dirty-unpublished-worktree"
  | "assigned-branch-publish";
const VALID_SCENARIOS: ReadonlySet<string> = new Set([
  "happy",
  "usage-limit",
  "fail",
  "stall",
  "slow",
  "prompt-phase",
  "retry-attempt",
  "recovery-fail",
  "transition-race",
  "api-progress",
  "api-progress-unknown",
  "required-label-removed",
  "linear-dirty-recovery",
  "dirty-unpublished-worktree",
  "assigned-branch-publish",
]);
const rawScenario = process.env.STUB_SCENARIO ?? "happy";
const SCENARIO: Scenario = VALID_SCENARIOS.has(rawScenario)
  ? (rawScenario as Scenario)
  : (() => {
      console.error(
        `[stub-worker] unknown STUB_SCENARIO="${rawScenario}", falling back to "happy"`
      );
      return "happy" as Scenario;
    })();

const SCENARIO_DURATIONS: Record<Scenario, { startMs: number; runMs: number }> =
  {
    happy: { startMs: 2000, runMs: 5000 },
    "usage-limit": { startMs: 100, runMs: 100 },
    fail: { startMs: 2000, runMs: 3000 },
    stall: { startMs: 2000, runMs: Infinity },
    slow: { startMs: 2000, runMs: 30000 },
    "prompt-phase": { startMs: 2000, runMs: 1000 },
    "retry-attempt": { startMs: 100, runMs: 100 },
    "recovery-fail": { startMs: 100, runMs: 100 },
    "transition-race": { startMs: 2000, runMs: Infinity },
    "api-progress": { startMs: 2000, runMs: 1000 },
    "api-progress-unknown": { startMs: 2000, runMs: 1000 },
    "required-label-removed": { startMs: 2000, runMs: 1000 },
    "linear-dirty-recovery": { startMs: 100, runMs: 100 },
    "dirty-unpublished-worktree": { startMs: 100, runMs: 100 },
    "assigned-branch-publish": { startMs: 100, runMs: 100 },
  };

function resolveCoreModuleUrl(): string {
  const workerPath = process.argv[1];
  if (!workerPath) {
    throw new Error("stub_worker_path_unavailable");
  }
  const workerDir = dirname(resolve(workerPath));
  for (const root of [
    workerDir,
    resolve(workerDir, ".."),
    resolve(workerDir, "../.."),
  ]) {
    const corePath = join(root, "packages/core/dist/index.js");
    if (existsSync(corePath)) {
      return pathToFileURL(corePath).href;
    }
  }
  throw new Error(`stub_core_module_not_found:${workerPath}`);
}

function resolveWorkerModuleUrl(): string {
  const workerPath = process.argv[1];
  if (!workerPath) {
    throw new Error("stub_worker_path_unavailable");
  }
  const workerDir = dirname(resolve(workerPath));
  for (const root of [
    workerDir,
    resolve(workerDir, ".."),
    resolve(workerDir, "../.."),
  ]) {
    const turnLeasePath = join(root, "packages/worker/dist/turn-lease.js");
    if (existsSync(turnLeasePath)) {
      return pathToFileURL(turnLeasePath).href;
    }
  }
  throw new Error(`stub_worker_turn_lease_not_found:${workerPath}`);
}

const ORCHESTRATOR_URL = process.env.SYMPHONY_ORCHESTRATOR_URL ?? "";
const ORCHESTRATOR_TOKEN = process.env.SYMPHONY_ORCHESTRATOR_TOKEN ?? "";

// ── State ────────────────────────────────────────────────────────

type WorkerStatus = "idle" | "starting" | "running" | "failed" | "completed";

let status: WorkerStatus = "idle";
let lastEventAt: string | null = null;
const tokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
const sessionInfo = {
  threadId: "stub-thread",
  turnId: "stub-turn",
  turnCount: 1,
  sessionId: "stub-thread-stub-turn",
};

function emitOrchestratorEvent(event: string): void {
  if (!ISSUE_ID || !lastEventAt) {
    return;
  }

  console.error(
    JSON.stringify({
      type: "codex_update",
      issueId: ISSUE_ID,
      event,
      lastEventAt,
      tokenUsage,
      sessionInfo,
      executionPhase: status === "running" ? "implementation" : null,
      runPhase:
        status === "running"
          ? "streaming_turn"
          : status === "failed"
            ? "failed"
            : status === "completed"
              ? "succeeded"
              : null,
      lastError:
        status === "failed"
          ? SCENARIO === "usage-limit"
            ? JSON.stringify({
                codexErrorInfo: "usageLimitExceeded",
                // Leave at least 15 seconds before the printed minute ends.
                message: `You've hit your usage limit. Please try again at ${new Date(Date.now() + 15000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`,
              })
            : "Stub worker simulated failure"
          : null,
      unpublishedWorktree:
        SCENARIO === "dirty-unpublished-worktree" && status === "completed"
          ? {
              branch: "feat/assigned",
              head: "stubbed",
              tracked: [" M tracked.txt"],
              untracked: ["untracked/notes.txt"],
              trackedOmitted: 0,
              untrackedOmitted: 0,
            }
          : null,
    })
  );
}

// ── Lifecycle ────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  if (!Number.isFinite(ms)) {
    // An unresolved promise alone lets Node exit before the stop signal.
    return new Promise(() => {
      setInterval(() => {}, 60_000);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function saveTokenArtifact() {
  tokenUsage.inputTokens = 150;
  tokenUsage.outputTokens = 42;
  tokenUsage.totalTokens = 192;

  try {
    await mkdir(WORKSPACE_RUNTIME_DIR, { recursive: true });
    await writeFile(
      join(WORKSPACE_RUNTIME_DIR, "token-usage.json"),
      JSON.stringify(tokenUsage, null, 2)
    );
  } catch {
    // best-effort
  }
}

async function requestTransitionForRace(): Promise<void> {
  if (!ORCHESTRATOR_URL || !ORCHESTRATOR_TOKEN || !RUN_ID) {
    throw new Error("stub_worker_orchestrator_context_missing");
  }

  const expectedState = ISSUE_STATE ?? "Ready";
  const targetState = "In review";
  const response = await fetch(`${ORCHESTRATOR_URL}/api/v1/tracker-state`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-symphony-run-id": RUN_ID,
      "x-symphony-orchestrator-token": ORCHESTRATOR_TOKEN,
    },
    body: JSON.stringify({
      type: "transition-request",
      expected_state: expectedState,
      target_state: targetState,
      reason: "E2E transition comment race",
    }),
  });
  const payload = (await response.json()) as {
    ok?: boolean;
    outcome?: string;
    state?: string | null;
    error?: string | null;
  };
  console.error(
    `[stub-worker] transition response status=${response.status} payload=${JSON.stringify(payload)}`
  );
  if (!response.ok || payload.ok !== true || payload.outcome !== "confirmed") {
    throw new Error(
      `stub_transition_failed:${payload.error ?? payload.outcome ?? response.status}`
    );
  }
}

async function requestAndConfirmApiProgress(
  targetState = "Done"
): Promise<void> {
  if (!ORCHESTRATOR_URL || !ORCHESTRATOR_TOKEN || !RUN_ID) {
    throw new Error("stub_worker_orchestrator_context_missing");
  }

  const expectedState = ISSUE_STATE ?? "Ready";
  const transitionResponse = await fetch(
    `${ORCHESTRATOR_URL}/api/v1/tracker-state`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-symphony-run-id": RUN_ID,
        "x-symphony-orchestrator-token": ORCHESTRATOR_TOKEN,
      },
      body: JSON.stringify({
        type: "transition-request",
        expected_state: expectedState,
        target_state: targetState,
        reason: "E2E API-side lifecycle progress",
      }),
    }
  );
  const transition = (await transitionResponse.json()) as {
    ok?: boolean;
    outcome?: string;
    state?: string | null;
  };
  if (
    !transitionResponse.ok ||
    transition.ok !== true ||
    transition.outcome !== "confirmed" ||
    transition.state !== targetState
  ) {
    throw new Error(
      `stub_api_progress_transition_failed:${JSON.stringify(transition)}`
    );
  }

  const readResponse = await fetch(`${ORCHESTRATOR_URL}/api/v1/tracker-state`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-symphony-run-id": RUN_ID,
      "x-symphony-orchestrator-token": ORCHESTRATOR_TOKEN,
    },
    body: JSON.stringify({ type: "state-read" }),
  });
  const readback = (await readResponse.json()) as {
    ok?: boolean;
    outcome?: string;
    state?: string | null;
  };
  console.error(
    `[stub-worker] api-progress readback status=${readResponse.status} payload=${JSON.stringify(readback)}`
  );
  if (
    !readResponse.ok ||
    readback.ok !== true ||
    readback.outcome !== "confirmed" ||
    readback.state !== targetState
  ) {
    throw new Error(
      `stub_api_progress_readback_failed:${JSON.stringify(readback)}`
    );
  }
}

async function removeCanonicalTrackerItem(): Promise<void> {
  const issuesPath = process.env.GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH;
  if (!issuesPath) {
    throw new Error("stub_file_tracker_issues_path_missing");
  }
  await writeFile(issuesPath, "[]\n", "utf8");
  console.error("[stub-worker] api-progress canonical item removed");
}

async function preventSecondTurnAfterLabelRemoval(): Promise<void> {
  const { refreshTrackerState } = (await import(resolveWorkerModuleUrl())) as {
    refreshTrackerState: (
      env: NodeJS.ProcessEnv,
      activeStates: readonly string[]
    ) => Promise<"active" | "non-actionable" | "unknown">;
  };
  console.error("[stub-worker] turn=1 completed");
  const issuesPath = process.env.GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH;
  const labelRemovalSignal = issuesPath
    ? join(dirname(issuesPath), "required-label-removed.signal")
    : null;
  if (!labelRemovalSignal) {
    throw new Error("stub_file_tracker_issues_path_missing");
  }
  // Wait for the runner to update the fixture instead of racing its status
  // poll with a fixed delay. The bounded wait still fails loudly in CI.
  for (
    let attempt = 0;
    attempt < 30 && !existsSync(labelRemovalSignal);
    attempt += 1
  ) {
    await sleep(500);
  }
  if (!existsSync(labelRemovalSignal)) {
    throw new Error("stub_required_label_removal_not_observed");
  }
  const state = await refreshTrackerState(process.env, ["Ready"]);
  if (state !== "non-actionable") {
    throw new Error(`stub_turn_two_should_be_prevented:${state}`);
  }
  console.error("[stub-worker] turn=2 prevented by routability refresh");
}

async function exerciseLinearDirtyRecovery(): Promise<void> {
  if (ISSUE_IDENTIFIER !== "DEV-54") {
    throw new Error(
      `stub_linear_issue_identifier_unexpected:${ISSUE_IDENTIFIER}`
    );
  }

  const repositoryDirectory = process.env.WORKING_DIRECTORY ?? process.cwd();
  const workpadPath = join(
    repositoryDirectory,
    ".gh-symphony",
    "workpads",
    "DEV-54.md"
  );
  const partialPath = join(repositoryDirectory, "linear-partial.txt");
  const recoveryKind = process.env.SYMPHONY_RECOVERY_KIND ?? "";

  if (recoveryKind === "") {
    execFileSync("git", ["switch", "-c", "dev-54-fix"], {
      cwd: repositoryDirectory,
      stdio: "pipe",
    });
    await mkdir(dirname(workpadPath), { recursive: true });
    await writeFile(workpadPath, "# DEV-54 recovery workpad\n", "utf8");
    await writeFile(partialPath, "partial Linear issue work\n", "utf8");
    console.error("[stub-worker] linear dirty workspace prepared");
    await requestAndConfirmApiProgress("In review");
    await sleep(Infinity);
    return;
  }

  if (recoveryKind !== "incomplete-turn-dirty-workspace") {
    throw new Error(`stub_linear_recovery_kind_unexpected:${recoveryKind}`);
  }
  const branch = execFileSync("git", ["branch", "--show-current"], {
    cwd: repositoryDirectory,
    encoding: "utf8",
  }).trim();
  if (branch !== "dev-54-fix") {
    throw new Error(`stub_linear_recovery_branch_unexpected:${branch}`);
  }
  if (
    (await readFile(workpadPath, "utf8")) !== "# DEV-54 recovery workpad\n" ||
    (await readFile(partialPath, "utf8")) !== "partial Linear issue work\n"
  ) {
    throw new Error("stub_linear_recovery_dirty_files_changed");
  }
  if (!RENDERED_PROMPT.includes("Incomplete Turn Dirty Workspace")) {
    throw new Error("stub_linear_recovery_prompt_missing");
  }
  console.error("[stub-worker] linear dirty recovery verified");
  await requestAndConfirmApiProgress();
}

async function prepareDirtyUnpublishedWorktree(): Promise<void> {
  const repositoryDirectory = process.env.WORKING_DIRECTORY ?? process.cwd();
  const trackedPath = join(repositoryDirectory, "tracked.txt");
  const untrackedPath = join(repositoryDirectory, "untracked", "notes.txt");
  execFileSync("git", ["config", "user.name", "Symphony E2E"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  execFileSync("git", ["config", "user.email", "e2e@example.test"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  await writeFile(trackedPath, "committed branch content\n", "utf8");
  execFileSync("git", ["add", "tracked.txt"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  execFileSync("git", ["commit", "-m", "stub committed branch work"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  await writeFile(trackedPath, "unpublished tracked edit\n", "utf8");
  await mkdir(dirname(untrackedPath), { recursive: true });
  await writeFile(untrackedPath, "unpublished untracked edit\n", "utf8");
  console.error("[stub-worker] dirty unpublished worktree prepared");
  await requestAndConfirmApiProgress();
}

async function publishAssignedBranchDuringRun(): Promise<void> {
  if (!ORCHESTRATOR_URL || !ORCHESTRATOR_TOKEN || !RUN_ID) {
    throw new Error("stub_worker_orchestrator_context_missing");
  }
  const repositoryDirectory = process.env.WORKING_DIRECTORY ?? process.cwd();
  const assignedBranch = process.env.SYMPHONY_ASSIGNED_BRANCH;
  if (!assignedBranch) {
    throw new Error("stub_assigned_branch_missing");
  }
  execFileSync("git", ["config", "user.name", "Symphony E2E"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  execFileSync("git", ["config", "user.email", "e2e@example.test"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  await writeFile(
    join(repositoryDirectory, "assigned-branch-publish.txt"),
    `published by ${RUN_ID}\n`,
    "utf8"
  );
  execFileSync("git", ["add", "assigned-branch-publish.txt"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  execFileSync("git", ["commit", "-m", "test: publish assigned branch"], {
    cwd: repositoryDirectory,
    stdio: "pipe",
  });
  const expectedHead = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repositoryDirectory,
    encoding: "utf8",
  }).trim();

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const response = await fetch(
      `${ORCHESTRATOR_URL}/api/v1/assigned-branch/publish`,
      {
        method: "POST",
        headers: {
          "x-symphony-run-id": RUN_ID,
          "x-symphony-orchestrator-token": ORCHESTRATOR_TOKEN,
        },
      }
    );
    const payload = (await response.json()) as {
      ok?: boolean;
      outcome?: string;
      branch?: string | null;
      head?: string | null;
      error?: string | null;
    };
    if (
      !response.ok ||
      payload.ok !== true ||
      payload.outcome !== "published" ||
      payload.branch !== assignedBranch ||
      payload.head !== expectedHead
    ) {
      throw new Error(
        `stub_assigned_branch_publish_failed:${attempt}:${JSON.stringify(payload)}`
      );
    }
  }

  const remoteHead = execFileSync(
    "git",
    ["ls-remote", "origin", `refs/heads/${assignedBranch}`],
    { cwd: repositoryDirectory, encoding: "utf8" }
  )
    .trim()
    .split(/\s+/)[0];
  if (remoteHead !== expectedHead) {
    throw new Error(
      `stub_assigned_branch_remote_mismatch:${remoteHead ?? "missing"}:${expectedHead}`
    );
  }
  console.error(
    `[stub-worker] assigned branch published during run branch=${assignedBranch} head=${expectedHead} attempts=2`
  );
  await requestAndConfirmApiProgress();
}

async function run() {
  const durations = SCENARIO_DURATIONS[SCENARIO];

  console.error(`[stub-worker] scenario=${SCENARIO} runId=${RUN_ID}`);
  // Record the starting event before loading the runtime dependency so a
  // resolution failure remains observable in both local and Docker E2E runs.
  status = "starting";
  lastEventAt = new Date().toISOString();
  console.error(`[stub-worker] status=starting`);
  emitOrchestratorEvent("starting");

  if (
    SCENARIO === "prompt-phase" &&
    !RENDERED_PROMPT.includes("phase=planning")
  ) {
    throw new Error(
      `stub_prompt_phase_missing:${JSON.stringify(RENDERED_PROMPT.slice(0, 200))}`
    );
  }
  if (
    SCENARIO === "prompt-phase" &&
    !RENDERED_PROMPT.includes("runtime=default/codex-app-server/.")
  ) {
    throw new Error("stub_prompt_runtime_missing");
  }
  const retryAttempt =
    SCENARIO === "retry-attempt"
      ? /retry_attempt=(\d*)(?=[.\s]|$)/.exec(RENDERED_PROMPT)?.[1]
      : undefined;
  if (SCENARIO === "retry-attempt" && retryAttempt === undefined) {
    throw new Error(
      `stub_retry_attempt_marker_missing:${JSON.stringify(RENDERED_PROMPT.slice(0, 200))}`
    );
  }
  if (
    SCENARIO === "retry-attempt" &&
    retryAttempt !== "" &&
    retryAttempt !== "1"
  ) {
    throw new Error(
      `stub_retry_attempt_unexpected:${JSON.stringify(RENDERED_PROMPT.slice(0, 200))}`
    );
  }

  if (process.env.STUB_EXPECT_OTLP_ISOLATION === "1") {
    for (const name of [
      "E2E_PROJECT_EXPORT_AUTH",
      "E2E_PROCESS_EXPORT_AUTH",
      "OTEL_EXPORTER_OTLP_HEADERS",
    ]) {
      if (process.env[name] !== undefined)
        throw new Error(`exporter_credential_leaked:${name}`);
    }
    console.error("[stub-worker] otlp_credentials=isolated");
    if (process.env.CODEX_HOME === "/tmp/daemon-codex")
      console.error("[stub-worker] codex_home=daemon");
    if (process.env.CODEX_HOME === "/tmp/project-codex")
      console.error("[stub-worker] codex_home=project");
  }

  // Local and Docker builds emit the worker into different directories; find
  // the built core package relative to the emitted worker rather than /app.
  const { composeMcpServers } = (await import(resolveCoreModuleUrl())) as {
    composeMcpServers: (options: {
      repositoryDir: string;
      projectDir?: string;
    }) => Record<string, unknown>;
  };
  const mcpServers = composeMcpServers({
    repositoryDir: process.env.WORKING_DIRECTORY ?? process.cwd(),
    projectDir: process.env.SYMPHONY_PROJECT_DIR,
  });
  console.error(
    `[stub-worker] mcp_servers=${Object.keys(mcpServers).sort().join(",")}`
  );

  await sleep(durations.startMs);

  const checkLease =
    process.env.STUB_EXPECT_FIRST_LEASE === "1" &&
    ISSUE_IDENTIFIER === "test-owner/test-repo#101";
  if (checkLease) {
    for (let i = 0; i < 100 && !existsSync("/tmp/slow-hook-started"); i++) {
      await sleep(100);
    }
    const { acquireTurnLease } = await import(resolveWorkerModuleUrl());
    const lease = await acquireTurnLease(process.env, 1);
    if (lease.status !== "acquired") throw new Error(lease.reason);
    const started = performance.now();
    await requestAndConfirmApiProgress("In progress");
    const elapsed = performance.now() - started;
    console.error(
      `[stub-worker] tracker transition and read took ${elapsed}ms`
    );
    if (elapsed >= 5000) throw new Error("tracker_state_deadline_exceeded");
  }

  // Running phase
  status = "running";
  lastEventAt = new Date().toISOString();
  console.error(`[stub-worker] status=running`);
  emitOrchestratorEvent("running");
  if (checkLease)
    await writeFile("/tmp/first-turn-running", RUN_ID, { flag: "wx" });
  if (SCENARIO === "transition-race") {
    await requestTransitionForRace();
  }
  if (
    SCENARIO === "api-progress" ||
    SCENARIO === "api-progress-unknown" ||
    SCENARIO === "prompt-phase" ||
    (SCENARIO === "retry-attempt" && retryAttempt === "1")
  ) {
    await requestAndConfirmApiProgress();
  }
  if (SCENARIO === "api-progress-unknown") {
    await removeCanonicalTrackerItem();
  }
  if (SCENARIO === "required-label-removed") {
    await preventSecondTurnAfterLabelRemoval();
  }
  if (SCENARIO === "linear-dirty-recovery") {
    await exerciseLinearDirtyRecovery();
  }
  if (SCENARIO === "dirty-unpublished-worktree") {
    await prepareDirtyUnpublishedWorktree();
  }
  if (SCENARIO === "assigned-branch-publish") {
    await publishAssignedBranchDuringRun();
  }
  if (SCENARIO === "recovery-fail") {
    await writeFile(
      join(process.env.WORKING_DIRECTORY ?? process.cwd(), "recovery-loop.txt"),
      `dirty recovery run ${RUN_ID}\n`,
      "utf8"
    );
  }
  await sleep(durations.runMs);

  let limited = false;
  if (SCENARIO === "usage-limit") {
    const work = join(
      process.env.WORKING_DIRECTORY ?? process.cwd(),
      "pending.txt"
    );
    if (!existsSync(work)) {
      await writeFile(work, RUN_ID);
      limited = true;
    } else if (
      process.env.SYMPHONY_RECOVERY_KIND === "incomplete-turn-dirty-workspace"
    ) {
      await writeFile("/tmp/usage-resumed", await readFile(work));
    }
  }
  // Terminal phase
  if (limited || SCENARIO === "fail" || SCENARIO === "recovery-fail") {
    status = "failed";
    lastEventAt = new Date().toISOString();
    console.error(`[stub-worker] status=failed`);
    emitOrchestratorEvent("failed");
    await saveTokenArtifact();
    process.exit(1);
  } else {
    status = "completed";
    lastEventAt = new Date().toISOString();
    console.error(`[stub-worker] status=completed`);
    emitOrchestratorEvent("completed");
    await saveTokenArtifact();
    process.exit(0);
  }
}

// ── Graceful Shutdown ────────────────────────────────────────────

let shuttingDown = false;

function handleSignal(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`[stub-worker] received ${signal}, shutting down gracefully`);

  saveTokenArtifact().finally(() => {
    process.exit(0);
  });
}

process.on("SIGTERM", () => handleSignal("SIGTERM"));
process.on("SIGINT", () => handleSignal("SIGINT"));

// ── Start ────────────────────────────────────────────────────────

run();
