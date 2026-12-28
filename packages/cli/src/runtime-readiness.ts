import { access, lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  configuredAuthEnvironmentNames,
  type ParsedWorkflow,
  type WorkflowRuntimeConfig,
} from "@gh-symphony/core";
import {
  isClaudeRuntimeCommand,
  resolveRuntimeCommandBinary,
} from "@gh-symphony/runtime-claude";
import { commandExistsOnPath } from "./utils/command-exists-on-path.js";

export type RuntimeCheck = {
  id: "runtime_command" | "runtime_auth";
  title: string;
  status: "pass" | "fail" | "warn";
  required: true;
  summary: string;
  remediation?: string;
  details: Record<string, unknown>;
};

type PathDependencies = Parameters<typeof commandExistsOnPath>[1];

export async function checkRuntimeCommand(
  command: string,
  deps: PathDependencies,
  binary = resolveRuntimeCommandBinary(command)
): Promise<RuntimeCheck> {
  const available = binary && (await commandExistsOnPath(binary, deps));
  return {
    id: "runtime_command",
    title: "Runtime command detection",
    status: available ? "pass" : "fail",
    required: true,
    summary: available
      ? `Configured runtime command is available: ${binary}.`
      : `Configured runtime command could not be found on PATH: ${command}.`,
    ...(!available && {
      remediation: buildRuntimeInstallGuidance(binary, deps.platform),
    }),
    details: { command, binary },
  };
}

// Check only the login material the runtime can stage. Never refresh tokens,
// execute commands from the workflow, or expose file contents in diagnostics.
async function hasLocalLogin(
  kind: "claude-print" | "codex-app-server",
  env: NodeJS.ProcessEnv
): Promise<boolean> {
  const home = env.HOME ?? homedir();
  const codexHome = env.CODEX_HOME?.trim()
    ? env.CODEX_HOME
    : join(home, ".codex");
  const file =
    kind === "claude-print"
      ? join(home, ".claude", ".credentials.json")
      : join(codexHome, "auth.json");
  try {
    if (!isAbsolute(file) || !(await lstat(file)).isFile()) return false;
    const login = JSON.parse(await readFile(file, "utf8"));
    const token =
      kind === "claude-print"
        ? login?.claudeAiOauth?.accessToken
        : login?.tokens?.access_token;
    return (
      (typeof token === "string" && !!token.trim()) ||
      (kind === "codex-app-server" &&
        typeof login?.OPENAI_API_KEY === "string" &&
        !!login.OPENAI_API_KEY.trim())
    );
  } catch {
    return false;
  }
}

async function checkAuthentication(
  runtime: WorkflowRuntimeConfig | null,
  command: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform
): Promise<RuntimeCheck | null> {
  const kind =
    runtime?.kind ??
    (isClaudeRuntimeCommand(command) ? "claude-print" : "codex-app-server");
  const names =
    kind === "custom"
      ? configuredAuthEnvironmentNames(runtime?.auth.env)
      : [kind === "claude-print" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"];
  if (!names.length) return null;
  const missing = names.filter(
    (name) => !Object.hasOwn(env, name) || !env[name]?.trim()
  );
  const allowLogin =
    kind !== "custom" &&
    !(
      kind === "claude-print" &&
      (runtime?.isolation.bare || runtime?.args.includes("--bare"))
    );
  const nonBareClaude = allowLogin && kind === "claude-print";
  const available =
    missing.length === 0 ||
    (nonBareClaude &&
      [
        "CLAUDE_CODE_OAUTH_TOKEN",
        "ANTHROPIC_AUTH_TOKEN",
        "AWS_BEARER_TOKEN_BEDROCK",
      ].some((key) => env[key]?.trim())) ||
    (allowLogin && (await hasLocalLogin(kind, env)));
  // Keychain and cloud provider credentials cannot be verified offline.
  const unverified =
    nonBareClaude &&
    (platform === "darwin" ||
      [
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
      ].some((key) => /^(1|true)$/i.test(env[key] ?? "")));
  const login = allowLogin
    ? ` or run '${kind === "claude-print" ? "claude auth login" : "codex login"}'`
    : "";
  return {
    id: "runtime_auth",
    title: "Runtime authentication",
    required: true,
    status: available ? "pass" : unverified ? "warn" : "fail",
    summary: available
      ? "Runtime credentials are configured."
      : unverified
        ? "Claude credentials could not be verified offline."
        : "Runtime credentials are missing.",
    ...(!available && { remediation: `Set ${missing.join(", ")}${login}.` }),
    details: { env: names.length === 1 ? names[0] : names },
  };
}

export async function checkRuntimeProfiles(
  workflow: ParsedWorkflow,
  env: NodeJS.ProcessEnv,
  directory: string,
  deps: PathDependencies = {
    access,
    platform: process.platform,
    pathEnv: env.PATH,
    pathExtEnv: env.PATHEXT,
  }
): Promise<RuntimeCheck[]> {
  const checks: RuntimeCheck[] = [];
  for (const [profile, runtime] of Object.entries({
    default: workflow.runtime,
    ...workflow.runtimeProfiles,
  })) {
    const command = runtime?.command ?? workflow.agentCommand;
    const executable =
      runtime?.kind === "claude-print" || runtime?.kind === "custom"
        ? command
        : resolveRuntimeCommandBinary(command);
    const binary = await checkRuntimeCommand(
      command,
      deps,
      executable && /[\\/]/.test(executable)
        ? resolve(directory, executable)
        : executable
    );
    const auth = await checkAuthentication(
      runtime,
      command,
      env,
      deps.platform
    );
    for (const check of auth ? [binary, auth] : [binary]) {
      checks.push({
        ...check,
        summary: `[${profile}] ${check.summary}`,
        details: { ...check.details, profile },
      });
    }
  }
  return checks;
}

function buildRuntimeInstallGuidance(
  binary: string | null | undefined,
  platform: NodeJS.Platform
): string {
  if (binary === "codex") {
    return [
      "Install Codex CLI from https://developers.openai.com/codex/cli/",
      "and ensure 'codex' is on PATH.",
      "Then authenticate with 'codex login'. For a dedicated login, set the same CODEX_HOME for login and Symphony so the host can refresh it.",
    ].join(" ");
  }

  if (binary === "claude" || binary === "claude-code") {
    return [
      "Install Claude Code from https://code.claude.com/docs/en/quickstart",
      "and ensure the runtime binary is on PATH.",
      "Then set ANTHROPIC_API_KEY or complete a local Claude login for non-bare runs.",
    ].join(" ");
  }

  if (platform === "win32" && binary) {
    return `Install '${binary}' using its official installation instructions and ensure the directory containing '${binary}.exe' is on PATH.`;
  }

  if (binary) {
    return `Install '${binary}' using its official installation instructions and ensure it is available on PATH.`;
  }

  return "Install the configured runtime command using its official installation instructions and ensure it is available on PATH.";
}
