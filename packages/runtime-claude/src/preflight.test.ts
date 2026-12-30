import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import {
  formatClaudePreflightText,
  isClaudeRuntimeCommand,
  resolveClaudeCommandBinary,
  runClaudePreflight,
} from "./preflight.js";

function execSuccess(command: string, args: readonly string[] = []): Buffer {
  if (command === "which" || command === "where") {
    return Buffer.from(`/usr/bin/${args[0] ?? "claude"}\n`);
  }
  if (args[0] === "--version") {
    return Buffer.from(`${command} 1.2.3\n`);
  }
  if (command === "gh") {
    return Buffer.from("Logged in\n");
  }
  return Buffer.from("");
}

describe("Claude runtime preflight", () => {
  it("limits binary lookup and --version to search and shim paths", async () => {
    const exec = vi.fn(execSuccess);
    const paths = {
      PATH: process.env.PATH,
      HOME: "/home/operator",
      VOLTA_HOME: "/tools/volta",
      ASDF_DATA_DIR: "/tools/asdf",
      ASDF_CLAUDE_VERSION: "1.2.3",
      MISE_DATA_DIR: "/tools/mise",
      MISE_CONFIG_DIR: "/config/mise",
    };
    for (const [key, value] of Object.entries(paths)) vi.stubEnv(key, value);
    vi.stubEnv("MISE_GITHUB_TOKEN", "mise-secret");
    vi.stubEnv("ANTHROPIC_API_KEY", "claude-secret");
    vi.stubEnv("OPENAI_API_KEY", "other-profile");
    vi.stubEnv("GH_SYMPHONY_HTTP_TOKEN", "operator-only");
    try {
      await runClaudePreflight(
        { cwd: process.cwd(), includeMcpConfig: false },
        { execFileSync: exec as never, platform: "linux" }
      );
      const options = expect.objectContaining({
        env: paths,
      });
      expect(exec).toHaveBeenCalledWith("which", ["claude"], options);
      expect(exec).toHaveBeenCalledWith("claude", ["--version"], options);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.skipIf(process.platform === "win32")(
    "runs a Claude shim with custom manager paths",
    async () => {
      const cwd = await realpath(await mkdtemp(join(tmpdir(), "claude-shim-")));
      try {
        await writeFile(
          join(cwd, "claude"),
          `#!/bin/sh
test "$1" = "--version" &&
test "$HOME" = "$PWD" &&
test "$VOLTA_HOME" = "$PWD/volta" &&
test "$ASDF_DATA_DIR" = "$PWD/asdf" || exit 1
echo "claude 1.2.3"
`,
          { mode: 0o755 }
        );
        vi.stubEnv("PATH", cwd + ":" + process.env.PATH);
        vi.stubEnv("HOME", cwd);
        vi.stubEnv("VOLTA_HOME", join(cwd, "volta"));
        vi.stubEnv("ASDF_DATA_DIR", join(cwd, "asdf"));
        const report = await runClaudePreflight({
          cwd,
          command: "claude",
          includeMcpConfig: false,
        });
        expect(
          report.checks.find((check) => check.id === "claude_binary")?.status
        ).toBe("pass");
      } finally {
        vi.unstubAllEnvs();
        await rm(cwd, { recursive: true, force: true });
      }
    }
  );

  it("reports the shim exit and redacted stderr without raw error details", async () => {
    const report = await runClaudePreflight(
      {
        cwd: process.cwd(),
        includeMcpConfig: false,
        env: { ANTHROPIC_API_KEY: "private-value" },
      },
      {
        execFileSync: vi.fn((command: string) => {
          if (command === "which") return "/bin/claude";
          throw Object.assign(new Error("raw failure private-value"), {
            status: 42,
            stderr:
              "mise: no version selected\nTOKEN=hidden private-value ghp_canary",
          });
        }) as never,
        platform: "linux",
      }
    );
    const text = formatClaudePreflightText(report);
    expect(text).toContain("42");
    expect(text).toContain("mise: no version selected");
    expect(JSON.stringify(report)).not.toMatch(
      /private-value|hidden|ghp_canary|raw failure/
    );
  });

  it.each([
    [
      "mise.toml",
      "mise parse error. Check configuration and env files",
      "mise ERROR TOML parse error at line 3, column 12\n" +
        '2 | DB_PASS = "dummy-before"\n3 | MYSQL_PWD = dummy-broken\n' +
        '4 | SLACK_WEBHOOK_URL = "https://example.invalid/dummy-after"',
    ],
    [
      "template",
      "mise template error. Check template variables",
      "mise ERROR Failed to render template: postgres://user:dummy-password@db/{{ env.UNSET }}",
    ],
    [
      "JSON",
      "mise parse error. Check configuration and env files",
      'mise ERROR invalid type: string "dummy-json", expected a map at line 1 column 12',
    ],
    [
      "YAML",
      "mise parse error. Check configuration and env files",
      "mise ERROR invalid type: sequence, expected a string\n  - dummy-yaml",
    ],
    [
      "legacy config",
      "mise parse error. Check configuration and env files",
      "Error: failed to parse .rtx.toml\n1 | DB_PASS = dummy-legacy",
    ],
    [
      "trust",
      "mise configuration is not trusted. Review the file before running mise trust",
      "mise ERROR error parsing config file: /dummy-project/mise.toml\n" +
        "mise ERROR Config files in /dummy-project/mise.toml are not trusted. Trust them with `mise trust`.",
    ],
    [
      "quoted trust message",
      "mise parse error. Check configuration and env files",
      "mise ERROR error parsing config file: /dummy-project/mise.toml\n" +
        '1 | DB_PASS = "mise ERROR Config files in /dummy-project are not trusted."',
    ],
    [
      "install",
      "mise tool is not installed. Run mise install",
      "mise ERROR tool not installed: dummy-tool@1",
    ],
    [
      "missing version",
      "mise tool is not installed. Run mise install",
      "mise ERROR missing tool version: dummy-tool@1",
    ],
    [
      "selection",
      "mise has no version set. Select a version with mise use",
      "mise ERROR No version is set for shim: dummy-tool",
    ],
    [
      "broken shim",
      "mise shim is invalid. Run mise reshim",
      "mise ERROR dummy-tool is not a valid shim",
    ],
    [
      "unknown",
      "mise failed. Check configuration, env files and templates.",
      "mise ERROR dummy-unknown",
    ],
    [
      "TOML",
      "mise parse error. Check configuration and env files",
      "mise ERROR failed to parse env.toml\n1 | VALUE = dummy-toml",
    ],
  ])("omits source from mise %s errors", async (_, expected, stderr) => {
    const report = await runClaudePreflight(
      {
        cwd: process.cwd(),
        executable: "/bin/claude",
        includeMcpConfig: false,
      },
      {
        execFileSync: (() => {
          throw { status: 1, stderr };
        }) as never,
      }
    );
    expect(JSON.stringify(report)).not.toMatch(
      /dummy-|DB_PASS|MYSQL_PWD|SLACK_WEBHOOK_URL|env\.UNSET/
    );
    expect(formatClaudePreflightText(report)).toContain(
      "exited with status 1. " + expected
    );
  });

  it.each([
    [
      "inline comment",
      "DATABASE_URL=postgres://u:private@db/x y # primary",
      "postgres://u:private@db/x y",
    ],
    ["duplicate key", "KEY=private value\nKEY=other", "private value"],
    [
      "multiline quote",
      'KEY="first\nprivate" trailing',
      'first\nprivate" trailing',
    ],
    ["missing suffix", "pasted-private", "pasted-private"],
    ["external file", "", "private" + "x".repeat(600)],
  ])("masks mise parse input with %s", async (scenario, dotenv, payload) => {
    const suffix =
      scenario === "missing suffix" ? "" : "', error at line index: 7";
    const cwd = await mkdtemp(join(tmpdir(), "claude-dotenv-"));
    try {
      await writeFile(join(cwd, ".env"), dotenv);
      const report = await runClaudePreflight(
        {
          cwd,
          projectDir: cwd,
          executable: "/bin/claude",
          includeMcpConfig: false,
        },
        {
          execFileSync: (() => {
            throw {
              status: 1,
              stderr: `mise ERROR Error parsing line: '${payload}${suffix}`,
            };
          }) as never,
        }
      );
      expect(JSON.stringify(report)).not.toContain("private");
      expect(report.checks[0]?.summary).toContain(
        "Error parsing line: '[REDACTED]" + suffix
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    [
      "sensitive process names",
      {
        DATABASE_URL: "db-private",
        APP_PASS: "pass-private",
        APP_PASSWD: "passwd-private",
        APP_PAT: "pat-private",
        COOKIE: "cookie-private",
        CHAT_WEBHOOK_URL: "hook-private",
        GIT_AUTHOR_NAME: "e",
      },
      "db-private pass-private passwd-private pat-private cookie-private hook-private",
    ],
    [
      "overlapping values",
      { A_TOKEN: "abcd1234", B_TOKEN: "abcd1234-REMAINDER" },
      "abcd1234-REMAINDER",
    ],
    [
      "encoded and split values",
      { APP_TOKEN: "abc/def" },
      "abc%2Fdef abc/\ndef",
    ],
  ] as const)(
    "redacts %s in shim diagnostics",
    async (_, variables, output) => {
      try {
        for (const [name, value] of Object.entries(variables))
          vi.stubEnv(name, value);
        const report = await runClaudePreflight(
          {
            cwd: process.cwd(),
            executable: "/bin/claude",
            includeMcpConfig: false,
          },
          {
            execFileSync: (() => {
              throw { status: 1, stderr: "mise error " + output };
            }) as never,
          }
        );
        expect(report.checks[0]?.summary).toMatch(
          /mise error (?:\[REDACTED\] ?)+$/
        );
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );

  it.each([
    [
      { status: 1, stdout: "mise: invalid version", stderr: "" },
      "mise: invalid version",
    ],
    [{ code: "ENOBUFS", stderr: "truncated" }, "exceeded the output limit"],
  ] as const)(
    "reports %s without a misleading PATH error",
    async (failure, expected) => {
      const report = await runClaudePreflight(
        {
          cwd: process.cwd(),
          executable: "/bin/claude",
          includeMcpConfig: false,
        },
        {
          execFileSync: (() => {
            throw failure;
          }) as never,
        }
      );
      expect(report.checks[0]?.summary).toContain(expected);
    }
  );

  it("leaves the worker version probe unbounded by default", async () => {
    const exec = vi.fn(execSuccess);
    await runClaudePreflight(
      { cwd: process.cwd(), command: "claude", includeMcpConfig: false },
      { execFileSync: exec as never }
    );
    expect(exec).toHaveBeenCalledWith(
      "claude",
      ["--version"],
      expect.not.objectContaining({ timeout: expect.any(Number) })
    );
  });

  it("reports a clear missing binary failure", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "claude-preflight-bin-"));
    const report = await runClaudePreflight(
      {
        cwd,
        env: { ANTHROPIC_API_KEY: "sk-test" },
        command: "claude",
      },
      {
        execFileSync: vi.fn(() => {
          throw new Error("not found");
        }) as never,
      }
    );

    const binary = report.checks.find((check) => check.id === "claude_binary");
    expect(binary).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("claude could not be found"),
      remediation: expect.stringContaining("Install Claude Code"),
    });
  });

  it("reports missing ANTHROPIC_API_KEY when API key auth is required", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "claude-preflight-key-"));
    const report = await runClaudePreflight(
      { cwd, env: {}, command: "claude" },
      { execFileSync: vi.fn(execSuccess) as never }
    );

    const apiKey = report.checks.find(
      (check) => check.id === "anthropic_api_key"
    );
    expect(apiKey).toMatchObject({
      status: "fail",
      summary: "ANTHROPIC_API_KEY is not configured.",
      remediation: "Set ANTHROPIC_API_KEY for this bare Claude runtime.",
    });
  });

  it("warns when local Claude Code auth is allowed and no API key is configured", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "claude-preflight-local-"));
    const report = await runClaudePreflight(
      {
        cwd,
        env: {},
        command: "claude",
        authMode: "local-or-api-key",
      },
      { execFileSync: vi.fn(execSuccess) as never }
    );

    expect(report.ok).toBe(true);
    expect(
      report.checks.find((check) => check.id === "anthropic_api_key")
    ).toMatchObject({
      status: "warn",
      title: "Claude authentication",
      summary: expect.stringContaining("Claude Code local login"),
      details: { source: "local" },
    });
  });

  it("reports gh authentication failure when requested", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "claude-preflight-gh-"));
    const execFileSync = vi.fn(
      (command: string, args: readonly string[] = []) => {
        if (command === "gh" && args[0] === "auth") {
          throw new Error("not logged in");
        }
        return execSuccess(command, args);
      }
    );

    const report = await runClaudePreflight(
      {
        cwd,
        env: { ANTHROPIC_API_KEY: "sk-test" },
        command: "claude",
        includeGhAuth: true,
      },
      { execFileSync: execFileSync as never }
    );

    const gh = report.checks.find((check) => check.id === "gh_authentication");
    expect(gh).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("gh auth status failed"),
      remediation: expect.stringContaining("gh auth login"),
    });
  });

  it("warns when .mcp.json is missing and fails when it is invalid JSON", async () => {
    const missingCwd = await mkdtemp(
      join(tmpdir(), "claude-preflight-mcp-missing-")
    );
    const missing = await runClaudePreflight(
      {
        cwd: missingCwd,
        env: { ANTHROPIC_API_KEY: "sk-test" },
        command: "claude",
      },
      { execFileSync: vi.fn(execSuccess) as never }
    );
    expect(
      missing.checks.find((check) => check.id === "claude_mcp_config")
    ).toMatchObject({ status: "warn" });

    const invalidCwd = await mkdtemp(
      join(tmpdir(), "claude-preflight-mcp-invalid-")
    );
    await writeFile(join(invalidCwd, ".mcp.json"), "{", "utf8");
    const invalid = await runClaudePreflight(
      {
        cwd: invalidCwd,
        env: { ANTHROPIC_API_KEY: "sk-test" },
        command: "claude",
      },
      { execFileSync: vi.fn(execSuccess) as never }
    );
    expect(
      invalid.checks.find((check) => check.id === "claude_mcp_config")
    ).toMatchObject({ status: "fail" });
  });

  it("ignores removed broker variables when direct API-key auth is required", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "claude-preflight-broker-"));
    const fetchImpl = vi.spyOn(globalThis, "fetch");
    const report = await runClaudePreflight(
      {
        cwd,
        env: {
          AGENT_CREDENTIAL_BROKER_URL: "https://broker.test/agent",
          AGENT_CREDENTIAL_BROKER_SECRET: "secret",
        },
        command: "claude",
      },
      { execFileSync: vi.fn(execSuccess) as never }
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "anthropic_api_key")
    ).toMatchObject({
      status: "fail",
      summary: "ANTHROPIC_API_KEY is not configured.",
      remediation: "Set ANTHROPIC_API_KEY for this bare Claude runtime.",
      details: { source: "missing" },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    fetchImpl.mockRestore();
  });

  it("executes relative Claude binary commands from the workspace cwd", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "claude-preflight-relative-"));
    const expectedCommand = join(cwd, "bin", "claude");
    const execFileSync = vi.fn(
      (
        command: string,
        args: readonly string[] = [],
        options?: { cwd?: string }
      ) => {
        if (command === expectedCommand && args[0] === "--version") {
          expect(options?.cwd).toBe(cwd);
          return Buffer.from("claude 1.2.3\n");
        }
        throw new Error("locator unavailable");
      }
    );

    const report = await runClaudePreflight(
      {
        cwd,
        env: { ANTHROPIC_API_KEY: "sk-test" },
        command: "./bin/claude --print",
      },
      { execFileSync: execFileSync as never }
    );

    expect(
      report.checks.find((check) => check.id === "claude_binary")
    ).toMatchObject({
      status: "pass",
      details: { command: expectedCommand, path: expectedCommand },
    });
  });

  it("formats readable output and detects shell-wrapped Claude commands", () => {
    expect(isClaudeRuntimeCommand("bash -lc 'claude -p'")).toBe(true);
    expect(isClaudeRuntimeCommand("bash -c 'setup_env; claude -p'")).toBe(true);
    expect(
      isClaudeRuntimeCommand(
        "bash -c 'export ANTHROPIC_API_KEY=sk-xxx; claude -p'"
      )
    ).toBe(true);
    expect(isClaudeRuntimeCommand("/usr/local/bin/claude --print")).toBe(true);
    expect(isClaudeRuntimeCommand("./bin/claude-code --print")).toBe(true);
    expect(isClaudeRuntimeCommand("claude-code.exe --print")).toBe(true);
    expect(isClaudeRuntimeCommand("codex app-server")).toBe(false);
    expect(resolveClaudeCommandBinary("bash -lc 'claude -p'")).toBe("claude");
    expect(resolveClaudeCommandBinary("bash -c 'setup_env; claude -p'")).toBe(
      "claude"
    );
    expect(
      resolveClaudeCommandBinary("bash -lc 'setup_env && ./bin/claude-code -p'")
    ).toBe("./bin/claude-code");
    expect(resolveClaudeCommandBinary("bash -lc 'ANTHROPIC=1 claude -p'")).toBe(
      "claude"
    );
    expect(resolveClaudeCommandBinary("/usr/local/bin/claude --print")).toBe(
      "/usr/local/bin/claude"
    );
    expect(
      formatClaudePreflightText({
        ok: false,
        checks: [
          {
            id: "anthropic_api_key",
            title: "Anthropic API key",
            status: "fail",
            summary: "missing",
            remediation: "Set ANTHROPIC_API_KEY",
          },
        ],
      })
    ).toContain("FAIL Anthropic API key");
  });
});
