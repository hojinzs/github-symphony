import type { WorkflowDefinition } from "../workflow/config.js";

const CODEX_ENV_KEYS = [
  "OPENAI_API_KEY",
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

export function profileAuthEnvironmentNames(
  workflow: WorkflowDefinition
): string[] {
  return Object.values(workflow.runtimeProfiles).flatMap(({ auth }) =>
    auth.env ? [auth.env] : []
  );
}

/** Keep provider settings intact unless a different profile owns the name. */
export function foreignRuntimeEnvironmentNames(
  kind: "claude-print" | "custom",
  profileNames: readonly string[] = [],
  authEnvKey?: string
): Set<string> {
  const excluded = new Set<string>([...CODEX_ENV_KEYS, ...profileNames]);
  const claudeCredentials = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
  ];
  for (const name of claudeCredentials) {
    if (kind === "custom") excluded.add(name);
    else excluded.delete(name);
  }
  if (authEnvKey) excluded.delete(authEnvKey);
  return excluded;
}
