import type { WorkflowOtlpPolicy } from "./otlp.js";
import {
  normalizeWorkflowState,
  type WorkflowLifecycleConfig,
} from "./lifecycle.js";

export type WorkflowHooksConfig = {
  afterCreate: string | null;
  beforeRun: string | null;
  afterRun: string | null;
  beforeRemove: string | null;
  timeoutMs: number;
};

export type WorkflowTrackerConfig = {
  kind: string | null;
  /** Adapter-owned configuration, including unknown provider-specific keys. */
  provider: Record<string, unknown>;
  /** Populated only by the doctor-only legacy migration parser. */
  deprecatedKeys: string[];
  endpoint: string | null;
  apiKey: string | null;
  projectSlug: string | null;
  pickupLabels: WorkflowPickupLabelsConfig;
  /** Core lifecycle routing constraint from tracker.required_labels. */
  requiredLabels: string[];
  activeStates: string[];
  terminalStates: string[];
  projectId: string | null;
  stateFieldName: string;
  priority: WorkflowPriorityConfig | null;
  priorityFieldName: string | null;
  /**
   * Deprecated flat compatibility alias for tracker-owned blocker eligibility.
   * Adapters receive this as tracker settings; core lifecycle logic never reads it.
   */
  blockerCheckStates: string[];
  planningStates: string[];
};

export type WorkflowPickupLabelsConfig = {
  include: string[];
  exclude: string[];
};

export type WorkflowPriorityConfig =
  | {
      source: "project-field";
      field: string;
      values: Record<string, number>;
    }
  | {
      source: "labels";
      labels: Record<string, number>;
    }
  | {
      source: "disabled";
    };

export type WorkflowWorkspaceConfig = {
  root: string | null;
};

export type WorkflowServerConfig = {
  /** Enables the optional HTTP server extension when present. */
  port: number | null;
};

/**
 * Repository-specific front matter is an optional extension. Its schema is
 * owned by the extension consumer, so core preserves the decoded object.
 */
export type WorkflowRepositoryExtension = Record<string, unknown> | null;

export type WorkflowAgentConfig = {
  maxConcurrentAgents: number;
  maxRetryBackoffMs: number;
  runtimeByState: Record<string, string>;
  maxConcurrentAgentsByRuntime: Record<string, number>;
  maxConcurrentAgentsByState: Record<string, number>;
  maxFailureRetries: number;
  maxTurns: number;
  retryBaseDelayMs: number;
};

/** A non-fatal workflow configuration finding surfaced by validation tools. */
export type WorkflowDiagnostic = {
  code:
    | "state_concurrency_entry_ignored"
    | "state_runtime_entry_ignored"
    | "runtime_concurrency_entry_ignored";
  path: string;
  reason: string;
  remediation: string;
};

export type RetryPolicyOptions = {
  baseDelayMs?: number;
  maxDelayMs?: number;
};

export type WorkflowCodexConfig = {
  command: string;
  approvalPolicy: string | null;
  threadSandbox: string | null;
  turnSandboxPolicy: string | null;
  turnTimeoutMs: number;
  readTimeoutMs: number;
  stallTimeoutMs: number;
};

export const WORKFLOW_RUNTIME_KINDS = [
  "codex-app-server",
  "claude-print",
  "custom",
] as const;

export type WorkflowRuntimeKind = (typeof WORKFLOW_RUNTIME_KINDS)[number];

export function isWorkflowRuntimeKind(
  value: unknown
): value is WorkflowRuntimeKind {
  return WORKFLOW_RUNTIME_KINDS.some((kind) => kind === value);
}

export type WorkflowRuntimeIsolationConfig = {
  bare: boolean;
  strictMcpConfig: boolean;
  trustRepoConfig: boolean;
  inheritEnvironment: boolean;
};

export type WorkflowRuntimeAuthConfig = {
  env: string | string[] | null;
};

export type WorkflowRuntimeTimeoutsConfig = {
  turnTimeoutMs: number;
  readTimeoutMs: number;
  stallTimeoutMs: number;
};

export type WorkflowRuntimeTimeoutSource =
  | "runtime.timeouts"
  | "codex/defaults";

export type WorkflowRuntimeTimeoutSourcesConfig = {
  turnTimeoutMs: WorkflowRuntimeTimeoutSource;
  readTimeoutMs: WorkflowRuntimeTimeoutSource;
  stallTimeoutMs: WorkflowRuntimeTimeoutSource;
};

export type WorkflowRuntimeConfig = {
  kind: WorkflowRuntimeKind;
  model: string | null;
  command: string;
  args: readonly string[];
  isolation: WorkflowRuntimeIsolationConfig;
  auth: WorkflowRuntimeAuthConfig;
  timeouts: WorkflowRuntimeTimeoutsConfig;
  timeoutSources: WorkflowRuntimeTimeoutSourcesConfig;
};

export type WorkflowSourceFormat =
  | "front-matter"
  | "legacy-sectioned"
  | "default";

export type WorkflowDefinition = {
  promptTemplate: string;
  continuationGuidance: string | null;
  tracker: WorkflowTrackerConfig;
  polling: {
    intervalMs: number;
  };
  repository: WorkflowRepositoryExtension;
  server: WorkflowServerConfig;
  /** Optional for compatibility with callers constructing workflow literals. */
  observability?: { otlp: WorkflowOtlpPolicy | null };
  workspace: WorkflowWorkspaceConfig;
  hooks: WorkflowHooksConfig;
  agent: WorkflowAgentConfig;
  runtime: WorkflowRuntimeConfig | null;
  /** Keep default ownership when a selected profile replaces runtime. */
  defaultRuntimeAuthNames?: readonly string[];
  runtimeProfiles: Record<string, WorkflowRuntimeConfig>;
  codex: WorkflowCodexConfig;
  lifecycle: WorkflowLifecycleConfig;
  format: WorkflowSourceFormat;
};

export type ParsedWorkflow = WorkflowDefinition & {
  githubProjectId: string | null;
  agentCommand: string;
  hookPath: string | null;
  maxConcurrentByState: Record<string, number>;
  diagnostics: WorkflowDiagnostic[];
};

export const DEFAULT_CODEX_COMMAND = "codex app-server";
export const DEFAULT_CLAUDE_COMMAND = "claude";
export const DEFAULT_AGENT_COMMAND = DEFAULT_CODEX_COMMAND;
export const DEFAULT_LINEAR_GRAPHQL_URL = "https://api.linear.app/graphql";
export const DEFAULT_HOOK_TIMEOUT_MS = 60_000;
export const DEFAULT_POLL_INTERVAL_MS = 30_000;
export const DEFAULT_MAX_RETRY_BACKOFF_MS = 300_000;
export const DEFAULT_MAX_DELAY_MS = DEFAULT_MAX_RETRY_BACKOFF_MS;
export const DEFAULT_BASE_DELAY_MS = 10_000;
export const DEFAULT_MAX_TURNS = 20;
export const DEFAULT_MAX_FAILURE_RETRIES = 10;
export const DEFAULT_READ_TIMEOUT_MS = 5_000;
export const DEFAULT_TURN_TIMEOUT_MS = 3_600_000;
export const DEFAULT_STALL_TIMEOUT_MS = 300_000;
export const DEFAULT_MAX_CONCURRENT_AGENTS = 10;

export const DEFAULT_WORKFLOW_HOOKS: WorkflowHooksConfig = {
  afterCreate: null,
  beforeRun: null,
  afterRun: null,
  beforeRemove: null,
  timeoutMs: DEFAULT_HOOK_TIMEOUT_MS,
};

export const DEFAULT_WORKFLOW_TRACKER: WorkflowTrackerConfig = {
  kind: null,
  provider: {},
  deprecatedKeys: [],
  endpoint: null,
  apiKey: null,
  projectSlug: null,
  pickupLabels: {
    include: [],
    exclude: [],
  },
  requiredLabels: [],
  activeStates: [],
  terminalStates: [],
  projectId: null,
  stateFieldName: "",
  priority: null,
  priorityFieldName: null,
  blockerCheckStates: [],
  planningStates: [],
};

export const DEFAULT_WORKFLOW_WORKSPACE: WorkflowWorkspaceConfig = {
  root: null,
};

export const DEFAULT_WORKFLOW_SERVER: WorkflowServerConfig = {
  port: null,
};

export const DEFAULT_WORKFLOW_AGENT: WorkflowAgentConfig = {
  maxConcurrentAgents: DEFAULT_MAX_CONCURRENT_AGENTS,
  maxRetryBackoffMs: DEFAULT_MAX_RETRY_BACKOFF_MS,
  maxConcurrentAgentsByState: {},
  runtimeByState: {},
  maxConcurrentAgentsByRuntime: {},
  maxFailureRetries: DEFAULT_MAX_FAILURE_RETRIES,
  maxTurns: DEFAULT_MAX_TURNS,
  retryBaseDelayMs: DEFAULT_BASE_DELAY_MS,
};

export const DEFAULT_WORKFLOW_CODEX: WorkflowCodexConfig = {
  command: DEFAULT_CODEX_COMMAND,
  approvalPolicy: null,
  threadSandbox: null,
  turnSandboxPolicy: null,
  turnTimeoutMs: DEFAULT_TURN_TIMEOUT_MS,
  readTimeoutMs: DEFAULT_READ_TIMEOUT_MS,
  stallTimeoutMs: DEFAULT_STALL_TIMEOUT_MS,
};

export const DEFAULT_WORKFLOW_DEFINITION: ParsedWorkflow = {
  promptTemplate: "",
  continuationGuidance: null,
  tracker: DEFAULT_WORKFLOW_TRACKER,
  polling: {
    intervalMs: DEFAULT_POLL_INTERVAL_MS,
  },
  repository: null,
  server: DEFAULT_WORKFLOW_SERVER,
  observability: { otlp: null },
  workspace: DEFAULT_WORKFLOW_WORKSPACE,
  hooks: DEFAULT_WORKFLOW_HOOKS,
  agent: DEFAULT_WORKFLOW_AGENT,
  runtime: null,
  runtimeProfiles: {},
  codex: DEFAULT_WORKFLOW_CODEX,
  lifecycle: {
    stateFieldName: "",
    activeStates: [],
    terminalStates: [],
    planningStates: [],
    requiredLabels: [],
  },
  format: "default",
  githubProjectId: null,
  agentCommand: DEFAULT_CODEX_COMMAND,
  hookPath: null,
  maxConcurrentByState: {},
  diagnostics: [],
};

export type ResolvedRuntimeProfile = {
  profileId: string;
  runtime: WorkflowRuntimeConfig;
};

export function resolveRuntimeForState(
  workflow: Pick<
    WorkflowDefinition,
    "runtime" | "runtimeProfiles" | "agent" | "codex"
  >,
  state: string
): ResolvedRuntimeProfile | null {
  if (!workflow.runtime) return null;
  const key = normalizeWorkflowState(state);
  const routes = workflow.agent.runtimeByState;
  const profileId = Object.hasOwn(routes, key) ? routes[key]! : "default";
  return {
    profileId,
    runtime:
      profileId === "default"
        ? workflow.runtime
        : workflow.runtimeProfiles[profileId]!,
  };
}

/** Look up a pinned dispatch choice without consulting the current issue state. */
export function resolveRuntimeByProfile(
  workflow: Pick<WorkflowDefinition, "runtime" | "runtimeProfiles">,
  profileId: string | undefined
): WorkflowRuntimeConfig | null {
  if (!profileId?.trim()) {
    throw new Error("Missing SYMPHONY_RUNTIME_PROFILE for worker launch.");
  }
  if (profileId === "default") return workflow.runtime;
  if (!Object.hasOwn(workflow.runtimeProfiles, profileId)) {
    throw new Error(
      `Unknown runtime profile "${profileId}". WORKFLOW.md may have changed since dispatch.`
    );
  }
  return workflow.runtimeProfiles[profileId]!;
}

export function resolveWorkflowRuntimeCommand(
  runtime: WorkflowRuntimeConfig | null,
  codex: WorkflowCodexConfig
): string {
  if (!runtime) {
    return codex.command;
  }

  if (runtime.args.length === 0) {
    return runtime.command;
  }

  // This value is also exported as SYMPHONY_AGENT_COMMAND for the current Codex
  // fallback path. Do not parse it back into argv; args containing whitespace
  // cannot be represented losslessly here. Full non-Codex routing is tracked in
  // #254.
  return [runtime.command, ...runtime.args].join(" ");
}

export function resolveWorkflowRuntimeTimeouts(
  runtime: WorkflowRuntimeConfig | null,
  codex: WorkflowCodexConfig
): WorkflowRuntimeTimeoutsConfig {
  return runtime?.timeouts ?? codex;
}
