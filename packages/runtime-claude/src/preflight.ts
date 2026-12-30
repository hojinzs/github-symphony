import { readEnvFile, redactObservabilityText } from "@gh-symphony/core";
import { stripVTControlCharacters } from "node:util";
import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

export type ClaudePreflightStatus = "pass" | "warn" | "fail";

export type ClaudePreflightCheckId =
  | "claude_binary"
  | "anthropic_api_key"
  | "claude_mcp_config"
  | "gh_authentication";

export type ClaudePreflightAuthMode = "local-or-api-key" | "api-key-required";

export type ClaudePreflightCheck = {
  id: ClaudePreflightCheckId;
  title: string;
  status: ClaudePreflightStatus;
  summary: string;
  remediation?: string;
  details?: Record<string, unknown>;
};

export type ClaudePreflightReport = {
  ok: boolean;
  checks: ClaudePreflightCheck[];
};

export type ClaudePreflightDependencies = {
  execFileSync: typeof execFileSync;
  readFile: typeof readFile;
  access: typeof access;
  platform: NodeJS.Platform;
};

export type ClaudePreflightOptions = {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Read project .env values only to redact failed shim diagnostics. */
  projectDir?: string;
  /**
   * Either a raw runtime command (for example "bash -lc 'claude -p'")
   * or a pre-resolved Claude CLI binary name/path (for example "claude",
   * "./bin/claude", or "/usr/local/bin/claude").
   */
  command?: string;
  /** Structured runtime commands are literal executable paths. */
  executable?: string;
  /** Only diagnostics opt into a deadline for --version. */
  versionTimeoutMs?: number;
  includeMcpConfig?: boolean;
  includeGhAuth?: boolean;
  /**
   * `local-or-api-key` allows Claude Code's local OAuth/keychain login path
   * and reports a missing API key as a warning.
   *
   * `api-key-required` is for headless/bare runtime paths where local Claude
   * Code auth is not sufficient.
   */
  authMode?: ClaudePreflightAuthMode;
};

const DEFAULT_DEPENDENCIES: ClaudePreflightDependencies = {
  execFileSync,
  readFile,
  access,
  platform: process.platform,
};

export async function runClaudePreflight(
  options: ClaudePreflightOptions,
  dependencies: Partial<ClaudePreflightDependencies> = {}
): Promise<ClaudePreflightReport> {
  const deps = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  const env = options.env ?? process.env;
  const command =
    options.executable ??
    resolveRuntimeCommandBinary(options.command) ??
    "claude";
  const checks: ClaudePreflightCheck[] = [];

  checks.push(checkClaudeBinary(command, options.cwd, deps, env, options));
  checks.push(checkClaudeAuthentication(env, options));
  if (options.includeMcpConfig !== false)
    checks.push(await checkWorkspaceMcpConfig(options.cwd, deps));
  if (options.includeGhAuth) {
    checks.push(checkGhAuthentication(options.cwd, deps));
  }

  return {
    ok: checks.every((check) => check.status !== "fail"),
    checks,
  };
}

export function formatClaudePreflightText(
  report: ClaudePreflightReport
): string {
  const lines = ["Claude runtime preflight"];
  for (const check of report.checks) {
    const label =
      check.status === "pass"
        ? "PASS"
        : check.status === "warn"
          ? "WARN"
          : "FAIL";
    lines.push(`${label} ${check.title}`);
    lines.push(`  ${check.summary}`);
    if (check.remediation) {
      lines.push(`  Fix: ${check.remediation}`);
    }
  }
  return lines.join("\n");
}

function pass(
  id: ClaudePreflightCheckId,
  title: string,
  summary: string,
  details?: Record<string, unknown>
): ClaudePreflightCheck {
  return { id, title, status: "pass", summary, details };
}

function warn(
  id: ClaudePreflightCheckId,
  title: string,
  summary: string,
  remediation?: string,
  details?: Record<string, unknown>
): ClaudePreflightCheck {
  return { id, title, status: "warn", summary, remediation, details };
}

function fail(
  id: ClaudePreflightCheckId,
  title: string,
  summary: string,
  remediation: string,
  details?: Record<string, unknown>
): ClaudePreflightCheck {
  return { id, title, status: "fail", summary, remediation, details };
}

function normalizeDiagnostic(value: string): string {
  return stripVTControlCharacters(value).replace(/\p{Cc}/gu, "");
}

function shimDiagnostic(
  output: unknown,
  profileEnv: NodeJS.ProcessEnv,
  projectDir?: string
): string {
  if (typeof output !== "string" && !Buffer.isBuffer(output)) return "";
  const raw = output.toString();
  // mise may quote malformed input from any dotenv file, including values
  // that our parser never sees. Hide the payload even if stderr ends early.
  let text = normalizeDiagnostic(raw).replace(
    /Error parsing line: '.*?(?=', error at line index|$)/gis,
    "Error parsing line: '[REDACTED]"
  );
  const secrets = new Set<string>();
  function remember(raw: string) {
    const value = normalizeDiagnostic(raw.trim());
    if (value.length < 4) return;
    secrets.add(value);
    secrets.add(encodeURIComponent(value));
  }

  // A shim can read the original file even when a shell variable overrides it.
  if (projectDir) {
    try {
      for (const value of Object.values(
        readEnvFile(join(projectDir, ".env"))
      )) {
        remember(value);
      }
    } catch {
      // Keep the exit status, but don't echo output we can't safely filter.
      return "";
    }
  }
  for (const env of new Set([process.env, profileEnv])) {
    for (const [name, value] of Object.entries(env)) {
      if (
        value &&
        /token|secret|key|pass(?:word|wd)?|credential|auth(?!or_)|cookie|webhook|url|(?:^|_)pat(?:_|$)/i.test(
          name
        )
      ) {
        remember(value);
      }
    }
  }
  // Replace longer credentials first so a shared prefix cannot expose a suffix.
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(secret, "[REDACTED]");
  }
  const diagnostic = redactObservabilityText(text).replace(/\s+/g, " ").trim();
  const source = stripVTControlCharacters(raw);
  if (/\bmise\b|\.rtx\.toml\b/i.test(source)) {
    return miseDiagnostic(diagnostic, source);
  }
  return diagnostic.slice(0, 512);
}

// mise can echo entire templates, neighbouring lines and arbitrary typed
// values. Only forward known messages whose payload has been fully masked.
function miseDiagnostic(text: string, source: string): string {
  const version = text.match(/^mise: (?:no version selected|invalid version)/i);
  if (version) return version[0];
  if (
    /^mise ERROR Error parsing line: '\[REDACTED\](?:', error at line index: \d+)?$/i.test(
      text
    ) ||
    /^mise ERROR (?:parsing (?:line: )?)?\[REDACTED\](?: (?:and )?\[REDACTED\])*$/i.test(
      text
    )
  ) {
    return text.slice(0, 512);
  }
  // Match before redaction can obscure the cause. Never interpolate source.
  if (
    /template error|(?:render|parse|rendering|parsing) (?:a )?template/i.test(
      source
    )
  ) {
    return "mise template error. Check template variables and syntax.";
  }
  // mise can precede a trust failure with a generic parse header.
  // Only a diagnostic line should override it, never a quoted source snippet.
  if (
    /^mise (?:ERROR|WARN)[ \t]+Config files? in .* are not trusted\b/im.test(
      source
    )
  ) {
    return "mise configuration is not trusted. Review the file before running mise trust.";
  }
  if (/parse error|failed to parse|error parsing|invalid type/i.test(source)) {
    return "mise parse error. Check configuration and env files for invalid syntax or values.";
  }
  if (/not installed|missing tool version/i.test(source)) {
    return "mise tool is not installed. Run mise install.";
  }
  if (/no version (?:is )?set/i.test(source)) {
    return "mise has no version set. Select a version with mise use.";
  }
  if (/not a valid shim/i.test(source)) {
    return "mise shim is invalid. Run mise reshim.";
  }
  return "mise failed. Check configuration, env files and templates.";
}

function checkClaudeBinary(
  command: string,
  cwd: string,
  deps: Pick<ClaudePreflightDependencies, "execFileSync" | "platform">,
  profileEnv: NodeJS.ProcessEnv,
  { versionTimeoutMs, projectDir }: ClaudePreflightOptions
): ClaudePreflightCheck {
  const executable = resolveExecutableCommand(command, cwd);
  try {
    // Only pass search paths and explicit version-manager settings.
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      VOLTA_HOME: process.env.VOLTA_HOME,
      ASDF_DATA_DIR: process.env.ASDF_DATA_DIR,
      ASDF_CLAUDE_VERSION: process.env.ASDF_CLAUDE_VERSION,
      MISE_DATA_DIR: process.env.MISE_DATA_DIR,
      MISE_CONFIG_DIR: process.env.MISE_CONFIG_DIR,
    };
    if (deps.platform === "win32") {
      env.USERPROFILE = process.env.USERPROFILE;
      env.SystemRoot = process.env.SystemRoot;
      env.PATHEXT = process.env.PATHEXT;
    }
    const locatedPath = locateClaudeBinary(executable, cwd, env, deps);
    const version = deps
      .execFileSync(executable, ["--version"], {
        env,
        ...(versionTimeoutMs !== undefined && {
          timeout: versionTimeoutMs,
          killSignal: "SIGKILL" as const,
        }),
        encoding: "utf8",
        cwd,
        stdio: ["pipe", "pipe", "pipe"],
      })
      .toString()
      .trim();

    return pass(
      "claude_binary",
      "Claude CLI binary",
      version
        ? `${executable} is available: ${version}.`
        : `${executable} is available, but --version returned an empty response.`,
      { command: executable, path: locatedPath, version }
    );
  } catch (error) {
    if (
      versionTimeoutMs !== undefined &&
      (error as NodeJS.ErrnoException)?.code === "ETIMEDOUT"
    ) {
      return fail(
        "claude_binary",
        "Claude CLI binary",
        `${executable} --version timed out after ${versionTimeoutMs} ms.`,
        "Check how long the Claude CLI takes to start and retry doctor.",
        { command: executable, timeoutMs: versionTimeoutMs }
      );
    }
    const failure = error as {
      status?: number | null;
      stderr?: unknown;
      stdout?: unknown;
      code?: string;
    };
    if (failure?.code === "ENOBUFS") {
      return fail(
        "claude_binary",
        "Claude CLI binary",
        `${executable} --version exceeded the output limit.`,
        "Check the shim output or set runtime.command to the absolute Claude binary path."
      );
    }
    if (typeof failure?.status === "number") {
      const diagnostic = shimDiagnostic(
        failure.stderr || failure.stdout,
        profileEnv,
        projectDir
      );
      return fail(
        "claude_binary",
        "Claude CLI binary",
        `${executable} --version exited with status ${failure.status}.${diagnostic ? " " + diagnostic : ""}`,
        "Check the selected Claude version or point runtime.command at the absolute Claude binary path. For workflow init, put its directory first on PATH.",
        { command: executable, exitCode: failure.status }
      );
    }
    return fail(
      "claude_binary",
      "Claude CLI binary",
      `${executable} could not be found or executed from PATH.`,
      `Install Claude Code and ensure '${executable}' is on PATH, then re-run the command.`,
      { command: executable }
    );
  }
}

function resolveExecutableCommand(command: string, cwd: string): string {
  if (
    (command.includes("/") || command.includes("\\")) &&
    !isAbsolute(command)
  ) {
    return resolve(cwd, command);
  }
  return command;
}

function locateClaudeBinary(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  deps: Pick<ClaudePreflightDependencies, "execFileSync" | "platform">
): string | null {
  if (command.includes("/") || command.includes("\\")) {
    return command;
  }
  try {
    const locator = deps.platform === "win32" ? "where" : "which";
    return (
      deps
        .execFileSync(locator, [command], {
          env,
          encoding: "utf8",
          cwd,
          stdio: ["pipe", "pipe", "pipe"],
        })
        .toString()
        .split(/\r?\n/)
        .find((line) => line.trim())
        ?.trim() ?? null
    );
  } catch {
    return null;
  }
}

function checkGhAuthentication(
  cwd: string,
  deps: Pick<ClaudePreflightDependencies, "execFileSync">
): ClaudePreflightCheck {
  try {
    deps.execFileSync("gh", ["auth", "status"], {
      encoding: "utf8",
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return pass(
      "gh_authentication",
      "GitHub CLI authentication",
      "gh auth status succeeded."
    );
  } catch (error) {
    return fail(
      "gh_authentication",
      "GitHub CLI authentication",
      "gh auth status failed or no GitHub login is configured.",
      "Run 'gh auth login --scopes repo,read:org,project' and re-run the command.",
      { error: error instanceof Error ? error.message : String(error) }
    );
  }
}

function checkClaudeAuthentication(
  env: NodeJS.ProcessEnv,
  options: Pick<ClaudePreflightOptions, "authMode">
): ClaudePreflightCheck {
  const authMode = options.authMode ?? "api-key-required";
  if (env.ANTHROPIC_API_KEY?.trim()) {
    return pass(
      "anthropic_api_key",
      "Claude authentication",
      "ANTHROPIC_API_KEY is configured in the environment.",
      { source: "env" }
    );
  }

  if (authMode === "local-or-api-key") {
    return warn(
      "anthropic_api_key",
      "Claude authentication",
      "ANTHROPIC_API_KEY is not configured; Claude Code local login may be used for this non-bare runtime.",
      "If this runtime will run headlessly or with runtime.isolation.bare: true, set ANTHROPIC_API_KEY.",
      { source: "local" }
    );
  }

  return fail(
    "anthropic_api_key",
    "Claude authentication",
    "ANTHROPIC_API_KEY is not configured.",
    "Set ANTHROPIC_API_KEY for this bare Claude runtime.",
    { source: "missing" }
  );
}

async function checkWorkspaceMcpConfig(
  cwd: string,
  deps: Pick<ClaudePreflightDependencies, "readFile" | "access">
): Promise<ClaudePreflightCheck> {
  const path = join(cwd, ".mcp.json");
  try {
    await deps.access(path, constants.R_OK);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      return warn(
        "claude_mcp_config",
        "Workspace .mcp.json",
        ".mcp.json was not found in the workspace root. Claude can still run without a workspace MCP config.",
        undefined,
        { path, reason: "missing" }
      );
    }
    return warn(
      "claude_mcp_config",
      "Workspace .mcp.json",
      `.mcp.json exists but is not readable: ${err.message}.`,
      "Fix .mcp.json file permissions if this workspace needs Claude MCP servers.",
      { path, reason: "unreadable", error: err.message }
    );
  }

  try {
    const content = await deps.readFile(path, "utf8");
    JSON.parse(content);
    return pass(
      "claude_mcp_config",
      "Workspace .mcp.json",
      ".mcp.json is readable and contains valid JSON.",
      { path }
    );
  } catch (error) {
    return fail(
      "claude_mcp_config",
      "Workspace .mcp.json",
      `.mcp.json could not be parsed as JSON: ${error instanceof Error ? error.message : String(error)}.`,
      "Fix or remove the workspace root .mcp.json file, then re-run the command.",
      { path, reason: "invalid_json" }
    );
  }
}

export function isClaudeRuntimeCommand(
  command: string | null | undefined
): boolean {
  return resolveClaudeCommandBinary(command) != null;
}

export function resolveClaudeCommandBinary(
  command: string | null | undefined
): string | null {
  const binary = resolveRuntimeCommandBinary(command);
  return binary != null && isClaudeBinaryName(binary) ? binary : null;
}

export function resolveRuntimeCommandBinary(
  command: string | null | undefined
): string | null {
  const normalized = (command ?? "").trim();
  if (!normalized) {
    return null;
  }
  const tokens = tokenizeRuntimeCommand(normalized);
  if (tokens.length === 0) {
    return null;
  }
  const first = stripClaudeCommandQuotes(tokens[0]!);
  if (
    (first === "bash" ||
      first === "sh" ||
      first === "zsh" ||
      first === "fish") &&
    tokens.length >= 3
  ) {
    const flagIndex = tokens.findIndex((token) => {
      const value = stripClaudeCommandQuotes(token);
      return value === "-c" || value === "-lc";
    });
    if (flagIndex >= 0 && flagIndex + 1 < tokens.length) {
      const shellCommand = stripClaudeCommandQuotes(tokens[flagIndex + 1]!);
      return (
        resolveShellCommandClaudeBinary(shellCommand) ??
        resolveRuntimeCommandBinary(shellCommand)
      );
    }
  }

  return first;
}

export function stripClaudeCommandQuotes(value: string): string {
  return value.replace(/^['"]|['"]$/g, "");
}

function tokenizeRuntimeCommand(command: string): string[] {
  return command.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
}

function resolveShellCommandClaudeBinary(command: string): string | null {
  for (const segment of command.split(/&&|\|\||[;\n]/g)) {
    const tokens = tokenizeRuntimeCommand(segment);
    for (const token of tokens) {
      const value = stripClaudeCommandQuotes(token);
      if (
        value.includes("=") &&
        !value.startsWith("/") &&
        !value.startsWith("./")
      ) {
        continue;
      }
      if (isClaudeBinaryName(value)) {
        return value;
      }
    }
  }
  return null;
}

function isClaudeBinaryName(command: string): boolean {
  const normalized = (command.split(/[\\/]/).pop() ?? command)
    .toLowerCase()
    .replace(/\.(exe|cmd|bat)$/i, "");
  return normalized === "claude" || normalized === "claude-code";
}
