import {
  fingerprint,
  previousLifecycle,
  recordExit,
  type StartRecord,
} from "../project-lifecycle.js";
import type { ExitRecord } from "@gh-symphony/management-protocol";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import * as p from "@clack/prompts";
import type { GlobalOptions } from "../index.js";
import {
  daemonPidPath,
  orchestratorLogPath,
  writeJsonFile,
} from "../config.js";
import {
  OrchestratorService,
  createStore,
  getSupportedTrackerKinds,
  getProcessIdentity,
  getProcessStartIdentity,
  releaseProjectLock,
  resolveOrchestratorLogLevel,
  resolveWorkflowConfigTrackerAdapter,
  type OrchestratorLogLevel,
  type ProjectLockHandle,
} from "@gh-symphony/orchestrator";
import type {
  OrchestratorProjectConfig,
  ProjectStatusSnapshot,
  TrackerStateRequest,
  TrackerStateResult,
  UnpublishedWorktree,
} from "@gh-symphony/core";
import {
  WorkflowValidationError,
  isOtlpEnabled,
  formatDeferredWorkflowHookPaths,
  formatWorkflowHookPathProblems,
  parseWorkflowMarkdown,
  validateWorkflowHookPaths,
  type ParsedWorkflow,
} from "@gh-symphony/core";
import {
  DashboardFsReader,
  isAuthorizedApiRequest,
  resolveDashboardResponse,
} from "@gh-symphony/dashboard";
import {
  assertDashboardAvailable,
  startControlPlaneServer,
} from "@gh-symphony/control-plane";
import {
  recordWorkflowFailure,
  resolveLifecycleDirectory,
} from "../local-project-runtime.js";
import { START_CAUSES } from "../standalone-project.js";
import { resolveRuntimeRoot } from "../orchestrator-runtime.js";
import {
  handleMissingManagedProjectConfig,
  resolveManagedProjectConfig,
} from "../project-selection.js";
import { rejectRemovedProjectId } from "../removed-project-id.js";
import { bold, dim, green, red, yellow, cyan, setNoColor } from "../ansi.js";
import {
  formatGhAuthRemediation,
  GitHubAuthError,
  type GitHubAuthSource,
  resolveGitHubAuth,
  runGhAuthLogin,
  runGhAuthRefresh,
} from "../github/gh-auth.js";
import { resolveManagedProjectEnvironment } from "../managed-project-environment.js";
import { GitHubApiError, GitHubScopeError } from "../github/client.js";
import { formatRepositoryDisplay } from "../format/repository.js";
import {
  acquireProjectStartLocks,
  releaseProjectStartLocks,
  type ProjectStartLocks,
} from "../project-start-lock.js";
import {
  installExpectedStopProcessIdentity,
  startExpectedStopServer,
} from "../expected-stop.js";
import type { Server as LocalStopServer } from "node:net";

declare const __CLI_VERSION__: string;

const WORKFLOW_HOOK_APPROVAL_ENV = "SYMPHONY_ALLOW_WORKFLOW_HOOKS";

function timestamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return dim(`${hh}:${mm}:${ss}`);
}

function logLine(icon: string, msg: string): void {
  process.stdout.write(`${timestamp()} ${icon} ${msg}\n`);
}

const PROJECT_START_COMMAND = "gh-symphony project start";
const DAEMON_READY_PATH_ENV = "GH_SYMPHONY_DAEMON_READY_PATH";

type RepoStartAuthPreflightResult =
  | { ok: true; githubAuthSource?: GitHubAuthSource }
  | { ok: false };

function isInteractiveTerminal(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

function displayGhAuthError(
  error: GitHubAuthError,
  retryCommand = PROJECT_START_COMMAND
): void {
  const remediation = formatGhAuthRemediation(error, {
    retryCommand,
  });
  process.stderr.write(`${remediation.title}: ${remediation.message}\n`);
  process.stderr.write(`${remediation.hint}\n`);
}

function formatAuthSource(source: "env" | "gh"): string {
  return source === "env" ? "GITHUB_GRAPHQL_TOKEN" : "gh CLI";
}

function displayGitHubAuthSuccess(auth: {
  source: "env" | "gh";
  login: string;
  configuredSources?: GitHubAuthSource[];
}): void {
  if ((auth.configuredSources?.length ?? 0) > 1) {
    process.stderr.write(
      `Warning: Both GITHUB_GRAPHQL_TOKEN and gh CLI authentication are configured. This operation is using ${formatAuthSource(auth.source)}.\n`
    );
  }
  process.stdout.write(
    `Authenticated via ${formatAuthSource(auth.source)} as ${auth.login}\n`
  );
}

async function resolveRepoStartGitHubAuth(input: {
  allowInteractiveRemediation: boolean;
  retryCommand: string;
}): Promise<RepoStartAuthPreflightResult> {
  try {
    const auth = await resolveGitHubAuth();
    process.env.GITHUB_GRAPHQL_TOKEN = auth.token;
    displayGitHubAuthSuccess(auth);
    return { ok: true, githubAuthSource: auth.source };
  } catch (error) {
    if (!(error instanceof GitHubAuthError)) {
      throw error;
    }

    displayGhAuthError(error, input.retryCommand);

    const remediation = formatGhAuthRemediation(error, {
      retryCommand: input.retryCommand,
    });
    const canRemediate =
      input.allowInteractiveRemediation &&
      isInteractiveTerminal() &&
      remediation.command !== undefined &&
      error.details.source !== "env";
    if (!canRemediate) {
      process.exitCode = 1;
      return { ok: false };
    }

    const shouldRun = await p.confirm({
      message: `Run '${remediation.command}' now?`,
      initialValue: true,
    });
    if (p.isCancel(shouldRun) || shouldRun !== true) {
      process.exitCode = 1;
      return { ok: false };
    }

    const result =
      error.code === "missing_scopes"
        ? runGhAuthRefresh({ interactive: true })
        : runGhAuthLogin({ interactive: true });
    process.stderr.write(`${result.summary}\n`);
    if (result.status !== "applied") {
      process.exitCode = 1;
      return { ok: false };
    }

    try {
      const auth = await resolveGitHubAuth();
      process.env.GITHUB_GRAPHQL_TOKEN = auth.token;
      displayGitHubAuthSuccess(auth);
      return { ok: true, githubAuthSource: auth.source };
    } catch (retryError) {
      if (retryError instanceof GitHubAuthError) {
        displayGhAuthError(retryError, input.retryCommand);
        process.exitCode = 1;
        return { ok: false };
      }
      throw retryError;
    }
  }
}

async function preflightRepoStartAuth(
  projectConfig: OrchestratorProjectConfig,
  input: { daemon: boolean; retryCommand: string }
): Promise<RepoStartAuthPreflightResult> {
  if (projectConfig.tracker.adapter === "github-project") {
    return resolveRepoStartGitHubAuth({
      allowInteractiveRemediation: !input.daemon,
      retryCommand: input.retryCommand,
    });
  }

  if (projectConfig.tracker.adapter === "linear") {
    const configuredToken = await resolveConfiguredLinearToken(projectConfig);
    if (configuredToken?.trim() || process.env.LINEAR_API_KEY?.trim()) {
      return { ok: true };
    }
    process.stderr.write(
      `Linear authentication is required. Set LINEAR_API_KEY in the environment before running '${input.retryCommand}'.\n`
    );
    process.exitCode = 1;
    return { ok: false };
  }

  return { ok: true };
}

async function resolveConfiguredLinearToken(
  projectConfig: OrchestratorProjectConfig
): Promise<string | null> {
  const workflowPath = projectConfig.workflowSource?.path;
  if (!workflowPath) return null;
  try {
    const workflow = parseWorkflowMarkdown(
      await readFile(workflowPath, "utf8"),
      process.env,
      {
        supportedTrackerKinds: getSupportedTrackerKinds(),
        resolveTrackerAdapter: resolveWorkflowConfigTrackerAdapter,
      }
    );
    return workflow.tracker.apiKey;
  } catch {
    return null;
  }
}

async function preflightWorkflowStart(
  projectConfig: OrchestratorProjectConfig,
  runtimeRoot: string,
  environment: NodeJS.ProcessEnv
): Promise<
  | { ok: true; workflow: ParsedWorkflow | null; otlpEnabled: boolean }
  | { ok: false }
> {
  const configuredPath = projectConfig.workflowSource?.path;
  const workflowPath = configuredPath;
  if (!workflowPath) return { ok: true, workflow: null, otlpEnabled: false };

  try {
    const workflow = parseWorkflowMarkdown(
      await readFile(workflowPath, "utf8"),
      environment,
      {
        supportedTrackerKinds: getSupportedTrackerKinds(),
        resolveTrackerAdapter: resolveWorkflowConfigTrackerAdapter,
        workflowPath,
      }
    );
    const approval = environment[WORKFLOW_HOOK_APPROVAL_ENV];
    const hooksTrusted = approval === "1" || approval?.toLowerCase() === "true";
    const hookValidation = hooksTrusted
      ? await validateWorkflowHookPaths(workflow.hooks, {
          workflowDirectory: dirname(workflowPath),
        })
      : { checked: [], deferred: 0, problems: [] };
    if (hookValidation.problems.length > 0) {
      throw new Error(
        `Project configuration fault: invalid WORKFLOW.md hook path${hookValidation.problems.length === 1 ? "" : "s"}: ${formatWorkflowHookPathProblems(hookValidation.problems)}.`
      );
    }
    if (hookValidation.deferred > 0) {
      process.stderr.write(
        `Workflow preflight warning: ${formatDeferredWorkflowHookPaths(hookValidation.deferred)}\n`
      );
    }
    return {
      ok: true,
      workflow,
      otlpEnabled: isOtlpEnabled(workflow.observability?.otlp, environment),
    };
  } catch (error) {
    await recordWorkflowFailure(
      runtimeRoot,
      projectConfig.projectId,
      projectConfig.projectDir,
      error
    );
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      process.stderr.write(
        `Configured workflow not found at ${workflowPath}. Restore the file or run 'gh-symphony setup' from the project repository.\n`
      );
      process.exitCode = 1;
      return { ok: false };
    }
    process.stderr.write(
      `Workflow preflight failed for ${workflowPath}: ${error instanceof Error ? error.message : "Invalid workflow definition."}\n`
    );
    process.exitCode = 1;
    return { ok: false };
  }
}

type GitHubAuthRuntimeError =
  | GitHubAuthError
  | GitHubScopeError
  | GitHubApiError;

function isGitHubAuthRuntimeError(
  error: unknown
): error is GitHubAuthRuntimeError {
  if (error instanceof GitHubScopeError) {
    return true;
  }
  if (error instanceof GitHubAuthError) {
    return error.code === "missing_scopes" || error.code === "invalid_token";
  }
  if (error instanceof GitHubApiError) {
    return error.status === 401;
  }
  return false;
}

function ghRuntimeErrorToAuthError(
  error: GitHubAuthRuntimeError,
  source?: GitHubAuthSource
): GitHubAuthError {
  if (error instanceof GitHubAuthError) {
    return error;
  }
  if (error instanceof GitHubScopeError) {
    return new GitHubAuthError(
      "missing_scopes",
      `GitHub token is missing required scopes: ${error.requiredScopes.join(", ")}`,
      {
        missingScopes: [...error.requiredScopes],
        currentScopes: [...error.currentScopes],
        source,
      }
    );
  }
  return new GitHubAuthError(
    "invalid_token",
    error.message || "GitHub token validation failed.",
    { source }
  );
}

function displayRuntimeAuthShutdown(
  error: GitHubAuthRuntimeError,
  source?: GitHubAuthSource
): void {
  const authError = ghRuntimeErrorToAuthError(error, source);
  displayGhAuthError(authError);
  process.stderr.write(
    "Stopping project start because GitHub authentication can no longer be validated.\n"
  );
}

function shouldElevateGitHubAuthRuntimeError(
  projectConfig: OrchestratorProjectConfig,
  error: unknown
): error is Error {
  return (
    projectConfig.tracker.adapter === "github-project" &&
    isGitHubAuthRuntimeError(error)
  );
}

type ForegroundShutdownOptions = {
  configDir: string;
  projectId: string;
  httpServer?: Server;
  workerHttpServer?: Server;
  projectLocks?: ProjectStartLocks | null;
  projectLock?: ProjectLockHandle | null;
  service?: { shutdown(): Promise<void> };
  exit?: (code?: number) => never;
  releaseLock?: typeof releaseProjectLock;
};

const DEFAULT_HTTP_PORT = 4680;
const DEFAULT_HTTP_HOST = "127.0.0.1";
const BIND_ALL_HTTP_HOST = "0.0.0.0";
const HTTP_API_TOKEN_ENV = "GH_SYMPHONY_HTTP_TOKEN";
const DAEMON_LOCK_WAIT_MS = 10_000;

// ── Arg parsing ───────────────────────────────────────────────────────────────

type StartCause = (typeof START_CAUSES)[number];

interface StartArgs {
  startCause: StartCause;
  daemon: boolean;
  once: boolean;
  assignedOnly?: boolean;
  bindAll: boolean;
  httpPort?: number;
  httpPortExplicit: boolean;
  httpOption?: "--http" | "--port";
  webPort?: number;
  logLevel?: string;
  error?: string;
}

function parseStartArgs(args: string[]): StartArgs {
  const parsed: StartArgs = {
    startCause: "operator",
    daemon: false,
    bindAll: false,
    once: false,
    httpPortExplicit: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--daemon" || arg === "-d") {
      parsed.daemon = true;
      continue;
    }
    if (arg === "--start-cause") {
      const cause = START_CAUSES.find((value) => value === args[i + 1]);
      if (!cause) {
        parsed.error =
          "Expected --start-cause to be one of " + START_CAUSES.join(", ");
        return parsed;
      }
      parsed.startCause = cause;
      i += 1;
      continue;
    }
    if (arg === "--once") {
      parsed.once = true;
      continue;
    }
    if (arg === "--assigned-only") {
      parsed.assignedOnly = true;
      continue;
    }
    if (arg === "--bind-all") {
      parsed.bindAll = true;
      continue;
    }
    if (arg === "--http" || arg === "--port") {
      parsed.httpOption = arg;
      const value = args[i + 1];
      if (!value || value.startsWith("-")) {
        parsed.httpPort = DEFAULT_HTTP_PORT;
        continue;
      }
      parsed.httpPort = parsePort(value, arg);
      parsed.httpPortExplicit = true;
      i += 1;
      continue;
    }
    if (arg === "--web") {
      const value = args[i + 1];
      if (!value || value.startsWith("-")) {
        parsed.webPort = DEFAULT_HTTP_PORT;
        continue;
      }
      parsed.webPort = parsePort(value, arg);
      i += 1;
      continue;
    }
    if (arg === "--log-level") {
      const value = args[i + 1];
      if (!value || value.startsWith("-")) {
        parsed.error = `Option '${arg}' argument missing`;
        return parsed;
      }
      parsed.logLevel = value;
      i += 1;
      continue;
    }
    if (arg?.startsWith("-")) {
      parsed.error = `Unknown option '${arg}'`;
      return parsed;
    }
  }

  if (parsed.httpPort !== undefined && parsed.webPort !== undefined) {
    parsed.error = `Options '${parsed.httpOption ?? "--http"}' and '--web' cannot be used together`;
  }

  return parsed;
}

// ── Tick logging ──────────────────────────────────────────────────────────────

function logTickResult(
  snapshot: ProjectStatusSnapshot,
  prevSnapshot: ProjectStatusSnapshot | null,
  isFirst: boolean
): void {
  if (isFirst) {
    const healthColor =
      snapshot.health === "degraded"
        ? red
        : snapshot.health === "running"
          ? green
          : cyan;
    logLine(
      green("\u25CF"),
      `Repository ${bold(formatRepositoryDisplay(snapshot))} connected ${dim(
        "("
      )}${healthColor(snapshot.health)}${dim(")")}`
    );
    if (snapshot.summary.activeRuns > 0) {
      logLine(cyan("\u25B8"), `${snapshot.summary.activeRuns} active run(s)`);
    }
    const skipped = snapshot.summary.skipped ?? 0;
    if (skipped > 0) {
      logLine(
        yellow("⚠"),
        `${bold(String(skipped))} item(s) skipped by the tracker`
      );
    }
    return;
  }

  if (prevSnapshot && prevSnapshot.health !== snapshot.health) {
    const icon =
      snapshot.health === "degraded" ? red("\u25CF") : green("\u25CF");
    logLine(
      icon,
      `Health changed: ${prevSnapshot.health} \u2192 ${bold(snapshot.health)}`
    );
  }

  if (snapshot.lastError && snapshot.lastError !== prevSnapshot?.lastError) {
    logLine(red("\u2717"), red(snapshot.lastError));
  }

  if (!snapshot.lastError && prevSnapshot?.lastError) {
    logLine(green("\u2713"), green("Error cleared"));
  }

  const prevDispatched = prevSnapshot?.summary.dispatched ?? 0;
  if (snapshot.summary.dispatched > prevDispatched) {
    const delta = snapshot.summary.dispatched - prevDispatched;
    logLine(yellow("\u25B8"), `Dispatched ${bold(String(delta))} new run(s)`);
  }

  const prevRunIds = new Set(
    prevSnapshot?.activeRuns.map((run) => run.runId) ?? []
  );
  for (const run of snapshot.activeRuns) {
    if (!prevRunIds.has(run.runId)) {
      logLine(
        cyan("\u25B8"),
        `Run started: ${bold(run.issueIdentifier)} ${dim("state=")}${run.issueState} ${dim("status=")}${run.status}`
      );
    }
  }

  const currentRunIds = new Set(snapshot.activeRuns.map((run) => run.runId));
  for (const prevRun of prevSnapshot?.activeRuns ?? []) {
    if (!currentRunIds.has(prevRun.runId)) {
      logLine(
        green("\u2713"),
        `Run finished: ${bold(prevRun.issueIdentifier)} ${dim("(")}${prevRun.status}${dim(")")}`
      );
    }
  }

  const prevSuppressed = prevSnapshot?.summary.suppressed ?? 0;
  if (snapshot.summary.suppressed > prevSuppressed) {
    const delta = snapshot.summary.suppressed - prevSuppressed;
    logLine(
      dim("\u25CB"),
      dim(`${delta} issue(s) suppressed (already running or at limit)`)
    );
  }

  const prevRecovered = prevSnapshot?.summary.recovered ?? 0;
  if (snapshot.summary.recovered > prevRecovered) {
    const delta = snapshot.summary.recovered - prevRecovered;
    logLine(
      yellow("\u21BA"),
      `Recovered ${bold(String(delta))} stalled run(s)`
    );
  }

  const prevSkipped = prevSnapshot?.summary.skipped ?? 0;
  const skipped = snapshot.summary.skipped ?? 0;
  if (skipped !== prevSkipped) {
    logLine(
      yellow("⚠"),
      `${bold(String(skipped))} item(s) skipped by the tracker`
    );
  }

  const prevRetryCount = prevSnapshot?.retryQueue.length ?? 0;
  if (snapshot.retryQueue.length > prevRetryCount) {
    const delta = snapshot.retryQueue.length - prevRetryCount;
    logLine(yellow("\u25CC"), `${delta} run(s) queued for retry`);
  }

  const changed =
    snapshot.health !== prevSnapshot?.health ||
    snapshot.lastError !== prevSnapshot?.lastError ||
    snapshot.summary.dispatched !== prevSnapshot?.summary.dispatched ||
    snapshot.summary.suppressed !== prevSnapshot?.summary.suppressed ||
    snapshot.summary.recovered !== prevSnapshot?.summary.recovered ||
    (snapshot.summary.skipped ?? 0) !== (prevSnapshot?.summary.skipped ?? 0) ||
    snapshot.activeRuns.length !== (prevSnapshot?.activeRuns.length ?? 0) ||
    snapshot.retryQueue.length !== (prevSnapshot?.retryQueue.length ?? 0);

  if (!changed) {
    logLine(
      dim("\u00B7"),
      dim(
        `tick \u2014 ${snapshot.summary.activeRuns} active, ${snapshot.health}`
      )
    );
  }
}

function parsePort(value: string, optionName: string): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(`Option '${optionName}' must be an integer port number`);
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 65_535) {
    throw new Error(
      `Option '${optionName}' must be a port number between 0 and 65535`
    );
  }

  return parsed;
}

function resolveHttpApiToken(environment = process.env): string {
  const configured = environment[HTTP_API_TOKEN_ENV]?.trim();
  return configured || randomBytes(32).toString("base64url");
}

function respondJson(
  response: ServerResponse,
  status: number,
  payload: unknown
): void {
  response.writeHead(status, {
    "content-type": "application/json",
  });
  response.end(JSON.stringify(payload));
}

function formatBoundUrl(server: Server): string {
  const address = server.address();
  if (!address || typeof address === "string") {
    return `http://${DEFAULT_HTTP_HOST}`;
  }

  const host =
    address.address === "::" ||
    address.address === "::1" ||
    address.address === "0.0.0.0" ||
    address.address === "127.0.0.1"
      ? "localhost"
      : address.address;
  const urlHost = host.includes(":") ? `[${host}]` : host;
  return `http://${urlHost}:${address.port}`;
}

function logHttpRequestError(error: unknown): void {
  const message =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`[start] HTTP request failed: ${message}\n`);
}

async function closeHttpServer(server?: Server): Promise<void> {
  if (!server) {
    return;
  }

  await new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error);
        return;
      }
      resolveClose();
    });
  });
}

async function startHttpServer(input: {
  runtimeRoot: string;
  projectId: string;
  initialPort: number;
  explicitPort: boolean;
  host: string;
  apiToken: string;
  service: {
    requestReconcile(): void;
    acquireWorkerTurnLease(request: {
      issueId: string;
      runId: string;
      turn: number;
    }): Promise<
      | { acquired: true; expiresAt: string }
      | { acquired: false; reason: string }
    >;
    recordRetiredTrackerPayload(runId: string): Promise<void>;
    requestTrackerState(request: {
      runId: string;
      request: TrackerStateRequest;
    }): Promise<TrackerStateResult>;
    requestAssignedBranchPublish(request: { runId: string }): Promise<{
      ok: boolean;
      outcome: "published" | "rejected" | "failed";
      branch: string | null;
      head: string | null;
      unpublishedWorktree: UnpublishedWorktree | null;
      error: string | null;
    }>;
  };
  trackerStateToken: string;
}): Promise<{ server: Server; port: number; url: string }> {
  const reader = new DashboardFsReader(
    join(input.runtimeRoot, "projects", encodeURIComponent(input.projectId))
  );

  for (let port = input.initialPort; port <= 65_535; port += 1) {
    const server = createServer((request, response) => {
      void (async () => {
        try {
          const url = new URL(request.url ?? "/", `http://${input.host}`);
          const isWorkerApi =
            url.pathname === "/api/v1/worker-state" ||
            url.pathname === "/api/v1/worker-turn-lease";
          const isTrackerStateApi = url.pathname === "/api/v1/tracker-state";
          const isAssignedBranchPublishApi =
            url.pathname === "/api/v1/assigned-branch/publish";
          if (
            url.pathname.startsWith("/api/v1/") &&
            !isTrackerStateApi &&
            !isAssignedBranchPublishApi &&
            !isAuthorizedApiRequest(
              request,
              isWorkerApi ? input.trackerStateToken : input.apiToken
            )
          ) {
            respondJson(response, 401, { error: "Unauthorized" });
            return;
          }
          if (request.method === "POST" && url.pathname === "/api/v1/refresh") {
            request.resume();
            input.service.requestReconcile();
            respondJson(response, 202, { ok: true });
            return;
          }

          if (
            request.method === "POST" &&
            url.pathname === "/api/v1/worker-state"
          ) {
            const body = await readJsonRequest(request);
            if (!body || typeof body.issueIdentifier !== "string") {
              respondJson(response, 400, { reason: "invalid_request" });
              return;
            }
            const snapshot = await reader.loadProjectState();
            const active =
              snapshot?.activeRuns.some(
                (run) => run.issueIdentifier === body.issueIdentifier
              ) ?? false;
            respondJson(response, 200, { active });
            return;
          }

          if (
            request.method === "POST" &&
            url.pathname === "/api/v1/worker-turn-lease"
          ) {
            const body = await readJsonRequest(request);
            if (
              !body ||
              typeof body.issueId !== "string" ||
              typeof body.runId !== "string" ||
              typeof body.turn !== "number"
            ) {
              respondJson(response, 400, { reason: "invalid_request" });
              return;
            }
            const lease = await input.service.acquireWorkerTurnLease({
              issueId: body.issueId,
              runId: body.runId,
              turn: body.turn,
            });
            respondJson(response, lease.acquired ? 200 : 409, lease);
            return;
          }

          if (
            request.method === "POST" &&
            url.pathname === "/api/v1/tracker-state"
          ) {
            const body = await readJsonRequest(request);
            const runIdHeader = request.headers["x-symphony-run-id"];
            const runId =
              typeof runIdHeader === "string" ? runIdHeader.trim() : "";
            const tokenHeader =
              request.headers["x-symphony-orchestrator-token"];
            const token =
              typeof tokenHeader === "string" ? tokenHeader.trim() : "";
            if (body && Object.hasOwn(body, "comment_body")) {
              if (runId && secretsEqual(token, input.trackerStateToken)) {
                await input.service.recordRetiredTrackerPayload(runId);
              }
              respondJson(response, 400, {
                ...rejectedTrackerStateResult(
                  null,
                  "tracker_state_comment_body_retired"
                ),
                reason:
                  "Remove comment_body and publish the comment separately after the transition is confirmed.",
              });
              return;
            }
            const trackerRequest = parseTrackerStateRequest(body);
            if (!runId || !trackerRequest) {
              respondJson(
                response,
                400,
                rejectedTrackerStateResult(
                  trackerRequest,
                  "invalid_tracker_state_request"
                )
              );
              return;
            }
            if (!secretsEqual(token, input.trackerStateToken)) {
              respondJson(
                response,
                401,
                rejectedTrackerStateResult(
                  trackerRequest,
                  "tracker_state_authentication_failed"
                )
              );
              return;
            }
            const result = await input.service.requestTrackerState({
              runId,
              request: trackerRequest,
            });
            respondJson(
              response,
              result.ok
                ? 200
                : result.outcome === "expected_state_mismatch"
                  ? 409
                  : result.outcome === "rejected"
                    ? 403
                    : 503,
              result
            );
            return;
          }

          if (
            request.method === "POST" &&
            url.pathname === "/api/v1/assigned-branch/publish"
          ) {
            request.resume();
            const runIdHeader = request.headers["x-symphony-run-id"];
            const runId =
              typeof runIdHeader === "string" ? runIdHeader.trim() : "";
            const tokenHeader =
              request.headers["x-symphony-orchestrator-token"];
            const token =
              typeof tokenHeader === "string" ? tokenHeader.trim() : "";
            if (!runId) {
              respondJson(response, 400, {
                ok: false,
                outcome: "rejected",
                branch: null,
                head: null,
                unpublishedWorktree: null,
                error: "invalid_assigned_branch_publish_request",
              });
              return;
            }
            if (!secretsEqual(token, input.trackerStateToken)) {
              respondJson(response, 401, {
                ok: false,
                outcome: "rejected",
                branch: null,
                head: null,
                unpublishedWorktree: null,
                error: "assigned_branch_publish_authentication_failed",
              });
              return;
            }
            const result = await input.service.requestAssignedBranchPublish({
              runId,
            });
            respondJson(
              response,
              result.ok
                ? 200
                : result.error === "run_not_current"
                  ? 403
                  : result.outcome === "rejected"
                    ? 409
                    : 503,
              result
            );
            return;
          }

          const resolved = await resolveDashboardResponse({
            pathname: url.pathname,
            method: request.method ?? "GET",
            reader,
          });
          respondJson(response, resolved.status, resolved.payload);
        } catch (error) {
          logHttpRequestError(error);
          if (!response.headersSent) {
            respondJson(response, 500, {
              error: "Internal server error",
            });
          } else {
            response.end();
          }
        }
      })();
    });

    try {
      await new Promise<void>((resolveReady, rejectReady) => {
        const handleListening = () => {
          cleanup();
          resolveReady();
        };
        const handleError = (error: NodeJS.ErrnoException) => {
          cleanup();
          rejectReady(error);
        };
        const cleanup = () => {
          server.off("listening", handleListening);
          server.off("error", handleError);
        };

        server.once("listening", handleListening);
        server.once("error", handleError);
        server.listen(port, input.host);
      });

      return {
        server,
        port,
        url: formatBoundUrl(server),
      };
    } catch (error) {
      await closeHttpServer(server).catch(() => {});
      if ((error as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
        if (input.explicitPort) {
          throw new Error(`HTTP server port ${port} is already in use`);
        }
        continue;
      }
      throw error;
    }
  }

  throw new Error(
    `Unable to bind HTTP server starting from port ${input.initialPort}`
  );
}

async function readJsonRequest(
  request: IncomingMessage
): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) {
      return null;
    }
    chunks.push(buffer);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseTrackerStateRequest(
  body: Record<string, unknown> | null
): TrackerStateRequest | null {
  if (body?.type === "state-read") {
    return { type: "state-read" };
  }
  if (
    body?.type !== "transition-request" ||
    typeof body.expected_state !== "string" ||
    typeof body.target_state !== "string" ||
    typeof body.reason !== "string"
  ) {
    return null;
  }
  return {
    type: "transition-request",
    expectedState: body.expected_state,
    targetState: body.target_state,
    reason: body.reason,
  };
}

function rejectedTrackerStateResult(
  request: TrackerStateRequest | null,
  error: string
): TrackerStateResult {
  return {
    ok: false,
    outcome: "rejected",
    state: null,
    expectedState:
      request?.type === "transition-request" ? request.expectedState : null,
    targetState:
      request?.type === "transition-request" ? request.targetState : null,
    reason: request?.type === "transition-request" ? request.reason : null,
    rateLimits: null,
    error,
  };
}

function secretsEqual(candidate: string, expected: string): boolean {
  const candidateBuffer = Buffer.from(candidate);
  const expectedBuffer = Buffer.from(expected);
  return (
    candidateBuffer.length === expectedBuffer.length &&
    timingSafeEqual(candidateBuffer, expectedBuffer)
  );
}

// ── Handler ───────────────────────────────────────────────────────────────────

const handler = async (
  args: string[],
  options: GlobalOptions
): Promise<void> => {
  setNoColor(options.noColor);
  let parsed: ReturnType<typeof parseStartArgs>;
  try {
    if (rejectRemovedProjectId(args)) {
      return;
    }
    parsed = parseStartArgs(args);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Invalid arguments"}\n`
    );
    process.exitCode = 2;
    return;
  }
  if (parsed.error) {
    process.stderr.write(`${parsed.error}\n`);
    process.stderr.write(
      "Usage: gh-symphony project start [--project-dir <path>] [--daemon] [--once] [--assigned-only] [--port [port]] [--http [port]] [--web [port]] [--bind-all]\n"
    );
    process.exitCode = 2;
    return;
  }
  if (parsed.daemon && parsed.once) {
    process.stderr.write(
      "Options '--daemon' and '--once' cannot be used together\n"
    );
    process.exitCode = 2;
    return;
  }
  const projectConfig = await resolveManagedProjectConfig({
    configDir: options.configDir,
    requestedProjectId: options.projectId,
  });
  if (!projectConfig) {
    handleMissingManagedProjectConfig();
    return;
  }
  if (!hasConfiguredRepository(projectConfig)) {
    process.stderr.write(
      "No repository is configured in this project. Run 'gh-symphony setup' from the target repository first.\n"
    );
    process.exitCode = 1;
    return;
  }
  const runtimeRoot = resolveRuntimeRoot(options.configDir);
  const projectId = projectConfig.projectId;
  let logLevel: OrchestratorLogLevel;
  const requestedLogLevel =
    parsed.logLevel ??
    (options.verbose ? "verbose" : process.env.SYMPHONY_LOG_LEVEL);
  try {
    logLevel = resolveOrchestratorLogLevel(requestedLogLevel);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Unsupported log level"}\n`
    );
    process.exitCode = 2;
    return;
  }

  const authPreflight = await preflightRepoStartAuth(projectConfig, {
    daemon: parsed.daemon,
    retryCommand: PROJECT_START_COMMAND,
  });
  if (!authPreflight.ok) {
    return;
  }
  const environment = resolveManagedProjectEnvironment(
    projectConfig,
    runtimeRoot
  );
  const workflowPreflight = await preflightWorkflowStart(
    projectConfig,
    runtimeRoot,
    environment
  );
  if (!workflowPreflight.ok) {
    return;
  }
  if (parsed.webPort !== undefined) {
    await assertDashboardAvailable();
  }
  const configuredServerPort =
    parsed.webPort === undefined
      ? workflowPreflight.workflow?.server.port
      : undefined;
  const requestedHttpPort = parsed.httpPortExplicit
    ? parsed.httpPort
    : (configuredServerPort ?? parsed.httpPort);
  const explicitHttpPort =
    parsed.httpPortExplicit ||
    (parsed.httpPort === undefined && configuredServerPort !== undefined);
  const httpApiToken = resolveHttpApiToken(environment);
  const httpHost = parsed.bindAll ? BIND_ALL_HTTP_HOST : DEFAULT_HTTP_HOST;

  if (parsed.daemon) {
    await startDaemon(
      options,
      projectId,
      parsed.startCause,
      parsed.logLevel ?? (options.verbose ? "verbose" : undefined),
      requestedHttpPort,
      explicitHttpPort,
      parsed.webPort,
      parsed.assignedOnly === true,
      parsed.bindAll,
      httpApiToken,
      projectConfig.projectDir
    );
    return;
  }

  // ── 5.1: Foreground mode with live logging ────────────────────────────────
  let lifecycle = join(runtimeRoot, "projects", projectId, "lifecycle");
  let start: StartRecord | null = null;
  let leaseLost = false;
  let ticked = false;
  let projectLocks: ProjectStartLocks | null = null;
  let expectedStopServer: LocalStopServer | null = null;
  const restoreProcessIdentity = projectConfig.projectDir
    ? installExpectedStopProcessIdentity()
    : () => {};
  try {
    projectLocks = await acquireProjectStartLocks({
      onLeaseLost: () => {
        leaseLost = true;
        process.exitCode = 1;
        process.kill(process.pid, "SIGTERM");
      },
      runtimeRoot,
      projectId,
      projectDir: projectConfig.projectDir,
    });
    const projectLock = projectLocks.projectLock;

    const store = createStore(runtimeRoot);
    let prevSnapshot: ProjectStatusSnapshot | null = null;
    let isFirst = true;
    let requestShutdown: (() => void) | null = null;
    let authShutdownRequested = false;
    lifecycle = await resolveLifecycleDirectory(
      runtimeRoot,
      projectId,
      projectConfig.projectDir
    );
    const previous = workflowPreflight.otlpEnabled
      ? previousLifecycle(lifecycle)
      : undefined;
    let exit: Awaited<ReturnType<typeof recordExit>>;
    const service = new OrchestratorService(store, projectConfig, {
      // Slice I clean-install/performance gates audit this complete owned pipeline.
      telemetry: {
        productionCapability: true,
        version: __CLI_VERSION__,
        startDetails: () => ({ cause: parsed.startCause, ...previous }),
        stopDetails: () => exit,
      },
      logLevel,
      assignedOnly: parsed.assignedOnly,
      ownerToken: projectLock.ownerToken,
      ownerProcessIdentity: getProcessStartIdentity(projectLock.pid),
      onTick: async (snapshot) => {
        ticked = true;
        try {
          if (authShutdownRequested) {
            return;
          }

          logTickResult(snapshot, prevSnapshot, isFirst);

          if (!isFirst) {
            const currentRunIds = new Set(
              snapshot.activeRuns.map((run) => run.runId)
            );
            for (const prevRun of prevSnapshot?.activeRuns ?? []) {
              if (!currentRunIds.has(prevRun.runId)) {
                await tailWorkerLog(
                  runtimeRoot,
                  projectId,
                  prevRun.runId,
                  prevRun.issueIdentifier
                );
              }
            }
          }

          prevSnapshot = snapshot;
          isFirst = false;
        } catch (error) {
          if (shouldElevateGitHubAuthRuntimeError(projectConfig, error)) {
            authShutdownRequested = true;
            displayRuntimeAuthShutdown(error, authPreflight.githubAuthSource);
            process.exitCode = 1;
            requestShutdown?.();
            return;
          }
          logLine(
            red("\u2717"),
            red(
              `Tick error: ${error instanceof Error ? error.message : "Unknown error"}`
            )
          );
        }
      },
    });
    start = {
      version: 1,
      instanceId: service.instanceId,
      pid: projectLock.pid,
      processIdentity: fingerprint(projectLock.processIdentity),
      startedAt: projectLock.startedAt,
      startCause: parsed.startCause,
      cliVersion: __CLI_VERSION__,
    };
    await writeJsonFile(join(lifecycle, "start.json"), start);
    let shuttingDown = false;
    let shutdownPromise: Promise<never> | null = null;
    let keepHttpAliveResolve: (() => void) | null = null;
    let httpServer:
      | Awaited<ReturnType<typeof startControlPlaneServer>>
      | Awaited<ReturnType<typeof startHttpServer>>
      | null = null;
    let workerHttpServer: Awaited<ReturnType<typeof startHttpServer>> | null =
      null;
    const shutdown = async (
      reason: ExitRecord["reason"],
      signal?: NodeJS.Signals,
      error?: unknown
    ) => {
      if (shuttingDown) {
        return shutdownPromise;
      }
      shuttingDown = true;
      expectedStopServer?.close();
      expectedStopServer = null;
      keepHttpAliveResolve?.();
      keepHttpAliveResolve = null;
      const heldLocks = projectLocks;
      projectLocks = null;
      shutdownPromise = recordExit(
        lifecycle,
        start,
        reason,
        signal,
        error
      ).then((details) => {
        exit = details;
        return shutdownForegroundOrchestrator({
          configDir: options.configDir,
          projectId,
          httpServer: httpServer?.server,
          workerHttpServer: workerHttpServer?.server,
          projectLocks: heldLocks,
          service,
        });
      });
      return shutdownPromise;
    };
    const handleSigint = () => {
      void shutdown("signal", "SIGINT");
    };
    const handleSigterm = () => {
      void shutdown(leaseLost ? "lease_lost" : "signal", "SIGTERM");
    };
    requestShutdown = () => {
      void shutdown("fatal_runtime");
    };
    process.on("SIGINT", handleSigint);
    process.on("SIGTERM", handleSigterm);

    try {
      const trackerStateToken = randomBytes(32).toString("hex");
      workerHttpServer = await startHttpServer({
        runtimeRoot,
        projectId,
        initialPort: requestedHttpPort ?? 0,
        explicitPort: explicitHttpPort,
        host: requestedHttpPort !== undefined ? httpHost : DEFAULT_HTTP_HOST,
        apiToken: httpApiToken,
        service,
        trackerStateToken,
      });
      service.setWorkerOrchestratorUrl(workerHttpServer.url);
      service.setWorkerOrchestratorToken(trackerStateToken);
      httpServer =
        parsed.webPort !== undefined
          ? await startControlPlaneServer({
              host: httpHost,
              port: parsed.webPort,
              runtimeRoot: join(
                runtimeRoot,
                "projects",
                encodeURIComponent(projectId)
              ),
              apiToken: httpApiToken,
              onRefreshRequest: () => service.requestReconcile(),
            })
          : requestedHttpPort !== undefined
            ? workerHttpServer
            : null;
      await rm(join(lifecycle, "stop-intent.json"), { force: true }).catch(
        () => {
          process.stderr.write("Unable to remove consumed stop intent.\n");
        }
      );
      if (
        projectConfig.projectDir &&
        (process.platform === "linux" || process.platform === "darwin")
      ) {
        try {
          expectedStopServer = await startExpectedStopServer({
            configDir: options.configDir,
            projectId,
            projectDir: projectConfig.projectDir,
          });
        } catch (error) {
          // Optional local management endpoint: ordinary startup must remain
          // available. Expected-target stop fails closed without this endpoint.
          const message =
            error instanceof Error ? error.message : String(error);
          process.stderr.write(
            `[start] Expected-target stop unavailable: ${message}\n`
          );
        }
      }
      const readyPath = process.env[DAEMON_READY_PATH_ENV];
      if (readyPath) {
        await writeFile(readyPath, `${projectLock.pid}\n`, { mode: 0o600 });
      }

      logLine(
        green("\u25B2"),
        `Starting orchestrator for project: ${bold(projectId)}`
      );
      if (httpServer) {
        logLine(
          cyan("\u25A1"),
          parsed.webPort !== undefined
            ? `Web dashboard listening on ${httpServer.url}`
            : `HTTP status API listening on ${httpServer.url}`
        );
        logLine(
          cyan("\u25A1"),
          parsed.webPort !== undefined
            ? `Open ${httpServer.url}/#token=${encodeURIComponent(
                httpApiToken
              )}`
            : `Bearer token: ${httpApiToken}`
        );
      }
      logLine(
        dim("\u00B7"),
        dim(
          parsed.once
            ? "Running one orchestration tick"
            : "Press Ctrl+C to stop"
        )
      );

      while (!shuttingDown) {
        try {
          await service.run({ once: parsed.once });
          if (shuttingDown) {
            break;
          }
          if (parsed.once) {
            if (httpServer) {
              logLine(
                cyan("\u25A1"),
                parsed.webPort !== undefined
                  ? "One-shot tick completed; web dashboard remains available until Ctrl+C"
                  : "One-shot tick completed; HTTP status API remains available until Ctrl+C"
              );
              if (shuttingDown) {
                break;
              }
              await new Promise<void>((resolve) => {
                keepHttpAliveResolve = resolve;
              });
            } else {
              await shutdown("completed");
            }
          }
          break;
        } catch (error) {
          if (shuttingDown) {
            break;
          }

          if (shouldElevateGitHubAuthRuntimeError(projectConfig, error)) {
            authShutdownRequested = true;
            displayRuntimeAuthShutdown(error, authPreflight.githubAuthSource);
            process.exitCode = 1;
            await shutdown("fatal_runtime");
            return;
          }

          logLine(
            red("\u2717"),
            red(
              `${parsed.once ? "One-shot run failed" : "Run loop error"}: ${
                error instanceof Error ? error.message : "Unknown error"
              }`
            )
          );
          // Continuous tick failures are retried by service.run itself. An
          // escaping error is a startup failure, so restarting here would
          // hot-spin on an unsupported capability or failed construction.
          if (!parsed.once) {
            process.exitCode = 1;
            await shutdown(
              ticked && !(error instanceof WorkflowValidationError)
                ? "fatal_runtime"
                : "fatal_startup",
              undefined,
              error
            );
            return;
          }
          process.exitCode = 1;
          exit = await recordExit(
            lifecycle,
            start,
            error instanceof WorkflowValidationError
              ? "fatal_startup"
              : "fatal_runtime",
            undefined,
            error
          );
          if (workflowPreflight.otlpEnabled) await service.shutdownTelemetry();
          await Promise.all(
            [...new Set([httpServer?.server, workerHttpServer?.server])]
              .filter((server): server is Server => Boolean(server))
              .map((server) => closeHttpServer(server))
          ).catch((closeError) => {
            logLine(
              yellow("\u26A0"),
              `Failed to stop HTTP server: ${
                closeError instanceof Error
                  ? closeError.message
                  : "Unknown error"
              }`
            );
          });
          return;
        }
      }
    } finally {
      expectedStopServer?.close();
      process.off("SIGINT", handleSigint);
      process.off("SIGTERM", handleSigterm);
      if (shutdownPromise) {
        await shutdownPromise;
      }
    }
  } catch (error) {
    if (projectLocks)
      await recordExit(lifecycle, start, "fatal_startup", undefined, error);
    throw error;
  } finally {
    try {
      await releaseProjectStartLocks(projectLocks);
    } finally {
      restoreProcessIdentity();
    }
  }
};

export async function shutdownForegroundOrchestrator(
  input: ForegroundShutdownOptions
): Promise<never> {
  logLine(yellow("\u25BC"), "Shutting down...");

  // Drain active workers before tearing down infrastructure so that child
  // processes receive SIGTERM/SIGKILL and do not become orphans.
  if (input.service) {
    try {
      await input.service.shutdown();
    } catch (error) {
      logLine(
        red("\u2717"),
        red(
          `Failed to shut down workers: ${error instanceof Error ? error.message : "Unknown error"}`
        )
      );
    }
  }

  try {
    await Promise.all(
      [...new Set([input.httpServer, input.workerHttpServer])]
        .filter((server): server is Server => Boolean(server))
        .map((server) => closeHttpServer(server))
    );
  } catch (error) {
    logLine(
      yellow("\u26A0"),
      `Failed to stop HTTP server: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  try {
    if (input.projectLocks) {
      await releaseProjectStartLocks(input.projectLocks);
    } else {
      await (input.releaseLock ?? releaseProjectLock)(input.projectLock);
    }
  } catch (error) {
    logLine(
      yellow("\u26A0"),
      `Failed to release project lock: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }

  return (input.exit ?? process.exit)(process.exitCode ?? 0);
}

function hasConfiguredRepository(config: {
  repository?: OrchestratorProjectConfig["repository"];
}): config is OrchestratorProjectConfig {
  return Boolean(config.repository?.owner && config.repository.name);
}

async function tailWorkerLog(
  runtimeRoot: string,
  projectId: string,
  runId: string,
  issueIdentifier: string
): Promise<void> {
  for (const logPath of [
    join(runtimeRoot, "runs", runId, "worker.log"),
    join(runtimeRoot, "projects", projectId, "runs", runId, "worker.log"),
  ]) {
    try {
      const content = await readFile(logPath, "utf8");
      const lines = content.split("\n").filter((l) => l.trim());
      if (lines.length === 0) return;
      const tail = lines.slice(-30);
      logLine(red("\u2717"), red(`Worker stderr (${issueIdentifier}):`));
      for (const line of tail) {
        process.stdout.write(`  ${dim(line)}\n`);
      }
      return;
    } catch {
      // Try the next known runtime layout.
    }
  }
}

export default handler;

// ── 5.2: Daemon mode ─────────────────────────────────────────────────────────

async function startDaemon(
  options: GlobalOptions,
  projectId: string,
  startCause: StartCause,
  logLevel?: string,
  httpPort?: number,
  httpPortExplicit = false,
  webPort?: number,
  assignedOnly = false,
  bindAll = false,
  httpApiToken = resolveHttpApiToken(),
  projectDir?: string
): Promise<void> {
  const logPath = orchestratorLogPath(options.configDir, projectId);
  await mkdir(dirname(logPath), { recursive: true });

  const { closeSync, openSync } = await import("node:fs");
  const logFd = openSync(logPath, "a");
  const pidPath = daemonPidPath(options.configDir, projectId);
  const readyPath = join(
    dirname(pidPath),
    `.daemon-ready-${randomBytes(12).toString("hex")}`
  );

  const child = spawn(
    process.execPath,
    [
      process.argv[1]!,
      "project",
      "start",
      "--start-cause",
      startCause,
      ...(projectDir ? ["--project-dir", projectDir] : []),
      ...(options.verbose ? ["--verbose"] : []),
      ...(assignedOnly ? ["--assigned-only"] : []),
      ...(bindAll ? ["--bind-all"] : []),
      ...(httpPort !== undefined
        ? httpPortExplicit
          ? ["--port", String(httpPort)]
          : ["--http"]
        : []),
      ...(webPort !== undefined ? ["--web", String(webPort)] : []),
      ...(logLevel ? ["--log-level", logLevel] : []),
    ],
    {
      cwd: projectDir ?? process.cwd(),
      env: {
        ...process.env,
        GH_SYMPHONY_CONFIG_DIR: resolve(options.configDir),
        [DAEMON_READY_PATH_ENV]: readyPath,
        [HTTP_API_TOKEN_ENV]: httpApiToken,
      },
      detached: true,
      stdio: ["ignore", logFd, logFd],
    }
  );

  try {
    await waitForChildLock(child, readyPath, logPath);
    if (!child.pid) {
      throw new Error("Daemon process started without a PID.");
    }

    await writeJsonFile(pidPath, {
      pid: child.pid,
      startedAt: new Date().toISOString(),
      processIdentity: getProcessIdentity(child.pid),
      cwd: projectDir ?? process.cwd(),
    });
    child.unref();
  } catch (error) {
    await rm(pidPath, { force: true });
    if (child.pid) {
      try {
        child.kill();
      } catch {
        // The child may already have exited after a persistence failure.
      }
    }
    throw error;
  } finally {
    await rm(readyPath, { force: true });
    closeSync(logFd);
  }

  process.stdout.write(
    `Orchestrator started in background (PID: ${child.pid}).\n` +
      `Logs: ${logPath}\n` +
      "Stop with: gh-symphony project stop\n"
  );
  if (httpPort !== undefined || webPort !== undefined) {
    process.stdout.write(`HTTP API bearer token: ${httpApiToken}\n`);
  }
}

async function waitForChildLock(
  child: ChildProcess,
  readyPath: string,
  logPath: string
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      child.off("error", onError);
      child.off("exit", onExit);
      clearInterval(timer);
      clearTimeout(timeout);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onExit = async (
      code: number | null,
      signal: NodeJS.Signals | null
    ) => {
      cleanup();
      const ready = await readFile(readyPath, "utf8").catch(() => "");
      if (ready.trim() === String(child.pid)) {
        resolve();
        return;
      }
      reject(
        new Error(
          `Daemon exited before acquiring the project lock (code: ${code ?? "none"}, signal: ${signal ?? "none"}). See ${logPath}.`
        )
      );
    };
    const onTimeout = () => {
      cleanup();
      reject(
        new Error(
          `Daemon did not acquire the project lock within 10 seconds. See ${logPath} for its startup error.`
        )
      );
    };
    const timer = setInterval(() => {
      readFile(readyPath, "utf8")
        .then((value) => {
          if (value.trim() === String(child.pid)) {
            cleanup();
            resolve();
          }
        })
        .catch(() => undefined);
    }, 20);
    const timeout = setTimeout(onTimeout, DAEMON_LOCK_WAIT_MS);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}
