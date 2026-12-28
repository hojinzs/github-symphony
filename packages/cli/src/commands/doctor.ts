import {
  checkRuntimeCommand,
  checkRuntimeProfiles,
} from "../runtime-readiness.js";
import { trackerPayloadDiagnostics } from "../tracker-payload-diagnostics.js";
import { inspectOtlp, otlpValidationRemediation } from "../otlp-diagnostics.js";
import { constants } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { access, mkdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  profileAuthEnvironmentNames,
  withheldRuntimeEnvironmentNames,
  formatDeferredWorkflowHookPaths,
  normalizeLabels,
  formatWorkflowHookPathProblems,
  parseWorkflowMarkdown,
  parseWorkflowMarkdownForMigration,
  WorkflowValidationError,
  redactObservabilitySecrets,
  redactObservabilityText,
  validateWorkflowHookPaths,
  type OrchestratorProjectConfig,
  type ParsedWorkflow,
  type TrackedIssue,
} from "@gh-symphony/core";
import {
  runClaudePreflight,
  isClaudeRuntimeCommand,
  resolveClaudeCommandBinary,
  type ClaudePreflightCheck,
} from "@gh-symphony/runtime-claude";
import {
  getSupportedTrackerKinds,
  resolveTrackerAdapter,
  resolveWorkflowConfigTrackerAdapter,
  inspectWorkflowSourceIdentity,
  resolveWorkflowRepositoryDirectory,
  createStore,
} from "@gh-symphony/orchestrator";
import {
  fetchGithubProjectIssueByRepositoryAndNumber,
  fetchGithubProjectIssues,
  type GitHubTrackerConfig,
} from "@gh-symphony/tracker-github";
import {
  createClient,
  DEFAULT_GITHUB_GRAPHQL_API_URL,
  findLinkedRepository,
  getProjectDetail,
  GitHubApiError,
  getDefaultBranchChecks,
  listRepositoryLabels,
  type ProjectDetail,
} from "../github/client.js";
import {
  checkGhAuthenticated,
  checkGhInstalled,
  checkGhScopes,
  getEnvGitHubToken,
  getGhToken,
  type GitHubAuthSource,
  type ResolvedGitHubAuth,
  REQUIRED_GH_SCOPES,
  validateGitHubToken,
  runGhAuthLogin,
  runGhAuthRefresh,
} from "../github/gh-auth.js";
import type { GlobalOptions } from "../index.js";
import { resolveRuntimeRoot } from "../orchestrator-runtime.js";
import {
  resolveManagedProjectDirectory,
  resolveManagedProjectEnvironment,
  resolveWorkflowEnvironment,
} from "../managed-project-environment.js";
import {
  buildProviderDeprecationDiagnostics,
  buildPriorityConfigDiagnostics,
  buildPriorityDriftDiagnostics,
  buildRuntimeDiagnostics,
  buildStateConcurrencyDiagnostics,
} from "../priority-diagnostics.js";
import { inspectManagedProjectSelection } from "../project-selection.js";
import { standaloneProjectId } from "./project.js";
import {
  createSupportBundle,
  type SupportBundleSummary,
} from "../support/bundle.js";
import {
  parseIssueReference,
  readGitHubProjectBinding,
  renderIssueWorkflowPreview,
} from "./workflow.js";
import { commandExistsOnPath } from "../utils/command-exists-on-path.js";

declare const __CLI_VERSION__: string;

type DoctorStatus = "pass" | "warn" | "fail";
type DoctorRemediationStatus = "applied" | "skipped" | "manual";

type DoctorCheckId =
  | "otlp"
  | "node_runtime"
  | "git_installation"
  | "gh_installation"
  | "gh_authentication"
  | "gh_scopes"
  | "managed_project"
  | "github_graphql_endpoint"
  | "github_project_resolution"
  | "github_required_checks"
  | "linear_tracker_resolution"
  | "config_directory"
  | "runtime_root"
  | "workspace_root"
  | "workflow_file"
  | "workflow_source_identity"
  | "tracker_state_comment_body_retired"
  | "provider_deprecation"
  | "runtime_auth"
  | "runtime_command"
  | "project_repository_link"
  | "smoke_issue"
  | "workflow_prompt_render"
  | "workflow_hooks"
  | "priority_mapping"
  | "runtime_profile"
  | "state_concurrency"
  | "claude_binary"
  | "anthropic_api_key"
  | "claude_mcp_config";

type PathCheckReason = "missing" | "not_directory" | "not_writable";
type WorkflowCheckReason = "missing" | "invalid";
type ProjectResolutionReason =
  | "token_unavailable"
  | "missing_binding"
  | "api_error"
  | "selection_failed";

type LinearResolutionReason =
  | "missing_project_slug"
  | "missing_token"
  | "api_error"
  | "missing_active_states";

type ResolvedManagedProjectSelection = Extract<
  Awaited<ReturnType<typeof inspectManagedProjectSelection>>,
  { kind: "resolved" }
>;

export type DoctorCheckResult = {
  id: DoctorCheckId;
  title: string;
  status: DoctorStatus;
  required: true;
  summary: string;
  remediation?: string;
  details?: Record<string, unknown>;
};

export type DoctorRemediationStep = {
  id: string;
  checkId: DoctorCheckId;
  title: string;
  status: DoctorRemediationStatus;
  summary: string;
  command?: string;
  details?: Record<string, unknown>;
};

export type DoctorReport = {
  ok: boolean;
  checkedAt: string;
  configDir: string;
  projectId: string | null;
  authSource: GitHubAuthSource | null;
  authLogin: string | null;
  checks: DoctorCheckResult[];
  nextStep?: "setup" | "project start --once";
  remediation?: {
    attempted: boolean;
    steps: DoctorRemediationStep[];
  };
};

type ParsedDoctorArgs = {
  projectId?: string;
  projectDir?: string;
  otlpProbe?: boolean;
  fix: boolean;
  smoke: boolean;
  bundle: boolean;
  bundlePath?: string;
  issue?: string;
  error?: string;
};

type WorkflowCheckState =
  | {
      status: "pass";
      command: string;
      workflowPath: string;
      format: string;
      markdown: string;
      workflow: ParsedWorkflow;
    }
  | {
      status: "fail";
      reason: WorkflowCheckReason;
      summary: string;
      remediation: string;
      workflowPath: string;
      error?: string;
      migration?: ParsedWorkflow;
    };

type PathState = {
  exists: boolean;
  isDirectory: boolean;
  writable: boolean;
  code?: string;
};

export type DoctorDependencies = {
  checkGhInstalled: typeof checkGhInstalled;
  checkGhAuthenticated: typeof checkGhAuthenticated;
  checkGhScopes: typeof checkGhScopes;
  getEnvGitHubToken: typeof getEnvGitHubToken;
  getGhToken: typeof getGhToken;
  validateGitHubToken: typeof validateGitHubToken;
  inspectManagedProjectSelection: typeof inspectManagedProjectSelection;
  createClient: typeof createClient;
  getProjectDetail: typeof getProjectDetail;
  listRepositoryLabels: typeof listRepositoryLabels;
  fetchProjectIssues: typeof fetchGithubProjectIssues;
  fetchProjectIssue: typeof fetchGithubProjectIssueByRepositoryAndNumber;
  resolveTrackerAdapter: typeof resolveTrackerAdapter;
  readFile: typeof readFile;
  access: typeof access;
  mkdir: typeof mkdir;
  stat: typeof stat;
  parseWorkflowMarkdown: typeof parseWorkflowMarkdown;
  execFileSync: typeof execFileSync;
  runGhAuthLogin: typeof runGhAuthLogin;
  runGhAuthRefresh: typeof runGhAuthRefresh;
  spawnSync: typeof spawnSync;
  pathEnv: string | undefined;
  pathExtEnv: string | undefined;
  platform: NodeJS.Platform;
  processVersion: string;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  execPath: string;
  cliArgv: string[];
  fetchImpl: typeof fetch;
};

const DEFAULT_DEPENDENCIES: DoctorDependencies = {
  checkGhInstalled,
  checkGhAuthenticated,
  checkGhScopes,
  getEnvGitHubToken,
  getGhToken,
  validateGitHubToken,
  inspectManagedProjectSelection,
  createClient,
  getProjectDetail,
  listRepositoryLabels,
  fetchProjectIssues: fetchGithubProjectIssues,
  fetchProjectIssue: fetchGithubProjectIssueByRepositoryAndNumber,
  resolveTrackerAdapter,
  readFile,
  access,
  mkdir,
  stat,
  parseWorkflowMarkdown,
  execFileSync,
  runGhAuthLogin,
  runGhAuthRefresh,
  spawnSync,
  pathEnv: process.env.PATH,
  pathExtEnv: process.env.PATHEXT,
  platform: process.platform,
  processVersion: process.version,
  stdinIsTTY: process.stdin.isTTY === true,
  stdoutIsTTY: process.stdout.isTTY === true,
  execPath: process.execPath,
  cliArgv: [...process.argv],
  fetchImpl: fetch,
};

const MINIMUM_NODE_MAJOR = 24;
const CLAUDE_VERSION_TIMEOUT_MS = 5000;
const MINIMUM_NODE_VERSION = `v${MINIMUM_NODE_MAJOR}.0.0`;
const DOCTOR_USAGE =
  "Usage: gh-symphony doctor [--project-id <project-id>] [--project-dir <path>] [--fix] [--otlp-probe] [--smoke] [--issue <owner/repo#number|TEAM-123>] [--bundle [path]]";

type GitInstallationState =
  | {
      installed: true;
      version: string;
    }
  | {
      installed: false;
      error?: string;
    };

function parseDoctorArgs(args: string[]): ParsedDoctorArgs {
  const parsed: ParsedDoctorArgs = { fix: false, smoke: false, bundle: false };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--project" || arg === "--project-id") {
      const value = args[i + 1];
      if (!value || value.startsWith("-")) {
        parsed.error = `Option '${arg}' argument missing`;
        return parsed;
      }
      parsed.projectDir = undefined;
      parsed.projectId = value;
      i += 1;
      continue;
    }

    if (arg === "--project-dir") {
      const value = args[i + 1];
      if (!value || value.startsWith("-")) {
        parsed.error = `Option '${arg}' argument missing`;
        return parsed;
      }
      // Standalone projects are addressed by folder everywhere else, and the
      // identifier is derived from the path.
      parsed.projectDir = resolve(value);
      parsed.projectId = standaloneProjectId(value);
      i += 1;
      continue;
    }

    if (arg === "--otlp-probe") {
      parsed.otlpProbe = true;
      continue;
    }

    if (arg === "--fix") {
      parsed.fix = true;
      continue;
    }

    if (arg === "--smoke") {
      parsed.smoke = true;
      continue;
    }

    if (arg === "--bundle") {
      parsed.bundle = true;
      const value = args[i + 1];
      if (value && !value.startsWith("-")) {
        parsed.bundlePath = value;
        i += 1;
      }
      continue;
    }

    if (arg === "--issue") {
      const value = args[i + 1];
      if (!value || value.startsWith("-")) {
        parsed.error = "Option '--issue' argument missing";
        return parsed;
      }
      parsed.issue = value;
      i += 1;
      continue;
    }

    if (arg?.startsWith("-")) {
      parsed.error = `Unknown option '${arg}'`;
      return parsed;
    }

    parsed.error = `Unexpected argument '${arg}'`;
    return parsed;
  }

  if (parsed.issue && !parsed.smoke) {
    parsed.error = "Option '--issue' requires '--smoke'";
  }
  if (parsed.bundle && parsed.fix) {
    parsed.error = "Option '--fix' cannot be used with '--bundle'";
  }

  return parsed;
}

function passCheck(
  id: DoctorCheckId,
  title: string,
  summary: string,
  details?: Record<string, unknown>
): DoctorCheckResult {
  return { id, title, status: "pass", required: true, summary, details };
}

function failCheck(
  id: DoctorCheckId,
  title: string,
  summary: string,
  remediation: string,
  details?: Record<string, unknown>
): DoctorCheckResult {
  return {
    id,
    title,
    status: "fail",
    required: true,
    summary,
    remediation,
    details,
  };
}

function warnCheck(
  id: DoctorCheckId,
  title: string,
  summary: string,
  remediation?: string,
  details?: Record<string, unknown>
): DoctorCheckResult {
  return {
    id,
    title,
    status: "warn",
    required: true,
    summary,
    remediation,
    details,
  };
}

async function checkRequiredChecks(
  client: ReturnType<typeof createClient>,
  { owner, name }: { owner: string; name: string }
): Promise<DoctorCheckResult> {
  const id = "github_required_checks";
  const title = "Default branch CI";
  const result = await getDefaultBranchChecks(client, owner, name).catch(
    () => null
  );
  if (!result) {
    return warnCheck(
      id,
      title,
      `Could not verify required checks for ${owner}/${name}.`,
      "Confirm access to the default branch protection and rulesets."
    );
  }
  const branch = `${owner}/${name} (${result.branch})`;
  return result.required
    ? passCheck(id, title, `${branch} requires status checks.`)
    : warnCheck(
        id,
        title,
        `${branch} has no required checks. Land waits for every reported check on the PR head.`,
        "Configure required status checks in branch protection or a ruleset to select which checks gate merges."
      );
}

function formatAuthSource(source: GitHubAuthSource): string {
  return source === "env" ? "GITHUB_GRAPHQL_TOKEN" : "gh CLI";
}

function normalizeGitHubGraphqlEndpoint(value?: string): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return trimmed.replace(/\/+$/, "");
  }
}

function deriveGhHostnameFromGraphqlEndpoint(
  endpoint: string
): string | undefined {
  try {
    const hostname = new URL(endpoint).hostname.toLowerCase();
    return hostname === "api.github.com" ? "github.com" : hostname;
  } catch {
    return undefined;
  }
}

function resolveGitHubGraphqlEndpoint(input: {
  trackerApiUrl?: string;
  envApiUrl?: string;
}): {
  resolvedEndpoint: string;
  source: "tracker" | "env" | "default";
  trackerApiUrl: string | null;
  envApiUrl: string | null;
  mismatch: boolean;
  ghHostname: string | undefined;
} {
  const trackerApiUrl = normalizeGitHubGraphqlEndpoint(input.trackerApiUrl);
  const envApiUrl = normalizeGitHubGraphqlEndpoint(input.envApiUrl);
  const resolvedEndpoint =
    trackerApiUrl ?? envApiUrl ?? DEFAULT_GITHUB_GRAPHQL_API_URL;

  return {
    resolvedEndpoint,
    source: trackerApiUrl ? "tracker" : envApiUrl ? "env" : "default",
    trackerApiUrl,
    envApiUrl,
    mismatch:
      trackerApiUrl !== null &&
      envApiUrl !== null &&
      trackerApiUrl !== envApiUrl,
    ghHostname: deriveGhHostnameFromGraphqlEndpoint(resolvedEndpoint),
  };
}

function buildGitHubGraphqlEndpointCheck(
  input: ReturnType<typeof resolveGitHubGraphqlEndpoint>
): DoctorCheckResult {
  const details = {
    resolvedEndpoint: input.resolvedEndpoint,
    source: input.source,
    trackerApiUrl: input.trackerApiUrl,
    envApiUrl: input.envApiUrl,
    ghHostname: input.ghHostname,
  };

  if (input.mismatch) {
    return warnCheck(
      "github_graphql_endpoint",
      "GitHub GraphQL endpoint",
      `Resolved GitHub GraphQL endpoint is ${input.resolvedEndpoint}, but GITHUB_GRAPHQL_API_URL is ${input.envApiUrl}.`,
      "Keep WORKFLOW.md tracker.endpoint/tracker.apiUrl and GITHUB_GRAPHQL_API_URL aligned, or unset GITHUB_GRAPHQL_API_URL so the workflow endpoint is authoritative.",
      details
    );
  }

  return passCheck(
    "github_graphql_endpoint",
    "GitHub GraphQL endpoint",
    `Resolved GitHub GraphQL endpoint: ${input.resolvedEndpoint}.`,
    details
  );
}

function remediationStep(
  id: string,
  checkId: DoctorCheckId,
  title: string,
  status: DoctorRemediationStatus,
  summary: string,
  command?: string,
  details?: Record<string, unknown>
): DoctorRemediationStep {
  return { id, checkId, title, status, summary, command, details };
}

async function inspectPathState(
  targetPath: string,
  deps: Pick<DoctorDependencies, "access" | "stat">
): Promise<PathState> {
  try {
    const target = await deps.stat(targetPath);
    if (!target.isDirectory()) {
      return {
        exists: true,
        isDirectory: false,
        writable: false,
      };
    }

    try {
      await deps.access(targetPath, constants.W_OK);
      return {
        exists: true,
        isDirectory: true,
        writable: true,
      };
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      return {
        exists: true,
        isDirectory: true,
        writable: false,
        code: err.code,
      };
    }
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT" || err.code === "ENOTDIR") {
      return {
        exists: false,
        isDirectory: false,
        writable: false,
        code: err.code,
      };
    }
    throw error;
  }
}

function buildPathCheck(
  id: "config_directory" | "runtime_root" | "workspace_root",
  title: string,
  targetPath: string,
  state: PathState,
  createCommand: string,
  fallbackRemediation: string
): DoctorCheckResult {
  if (state.exists && state.isDirectory && state.writable) {
    return passCheck(id, title, `${title} is writable: ${targetPath}.`, {
      path: targetPath,
    });
  }

  let summary = `${title} is not writable: ${targetPath}.`;
  let reason: PathCheckReason = "not_writable";
  let remediation = fallbackRemediation;

  if (!state.exists) {
    summary = `${title} does not exist: ${targetPath}.`;
    reason = "missing";
    remediation = `Create the directory before re-running doctor with: ${createCommand}.`;
  } else if (!state.isDirectory) {
    summary = `${title} is not a directory: ${targetPath}.`;
    reason = "not_directory";
    remediation = `Move or remove the conflicting file at '${targetPath}', then create the directory with: ${createCommand}.`;
  }

  return failCheck(id, title, summary, remediation, {
    path: targetPath,
    reason,
  });
}

function quotePosixShellArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function quotePowerShellArg(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quoteCommandArg(value: string, platform: NodeJS.Platform): string {
  if (/^[A-Za-z0-9_./:=+-]+$/.test(value)) {
    return value;
  }
  return platform === "win32"
    ? quotePowerShellArg(value)
    : quotePosixShellArg(value);
}

function formatEnsureDirectoryCommand(
  pathValue: string,
  platform: NodeJS.Platform
): string {
  if (platform === "win32") {
    return `powershell -NoProfile -Command "New-Item -ItemType Directory -Force -Path ${quotePowerShellArg(pathValue)} | Out-Null"`;
  }

  return `mkdir -p -- ${quotePosixShellArg(pathValue)}`;
}

function projectRecoveryArgs(refresh: boolean, projectDir: unknown): string[] {
  if (!refresh) return ["setup"];
  const args = ["project", "start", "--once"];
  if (typeof projectDir === "string") args.push("--project-dir", projectDir);
  return args;
}

function formatGhSymphonyCommand(
  args: string[],
  deps: Pick<DoctorDependencies, "platform">,
  options: Pick<GlobalOptions, "configDir">
): string {
  const commandArgs = ["--config", options.configDir, ...args].map((arg) =>
    quoteCommandArg(arg, deps.platform)
  );
  return `gh-symphony ${commandArgs.join(" ")}`;
}

function toDoctorClaudeCheck(check: ClaudePreflightCheck): DoctorCheckResult {
  const id: DoctorCheckId = check.id;
  if (check.status === "pass") {
    return passCheck(id, check.title, check.summary, check.details);
  }
  if (check.status === "warn") {
    return warnCheck(
      id,
      check.title,
      check.summary,
      check.remediation,
      check.details
    );
  }
  return failCheck(
    id,
    check.title,
    check.summary,
    check.remediation ?? "Fix the Claude runtime readiness check.",
    check.details
  );
}

function parseMajorNodeVersion(version: string): number | null {
  const matched = version.match(/^v?(\d+)(?:\.\d+)?(?:\.\d+)?$/);
  if (!matched) {
    return null;
  }

  return Number.parseInt(matched[1]!, 10);
}

async function checkGitInstallation(
  deps: Pick<
    DoctorDependencies,
    "access" | "pathEnv" | "pathExtEnv" | "platform" | "execFileSync"
  >
): Promise<GitInstallationState> {
  const installed = await commandExistsOnPath("git", deps);
  if (!installed) {
    return { installed: false };
  }

  try {
    const version = deps
      .execFileSync("git", ["--version"], {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      })
      .toString()
      .trim();

    return version
      ? { installed: true, version }
      : {
          installed: false,
          error: "git --version returned an empty response.",
        };
  } catch (error) {
    return {
      installed: false,
      error:
        error instanceof Error ? error.message : "Unknown Git execution error.",
    };
  }
}

async function checkWorkflow(
  repoRoot: string,
  deps: Pick<DoctorDependencies, "readFile" | "parseWorkflowMarkdown">,
  externalWorkflowPath?: string | null,
  environment: NodeJS.ProcessEnv = process.env
): Promise<WorkflowCheckState> {
  // A standalone project owns its policy outside the repository, so the cwd
  // lookup would report a missing file for a perfectly healthy setup.
  const workflowPath = externalWorkflowPath ?? join(repoRoot, "WORKFLOW.md");
  let markdown: string;

  try {
    markdown = await deps.readFile(workflowPath, "utf8");
  } catch (error) {
    return {
      status: "fail",
      reason:
        (error as NodeJS.ErrnoException).code === "ENOENT"
          ? "missing"
          : "invalid",
      workflowPath,
      summary: externalWorkflowPath
        ? `WORKFLOW.md was not found at the registered project path ${workflowPath}.`
        : "WORKFLOW.md was not found in the repository root.",
      remediation: externalWorkflowPath
        ? `Restore ${workflowPath} or run 'gh-symphony setup' in the project folder.`
        : "Run 'gh-symphony workflow init' in this repository or add a valid WORKFLOW.md at the repo root.",
    };
  }

  try {
    const parsed = deps.parseWorkflowMarkdown(markdown, environment, {
      supportedTrackerKinds: getSupportedTrackerKinds(),
      resolveTrackerAdapter: resolveWorkflowConfigTrackerAdapter,
      workflowPath,
    });
    if (!parsed.tracker.kind) {
      return {
        status: "fail",
        reason: "invalid",
        workflowPath,
        summary: "WORKFLOW.md has no tracker.kind, so it cannot dispatch work.",
        remediation:
          'Add front matter with a supported "tracker.kind" before starting dispatch.',
      };
    }
    return {
      status: "pass",
      command: parsed.agentCommand,
      workflowPath,
      format: parsed.format,
      markdown,
      workflow: parsed,
    };
  } catch (error) {
    let migration: ParsedWorkflow | undefined;
    if (
      error instanceof WorkflowValidationError &&
      error.code === "workflow_deprecated_key"
    ) {
      try {
        migration = parseWorkflowMarkdownForMigration(markdown, environment, {
          supportedTrackerKinds: getSupportedTrackerKinds(),
          resolveTrackerAdapter: resolveWorkflowConfigTrackerAdapter,
          workflowPath,
        });
      } catch {
        // The original typed parse error remains the actionable diagnostic.
      }
    }
    return {
      status: "fail",
      reason: "invalid",
      workflowPath,
      summary: "WORKFLOW.md could not be parsed.",
      remediation: migration
        ? "Move the rejected flat tracker keys into tracker.provider; the copyable provider block is included below."
        : "Correct the WORKFLOW.md front matter and run doctor again.",
      error:
        error instanceof WorkflowValidationError
          ? `${error.code} (${error.path}): ${error.message}`
          : error instanceof Error
            ? error.message
            : "Unknown workflow parse error.",
      ...(migration ? { migration } : {}),
    };
  }
}

function buildGithubTrackerConfig(input: {
  projectConfig: ResolvedManagedProjectSelection;
  bindingId: string;
  token: string;
  workflow: ParsedWorkflow;
}): GitHubTrackerConfig {
  const settings = input.projectConfig.projectConfig.tracker.settings;
  return {
    projectId: input.bindingId,
    token: input.token,
    apiUrl: input.projectConfig.projectConfig.tracker.apiUrl,
    lifecycle: input.workflow.lifecycle,
    assignedOnly: settings?.assignedOnly === true,
    repositoryFilter: resolveDoctorRepositoryFilter(input.projectConfig),
    priority: input.workflow.tracker.priority,
    priorityFieldName:
      typeof settings?.priorityFieldName === "string"
        ? settings.priorityFieldName
        : undefined,
    timeoutMs:
      typeof settings?.timeoutMs === "number" ? settings.timeoutMs : undefined,
  };
}

function resolveDoctorRepositoryFilter(
  selection: ResolvedManagedProjectSelection
): GitHubTrackerConfig["repositoryFilter"] {
  const repositorySetting =
    typeof selection.projectConfig.tracker.settings?.repository === "string"
      ? selection.projectConfig.tracker.settings.repository.trim()
      : undefined;

  if (!repositorySetting) {
    const repository = selection.projectConfig.repository;
    return repository
      ? { owner: repository.owner, name: repository.name }
      : undefined;
  }

  if (repositorySetting === "*") {
    return null;
  }

  const segments = repositorySetting.split("/");
  const owner = segments[0]?.trim();
  const name = segments[1]?.trim();

  if (segments.length !== 2 || !owner || !name) {
    throw new Error(
      `Tracker adapter "${selection.projectConfig.tracker.adapter}" requires the "repository" setting to be "*" or "owner/name" when provided.`
    );
  }

  return { owner, name };
}

async function checkLinearTrackerResolution(input: {
  projectConfig: ResolvedManagedProjectSelection;
  token: string | null;
  deps: DoctorDependencies;
}): Promise<DoctorCheckResult> {
  const tracker = input.projectConfig.projectConfig.tracker;
  const projectSlug = readStringSetting(
    tracker.settings,
    "projectSlug"
  )?.trim();
  const activeStates = readLinearActiveStates(tracker.settings);
  const pickupLabels = readLinearPickupLabels(tracker.settings);

  if (!projectSlug) {
    return failCheck(
      "linear_tracker_resolution",
      "Linear tracker resolution",
      "Linear tracker resolution could not run because the project slug is missing.",
      "Configure WORKFLOW.md field 'tracker.project_slug', run 'gh-symphony project start --project-dir <path>' to refresh the project, then re-run 'gh-symphony doctor'.",
      {
        reason: "missing_project_slug" satisfies LinearResolutionReason,
        adapter: tracker.adapter,
      }
    );
  }

  if (activeStates.length === 0) {
    return failCheck(
      "linear_tracker_resolution",
      "Linear tracker resolution",
      "Linear tracker resolution could not run because no active states are configured.",
      "Add at least one active state to WORKFLOW.md under 'tracker.active_states', run 'gh-symphony project start --project-dir <path>' to refresh the project, then re-run 'gh-symphony doctor'.",
      {
        reason: "missing_active_states" satisfies LinearResolutionReason,
        projectSlug,
      }
    );
  }

  const token = input.token?.trim() || process.env.LINEAR_API_KEY?.trim();
  if (!token) {
    return failCheck(
      "linear_tracker_resolution",
      "Linear tracker resolution",
      "Linear tracker resolution could not run because neither tracker.api_key nor LINEAR_API_KEY resolved.",
      "Set the environment variable referenced by WORKFLOW.md field 'tracker.api_key' or set LINEAR_API_KEY, then re-run 'gh-symphony doctor'.",
      {
        reason: "missing_token" satisfies LinearResolutionReason,
        projectSlug,
        activeStates,
        pickupLabels,
      }
    );
  }

  try {
    const project = await fetchLinearProjectBySlug({
      endpoint: tracker.apiUrl?.trim() || "https://api.linear.app/graphql",
      projectSlug,
      token,
      fetchImpl: input.deps.fetchImpl,
    });

    if (!project) {
      return failCheck(
        "linear_tracker_resolution",
        "Linear tracker resolution",
        `Linear project "${projectSlug}" was not found or is not accessible.`,
        "Confirm the configured Linear API key can read the project, then re-run 'gh-symphony doctor'.",
        {
          reason: "api_error" satisfies LinearResolutionReason,
          projectSlug,
          activeStates,
          pickupLabels,
        }
      );
    }

    return passCheck(
      "linear_tracker_resolution",
      "Linear tracker resolution",
      `Resolved Linear project "${project.name}" (${project.slugId}). ${formatLinearConfigSummary(activeStates, pickupLabels)}`,
      {
        projectId: project.id,
        projectSlug: project.slugId,
        activeStates,
        pickupLabels,
      }
    );
  } catch (error) {
    return failCheck(
      "linear_tracker_resolution",
      "Linear tracker resolution",
      `Failed to resolve configured Linear project "${projectSlug}".`,
      "Confirm the configured Linear API key, tracker endpoint, project slug, and network access, then re-run 'gh-symphony doctor'.",
      {
        reason: "api_error" satisfies LinearResolutionReason,
        projectSlug,
        activeStates,
        pickupLabels,
        error: formatSmokeError(error),
      }
    );
  }
}

function readStringSetting(
  settings: ResolvedManagedProjectSelection["projectConfig"]["tracker"]["settings"],
  key: string
): string | null {
  const value = settings?.[key];
  return typeof value === "string" ? value : null;
}

function readLinearActiveStates(
  settings: ResolvedManagedProjectSelection["projectConfig"]["tracker"]["settings"]
): string[] {
  const value = settings?.activeStates;
  if (Array.isArray(value)) {
    return value.filter(
      (state): state is string =>
        typeof state === "string" && state.trim().length > 0
    );
  }
  if (typeof value === "string") {
    return value
      .split(/\r?\n/)
      .map((state) => state.trim())
      .filter((state) => state.length > 0);
  }
  return [];
}

function readLinearPickupLabels(
  settings: ResolvedManagedProjectSelection["projectConfig"]["tracker"]["settings"]
): { include: string[]; exclude: string[] } {
  const value = settings?.pickupLabels;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { include: [], exclude: [] };
  }
  return {
    include: readStringArraySetting(value, "include"),
    exclude: readStringArraySetting(value, "exclude"),
  };
}

function readStringArraySetting(
  value: Record<string, unknown>,
  key: string
): string[] {
  const field = value[key];
  return Array.isArray(field) ? normalizeLabels(field) : [];
}

function formatLinearConfigSummary(
  activeStates: string[],
  pickupLabels: { include: string[]; exclude: string[] }
): string {
  const labelSummary =
    pickupLabels.include.length > 0 || pickupLabels.exclude.length > 0
      ? `Pickup labels include=[${pickupLabels.include.join(", ") || "none"}], exclude=[${pickupLabels.exclude.join(", ") || "none"}].`
      : "Pickup label filtering is not configured.";
  return `Active states: ${activeStates.join(", ")}. ${labelSummary}`;
}

async function fetchLinearProjectBySlug(input: {
  endpoint: string;
  projectSlug: string;
  token: string;
  fetchImpl: typeof fetch;
}): Promise<{ id: string; name: string; slugId: string } | null> {
  const response = await input.fetchImpl(input.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: input.token,
    },
    body: JSON.stringify({
      query: `query SymphonyLinearDoctorProject($slug: String!) {
  projects(filter: { slugId: { eq: $slug } }, first: 1) {
    nodes {
      id
      name
      slugId
    }
  }
}`,
      variables: { slug: input.projectSlug },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Linear GraphQL request failed with HTTP ${response.status}.`
    );
  }

  const payload = (await response.json()) as {
    data?: {
      projects?: {
        nodes?: Array<{ id?: string; name?: string; slugId?: string }>;
      } | null;
    };
    errors?: Array<{ message?: string }>;
  };
  if (payload.errors?.length) {
    const message =
      payload.errors
        .map((error) => error.message)
        .filter(Boolean)
        .join("; ") || "Unknown Linear GraphQL error";
    throw new Error(`Linear GraphQL request failed: ${message}`);
  }

  const project = payload.data?.projects?.nodes?.[0];
  if (
    !project ||
    typeof project.id !== "string" ||
    typeof project.name !== "string" ||
    typeof project.slugId !== "string"
  ) {
    return null;
  }
  return {
    id: project.id,
    name: project.name,
    slugId: project.slugId,
  };
}

async function buildPriorityMappingChecks(input: {
  auth: ResolvedGitHubAuth | null;
  selection: Awaited<ReturnType<typeof inspectManagedProjectSelection>> | null;
  workflow: WorkflowCheckState;
  projectDetail: ProjectDetail | null;
  projectBindingId: string | null;
  deps: DoctorDependencies;
}): Promise<DoctorCheckResult[]> {
  if (input.workflow.status !== "pass") {
    return [];
  }

  const configDiagnostics = buildPriorityConfigDiagnostics(
    input.workflow.workflow
  );
  const checks = configDiagnostics.map((diagnostic) =>
    warnCheck(
      "priority_mapping",
      diagnostic.title,
      diagnostic.summary,
      diagnostic.remediation,
      diagnostic.details
    )
  );

  const priority = input.workflow.workflow.tracker.priority;
  const parsedWorkflow = input.workflow.workflow;
  if (
    input.workflow.workflow.tracker.kind !== "github-project" ||
    !priority ||
    priority.source === "disabled"
  ) {
    if (checks.length === 0) {
      checks.push(
        passCheck(
          "priority_mapping",
          "Priority mapping",
          priority?.source === "disabled"
            ? "Explicit priority mapping is disabled; dispatch priority resolves to null."
            : "No explicit priority mapping drift checks are required.",
          { source: priority?.source ?? null }
        )
      );
    }
    return checks;
  }

  if (
    !input.auth ||
    !input.selection ||
    input.selection.kind !== "resolved" ||
    !input.projectDetail ||
    !input.projectBindingId
  ) {
    checks.push(
      warnCheck(
        "priority_mapping",
        "Priority mapping drift",
        "Live priority mapping drift checks could not run because GitHub authentication, managed project selection, or project resolution is unavailable.",
        "Fix the prerequisite doctor checks, then re-run 'gh-symphony doctor'.",
        {
          blockedBy: [
            ...(!input.auth ? ["gh_authentication"] : []),
            ...(!input.selection || input.selection.kind !== "resolved"
              ? ["managed_project"]
              : []),
            ...(!input.projectDetail || !input.projectBindingId
              ? ["github_project_resolution"]
              : []),
          ],
        }
      )
    );
    return checks;
  }

  const client = input.deps.createClient(input.auth.token, {
    apiUrl: input.selection.projectConfig.tracker.apiUrl,
  });
  let repositoryLabels: Array<{ repository: string; labels: string[] }> | null =
    priority.source === "labels" ? [] : null;
  if (priority.source === "labels") {
    try {
      repositoryLabels = await Promise.all(
        input.projectDetail.linkedRepositories.map(async (repository) => ({
          repository: `${repository.owner}/${repository.name}`,
          labels: (
            await input.deps.listRepositoryLabels(
              client,
              repository.owner,
              repository.name
            )
          ).map((label) => label.name),
        }))
      );
    } catch (error) {
      checks.push(
        warnCheck(
          "priority_mapping",
          "Priority label drift",
          "Live repository labels could not be read for priority mapping drift checks.",
          "Confirm GitHub token repository access and re-run 'gh-symphony doctor'.",
          { error: formatSmokeError(error) }
        )
      );
      repositoryLabels = null;
    }
  }

  let activeIssues: TrackedIssue[] = [];
  try {
    const trackerConfig = buildGithubTrackerConfig({
      projectConfig: input.selection,
      bindingId: input.projectBindingId,
      token: input.auth.token,
      workflow: input.workflow.workflow,
    });
    activeIssues = (await input.deps.fetchProjectIssues(trackerConfig)).filter(
      (issue) => isActiveSmokeIssue(issue, parsedWorkflow)
    );
  } catch (error) {
    checks.push(
      warnCheck(
        "priority_mapping",
        "Active priority drift",
        "Active issues could not be read for priority mapping drift checks.",
        "Confirm GitHub token scopes, project visibility, and network access, then re-run 'gh-symphony doctor'.",
        { error: formatSmokeError(error) }
      )
    );
  }

  const driftDiagnostics = buildPriorityDriftDiagnostics({
    workflow: parsedWorkflow,
    projectDetail: input.projectDetail,
    repositoryLabels,
    activeIssues,
  });
  checks.push(
    ...driftDiagnostics.map((diagnostic) =>
      warnCheck(
        "priority_mapping",
        diagnostic.title,
        diagnostic.summary,
        diagnostic.remediation,
        diagnostic.details
      )
    )
  );

  if (checks.length === 0) {
    checks.push(
      passCheck(
        "priority_mapping",
        "Priority mapping",
        "Explicit priority mapping matches the live Project/repository state inspected by doctor.",
        { source: priority.source }
      )
    );
  }

  return checks;
}

function isActiveSmokeIssue(
  issue: TrackedIssue,
  workflow: ParsedWorkflow
): boolean {
  const normalized = issue.state.trim().toLowerCase();
  return workflow.lifecycle.activeStates.some(
    (state) => state.trim().toLowerCase() === normalized
  );
}

function selectRepresentativeIssue(
  issues: TrackedIssue[],
  workflow: ParsedWorkflow
): TrackedIssue | null {
  const activeIssues = issues.filter((issue) =>
    isActiveSmokeIssue(issue, workflow)
  );
  activeIssues.sort((a, b) => {
    const left = a.updatedAt ?? a.createdAt ?? "";
    const right = b.updatedAt ?? b.createdAt ?? "";
    return right.localeCompare(left);
  });
  return activeIssues[0] ?? null;
}

function isRepositoryConfigured(
  projectConfig: ResolvedManagedProjectSelection,
  owner: string,
  name: string
): boolean {
  const repositories = [projectConfig.projectConfig.repository].filter(
    (repository): repository is NonNullable<typeof repository> =>
      Boolean(repository?.owner && repository.name)
  );
  const normalizedOwner = owner.trim().toLowerCase();
  const normalizedName = name.trim().toLowerCase();
  return repositories.some(
    (repo) =>
      repo.owner.trim().toLowerCase() === normalizedOwner &&
      repo.name.trim().toLowerCase() === normalizedName
  );
}

async function buildHookChecks(
  repoRoot: string,
  workflow: ParsedWorkflow,
  deps: Pick<DoctorDependencies, "access" | "stat">
): Promise<DoctorCheckResult[]> {
  const hooks = [
    ["after_create", workflow.hooks.afterCreate],
    ["before_run", workflow.hooks.beforeRun],
    ["after_run", workflow.hooks.afterRun],
    ["before_remove", workflow.hooks.beforeRemove],
  ] as const;
  const configured = hooks.filter(([, command]) => command);

  if (configured.length === 0) {
    return [
      passCheck(
        "workflow_hooks",
        "Workflow hook paths",
        "No WORKFLOW.md hooks are configured.",
        { configured: 0 }
      ),
    ];
  }

  const validation = await validateWorkflowHookPaths(
    workflow.hooks,
    { workflowDirectory: repoRoot },
    deps
  );
  const deferredSummary =
    validation.deferred === 0
      ? ""
      : ` ${formatDeferredWorkflowHookPaths(validation.deferred)}`;

  if (validation.problems.length > 0) {
    return [
      failCheck(
        "workflow_hooks",
        "Workflow hook paths",
        `Invalid WORKFLOW.md hook path${validation.problems.length === 1 ? "" : "s"}: ${formatWorkflowHookPathProblems(validation.problems)}.${deferredSummary}`,
        "Create the referenced hook script(s), make them executable, or fix the hook path(s).",
        {
          configured: configured.length,
          pathsChecked: validation.checked.length,
          deferred: validation.deferred,
          unresolved: validation.problems,
          checked: validation.checked,
        }
      ),
    ];
  }

  const pathSummary =
    validation.checked.length === 0
      ? "No hook paths required filesystem validation."
      : `Resolved ${validation.checked.length} executable WORKFLOW.md hook path${validation.checked.length === 1 ? "" : "s"}.`;
  return [
    passCheck(
      "workflow_hooks",
      "Workflow hook paths",
      `${pathSummary}${deferredSummary}`,
      {
        configured: configured.length,
        pathsChecked: validation.checked.length,
        deferred: validation.deferred,
        checked: validation.checked,
      }
    ),
  ];
}

function formatSmokeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const LINEAR_ISSUE_IDENTIFIER_PATTERN = /^[A-Z][A-Z0-9]*-\d+$/;

function parseLinearSmokeIssueIdentifier(value: string): string {
  const identifier = value.trim().toUpperCase();
  if (!LINEAR_ISSUE_IDENTIFIER_PATTERN.test(identifier)) {
    throw new Error("Linear issue identifiers must match TEAM-123.");
  }
  return identifier;
}

function buildSmokeTrackerProject(
  selection: ResolvedManagedProjectSelection
): OrchestratorProjectConfig {
  const project = selection.projectConfig;
  if (!project.repository) {
    throw new Error(
      `Managed project "${selection.projectId}" has no repository mapping.`
    );
  }
  return { ...project, repository: project.repository };
}

async function buildDoctorSmokeChecks(input: {
  auth: ResolvedGitHubAuth | null;
  selection: Awaited<ReturnType<typeof inspectManagedProjectSelection>>;
  workflow: WorkflowCheckState;
  projectDetail: ProjectDetail | null;
  projectBindingId: string | null;
  repoRoot: string;
  options: GlobalOptions;
  parsedArgs: ParsedDoctorArgs;
  deps: DoctorDependencies;
}): Promise<DoctorCheckResult[]> {
  const checks: DoctorCheckResult[] = [];

  if (input.selection.kind !== "resolved") {
    checks.push(
      failCheck(
        "smoke_issue",
        "Smoke target issue",
        "Smoke check could not choose an issue because managed project selection failed.",
        "Fix the managed project selection check first, then re-run 'gh-symphony doctor --smoke'.",
        { blockedBy: "managed_project" }
      )
    );
    return checks;
  }

  const trackerKind = input.selection.projectConfig.tracker.adapter;

  if (trackerKind === "github-project" && !input.auth) {
    checks.push(
      failCheck(
        "smoke_issue",
        "Smoke target issue",
        "Smoke check could not read live issues because GitHub authentication failed.",
        "Fix GitHub authentication first, then re-run 'gh-symphony doctor --smoke'.",
        { blockedBy: "gh_authentication" }
      )
    );
    return checks;
  }

  if (input.workflow.status !== "pass") {
    checks.push(
      failCheck(
        "smoke_issue",
        "Smoke target issue",
        "Smoke check could not read a live issue because WORKFLOW.md is missing or invalid.",
        "Fix WORKFLOW.md first, then re-run 'gh-symphony doctor --smoke'.",
        { blockedBy: "workflow_file" }
      )
    );
    return checks;
  }

  if (
    trackerKind === "github-project" &&
    (!input.projectBindingId || !input.projectDetail)
  ) {
    checks.push(
      failCheck(
        "smoke_issue",
        "Smoke target issue",
        "Smoke check could not read live issues because the GitHub Project binding did not resolve.",
        "Fix the GitHub project resolution check first, then re-run 'gh-symphony doctor --smoke'.",
        { blockedBy: "github_project_resolution" }
      )
    );
    return checks;
  }

  let githubSmoke: {
    trackerConfig: ReturnType<typeof buildGithubTrackerConfig>;
    projectDetail: ProjectDetail;
  } | null = null;
  if (trackerKind === "github-project") {
    // Earlier diagnostics return a failure check for these missing values.
    // Keep this guard to preserve TypeScript's narrowed GitHub-only state.
    if (!input.auth || !input.projectBindingId || !input.projectDetail) {
      return checks;
    }
    githubSmoke = {
      trackerConfig: buildGithubTrackerConfig({
        projectConfig: input.selection,
        bindingId: input.projectBindingId,
        token: input.auth.token,
        workflow: input.workflow.workflow,
      }),
      projectDetail: input.projectDetail,
    };
  }

  let issue: TrackedIssue | null = null;
  if (!githubSmoke) {
    let trackerProject: OrchestratorProjectConfig;
    try {
      trackerProject = buildSmokeTrackerProject(input.selection);
    } catch (error) {
      checks.push(
        failCheck(
          "smoke_issue",
          "Smoke target issue",
          "Smoke check could not read configured tracker issues because the managed project has no repository mapping.",
          "Add a repository mapping to the standalone project WORKFLOW.md and restart the project before re-running the smoke check.",
          { error: formatSmokeError(error) }
        )
      );
      return checks;
    }

    let trackerAdapter: ReturnType<typeof resolveTrackerAdapter>;
    try {
      trackerAdapter = input.deps.resolveTrackerAdapter(
        input.selection.projectConfig.tracker
      );
    } catch (error) {
      checks.push(
        failCheck(
          "smoke_issue",
          "Smoke target issue",
          `Smoke check does not support the "${trackerKind}" tracker adapter.`,
          "Upgrade gh-symphony, or configure a tracker adapter this CLI supports, then re-run the smoke check.",
          { adapter: trackerKind, error: formatSmokeError(error) }
        )
      );
      return checks;
    }
    const trackerDependencies = {
      token:
        trackerKind === "linear"
          ? input.workflow.workflow.tracker.apiKey?.trim() ||
            process.env.LINEAR_API_KEY?.trim()
          : undefined,
      fetchImpl: input.deps.fetchImpl,
    };

    if (input.parsedArgs.issue) {
      let identifier: string;
      try {
        identifier =
          trackerKind === "linear"
            ? parseLinearSmokeIssueIdentifier(input.parsedArgs.issue)
            : input.parsedArgs.issue.trim();
        if (!identifier) {
          throw new Error("Tracker issue identifiers cannot be empty.");
        }
      } catch (error) {
        checks.push(
          failCheck(
            "smoke_issue",
            "Smoke target issue",
            `Smoke check issue reference is invalid for the ${trackerKind} tracker: ${input.parsedArgs.issue}.`,
            trackerKind === "linear"
              ? "Use the expected '--issue TEAM-123' format and re-run the smoke check."
              : "Use an issue identifier supported by the configured tracker and re-run the smoke check.",
            {
              issue: input.parsedArgs.issue,
              ...(trackerKind === "linear"
                ? { expectedFormat: "TEAM-123" }
                : {}),
              error: formatSmokeError(error),
            }
          )
        );
        return checks;
      }

      try {
        [issue] = await trackerAdapter.fetchIssueStatesByIds(
          trackerProject,
          [identifier],
          trackerDependencies
        );
      } catch (error) {
        checks.push(
          failCheck(
            "smoke_issue",
            "Smoke target issue",
            `Smoke check could not read ${trackerKind} issue ${identifier}.`,
            "Confirm tracker credentials, project visibility, and network access, then re-run the smoke check.",
            { issue: identifier, error: formatSmokeError(error) }
          )
        );
        return checks;
      }

      if (!issue) {
        checks.push(
          failCheck(
            "smoke_issue",
            "Smoke target issue",
            `Issue ${identifier} is not in the configured ${trackerKind} project or is not readable.`,
            "Confirm the issue belongs to the configured project and the tracker can read it, then re-run the smoke check.",
            { issue: identifier }
          )
        );
        return checks;
      }
    } else {
      let issues: TrackedIssue[];
      try {
        issues = await trackerAdapter.listIssues(
          trackerProject,
          trackerDependencies
        );
      } catch (error) {
        checks.push(
          failCheck(
            "smoke_issue",
            "Smoke target issue",
            `Smoke check could not read live issues from the configured ${trackerKind} project.`,
            "Confirm tracker credentials, project visibility, and network access, then re-run the smoke check.",
            { error: formatSmokeError(error) }
          )
        );
        return checks;
      }

      issue = selectRepresentativeIssue(issues, input.workflow.workflow);
      if (!issue) {
        checks.push(
          failCheck(
            "smoke_issue",
            "Smoke target issue",
            `No active live issue was found in the configured ${trackerKind} project.`,
            `Move one issue into an active state (${input.workflow.workflow.lifecycle.activeStates.join(", ")}) or re-run with '--issue ${trackerKind === "linear" ? "TEAM-123" : "<issue-id>"}'.`,
            {
              activeStates: input.workflow.workflow.lifecycle.activeStates,
            }
          )
        );
        return checks;
      }
    }
  } else if (input.parsedArgs.issue) {
    let issueRef: ReturnType<typeof parseIssueReference>;
    try {
      issueRef = parseIssueReference(input.parsedArgs.issue);
    } catch (error) {
      checks.push(
        failCheck(
          "smoke_issue",
          "Smoke target issue",
          `Smoke check issue reference is invalid: ${input.parsedArgs.issue}.`,
          "Use the expected '--issue owner/repo#number' format and re-run the smoke check.",
          {
            issue: input.parsedArgs.issue,
            expectedFormat: "owner/repo#number",
            error: formatSmokeError(error),
          }
        )
      );
      return checks;
    }

    if (
      !findLinkedRepository(
        githubSmoke.projectDetail,
        issueRef.owner,
        issueRef.name
      )
    ) {
      checks.push(
        failCheck(
          "project_repository_link",
          "Project repository link",
          `Repository ${issueRef.owner}/${issueRef.name} is not linked to GitHub Project "${githubSmoke.projectDetail.title}".`,
          "Run 'gh-symphony setup' from inside the target repository to regenerate its standalone project workflow.",
          {
            repository: `${issueRef.owner}/${issueRef.name}`,
            projectTitle: githubSmoke.projectDetail.title,
          }
        )
      );
    } else if (
      !isRepositoryConfigured(input.selection, issueRef.owner, issueRef.name)
    ) {
      checks.push(
        failCheck(
          "project_repository_link",
          "Project repository link",
          `Repository ${issueRef.owner}/${issueRef.name} is linked to the GitHub Project but is not configured locally.`,
          "Run 'gh-symphony setup' from the target repository before running 'gh-symphony project start --project-dir <path>'.",
          { repository: `${issueRef.owner}/${issueRef.name}` }
        )
      );
    } else {
      checks.push(
        passCheck(
          "project_repository_link",
          "Project repository link",
          `Repository ${issueRef.owner}/${issueRef.name} is linked to the GitHub Project and configured locally.`,
          { repository: `${issueRef.owner}/${issueRef.name}` }
        )
      );
    }

    try {
      issue = await input.deps.fetchProjectIssue(
        githubSmoke.trackerConfig,
        { owner: issueRef.owner, name: issueRef.name },
        issueRef.number
      );
    } catch (error) {
      checks.push(
        failCheck(
          "smoke_issue",
          "Smoke target issue",
          `Smoke check could not read issue ${issueRef.identifier}.`,
          "Confirm GitHub token scopes, project visibility, and network access, then re-run the smoke check.",
          { issue: issueRef.identifier, error: formatSmokeError(error) }
        )
      );
      return checks;
    }

    if (!issue) {
      checks.push(
        failCheck(
          "smoke_issue",
          "Smoke target issue",
          `Issue ${issueRef.identifier} is not in the configured GitHub Project or is not readable.`,
          "Add the issue to the project, confirm the token can read it, and re-run the smoke check.",
          { issue: issueRef.identifier }
        )
      );
      return checks;
    }
  } else {
    let issues: TrackedIssue[];
    try {
      issues = await input.deps.fetchProjectIssues(githubSmoke.trackerConfig);
    } catch (error) {
      checks.push(
        failCheck(
          "smoke_issue",
          "Smoke target issue",
          `Smoke check could not read live issues from GitHub Project "${githubSmoke.projectDetail.title}".`,
          "Confirm GitHub token scopes, project visibility, and network access, then re-run the smoke check.",
          {
            projectTitle: githubSmoke.projectDetail.title,
            error: formatSmokeError(error),
          }
        )
      );
      return checks;
    }

    issue = selectRepresentativeIssue(issues, input.workflow.workflow);
    if (!issue) {
      checks.push(
        failCheck(
          "smoke_issue",
          "Smoke target issue",
          `No active live issue was found in GitHub Project "${githubSmoke.projectDetail.title}".`,
          `Move one issue into an active state (${input.workflow.workflow.lifecycle.activeStates.join(", ")}) or re-run with '--issue owner/repo#number'.`,
          {
            projectTitle: githubSmoke.projectDetail.title,
            activeStates: input.workflow.workflow.lifecycle.activeStates,
          }
        )
      );
      return checks;
    }
  }

  const repositoryName = `${issue.repository.owner}/${issue.repository.name}`;
  if (
    githubSmoke &&
    !checks.some((check) => check.id === "project_repository_link")
  ) {
    if (
      !findLinkedRepository(
        githubSmoke.projectDetail,
        issue.repository.owner,
        issue.repository.name
      )
    ) {
      checks.push(
        failCheck(
          "project_repository_link",
          "Project repository link",
          `Repository ${repositoryName} is not linked to GitHub Project "${githubSmoke.projectDetail.title}".`,
          "Run 'gh-symphony setup' from inside the target repository to regenerate its standalone project workflow.",
          {
            repository: repositoryName,
            projectTitle: githubSmoke.projectDetail.title,
          }
        )
      );
    } else if (
      !isRepositoryConfigured(
        input.selection,
        issue.repository.owner,
        issue.repository.name
      )
    ) {
      checks.push(
        failCheck(
          "project_repository_link",
          "Project repository link",
          `Repository ${repositoryName} is linked to the GitHub Project but is not configured locally.`,
          "Run 'gh-symphony setup' from the target repository before running 'gh-symphony project start --project-dir <path>'.",
          { repository: repositoryName }
        )
      );
    } else {
      checks.push(
        passCheck(
          "project_repository_link",
          "Project repository link",
          `Repository ${repositoryName} is linked to the GitHub Project and configured locally.`,
          { repository: repositoryName }
        )
      );
    }
  }

  checks.push(
    passCheck(
      "smoke_issue",
      "Smoke target issue",
      `Using live issue ${issue.identifier} (${issue.state}).`,
      {
        issue: issue.identifier,
        state: issue.state,
        source: input.parsedArgs.issue ? "explicit" : "auto",
      }
    )
  );

  try {
    const renderedPrompt = renderIssueWorkflowPreview({
      workflow: input.workflow.workflow,
      issue,
      attempt: null,
    });
    checks.push(
      passCheck(
        "workflow_prompt_render",
        "Workflow prompt render",
        `WORKFLOW.md rendered successfully for ${issue.identifier}.`,
        {
          issue: issue.identifier,
          promptLength: renderedPrompt.length,
          workflowPath: input.workflow.workflowPath,
        }
      )
    );
  } catch (error) {
    checks.push(
      failCheck(
        "workflow_prompt_render",
        "Workflow prompt render",
        `WORKFLOW.md failed to render for ${issue.identifier}.`,
        "Fix the prompt template variables or run 'gh-symphony workflow preview --issue ...' for a detailed preview error.",
        {
          issue: issue.identifier,
          error: error instanceof Error ? error.message : String(error),
        }
      )
    );
  }

  return checks;
}

export async function runDoctorDiagnostics(
  options: GlobalOptions,
  args: string[],
  dependencies: Partial<DoctorDependencies> = {}
): Promise<DoctorReport> {
  const deps = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  const parsedArgs = parseDoctorArgs(args);
  if (parsedArgs.error) {
    throw new Error(`${parsedArgs.error}\n${DOCTOR_USAGE}`);
  }
  const repoRoot = process.cwd();

  const checks: DoctorCheckResult[] = [];
  let auth: ResolvedGitHubAuth | null = null;
  let tokenError: string | null = null;
  let authSource: GitHubAuthSource | null = null;
  let authLogin: string | null = null;
  let envTokenError: string | null = null;
  let resolvedProjectId: string | null = null;
  let resolvedProjectConfig: Awaited<
    ReturnType<typeof inspectManagedProjectSelection>
  > | null = null;
  let resolvedGithubProjectDetail: ProjectDetail | null = null;
  let resolvedGithubProjectBindingId: string | null = null;
  let githubGraphqlEndpoint: ReturnType<
    typeof resolveGitHubGraphqlEndpoint
  > | null = null;
  const envToken = deps.getEnvGitHubToken();
  const runtimeRoot = resolveRuntimeRoot(options.configDir);

  const currentNodeVersion = deps.processVersion;
  const currentNodeMajor = parseMajorNodeVersion(currentNodeVersion);
  if (currentNodeMajor !== null && currentNodeMajor >= MINIMUM_NODE_MAJOR) {
    checks.push(
      passCheck(
        "node_runtime",
        "Node.js runtime",
        `Node.js ${currentNodeVersion} satisfies the minimum supported version ${MINIMUM_NODE_VERSION}.`,
        {
          currentVersion: currentNodeVersion,
          minimumVersion: MINIMUM_NODE_VERSION,
        }
      )
    );
  } else {
    checks.push(
      failCheck(
        "node_runtime",
        "Node.js runtime",
        `Node.js ${currentNodeVersion} does not satisfy the minimum supported version ${MINIMUM_NODE_VERSION}.`,
        `Install Node.js ${MINIMUM_NODE_VERSION} or newer and re-run 'gh-symphony doctor'.`,
        {
          currentVersion: currentNodeVersion,
          minimumVersion: MINIMUM_NODE_VERSION,
        }
      )
    );
  }

  const gitInstallation = await checkGitInstallation(deps);
  if (gitInstallation.installed) {
    checks.push(
      passCheck(
        "git_installation",
        "Git installation",
        `Git is installed: ${gitInstallation.version}.`,
        { version: gitInstallation.version }
      )
    );
  } else {
    checks.push(
      failCheck(
        "git_installation",
        "Git installation",
        gitInstallation.error
          ? `Git could not be executed successfully from PATH: ${gitInstallation.error}.`
          : "Git could not be found on PATH.",
        "Install Git, confirm 'git --version' works in this shell, and re-run 'gh-symphony doctor'.",
        gitInstallation.error ? { error: gitInstallation.error } : undefined
      )
    );
  }

  const ghInstalled = deps.checkGhInstalled();
  if (ghInstalled) {
    checks.push(
      passCheck(
        "gh_installation",
        "gh CLI installation",
        "gh CLI is installed."
      )
    );
  } else if (envToken) {
    checks.push(
      passCheck(
        "gh_installation",
        "gh CLI installation",
        "gh CLI is not installed, but GITHUB_GRAPHQL_TOKEN is configured so gh is optional.",
        { authSource: "env" }
      )
    );
  } else {
    checks.push(
      failCheck(
        "gh_installation",
        "gh CLI installation",
        "gh CLI is not installed.",
        "Install GitHub CLI from https://cli.github.com and re-run 'gh-symphony doctor'."
      )
    );
  }

  resolvedProjectConfig = await deps.inspectManagedProjectSelection({
    configDir: options.configDir,
    requestedProjectId: parsedArgs.projectId,
  });
  if (resolvedProjectConfig.kind === "resolved") {
    resolvedProjectId = resolvedProjectConfig.projectId;
    checks.push(
      passCheck(
        "managed_project",
        "Managed project selection",
        `Resolved managed project "${resolvedProjectConfig.projectId}".`,
        {
          projectId: resolvedProjectConfig.projectId,
          workspaceDir: resolvedProjectConfig.projectConfig.workspaceDir,
        }
      )
    );

    if (resolvedProjectConfig.projectConfig.tracker.adapter !== "linear") {
      githubGraphqlEndpoint = resolveGitHubGraphqlEndpoint({
        trackerApiUrl: resolvedProjectConfig.projectConfig.tracker.apiUrl,
        envApiUrl: process.env.GITHUB_GRAPHQL_API_URL,
      });
      checks.push(buildGitHubGraphqlEndpointCheck(githubGraphqlEndpoint));
    }
  }

  const externalWorkflowPath =
    resolvedProjectConfig.kind === "resolved" &&
    resolvedProjectConfig.projectConfig.workflowSource?.path
      ? resolvedProjectConfig.projectConfig.workflowSource.path
      : parsedArgs.projectDir
        ? join(parsedArgs.projectDir, "WORKFLOW.md")
        : null;
  const projectDir =
    resolvedProjectConfig.kind === "resolved"
      ? resolveManagedProjectDirectory(
          resolvedProjectConfig.projectConfig,
          runtimeRoot
        )
      : (parsedArgs.projectDir ?? process.cwd());
  const workflowEnv = resolveWorkflowEnvironment(projectDir);
  const workflow = await checkWorkflow(
    process.cwd(),
    deps,
    externalWorkflowPath,
    workflowEnv
  );

  const ghHostname = githubGraphqlEndpoint?.ghHostname;
  const ghAuth = ghInstalled
    ? deps.checkGhAuthenticated({ hostname: ghHostname })
    : { authenticated: false };
  const ghScopes =
    ghInstalled && ghAuth.authenticated
      ? deps.checkGhScopes({ hostname: ghHostname })
      : { valid: false, missing: [...REQUIRED_GH_SCOPES], scopes: [] };
  const ghHostnameArg = ghHostname ? ` --hostname ${ghHostname}` : "";
  const ghLoginCommand = `gh auth login --scopes ${REQUIRED_GH_SCOPES.join(",")}${ghHostnameArg}`;
  const ghRefreshCommand = `gh auth refresh --scopes ${REQUIRED_GH_SCOPES.join(",")}${ghHostnameArg}`;

  if (envToken) {
    try {
      auth = await deps.validateGitHubToken(envToken, "env", {
        apiUrl: githubGraphqlEndpoint?.resolvedEndpoint,
      });
    } catch (error) {
      envTokenError =
        error instanceof Error
          ? error.message
          : "Unknown token validation error.";
    }
  }

  if (!auth && ghInstalled && ghAuth.authenticated && ghScopes.valid) {
    try {
      const ghToken = deps.getGhToken({
        allowEnv: false,
        hostname: ghHostname,
      });
      auth = await deps.validateGitHubToken(ghToken, "gh", {
        apiUrl: githubGraphqlEndpoint?.resolvedEndpoint,
      });
    } catch (error) {
      tokenError =
        error instanceof Error
          ? error.message
          : "Unknown token retrieval error.";
    }
  }

  if (auth) {
    authSource = auth.source;
    authLogin = auth.login;
    checks.push(
      passCheck(
        "gh_authentication",
        "GitHub authentication",
        `Using ${formatAuthSource(auth.source)} as ${auth.login}.`,
        { authSource: auth.source, login: auth.login }
      )
    );
  } else if (envTokenError) {
    checks.push(
      failCheck(
        "gh_authentication",
        "GitHub authentication",
        "Configured GITHUB_GRAPHQL_TOKEN could not be used.",
        `${envTokenError} Fix GITHUB_GRAPHQL_TOKEN or configure gh auth, then re-run the doctor command.`,
        { authSource: "env", error: envTokenError }
      )
    );
  } else {
    checks.push(
      failCheck(
        "gh_authentication",
        "GitHub authentication",
        "gh auth status failed or no GitHub login is configured.",
        `Run '${ghLoginCommand}' and re-run the doctor command.`
      )
    );
  }

  if (auth) {
    checks.push(
      passCheck(
        "gh_scopes",
        "GitHub token scopes",
        `Required scopes are present via ${formatAuthSource(auth.source)}: ${REQUIRED_GH_SCOPES.join(", ")}.`,
        { authSource: auth.source, scopes: auth.scopes }
      )
    );
  } else if (envTokenError) {
    checks.push(
      failCheck(
        "gh_scopes",
        "GitHub token scopes",
        envTokenError,
        "Update GITHUB_GRAPHQL_TOKEN to include repo, read:org, and project, or configure gh auth with the same scopes.",
        { authSource: "env" }
      )
    );
  } else {
    const missingScopes =
      ghInstalled && ghAuth.authenticated
        ? ghScopes.missing
        : [...REQUIRED_GH_SCOPES];
    checks.push(
      failCheck(
        "gh_scopes",
        "GitHub token scopes",
        `Missing required scopes: ${missingScopes.join(", ")}.`,
        `Run '${ghRefreshCommand}' and confirm 'gh auth status${ghHostnameArg}' shows the updated scopes.`,
        { missing: missingScopes, scopes: ghScopes.scopes }
      )
    );
  }

  const checkAllRuntimes =
    workflow.status === "pass" &&
    (Object.keys(workflow.workflow.runtimeProfiles).length > 0 ||
      (workflow.workflow.runtime?.kind === "custom" &&
        !!workflow.workflow.runtime.auth.env));
  if (workflow.status === "pass") {
    if (checkAllRuntimes) {
      const cwd = dirname(workflow.workflowPath);
      const parsed = workflow.workflow;
      checks.push(
        ...(await checkRuntimeProfiles(parsed, workflowEnv, cwd, deps))
      );
      let includeMcpConfig = true;
      for (const [profile, runtime] of Object.entries({
        default: parsed.runtime,
        ...parsed.runtimeProfiles,
      })) {
        if (
          runtime
            ? runtime.kind !== "claude-print"
            : !isClaudeRuntimeCommand(parsed.agentCommand)
        )
          continue;
        const preflight = await runClaudePreflight(
          {
            cwd,
            env: workflowEnv,
            projectDir,
            executable: runtime?.command,
            versionTimeoutMs: CLAUDE_VERSION_TIMEOUT_MS,
            command: parsed.agentCommand,
            includeMcpConfig,
            authMode: runtime?.isolation.bare
              ? "api-key-required"
              : "local-or-api-key",
          },
          deps
        );
        includeMcpConfig = false;
        for (const check of preflight.checks) {
          // runtime_auth already covers keys, provider tokens and local logins.
          if (check.id === "anthropic_api_key") continue;
          checks.push(
            toDoctorClaudeCheck(
              check.id === "claude_mcp_config"
                ? check
                : {
                    ...check,
                    summary: `[${profile}] ${check.summary}`,
                    details: { ...check.details, profile },
                  }
            )
          );
        }
      }
    }
    const profileNames = profileAuthEnvironmentNames(workflow.workflow);
    for (const [profile, runtime] of Object.entries({
      default: workflow.workflow.runtime,
      ...workflow.workflow.runtimeProfiles,
    })) {
      const withheld = withheldRuntimeEnvironmentNames(
        runtime,
        profileNames,
        workflowEnv
      );
      if (withheld.length) {
        checks.push(
          passCheck(
            "runtime_profile",
            "Runtime credential isolation",
            `[${profile}] Withheld environment variables: ${withheld.join(", ")}.`,
            { profile, withheld }
          )
        );
      }
    }
    for (const diagnostic of buildRuntimeDiagnostics(workflow.workflow)) {
      checks.push(
        warnCheck(
          "runtime_profile",
          diagnostic.title,
          diagnostic.summary,
          diagnostic.remediation,
          diagnostic.details
        )
      );
    }
  }

  function buildReport(): DoctorReport {
    return {
      ok: checks.every((check) => check.status !== "fail"),
      checkedAt: new Date().toISOString(),
      configDir: options.configDir,
      projectId: resolvedProjectId,
      authSource,
      authLogin,
      checks,
    };
  }

  if (resolvedProjectConfig.kind !== "resolved") {
    const unregistered =
      resolvedProjectConfig.kind === "missing_global_config" ||
      resolvedProjectConfig.kind === "no_projects";
    // Explicit targets and live probes still require a registered project.
    if (
      !parsedArgs.projectId &&
      !parsedArgs.smoke &&
      !parsedArgs.otlpProbe &&
      !parsedArgs.bundle &&
      unregistered &&
      (workflow.status === "pass" || workflow.reason === "missing")
    ) {
      if (workflow.status === "fail") {
        return { ...buildReport(), nextStep: "setup" };
      }
      const workflowChecks = [
        ...(await buildHookChecks(
          dirname(workflow.workflowPath),
          workflow.workflow,
          deps
        )),
        ...(checkAllRuntimes
          ? []
          : [await checkRuntimeCommand(workflow.command, deps)]),
      ];
      const failures = workflowChecks.filter(
        (check) => check.status === "fail"
      );
      if (failures.length > 0) {
        checks.push(...failures);
        return buildReport();
      }
      const report = buildReport();
      if (checkAllRuntimes && !report.ok) return report;
      return { ...report, nextStep: "project start --once" };
    }

    const recovery =
      workflow.status === "pass" ? "project start --once" : "setup";
    const invalid = workflow.status === "fail" && workflow.reason === "invalid";
    const command = formatGhSymphonyCommand(
      projectRecoveryArgs(workflow.status === "pass", parsedArgs.projectDir),
      deps,
      options
    );
    checks.push(
      failCheck(
        "managed_project",
        "Managed project selection",
        unregistered
          ? "No standalone project configuration found for this folder."
          : resolvedProjectConfig.message,
        invalid
          ? workflow.remediation
          : recovery === "project start --once"
            ? `Run ${command} from the project folder to refresh its configuration.`
            : `Check the project selection or run ${command} in a new project folder.`,
        {
          recovery: invalid ? "manual" : recovery,
          projectDir: parsedArgs.projectDir,
          reason: resolvedProjectConfig.kind,
          ...(resolvedProjectConfig.projectId
            ? { projectId: resolvedProjectConfig.projectId }
            : {}),
        }
      )
    );
  } else if (auth) {
    const repository = resolvedProjectConfig.projectConfig.repository;
    if (repository) {
      const client = deps.createClient(auth.token, {
        apiUrl: githubGraphqlEndpoint?.resolvedEndpoint,
      });
      checks.push(await checkRequiredChecks(client, repository));
    }
  }

  if (
    resolvedProjectConfig.kind === "resolved" &&
    resolvedProjectConfig.projectConfig.tracker.adapter === "linear"
  ) {
    checks.push(
      await checkLinearTrackerResolution({
        projectConfig: resolvedProjectConfig,
        token:
          workflow.status === "pass" ? workflow.workflow.tracker.apiKey : null,
        deps,
      })
    );
  } else if (resolvedProjectConfig.kind === "resolved" && !auth) {
    checks.push(
      failCheck(
        "github_project_resolution",
        "GitHub project resolution",
        tokenError
          ? "GitHub project resolution could not run because the GitHub token could not be retrieved."
          : envTokenError
            ? "GitHub project resolution could not run because the configured GITHUB_GRAPHQL_TOKEN could not be used."
            : "GitHub project resolution could not run because authentication failed.",
        tokenError
          ? "Check the local keychain or environment used by 'gh auth token', then re-run 'gh-symphony doctor'."
          : envTokenError
            ? "Fix GITHUB_GRAPHQL_TOKEN or gh authentication first, then re-run 'gh-symphony doctor'."
            : "Fix the GitHub authentication check first, then re-run 'gh-symphony doctor'.",
        tokenError || envTokenError
          ? {
              error: tokenError ?? envTokenError,
              ...(authSource ? { authSource } : {}),
            }
          : undefined
      )
    );
  } else if (
    resolvedProjectConfig.kind === "resolved" &&
    !readGitHubProjectBinding(resolvedProjectConfig.projectConfig)
  ) {
    checks.push(
      failCheck(
        "github_project_resolution",
        "GitHub project resolution",
        `Managed project "${resolvedProjectConfig.projectId}" is not bound to a GitHub Project.`,
        "Run 'gh-symphony setup' to select a valid GitHub Project binding and regenerate the standalone project workflow.",
        {
          reason: "missing_binding" satisfies ProjectResolutionReason,
          projectId: resolvedProjectConfig.projectId,
        }
      )
    );
  } else if (
    auth &&
    resolvedProjectConfig.kind === "resolved" &&
    readGitHubProjectBinding(resolvedProjectConfig.projectConfig)
  ) {
    try {
      const bindingId = readGitHubProjectBinding(
        resolvedProjectConfig.projectConfig
      );
      if (!bindingId) {
        throw new Error("Managed project is not bound to a GitHub Project.");
      }
      resolvedGithubProjectBindingId = bindingId;
      const client = deps.createClient(auth.token, {
        apiUrl: githubGraphqlEndpoint?.resolvedEndpoint,
      });
      const detail = await deps.getProjectDetail(client, bindingId);
      resolvedGithubProjectDetail = detail;
      checks.push(
        passCheck(
          "github_project_resolution",
          "GitHub project resolution",
          `Resolved GitHub Project "${detail.title}".`,
          {
            bindingId: resolvedGithubProjectBindingId,
            url: detail.url,
          }
        )
      );
    } catch (error) {
      const message =
        error instanceof GitHubApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Unknown GitHub API error.";
      checks.push(
        failCheck(
          "github_project_resolution",
          "GitHub project resolution",
          `Failed to resolve configured project binding '${resolvedGithubProjectBindingId}'.`,
          "Run 'gh-symphony setup' to select a valid GitHub Project and regenerate the standalone project workflow.",
          {
            reason: "api_error" satisfies ProjectResolutionReason,
            bindingId: resolvedGithubProjectBindingId,
            error: message,
          }
        )
      );
    }
  } else {
    checks.push(
      failCheck(
        "github_project_resolution",
        "GitHub project resolution",
        "GitHub project resolution could not run because managed project selection failed.",
        "Fix the managed project selection check first, then re-run 'gh-symphony doctor'.",
        {
          reason: "selection_failed" satisfies ProjectResolutionReason,
        }
      )
    );
  }

  const configDirState = await inspectPathState(options.configDir, deps);
  checks.push(
    buildPathCheck(
      "config_directory",
      "Config directory",
      options.configDir,
      configDirState,
      formatEnsureDirectoryCommand(options.configDir, deps.platform),
      `Ensure your user can write to '${options.configDir}'.`
    )
  );

  const runtimeRootState = await inspectPathState(runtimeRoot, deps);
  checks.push(
    buildPathCheck(
      "runtime_root",
      "Runtime root",
      runtimeRoot,
      runtimeRootState,
      formatEnsureDirectoryCommand(runtimeRoot, deps.platform),
      `Ensure your user can write to '${runtimeRoot}'.`
    )
  );

  if (resolvedProjectConfig.kind === "resolved") {
    const workspaceDir = resolvedProjectConfig.projectConfig.workspaceDir;
    const workspaceState = await inspectPathState(workspaceDir, deps);
    checks.push(
      buildPathCheck(
        "workspace_root",
        "Workspace root",
        workspaceDir,
        workspaceState,
        formatEnsureDirectoryCommand(workspaceDir, deps.platform),
        "Update WORKFLOW.md workspace.root to a writable path, run 'gh-symphony project start --project-dir <path>' to refresh the project, or fix the filesystem permissions."
      )
    );
  } else {
    checks.push(
      failCheck(
        "workspace_root",
        "Workspace root",
        "Workspace root could not be checked because no managed project was resolved.",
        "Fix the managed project selection check first, then re-run 'gh-symphony doctor'.",
        { blockedBy: "managed_project" }
      )
    );
  }

  if (workflow.status === "pass") {
    try {
      const details = await inspectOtlp(
        workflow.workflow.observability?.otlp,
        resolvedProjectConfig.kind === "resolved"
          ? resolveManagedProjectEnvironment(
              resolvedProjectConfig.projectConfig,
              runtimeRoot
            )
          : process.env,
        parsedArgs.otlpProbe,
        // Preserve injected test transports; production probes own their sockets.
        deps.fetchImpl === fetch ? undefined : deps.fetchImpl,
        {
          trackerSecretNames: [
            ...(resolveWorkflowConfigTrackerAdapter(
              workflow.workflow.tracker.kind ?? ""
            )?.secretEnvironmentNames() ?? []),
            ...(resolvedProjectConfig.kind === "resolved"
              ? resolveTrackerAdapter(
                  resolvedProjectConfig.projectConfig.tracker
                ).secretEnvironmentNames()
              : []),
          ],
          defaultRuntimeAuthNames: workflow.workflow.defaultRuntimeAuthNames,
          runtimeProfiles: workflow.workflow.runtimeProfiles,
          runtime: workflow.workflow.runtime,
          resourceIdentity: {
            "service.version": __CLI_VERSION__,
            ...(resolvedProjectConfig.kind === "resolved"
              ? {
                  "symphony.project.id":
                    resolvedProjectConfig.projectConfig.projectId,
                  "symphony.project.slug":
                    resolvedProjectConfig.projectConfig.slug,
                  "symphony.tracker.kind":
                    resolvedProjectConfig.projectConfig.tracker.adapter,
                }
              : {}),
          },
        }
      );
      const failed = Object.values(details.probe).some(
        (value) => !/^HTTP 2\d\d$/.test(value)
      );
      const discarded = (
        details.configuration.discardedEnvironmentResources ?? []
      )
        .map(
          ({ key, reason }) => `Discarded ambient resource ${key}: ${reason}.`
        )
        .join(" ");
      checks.push(
        failed
          ? warnCheck(
              "otlp",
              "OTLP configuration",
              `Configuration valid; connectivity probe did not succeed. HTTP success does not prove Collector receipt. ${discarded}`,
              undefined,
              details
            )
          : passCheck(
              "otlp",
              "OTLP configuration",
              details.configuration.enabled
                ? `Enabled configuration valid. Probe HTTP success does not prove Collector receipt. ${discarded}`
                : "Disabled; no OTLP connection attempted.",
              details
            )
      );
    } catch (error) {
      checks.push(
        failCheck(
          "otlp",
          "OTLP configuration",
          "OTLP configuration is invalid.",
          otlpValidationRemediation(error)
        )
      );
    }
    checks.push(
      ...(await buildHookChecks(
        dirname(workflow.workflowPath),
        workflow.workflow,
        deps
      ))
    );
  }

  const checkTrackerPayloads = async (path: string, markdown?: string) => {
    for (const warning of await trackerPayloadDiagnostics(path, markdown)) {
      checks.push(
        warnCheck(
          "tracker_state_comment_body_retired",
          warning.title,
          warning.summary,
          warning.remediation,
          warning.details
        )
      );
    }
  };
  if (workflow.status === "pass") {
    await checkTrackerPayloads(workflow.workflowPath, workflow.markdown);
  }

  if (
    workflow.status === "pass" &&
    externalWorkflowPath &&
    resolvedProjectConfig.kind === "resolved"
  ) {
    const repository = resolvedProjectConfig.projectConfig.repository;
    const store = createStore(runtimeRoot);
    const [issueWorkspaces, allRuns] = await Promise.all([
      store.loadIssueWorkspaces(resolvedProjectConfig.projectId),
      store.loadAllRuns(),
    ]);
    const repositoryDirectory = repository
      ? await resolveWorkflowRepositoryDirectory({
          repository,
          issueWorkspaces,
          runs: allRuns.filter(
            (run) => run.projectId === resolvedProjectConfig.projectId
          ),
          baseDirectory: repoRoot,
        })
      : null;
    if (repositoryDirectory) {
      const repositoryWorkflow = join(repositoryDirectory, "WORKFLOW.md");
      if (repositoryWorkflow !== workflow.workflowPath)
        await checkTrackerPayloads(repositoryWorkflow);
      const repositoryExtension = workflow.workflow.repository;
      const baseRef =
        repositoryExtension &&
        typeof repositoryExtension === "object" &&
        typeof repositoryExtension.base_branch === "string"
          ? repositoryExtension.base_branch
          : null;
      const identity = await inspectWorkflowSourceIdentity({
        workflowPath: workflow.workflowPath,
        repositoryDirectory,
        baseRef,
      });
      const details = { ...identity };
      if (identity.relationship === "stale-copy") {
        checks.push(
          warnCheck(
            "workflow_source_identity",
            "Project workflow source identity",
            `Project WORKFLOW.md is a diverged copy: loaded ${identity.contentRevision}, while committed ${identity.repositoryRef} is ${identity.repositoryRevision}.`,
            `Replace ${identity.path} with a symlink to ${identity.repositoryPath}, or refresh the copy after reviewing the committed policy.`,
            details
          )
        );
      } else if (identity.relationship === "unavailable") {
        checks.push(
          warnCheck(
            "workflow_source_identity",
            "Project workflow source identity",
            `Project WORKFLOW.md source identity could not be determined (${identity.contentRevision ?? "revision unavailable"}); committed ${identity.repositoryRef ?? "workflow ref"} was not readable.`,
            `Ensure ${identity.repositoryPath ?? "the configured repository"} is a local Git checkout with ${identity.repositoryRef ?? "the configured base branch"} and a committed WORKFLOW.md.`,
            details
          )
        );
      } else {
        checks.push(
          passCheck(
            "workflow_source_identity",
            "Project workflow source identity",
            identity.relationship === "independent"
              ? `Project WORKFLOW.md is an independent policy (${identity.contentRevision}); it does not match reachable repository WORKFLOW.md history.`
              : identity.relationship === "no-repository-policy"
                ? `Project WORKFLOW.md is an independent policy (${identity.contentRevision}); the configured repository has no committed WORKFLOW.md at ${identity.repositoryRef}.`
                : `Project WORKFLOW.md source is ${identity.relationship} (${identity.contentRevision ?? "revision unavailable"}).`,
            details
          )
        );
      }
    } else {
      checks.push(
        warnCheck(
          "workflow_source_identity",
          "Project workflow source identity",
          "Project WORKFLOW.md source identity could not be determined because no configured repository checkout was found.",
          "Run the project so it creates a local issue workspace, or configure repository.path with a local Git checkout.",
          {
            relationship: "unavailable",
            contentRevision: null,
            repositoryPath: null,
            repositoryRef: null,
            repositoryCommit: null,
            repositoryRevision: null,
            matchedRepositoryCommit: null,
          }
        )
      );
    }
  }

  if (workflow.status === "pass") {
    checks.push(
      passCheck(
        "workflow_file",
        externalWorkflowPath ? "Project WORKFLOW.md" : "Repository WORKFLOW.md",
        `WORKFLOW.md parsed successfully (${workflow.format}).`,
        { path: workflow.workflowPath, format: workflow.format }
      )
    );
  } else {
    checks.push(
      failCheck(
        "workflow_file",
        externalWorkflowPath ? "Project WORKFLOW.md" : "Repository WORKFLOW.md",
        workflow.summary,
        workflow.remediation,
        {
          path: workflow.workflowPath,
          reason: workflow.reason,
          ...(workflow.error ? { error: workflow.error } : {}),
        }
      )
    );
  }

  if (workflow.status === "pass") {
    if (!checkAllRuntimes) {
      checks.push(await checkRuntimeCommand(workflow.command, deps));
    }

    if (!checkAllRuntimes && isClaudeRuntimeCommand(workflow.command)) {
      const claudePreflight = await runClaudePreflight(
        {
          cwd: process.cwd(),
          env: workflowEnv,
          projectDir,
          versionTimeoutMs: CLAUDE_VERSION_TIMEOUT_MS,
          command: resolveClaudeCommandBinary(workflow.command) ?? undefined,
          includeGhAuth: false,
        },
        {
          execFileSync: deps.execFileSync,
          readFile: deps.readFile,
          access: deps.access,
          platform: deps.platform,
        }
      );
      checks.push(...claudePreflight.checks.map(toDoctorClaudeCheck));
    }
  } else {
    checks.push(
      failCheck(
        "runtime_command",
        "Runtime command detection",
        "Runtime command detection could not run because WORKFLOW.md is missing or invalid.",
        "Fix the WORKFLOW.md check first so the configured runtime command can be validated.",
        { blockedBy: "workflow_file" }
      )
    );
  }

  checks.push(
    ...(workflow.status === "fail" && workflow.migration
      ? buildProviderDeprecationDiagnostics(workflow.migration).map(
          (diagnostic) =>
            failCheck(
              "provider_deprecation",
              diagnostic.title,
              diagnostic.summary,
              diagnostic.remediation ??
                "Move the flat keys into tracker.provider.",
              diagnostic.details
            )
        )
      : []),
    ...(workflow.status === "pass"
      ? buildStateConcurrencyDiagnostics(workflow.workflow).map((diagnostic) =>
          warnCheck(
            "state_concurrency",
            diagnostic.title,
            diagnostic.summary,
            diagnostic.remediation,
            diagnostic.details
          )
        )
      : []),
    ...(await buildPriorityMappingChecks({
      auth,
      selection: resolvedProjectConfig,
      workflow,
      projectDetail: resolvedGithubProjectDetail,
      projectBindingId: resolvedGithubProjectBindingId,
      deps,
    }))
  );

  if (parsedArgs.smoke) {
    checks.push(
      ...(await buildDoctorSmokeChecks({
        auth,
        selection: resolvedProjectConfig,
        workflow,
        projectDetail: resolvedGithubProjectDetail,
        projectBindingId: resolvedGithubProjectBindingId,
        repoRoot,
        options,
        parsedArgs,
        deps,
      }))
    );
  }

  return buildReport();
}

function isInteractiveTerminal(
  deps: Pick<DoctorDependencies, "stdinIsTTY" | "stdoutIsTTY">
): boolean {
  return deps.stdinIsTTY && deps.stdoutIsTTY;
}

function runCliRemediation(
  title: string,
  checkId: DoctorCheckId,
  args: string[],
  deps: Pick<
    DoctorDependencies,
    | "spawnSync"
    | "execPath"
    | "cliArgv"
    | "stdinIsTTY"
    | "stdoutIsTTY"
    | "platform"
  >,
  options: Pick<GlobalOptions, "configDir">,
  interactive: boolean,
  details?: Record<string, unknown>
): DoctorRemediationStep {
  const command = formatGhSymphonyCommand(args, deps, options);

  if (!interactive) {
    return remediationStep(
      `remediate_${checkId}`,
      checkId,
      title,
      "manual",
      `Interactive terminal not available. Run this command manually: ${command}.`,
      command,
      details
    );
  }

  const cliEntry = deps.cliArgv[1];
  if (!cliEntry) {
    return remediationStep(
      `remediate_${checkId}`,
      checkId,
      title,
      "manual",
      `Could not determine the current CLI entrypoint. Run this command manually: ${command}.`,
      command,
      details
    );
  }

  const result = deps.spawnSync(
    deps.execPath,
    [cliEntry, "--config", options.configDir, ...args],
    {
      stdio: "inherit",
    }
  );
  if ((result.status ?? 1) === 0) {
    return remediationStep(
      `remediate_${checkId}`,
      checkId,
      title,
      "applied",
      `Executed: ${command}.`,
      command,
      details
    );
  }

  return remediationStep(
    `remediate_${checkId}`,
    checkId,
    title,
    "manual",
    `Failed to complete this command automatically. Re-run it manually: ${command}.`,
    command,
    details
  );
}

async function ensureDirectoryRemediation(
  check: DoctorCheckResult,
  deps: Pick<DoctorDependencies, "mkdir" | "access" | "stat" | "platform">
): Promise<DoctorRemediationStep> {
  const pathValue =
    typeof check.details?.path === "string" ? check.details.path : null;
  const reason =
    typeof check.details?.reason === "string" ? check.details.reason : null;
  const command =
    pathValue === null
      ? undefined
      : formatEnsureDirectoryCommand(pathValue, deps.platform);

  if (!pathValue) {
    return remediationStep(
      `remediate_${check.id}`,
      check.id,
      check.title,
      "manual",
      "No filesystem path was recorded for this failing check.",
      command
    );
  }

  if (reason === "not_directory") {
    return remediationStep(
      `remediate_${check.id}`,
      check.id,
      check.title,
      "manual",
      `A file already exists at '${pathValue}'. Remove or move it before creating the directory.`,
      command,
      { path: pathValue }
    );
  }

  try {
    await deps.mkdir(pathValue, { recursive: true });
    await deps.access(pathValue, constants.W_OK);
    const target = await deps.stat(pathValue);
    if (!target.isDirectory()) {
      return remediationStep(
        `remediate_${check.id}`,
        check.id,
        check.title,
        "manual",
        `Created path '${pathValue}', but it is not a directory.`,
        command,
        { path: pathValue }
      );
    }

    return remediationStep(
      `remediate_${check.id}`,
      check.id,
      check.title,
      "applied",
      `Ensured writable directory '${pathValue}'.`,
      command,
      { path: pathValue }
    );
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "unknown error";
    const summary =
      reason === "not_writable"
        ? `Directory '${pathValue}' exists but is not writable. Update its permissions or choose a writable location: ${errorMessage}.`
        : `Failed to create '${pathValue}' automatically: ${errorMessage}.`;
    return remediationStep(
      `remediate_${check.id}`,
      check.id,
      check.title,
      "manual",
      summary,
      command,
      { path: pathValue }
    );
  }
}

async function runDoctorFixes(
  report: DoctorReport,
  deps: DoctorDependencies,
  options: Pick<GlobalOptions, "configDir" | "json">
): Promise<DoctorRemediationStep[]> {
  const steps: DoctorRemediationStep[] = [];
  const interactive = !options.json && isInteractiveTerminal(deps);
  function recoverProject(details?: Record<string, unknown>) {
    const refresh = details?.recovery === "project start --once";
    // Never start the current folder on behalf of another project.
    const matchesFolder =
      typeof details?.projectId === "string" &&
      details.projectId === standaloneProjectId(process.cwd());
    const title = refresh
      ? "Refresh standalone project configuration (may start workers on ready issues)"
      : "Standalone project setup";
    if (details?.recovery === "manual") {
      return remediationStep(
        "remediate_managed_project",
        "managed_project",
        "Standalone project recovery",
        "manual",
        "Correct WORKFLOW.md before recovering the project."
      );
    }
    const args = projectRecoveryArgs(refresh, details?.projectDir);
    if (
      (refresh && !matchesFolder) ||
      (!refresh && details?.projectDir && details.projectDir !== process.cwd())
    ) {
      return remediationStep(
        "remediate_managed_project",
        "managed_project",
        title,
        "manual",
        "Run this command from the selected project folder.",
        formatGhSymphonyCommand(args, deps, options),
        details
      );
    }
    return runCliRemediation(
      title,
      "managed_project",
      args,
      deps,
      options,
      interactive,
      details
    );
  }
  const failed = new Map(
    report.checks
      .filter((check) => check.status === "fail")
      .map((check) => [check.id, check] as const)
  );

  for (const check of report.checks) {
    if (check.status !== "fail") {
      continue;
    }

    switch (check.id) {
      case "gh_installation":
        steps.push(
          remediationStep(
            "remediate_gh_installation",
            check.id,
            check.title,
            "manual",
            "Install GitHub CLI first. Automatic installation is not attempted by doctor.",
            "https://cli.github.com"
          )
        );
        break;
      case "gh_authentication": {
        if (failed.has("gh_installation")) {
          steps.push(
            remediationStep(
              "remediate_gh_authentication",
              check.id,
              check.title,
              "skipped",
              "Skipped because gh CLI is not installed."
            )
          );
          break;
        }
        const result = deps.runGhAuthLogin({
          spawnImpl: deps.spawnSync,
          interactive,
        });
        steps.push(
          remediationStep(
            "remediate_gh_authentication",
            check.id,
            check.title,
            result.status,
            result.summary,
            result.command
          )
        );
        break;
      }
      case "gh_scopes": {
        if (failed.has("gh_installation") || failed.has("gh_authentication")) {
          steps.push(
            remediationStep(
              "remediate_gh_scopes",
              check.id,
              check.title,
              "skipped",
              "Skipped because gh installation/authentication must be fixed first."
            )
          );
          break;
        }
        const result = deps.runGhAuthRefresh({
          spawnImpl: deps.spawnSync,
          interactive,
        });
        steps.push(
          remediationStep(
            "remediate_gh_scopes",
            check.id,
            check.title,
            result.status,
            result.summary,
            result.command,
            check.details
          )
        );
        break;
      }
      case "managed_project":
        steps.push(recoverProject(check.details));
        break;
      case "github_project_resolution": {
        if (failed.has("managed_project")) {
          steps.push(
            remediationStep(
              "remediate_github_project_resolution",
              check.id,
              check.title,
              "skipped",
              "Skipped because managed project selection must be fixed first."
            )
          );
          break;
        }
        const reason =
          typeof check.details?.reason === "string"
            ? check.details.reason
            : null;
        if (reason === "missing_binding" || reason === "api_error") {
          steps.push(
            runCliRemediation(
              "GitHub project binding setup",
              check.id,
              ["setup"],
              deps,
              options,
              interactive,
              check.details
            )
          );
          break;
        }
        steps.push(
          remediationStep(
            "remediate_github_project_resolution",
            check.id,
            check.title,
            "manual",
            check.remediation ?? "Resolve the GitHub Project binding manually.",
            formatGhSymphonyCommand(["setup"], deps, options),
            check.details
          )
        );
        break;
      }
      case "config_directory":
      case "runtime_root":
      case "workspace_root":
        if (check.details?.blockedBy === "managed_project") {
          steps.push(
            remediationStep(
              `remediate_${check.id}`,
              check.id,
              check.title,
              "skipped",
              "Skipped because managed project selection must be fixed first."
            )
          );
          break;
        }
        steps.push(await ensureDirectoryRemediation(check, deps));
        break;
      case "workflow_file": {
        // Setup can create a workflow after diagnostics. Never regenerate it
        // or apply a different project's repair to the current directory.
        if (
          check.details?.reason !== "missing" ||
          check.details.path !== join(process.cwd(), "WORKFLOW.md") ||
          (interactive && failed.has("managed_project"))
        ) {
          steps.push(
            remediationStep(
              "remediate_workflow_file",
              check.id,
              check.title,
              "manual",
              [check.details?.error, check.remediation]
                .filter(Boolean)
                .join(" ")
            )
          );
          break;
        }
        steps.push(
          runCliRemediation(
            "Repository workflow initialization",
            check.id,
            ["workflow", "init"],
            deps,
            options,
            interactive,
            check.details
          )
        );
        break;
      }
      case "runtime_command": {
        if (failed.has("workflow_file")) {
          steps.push(
            remediationStep(
              "remediate_runtime_command",
              check.id,
              check.title,
              "skipped",
              "Skipped because WORKFLOW.md must be fixed first."
            )
          );
          break;
        }
        steps.push(
          remediationStep(
            "remediate_runtime_command",
            check.id,
            check.title,
            "manual",
            check.remediation ??
              "Install the configured runtime command manually.",
            typeof check.details?.binary === "string"
              ? String(check.details.binary)
              : undefined,
            check.details
          )
        );
        break;
      }
      case "runtime_auth":
      case "claude_binary":
      case "anthropic_api_key":
      case "claude_mcp_config":
        steps.push(
          remediationStep(
            `remediate_${check.id}`,
            check.id,
            check.title,
            "manual",
            check.remediation ?? "Fix the Claude runtime readiness check.",
            undefined,
            check.details
          )
        );
        break;
      case "linear_tracker_resolution":
        steps.push(
          remediationStep(
            `remediate_${check.id}`,
            check.id,
            check.title,
            "manual",
            check.remediation ??
              "Fix the Linear tracker configuration or credentials.",
            undefined,
            check.details
          )
        );
        break;
    }
  }

  if (report.nextStep === "setup") {
    steps.push(recoverProject());
  }
  return steps;
}

function renderTextReport(
  report: DoctorReport,
  options: GlobalOptions,
  deps: DoctorDependencies
): string {
  const lines = [
    `gh-symphony doctor`,
    `Auth source: ${report.authSource ?? "unavailable"}`,
    ...(report.authLogin
      ? [`Authenticated GitHub user: ${report.authLogin}`]
      : []),
    "",
  ];
  if (report.remediation) {
    lines.push("Remediation");
    for (const step of report.remediation.steps) {
      lines.push(`${step.status.toUpperCase()} ${step.title}`);
      lines.push(`  ${step.summary}`);
      if (step.command) {
        lines.push(`  Command: ${step.command}`);
      }
    }
    lines.push("");
  }
  for (const check of report.checks) {
    const statusLabel =
      check.status === "pass"
        ? "PASS"
        : check.status === "warn"
          ? "WARN"
          : "FAIL";
    lines.push(`${statusLabel} ${check.title}`);
    lines.push(`  ${check.summary}`);
    if (check.remediation) {
      lines.push(`  Fix: ${check.remediation}`);
    }
  }
  lines.push("");
  lines.push(
    report.ok
      ? "Doctor completed successfully."
      : "Doctor found required checks that need attention."
  );
  if (report.nextStep) {
    const command =
      options.configDirSource === "cli"
        ? formatGhSymphonyCommand(report.nextStep.split(" "), deps, options)
        : `gh-symphony ${report.nextStep}`;
    lines.push(
      "Project checks deferred until first start.",
      `Next step: ${command}`
    );
  }
  return lines.join("\n");
}

function renderBundleSummary(summary: SupportBundleSummary): string {
  const redactionClasses =
    summary.redactionClasses.length === 0
      ? "none"
      : summary.redactionClasses
          .map((entry) => `${entry.class}:${entry.count}`)
          .join(", ");
  return [
    "gh-symphony doctor support bundle",
    `Output path: ${summary.outputPath}`,
    `Project: ${summary.projectId}`,
    `Included artifacts: ${summary.includedCount}`,
    `Missing artifacts: ${summary.missingCount}`,
    `Redactions: ${summary.redactionCount} (${redactionClasses})`,
    `Truncations: ${summary.truncationCount}`,
    `Manifest: ${summary.manifestPath}`,
  ].join("\n");
}

function writeDoctorJson(value: unknown): void {
  const redacted = redactObservabilitySecrets(value);
  process.stdout.write(JSON.stringify(redacted, null, 2) + "\n");
}

function writeDoctorText(value: string): void {
  process.stdout.write(redactObservabilityText(value) + "\n");
}

export async function runDoctorCommand(
  args: string[],
  options: GlobalOptions,
  dependencies: Partial<DoctorDependencies> = {}
): Promise<void> {
  try {
    const deps = { ...DEFAULT_DEPENDENCIES, ...dependencies };
    const parsedArgs = parseDoctorArgs(args);
    if (parsedArgs.error) {
      throw new Error(`${parsedArgs.error}\n${DOCTOR_USAGE}`);
    }

    const initialReport = await runDoctorDiagnostics(options, args, deps);
    if (parsedArgs.bundle) {
      if (!initialReport.projectId) {
        throw new Error(
          "Cannot create a support bundle because no managed project was resolved."
        );
      }
      const summary = await createSupportBundle({
        configDir: options.configDir,
        projectId: initialReport.projectId,
        repoRoot: process.cwd(),
        outputPath: parsedArgs.bundlePath,
        doctorReport: initialReport,
      });
      if (options.json) {
        writeDoctorJson(summary);
      } else {
        writeDoctorText(renderBundleSummary(summary));
      }
      process.exitCode = initialReport.ok ? 0 : 1;
      return;
    }

    if (parsedArgs.fix) {
      const remediation = {
        attempted: true,
        steps: await runDoctorFixes(initialReport, deps, options),
      };
      const report = await runDoctorDiagnostics(
        options,
        args.filter((arg) => arg !== "--fix"),
        deps
      );
      report.remediation = remediation;
      if (options.json) {
        writeDoctorJson(report);
      } else {
        writeDoctorText(renderTextReport(report, options, deps));
      }
      process.exitCode = report.ok ? 0 : 1;
      return;
    }

    const report = initialReport;
    if (options.json) {
      writeDoctorJson(report);
    } else {
      writeDoctorText(renderTextReport(report, options, deps));
    }
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    process.stderr.write(
      `${redactObservabilityText(
        error instanceof Error ? error.message : "Unknown error"
      )}\n`
    );
    process.exitCode = 2;
  }
}

const handler = async (args: string[], options: GlobalOptions): Promise<void> =>
  runDoctorCommand(args, options);

export default handler;
