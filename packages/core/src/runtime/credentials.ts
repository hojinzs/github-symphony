import type {
  WorkflowDefinition,
  WorkflowRuntimeConfig,
} from "../workflow/config.js";

// These API keys remain reserved even for custom runtimes that inherit the environment.
export const RESERVED_AGENT_API_KEYS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
] as const;
const [openAiKey, anthropicKey] = RESERVED_AGENT_API_KEYS;

const CODEX_ENV_KEYS = [
  openAiKey,
  "OPENAI_BASE_URL",
  "OPENAI_ORG_ID",
  "OPENAI_PROJECT",
] as const;

type AgentRuntimeEnvSource = Record<string, string | undefined>;

export function extractEnvForCodex(
  env: AgentRuntimeEnvSource
): Record<string, string> {
  return pickRuntimeEnv(env, CODEX_ENV_KEYS);
}

function pickRuntimeEnv(
  env: AgentRuntimeEnvSource,
  keys: ReadonlyArray<string>
): Record<string, string> {
  const resolved: Record<string, string> = {};

  for (const key of keys) {
    const value = env[key];
    if (value) {
      resolved[key] = value;
    }
  }

  return resolved;
}

const CLAUDE_ENV_KEYS = [
  anthropicKey,
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "AWS_BEARER_TOKEN_BEDROCK",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_PROFILE",
  "AWS_SHARED_CREDENTIALS_FILE",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "ANTHROPIC_FOUNDRY_API_KEY",
  "AZURE_CLIENT_ID",
  "AZURE_TENANT_ID",
  "AZURE_CLIENT_SECRET",
  "AZURE_FEDERATED_TOKEN_FILE",
] as const;

export function configuredAuthEnvironmentNames(
  name: WorkflowRuntimeConfig["auth"]["env"] | undefined
): string[] {
  if (Array.isArray(name)) return [...name];
  return name ? [name] : [];
}

export function runtimeAuthEnvironmentNames(
  runtime: WorkflowRuntimeConfig
): string[] {
  const names = configuredAuthEnvironmentNames(runtime.auth.env);
  if (runtime.kind === "codex-app-server") names.push(...CODEX_ENV_KEYS);
  if (runtime.kind === "claude-print") names.push(...CLAUDE_ENV_KEYS);
  return names;
}

type RuntimeProfiles = Partial<
  Pick<
    WorkflowDefinition,
    "runtime" | "runtimeProfiles" | "defaultRuntimeAuthNames"
  >
>;

/** Preserve the declaring profile for diagnostics, even after runtime selection. */
export function profileAuthEnvironmentOwners(
  workflow: RuntimeProfiles
): Map<string, string> {
  const owners = new Map<string, string>();
  function add(profile: string, names: readonly string[]) {
    for (const name of names) {
      if (!owners.has(name)) owners.set(name, profile);
    }
  }
  // A null runtime selects the legacy Codex adapter. Undefined means no context.
  if (workflow.runtime === null) add("default", CODEX_ENV_KEYS);
  add("default", workflow.defaultRuntimeAuthNames ?? []);
  for (const [profile, runtime] of Object.entries(
    workflow.runtimeProfiles ?? {}
  )) {
    add(profile, runtimeAuthEnvironmentNames(runtime));
  }
  if (workflow.runtime) {
    add("default", runtimeAuthEnvironmentNames(workflow.runtime));
  }
  return owners;
}

export function profileAuthEnvironmentNames(
  workflow: WorkflowDefinition
): string[] {
  return [...profileAuthEnvironmentOwners(workflow).keys()];
}

export function foreignRuntimeEnvironmentNames(
  kind: "claude-print" | "custom",
  profileNames: readonly string[] = [],
  authEnvKeys: readonly string[] = []
): Set<string> {
  const excluded = new Set(profileNames);
  if (kind === "claude-print") {
    for (const name of CODEX_ENV_KEYS) excluded.add(name);
    for (const name of CLAUDE_ENV_KEYS) excluded.delete(name);
  }
  for (const name of authEnvKeys) excluded.delete(name);
  return excluded;
}

/** Consider only provider and workflow credential names, never arbitrary host keys. */
export function withheldRuntimeEnvironmentNames(
  runtime: WorkflowRuntimeConfig | null,
  profileNames: readonly string[],
  env: NodeJS.ProcessEnv
): string[] {
  const candidates = new Set([
    ...profileNames,
    ...CODEX_ENV_KEYS,
    ...CLAUDE_ENV_KEYS,
  ]);
  const kind = runtime?.kind ?? "codex-app-server";
  const configured = configuredAuthEnvironmentNames(runtime?.auth.env);
  let excluded: Set<string>;
  if (kind === "codex-app-server") {
    excluded = candidates;
    for (const name of CODEX_ENV_KEYS) excluded.delete(name);
  } else {
    const isolated =
      kind === "custom" && !runtime?.isolation.inheritEnvironment;
    excluded = foreignRuntimeEnvironmentNames(
      kind,
      isolated ? [...candidates] : profileNames,
      configured
    );
  }
  return [...excluded]
    .filter((name) => Object.hasOwn(env, name) && !!env[name])
    .sort();
}
