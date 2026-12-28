import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createClaudePrintRuntimeAdapter } from "@gh-symphony/runtime-claude";
import {
  AGENT_CHILD_CREDENTIAL_ENVIRONMENT_NAMES,
  AGENT_VISIBLE_SYMPHONY_CONTEXT_ENVIRONMENT_NAMES,
  parseWorkflowMarkdown,
  type AgentEvent,
} from "@gh-symphony/core";
import { createWorkerNonCodexRuntimeAdapter } from "../../../packages/worker/src/non-codex-runtime.js";

type Invocation = {
  invocation: number;
  scenario: string;
  argv: string[];
  stdin: string[];
  sessionId: string | null;
  resumeId: string | null;
  forkSession: boolean;
  resultSessionId: string;
  hostMcp: {
    url: string;
    responseStatus: number;
    result?: {
      content?: Array<{ type: string; text: string }>;
    };
    calls?: Array<{
      status: number;
      payload: { result?: unknown; error?: unknown };
    }>;
    error?: { code: number; message: string };
  } | null;
  childBoundary: {
    home: string | null;
    ghConfigDir: string | null;
    gitConfigCount: boolean;
    gitCredentialHelper: boolean;
  };
  trackerCredentialEnvironment: {
    githubGraphqlToken: boolean;
    githubToken: boolean;
    ghToken: boolean;
    githubTokenBrokerSecret: boolean;
    linearApiKey: boolean;
    linearAuthorization: boolean;
  };
  environment: NodeJS.ProcessEnv;
};

type IssueFixture = {
  id: string;
  identifier: string;
  state: string;
  metadata: Record<string, unknown>;
};

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const repoRoot = resolve(__dirname, "../../..");
const stubPath = resolve(repoRoot, "test/e2e/stubs/claude.sh");
const stubWrapperPath = resolve(repoRoot, "test/e2e/stubs/claude");
const createdRoots: string[] = [];
const createdServers: Array<() => Promise<void>> = [];
const execFileAsync = promisify(execFile);

const expectedCredentialEnvironmentNames = [
  "AGENT_CREDENTIAL_BROKER_URL",
  "AGENT_CREDENTIAL_BROKER_SECRET",
  "AGENT_CREDENTIAL_CACHE_PATH",
  "GH_SYMPHONY_HTTP_TOKEN",
  "GITHUB_GIT_HOST",
  "GITHUB_GIT_USERNAME",
  "GIT_ASKPASS",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_KEY_0",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_VALUE_0",
  "GIT_DIR",
  "GIT_SSH",
  "GIT_SSH_COMMAND",
  "GIT_WORK_TREE",
  "GITHUB_TOKEN_BROKER_URL",
  "GITHUB_TOKEN_CACHE_PATH",
  "SSH_AGENT_PID",
  "SSH_ASKPASS",
  "SSH_AUTH_SOCK",
  "XDG_CONFIG_HOME",
] as const;

const expectedVisibleContext = {
  SYMPHONY_ASSIGNED_BRANCH: "symphony/e2e-child-contract",
  SYMPHONY_ISSUE_ID: "issue-child-contract",
  SYMPHONY_ISSUE_IDENTIFIER: "test-owner/test-repo#872",
  SYMPHONY_ISSUE_STATE: "In progress",
  SYMPHONY_TRACKER_KIND: "github-project",
  SYMPHONY_WORKER_SOCKET: "/tmp/fixture.sock",
  TARGET_REPOSITORY_CLONE_URL: "https://github.com/test-owner/test-repo.git",
  TARGET_REPOSITORY_NAME: "test-repo",
  TARGET_REPOSITORY_OWNER: "test-owner",
  TARGET_REPOSITORY_URL: "https://github.com/test-owner/test-repo",
} as const;

beforeAll(async () => {
  await chmodExecutable(stubPath);
  await chmodExecutable(stubWrapperPath);
});

afterEach(async () => {
  await Promise.all(createdServers.splice(0).map((close) => close()));
  while (createdRoots.length > 0) {
    const root = createdRoots.pop();
    if (root) {
      await rm(root, { recursive: true, force: true });
    }
  }
});

describe("Claude Docker E2E with stub claude binary", () => {
  it.each([
    { name: "default isolation", inheritEnvironment: false },
    { name: "compatibility mode", inheritEnvironment: true },
  ])(
    "runs a real custom child with $name credential semantics",
    async ({ inheritEnvironment }) => {
      const root = await mkdtemp(join(tmpdir(), "worker-custom-e2e-"));
      createdRoots.push(root);
      const workspace = join(root, "workspace");
      const runtimeDirectory = join(root, "runtime");
      const hostHome = join(root, "operator-home");
      const outputPath = join(root, "custom-child.json");
      const commandPath = join(root, "custom-child.cjs");
      await mkdir(join(hostHome, ".config", "gh"), { recursive: true });
      await mkdir(workspace, { recursive: true });
      await writeFile(
        join(hostHome, ".config", "gh", "hosts.yml"),
        "github.com:\n  oauth_token: operator-secret\n"
      );
      await writeFile(
        join(hostHome, ".gitconfig"),
        "[user]\n  name = Operator\n[credential]\n  helper = store\n"
      );
      await writeFile(
        commandPath,
        `const fs = require("node:fs");
const path = require("node:path");
const env = process.env;
fs.writeFileSync(process.argv[2], JSON.stringify({
  workerKeys: Object.keys(env).filter(key => ["GH_SYMPHONY_HTTP_TOKEN", "SYMPHONY_ORCHESTRATOR_TOKEN", "SYMPHONY_RUN_ID", "SYMPHONY_TRACKER_ITEM_ID"].includes(key)),
  customAuth: env.CUSTOM_AGENT_TOKEN ?? null,
  secondAuth: env.CUSTOM_AGENT_ID ?? null,
  foreignAuth: env.OTHER_AGENT_TOKEN ?? null,
  githubToken: env.GITHUB_TOKEN ?? null,
  linearApiKey: env.LINEAR_API_KEY ?? null,
  githubBrokerSecret: env.GITHUB_TOKEN_BROKER_SECRET ?? null,
  agentBrokerSecret: env.AGENT_CREDENTIAL_BROKER_SECRET ?? null,
  trackerSecret: env.TRACKER_SECRET ?? null,
  home: env.HOME ?? null,
  userProfile: env.USERPROFILE ?? null,
  ghConfigDir: env.GH_CONFIG_DIR ?? null,
  hostGhAuthVisible: fs.existsSync(path.join(env.HOME, ".config", "gh", "hosts.yml")),
  childGhAuthVisible: fs.existsSync(path.join(env.GH_CONFIG_DIR, "hosts.yml")),
  gitIdentityVisible: fs.existsSync(path.join(env.HOME, ".gitconfig")) && fs.readFileSync(path.join(env.HOME, ".gitconfig"), "utf8").includes("name = Operator"),
  gitCredentialHelperVisible: fs.existsSync(path.join(env.HOME, ".gitconfig")) && fs.readFileSync(path.join(env.HOME, ".gitconfig"), "utf8").includes("helper = store"),
  gitConfigInjectionVisible: Boolean(env.GIT_CONFIG_KEY_0 || env.GIT_CONFIG_VALUE_0),
  prompt: env.SYMPHONY_RENDERED_PROMPT ?? null,
}));
`,
        "utf8"
      );
      const workflowPath = join(workspace, "WORKFLOW.md");
      await writeFile(
        workflowPath,
        `---
runtime:
  kind: custom
  command: other
  auth:
    env: OTHER_AGENT_TOKEN
runtimes:
  tool:
    kind: custom
    command: ${process.execPath}
    args: [${JSON.stringify(commandPath)}, ${JSON.stringify(outputPath)}]
    auth:
      env: [CUSTOM_AGENT_TOKEN, CUSTOM_AGENT_ID]
    isolation:
      inherit_environment: ${inheritEnvironment}
---
Prompt`
      );
      const workflow = parseWorkflowMarkdown(
        await readFile(workflowPath, "utf8"),
        {}
      );
      const adapter = createWorkerNonCodexRuntimeAdapter(
        {
          ...workflow,
          runtime: workflow.runtimeProfiles.tool!,
        },
        {
          workingDirectory: workspace,
          runtimeDirectory,
          env: {
            PATH: process.env.PATH,
            HOME: hostHome,
            USERPROFILE: hostHome,
            GH_CONFIG_DIR: join(hostHome, ".config", "gh"),
            GH_SYMPHONY_HTTP_TOKEN: "operator-only",
            SYMPHONY_ORCHESTRATOR_TOKEN: "worker-only",
            SYMPHONY_RUN_ID: "worker-run",
            SYMPHONY_TRACKER_ITEM_ID: "item",
            CUSTOM_AGENT_TOKEN: "custom-agent-token",
            CUSTOM_AGENT_ID: "custom-agent-id",
            OTHER_AGENT_TOKEN: "other-token",
            GITHUB_TOKEN: "github-token",
            LINEAR_API_KEY: "linear-token",
            GITHUB_TOKEN_BROKER_SECRET: "github-broker-secret",
            AGENT_CREDENTIAL_BROKER_SECRET: "agent-broker-secret",
            GIT_CONFIG_KEY_0: "credential.helper",
            GIT_CONFIG_VALUE_0: "store",
            SYMPHONY_TRACKER_SECRET_ENVIRONMENT_NAMES: JSON.stringify([
              "TRACKER_SECRET",
            ]),
            TRACKER_SECRET: "tracker-secret",
          },
        }
      );

      await adapter.prepare();
      for (const prompt of ["custom E2E prompt", "continue"]) {
        const result = await adapter.spawnTurn({ prompt });
        expect(result).toMatchObject({ result: "success" });
        const child = JSON.parse(await readFile(outputPath, "utf8")) as Record<
          string,
          string | boolean | null
        >;

        expect(child).toMatchObject({
          customAuth: "custom-agent-token",
          secondAuth: "custom-agent-id",
          foreignAuth: null,
          home: join(runtimeDirectory, "child-home"),
          userProfile: join(runtimeDirectory, "child-home"),
          ghConfigDir: join(runtimeDirectory, "child-home", "gh"),
          hostGhAuthVisible: false,
          childGhAuthVisible: false,
          gitIdentityVisible: true,
          gitCredentialHelperVisible: false,
          gitConfigInjectionVisible: false,
          prompt,
          workerKeys: [],
        });
        const rawSecretValues = {
          githubToken: "github-token",
          linearApiKey: "linear-token",
          githubBrokerSecret: "github-broker-secret",
          agentBrokerSecret: "agent-broker-secret",
          trackerSecret: "tracker-secret",
        } as const;
        for (const name of Object.keys(rawSecretValues)) {
          expect(child[name]).toBeNull();
        }
      }
    }
  );

  it("processes one issue from Ready to In progress to In review", async () => {
    const harness = await createHarness("success");
    const issue: IssueFixture = {
      id: "issue-claude-success",
      identifier: "test-owner/test-repo#224",
      state: "Ready",
      metadata: {},
    };
    await harness.writeIssues([issue]);

    await harness.transitionIssue(issue.id, "In progress");
    const result = await harness.runTurn("run-success", {
      messages: { type: "user", text: "Handle one E2E issue." },
    });
    expect(result.result).toBe("success");
    await harness.transitionIssue(issue.id, "In review");

    const [updatedIssue] = await harness.readIssues();
    expect(updatedIssue?.state).toBe("In review");
    expect(await harness.readIssueStatusEvents()).toEqual([
      "Ready",
      "In progress",
      "In review",
    ]);
    expect(await harness.readInvocations()).toHaveLength(1);
  });

  it("enforces the exported agent-child environment contract", async () => {
    const injectedCredentials = Object.fromEntries(
      expectedCredentialEnvironmentNames.map((name) => [
        name,
        agentChildCredentialFixtureValue(name),
      ])
    );
    const injectedEnvironment = {
      ...injectedCredentials,
      ...expectedVisibleContext,
    };
    const harness = await createHarness("success", injectedEnvironment);

    await harness.runTurn("run-child-contract", {
      messages: { type: "user", text: "Inspect the child environment." },
    });

    const invocation = (await harness.readInvocations()).at(-1);
    const childEnvironment = invocation?.environment ?? {};
    assertAgentChildEnvironment(
      childEnvironment,
      join(harness.root, "workspace-runtime", "child-home")
    );
  });

  it("routes worker claude-print runtime through the adapter lifecycle", async () => {
    const root = await mkdtemp(join(tmpdir(), "worker-claude-e2e-"));
    createdRoots.push(root);
    const workspace = join(root, "workspace");
    const runtimeRoot = join(root, "runtime");
    const logDir = join(root, "stub-log");
    const workflowPath = join(workspace, "WORKFLOW.md");
    await mkdir(workspace, { recursive: true });
    await mkdir(runtimeRoot, { recursive: true });
    await mkdir(logDir, { recursive: true });
    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
  active_states: [Ready, In progress, Land]
agent:
  runtime_by_state:
    Ready: plan
    In progress: plan
runtime:
  kind: codex-app-server
runtimes:
  plan:
    kind: claude-print
    command: claude
    model: worker-model
  tool:
    kind: custom
    command: tool
    auth:
      env: TOOL_SECRET
---
Worker prompt.
`,
      "utf8"
    );
    const remote = join(root, "remote.git");
    await runGit(root, "init", "--bare", remote);
    await runGit(remote, "config", "http.receivepack", "true");
    await runGit(workspace, "init", "-b", "feat/assigned");
    // The isolated --version probe logs inside the fixture. Keep that test
    // instrumentation out of the clean handoff's Git snapshot.
    await writeFile(
      join(workspace, ".git", "info", "exclude"),
      "/.claude-stub/\n"
    );
    await runGit(workspace, "config", "user.name", "Symphony E2E");
    await runGit(workspace, "config", "user.email", "e2e@example.com");
    await runGit(workspace, "add", "WORKFLOW.md");
    await runGit(workspace, "commit", "-m", "test: seed Claude workspace");
    await runGit(workspace, "remote", "add", "origin", remote);
    await runGit(workspace, "push", "origin", "feat/assigned");
    const authenticatedGitServer = await createAuthenticatedGitServer(
      root,
      "stub-token"
    );
    createdServers.push(authenticatedGitServer.close);
    const authenticatedRemoteUrl = `${authenticatedGitServer.url}/${remote.slice(root.length + 1)}`;
    await runGit(
      workspace,
      "remote",
      "set-url",
      "origin",
      authenticatedRemoteUrl
    );
    await runGit(
      workspace,
      "commit",
      "--allow-empty",
      "-m",
      "test: exercise authenticated Claude push"
    );
    const fetchMockPath = join(root, "host-mcp-fetch-mock.cjs");
    await writeFile(
      fetchMockPath,
      `const fs = require("fs");
const originalFetch = global.fetch;
global.fetch = async (url, options) => {
  if (String(url) !== "https://api.github.com/graphql") {
    return originalFetch(url, options);
  }
  const authorization = options?.headers?.authorization;
  fs.appendFileSync(process.env.CLAUDE_STUB_LOG_DIR + "/host-fetch.ndjson", JSON.stringify({
    hostCredentialUsed: authorization === "Bearer stub-token",
    body: options?.body,
  }) + "\\n");
  const body = String(options?.body);
  const payload = body.includes("addComment")
    ? { data: { addComment: { commentEdge: { node: { id: "comment-claude" } } } } }
    : body.includes("updateProjectV2ItemFieldValue")
      ? { data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: "item-worker-claude" } } } }
      : { data: { viewer: { login: "host-mcp-stub" } } };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};
`,
      "utf8"
    );

    const workerEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${resolve(repoRoot, "test/e2e/stubs")}:${process.env.PATH ?? ""}`,
      CLAUDE_STUB_LOG_DIR: logDir,
      CLAUDE_STUB_SCENARIO: "success",
      CLAUDE_STUB_CALL_HOST_MCP: "true",
      NODE_OPTIONS: `--require ${fetchMockPath}`,
      ANTHROPIC_API_KEY: "stub-anthropic-key",
      OPENAI_API_KEY: "stub-openai-key",
      TOOL_SECRET: "stub-tool-secret",
      GH_SYMPHONY_HTTP_TOKEN: "operator-only",
      GITHUB_GRAPHQL_TOKEN: "stub-token",
      GITHUB_TOKEN: "stub-github-token",
      GH_TOKEN: "stub-gh-token",
      GITHUB_GIT_HOST: authenticatedGitServer.host,
      GIT_SSL_NO_VERIFY: "1",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "credential.helper",
      GIT_CONFIG_VALUE_0: "",
      LINEAR_API_KEY: "stub-linear-api-key",
      LINEAR_AUTHORIZATION: "Bearer stub-linear-authorization",
      SYMPHONY_TRACKER_SECRET_ENVIRONMENT_NAMES: JSON.stringify([
        "GITHUB_GRAPHQL_TOKEN",
        "GITHUB_TOKEN",
        "GH_TOKEN",
        "GITHUB_TOKEN_BROKER_SECRET",
        "LINEAR_API_KEY",
        "LINEAR_AUTHORIZATION",
      ]),
      GITHUB_PROJECT_ID: "stub-project",
      WORKING_DIRECTORY: workspace,
      SYMPHONY_ASSIGNED_BRANCH: "feat/assigned",
      TARGET_REPOSITORY_CLONE_URL: authenticatedRemoteUrl,
      WORKSPACE_RUNTIME_DIR: runtimeRoot,
      SYMPHONY_RUNTIME_PROFILE: "plan",
      SYMPHONY_RUNTIME_KIND: "claude-print",
      SYMPHONY_RUNTIME_MODEL: "worker-model",
      SYMPHONY_WORKFLOW_PATH: workflowPath,
      SYMPHONY_RENDERED_PROMPT: "Handle worker runtime adapter issue.",
      SYMPHONY_RUN_ID: "run-worker-claude",
      SYMPHONY_ISSUE_ID: "issue-worker-claude",
      SYMPHONY_ISSUE_IDENTIFIER: "test-owner/test-repo#254",
      SYMPHONY_ISSUE_NATIVE_REF: JSON.stringify({
        itemId: "item-worker-claude",
      }),
      SYMPHONY_ISSUE_STATE: "Ready",
      SYMPHONY_MAX_TURNS: "3",
      SYMPHONY_CONTINUATION_GUIDANCE: "Continue with the same Claude session.",
    };
    const dispatchedWorkflow = await readFile(workflowPath, "utf8");
    for (const edit of [
      dispatchedWorkflow.replace("claude-print", "custom"),
      dispatchedWorkflow.replace("worker-model", "other-model"),
    ]) {
      await writeFile(workflowPath, edit);
      const rejected = await runWorkerProcess({
        cwd: repoRoot,
        env: workerEnv,
      });
      expect(rejected.exitCode, rejected.stderr).toBe(1);
      expect(rejected.stderr).toContain(
        'Runtime profile "plan" changed since dispatch'
      );
      expect(rejected.stderr).not.toContain("Claude runtime preflight");
      const heartbeat = rejected.stderr
        .split("\n")
        .filter((line) => line.startsWith('{"type":"heartbeat"'))
        .at(-1);
      const failure = JSON.parse(heartbeat!);
      expect(failure).toMatchObject({ runPhase: "failed" });
      expect(failure).not.toHaveProperty("runtimeKind");
    }
    await writeFile(workflowPath, dispatchedWorkflow);
    const leaseServer = await createTurnLeaseServer(["In progress", "Land"]);
    let result: Awaited<ReturnType<typeof runWorkerProcess>>;
    try {
      result = await runWorkerProcess({
        cwd: repoRoot,
        env: {
          ...workerEnv,
          SYMPHONY_ORCHESTRATOR_URL: leaseServer.url,
          SYMPHONY_ORCHESTRATOR_TOKEN: "stub-orchestrator-token",
        },
      });
    } finally {
      await leaseServer.close();
    }

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stderr).toContain("Claude runtime preflight");
    expect(result.stderr).toContain("claude-print/result");
    const claudeTokenEvents = result.stderr
      .split("\n")
      .filter((line) =>
        /^\{"type":"(heartbeat|codex_update|turn_started|turn_completed|turn_failed)"/.test(
          line
        )
      )
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((event) => event.tokenUsage !== undefined);
    assertFinalPushHeartbeats(result.stderr);
    expect(claudeTokenEvents.length).toBeGreaterThan(0);
    expect(claudeTokenEvents.at(-1)).toMatchObject({
      type: "heartbeat",
      gitSyncSucceeded: true,
      profileSwitchProgress: false,
      sessionInfo: {
        exitClassification: "runtime_profile_changed",
        turnCount: 2,
      },
    });
    for (const event of claudeTokenEvents)
      expect(event).toMatchObject({
        runtimeKind: "claude-print",
        tokenUsageMeasured: false,
        tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      });

    expect(result.stderr).toContain('"type":"turn_completed"');
    expect(result.stderr).not.toContain("sending codex initialize");
    expect(result.stderr).not.toContain("codex client protocol");
    // The version probe does not inherit CLAUDE_STUB_LOG_DIR.
    const probes = await readStubInvocations(join(workspace, ".claude-stub"));
    expect(probes).toHaveLength(1);
    expect(probes[0]?.argv).toEqual(["--version"]);
    for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "TOOL_SECRET"]) {
      expect(probes[0]?.environment).not.toHaveProperty(key);
    }
    const workerInvocations = await readStubInvocations(logDir);
    // In progress keeps the plan session. Land selects default before turn three.
    expect(workerInvocations).toHaveLength(2);
    const invocations = [...probes, ...workerInvocations];
    for (const { environment } of invocations) {
      expect(environment).not.toHaveProperty("GH_SYMPHONY_HTTP_TOKEN");
      expect(environment).not.toHaveProperty("GITHUB_GRAPHQL_TOKEN");
      expect(environment).not.toHaveProperty("SYMPHONY_ORCHESTRATOR_TOKEN");
      expect(environment).not.toHaveProperty("SYMPHONY_RUN_ID");
      expect(environment).not.toHaveProperty("SYMPHONY_ORCHESTRATOR_URL");
    }
    for (const { argv, environment } of workerInvocations) {
      expect(environment.ANTHROPIC_API_KEY).toBe("stub-anthropic-key");
      expect(environment).not.toHaveProperty("OPENAI_API_KEY");
      expect(environment).not.toHaveProperty("TOOL_SECRET");
      const index = argv.indexOf("--model");
      expect(argv.slice(index, index + 2)).toEqual(["--model", "worker-model"]);
    }
    expect(workerInvocations[1]?.argv).toContain("--resume");
    expect(workerInvocations[1]?.argv).not.toContain("--fork-session");
    expect(workerInvocations[1]?.stdin.join("\n")).toContain(
      "Continue with the same Claude session."
    );
    expect(invocations.at(-1)?.trackerCredentialEnvironment).toEqual({
      githubGraphqlToken: false,
      githubToken: false,
      ghToken: false,
      githubTokenBrokerSecret: false,
      linearApiKey: false,
      linearAuthorization: false,
    });
    expect(invocations.at(-1)?.childBoundary).toEqual({
      home: join(runtimeRoot, "child-home"),
      ghConfigDir: join(runtimeRoot, "child-home", "gh"),
      gitConfigCount: false,
      gitCredentialHelper: false,
    });
    expect(invocations.at(-1)?.hostMcp).toMatchObject({
      url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/),
      responseStatus: 200,
      result: {
        content: [
          expect.objectContaining({
            text: expect.stringContaining("item-worker-claude"),
          }),
        ],
      },
    });
    const hostFetches = (
      await readFile(join(logDir, "host-fetch.ndjson"), "utf8")
    )
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as { hostCredentialUsed: boolean; body: string }
      );
    // The fixture runs two Claude turns, each issuing query/comment/state calls.
    expect(hostFetches).toHaveLength(6);
    expect(hostFetches.every((entry) => entry.hostCredentialUsed)).toBe(true);
    expect(hostFetches.map((entry) => entry.body).join("\n")).toContain(
      "addComment"
    );
    expect(hostFetches.map((entry) => entry.body).join("\n")).toContain(
      "updateProjectV2ItemFieldValue"
    );
    expect(result.stderr).toContain("host MCP server started");
    expect(result.stderr).toContain("host MCP server stopped");
    expect(result.stderr).toContain("host Git transport pushed feat/assigned");
    expect(authenticatedGitServer.authenticatedPaths).toEqual(
      expect.arrayContaining([
        "/remote.git/info/refs?service=git-receive-pack",
        "/remote.git/git-receive-pack",
      ])
    );

    const competing = join(root, "competing");
    await runGit(root, "clone", remote, competing);
    await runGit(competing, "switch", "feat/assigned");
    await runGit(competing, "config", "user.name", "Symphony E2E");
    await runGit(competing, "config", "user.email", "e2e@example.com");
    await runGit(competing, "commit", "--allow-empty", "-m", "remote race");
    await runGit(competing, "push", "origin", "feat/assigned");
    await runGit(workspace, "commit", "--allow-empty", "-m", "agent commit");

    const failureLeaseServer = await createTurnLeaseServer();
    let failureResult: Awaited<ReturnType<typeof runWorkerProcess>>;
    try {
      failureResult = await runWorkerProcess({
        cwd: repoRoot,
        env: {
          ...workerEnv,
          CLAUDE_STUB_CALL_HOST_MCP: "false",
          SYMPHONY_RUN_ID: "run-worker-claude-transport-failure",
          SYMPHONY_MAX_TURNS: "1",
          SYMPHONY_ORCHESTRATOR_URL: failureLeaseServer.url,
          SYMPHONY_ORCHESTRATOR_TOKEN: "stub-orchestrator-token",
        },
      });
    } finally {
      await failureLeaseServer.close();
    }

    expect(failureResult.exitCode).toBe(1);
    const failedHeartbeat = failureResult.stderr
      .split("\n")
      .filter((line) => line.startsWith('{"type":"heartbeat"'))
      .at(-1);
    expect(JSON.parse(failedHeartbeat!)).toMatchObject({
      runPhase: "failed",
      profileSwitchProgress: false,
    });
    expect(failureResult.stderr).toContain(
      '"runPhase":"failed","lastError":"git_transport_failed:'
    );
    expect(failureResult.stderr).toContain(
      "origin/feat/assigned is not an ancestor"
    );
  });

  it("publishes and protects the Codex worker lifecycle with a direct host credential", async () => {
    const root = await mkdtemp(join(tmpdir(), "worker-codex-transport-e2e-"));
    createdRoots.push(root);
    const workspace = join(root, "workspace");
    const runtimeRoot = join(root, "runtime");
    const binDir = join(root, "bin");
    const workflowPath = join(workspace, "WORKFLOW.md");
    const childEnvironmentPath = join(root, "codex-child-environment.json");
    const argvPath = join(root, "codex-argv.json");
    await mkdir(workspace, { recursive: true });
    await mkdir(runtimeRoot, { recursive: true });
    await mkdir(binDir, { recursive: true });
    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
  active_states: [Ready, In progress]
runtime:
  kind: claude-print
runtimes:
  review:
    kind: codex-app-server
    command: codex app-server
    model: alternate
  implement:
    kind: codex-app-server
    command: codex app-server
    model: 'team "a"\\fast'
agent:
  runtime_by_state:
    Ready: implement
    In progress: review
  max_turns: 2
---
Worker prompt.
`,
      "utf8"
    );
    const codexStub = join(binDir, "codex");
    await writeFile(
      codexStub,
      `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(argvPath)}, JSON.stringify(process.argv.slice(2)));
fs.writeFileSync(${JSON.stringify(childEnvironmentPath)}, JSON.stringify(process.env));
const readline = require("node:readline");
const lines = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ jsonrpc: "2.0", id: message.id, result: { serverInfo: { name: "codex-stub", version: "1" } } });
  } else if (message.method === "thread/start") {
    send({ jsonrpc: "2.0", id: message.id, result: { thread: { id: "thread-stub" } } });
  } else if (message.method === "turn/start") {
    fs.writeFileSync("agent-work.txt", "implementation");
    send({ jsonrpc: "2.0", id: message.id, result: { turn: { id: "turn-stub" } } });
    setTimeout(() => {
      send({ jsonrpc: "2.0", method: "turn/completed", params: {} });
    }, 10);
  }
});
`,
      "utf8"
    );
    await chmodExecutable(codexStub);

    const remote = join(root, "remote.git");
    await runGit(root, "init", "--bare", remote);
    await runGit(remote, "config", "http.receivepack", "true");
    await runGit(workspace, "init", "-b", "feat/assigned");
    await runGit(workspace, "config", "user.name", "Symphony E2E");
    await runGit(workspace, "config", "user.email", "e2e@example.com");
    await runGit(workspace, "add", "WORKFLOW.md");
    await runGit(workspace, "commit", "-m", "test: seed Codex workspace");
    await runGit(workspace, "remote", "add", "origin", remote);
    await runGit(workspace, "push", "origin", "feat/assigned");
    const authenticatedGitServer = await createAuthenticatedGitServer(
      root,
      "stub-token"
    );
    createdServers.push(authenticatedGitServer.close);
    const authenticatedRemoteUrl = `${authenticatedGitServer.url}/${remote.slice(root.length + 1)}`;
    await runGit(
      workspace,
      "remote",
      "set-url",
      "origin",
      authenticatedRemoteUrl
    );
    await runGit(
      workspace,
      "commit",
      "--allow-empty",
      "-m",
      "test: exercise authenticated Codex push"
    );
    const expectedCodexVisibleContext = {
      ...expectedVisibleContext,
      SYMPHONY_ASSIGNED_BRANCH: "feat/assigned",
      SYMPHONY_ISSUE_ID: "issue-worker-codex",
      SYMPHONY_ISSUE_IDENTIFIER: "test-owner/test-repo#700",
      TARGET_REPOSITORY_CLONE_URL: authenticatedRemoteUrl,
    };
    const successLeaseServer = await createTurnLeaseServer();
    let successResult: Awaited<ReturnType<typeof runWorkerProcess>>;
    try {
      successResult = await runWorkerProcess({
        cwd: repoRoot,
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          GH_SYMPHONY_HTTP_TOKEN: "operator-only",
          CODEX_PROJECT_ID: "e2e-project",
          OPENAI_API_KEY: "stub-openai-key",
          GITHUB_GRAPHQL_TOKEN: "stub-token",
          GITHUB_TOKEN_BROKER_URL: undefined,
          GITHUB_TOKEN_BROKER_SECRET: undefined,
          GITHUB_GIT_HOST: authenticatedGitServer.host,
          GIT_SSL_NO_VERIFY: "1",
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "credential.helper",
          GIT_CONFIG_VALUE_0: "",
          WORKING_DIRECTORY: workspace,
          ...expectedCodexVisibleContext,
          WORKSPACE_RUNTIME_DIR: runtimeRoot,
          SYMPHONY_RUNTIME_PROFILE: "implement",
          SYMPHONY_WORKFLOW_PATH: workflowPath,
          SYMPHONY_RENDERED_PROMPT: "Handle worker Codex issue.",
          SYMPHONY_RUN_ID: "run-worker-codex-transport-success",
          SYMPHONY_MAX_TURNS: "2",
          SYMPHONY_APPROVAL_POLICY: "never",
          SYMPHONY_THREAD_SANDBOX: "workspace-write",
          SYMPHONY_TURN_SANDBOX_POLICY: "dangerFullAccess",
          SYMPHONY_ORCHESTRATOR_URL: successLeaseServer.url,
          SYMPHONY_ORCHESTRATOR_TOKEN: "stub-orchestrator-token",
        },
      });
    } finally {
      await successLeaseServer.close();
    }

    expect(successResult.exitCode, successResult.stderr).toBe(0);
    expect(successResult.stderr).toContain(
      '"exitClassification":"runtime_profile_changed"'
    );
    expect(successResult.stderr).toContain('"profileSwitchProgress":true');
    expect(successResult.stderr.match(/"type":"turn_started"/g)).toHaveLength(
      1
    );
    expect(JSON.parse(await readFile(argvPath, "utf8"))).toEqual([
      "app-server",
      "-c",
      String.raw`model="team \"a\"\\fast"`,
    ]);
    assertFinalPushHeartbeats(successResult.stderr);
    expect(successResult.stderr).toContain(
      "host Git transport pushed feat/assigned"
    );
    expect(authenticatedGitServer.authenticatedPaths).toEqual(
      expect.arrayContaining([
        "/remote.git/info/refs?service=git-receive-pack",
        "/remote.git/git-receive-pack",
      ])
    );

    const competing = join(root, "competing");
    await runGit(root, "clone", remote, competing);
    await runGit(competing, "switch", "feat/assigned");
    await runGit(competing, "config", "user.name", "Symphony E2E");
    await runGit(competing, "config", "user.email", "e2e@example.com");
    await runGit(competing, "commit", "--allow-empty", "-m", "remote race");
    await runGit(competing, "push", "origin", "feat/assigned");
    await runGit(workspace, "commit", "--allow-empty", "-m", "agent commit");

    const leaseServer = await createTurnLeaseServer();
    let result: Awaited<ReturnType<typeof runWorkerProcess>>;
    try {
      result = await runWorkerProcess({
        cwd: repoRoot,
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env.PATH ?? ""}`,
          GH_SYMPHONY_HTTP_TOKEN: "operator-only",
          CODEX_PROJECT_ID: "e2e-project",
          OPENAI_API_KEY: "stub-openai-key",
          GITHUB_GRAPHQL_TOKEN: "stub-token",
          GITHUB_TOKEN_BROKER_URL: undefined,
          GITHUB_TOKEN_BROKER_SECRET: undefined,
          GITHUB_GIT_HOST: authenticatedGitServer.host,
          GIT_SSL_NO_VERIFY: "1",
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "credential.helper",
          GIT_CONFIG_VALUE_0: "",
          WORKING_DIRECTORY: workspace,
          ...expectedCodexVisibleContext,
          WORKSPACE_RUNTIME_DIR: runtimeRoot,
          SYMPHONY_RUNTIME_PROFILE: "implement",
          SYMPHONY_WORKFLOW_PATH: workflowPath,
          SYMPHONY_RENDERED_PROMPT: "Handle worker Codex issue.",
          SYMPHONY_RUN_ID: "run-worker-codex-transport-failure",
          SYMPHONY_MAX_TURNS: "1",
          SYMPHONY_APPROVAL_POLICY: "never",
          SYMPHONY_THREAD_SANDBOX: "workspace-write",
          SYMPHONY_TURN_SANDBOX_POLICY: "dangerFullAccess",
          SYMPHONY_ORCHESTRATOR_URL: leaseServer.url,
          SYMPHONY_ORCHESTRATOR_TOKEN: "stub-orchestrator-token",
        },
      });
    } finally {
      await leaseServer.close();
    }

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("sending codex initialize");
    expect(result.stderr).toContain(
      '"runPhase":"failed","lastError":"git_transport_failed:'
    );
    expect(result.stderr).toContain("origin/feat/assigned is not an ancestor");
    const childEnvironment = JSON.parse(
      await readFile(childEnvironmentPath, "utf8")
    ) as NodeJS.ProcessEnv;
    assertAgentChildEnvironment(
      childEnvironment,
      join(runtimeRoot, "child-home"),
      {
        ...expectedCodexVisibleContext,
        SYMPHONY_WORKER_SOCKET: expect.any(String),
      }
    );
  });

  it("OT-08/OT-09: starts with unresolved OTLP references and emits measured session deltas", async () => {
    const root = await mkdtemp(join(tmpdir(), "worker-otlp-provenance-"));
    createdRoots.push(root);
    const workspace = join(root, "workspace");
    const runtimeRoot = join(root, "runtime");
    const childEnvironmentPath = join(root, "child-env.json");
    const argvPath = join(root, "codex-argv.json");
    await mkdir(workspace, { recursive: true });
    await mkdir(runtimeRoot, { recursive: true });
    const stub = join(root, "codex");
    await writeFile(
      stub,
      `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(argvPath)}, JSON.stringify(process.argv.slice(2)));
fs.writeFileSync(${JSON.stringify(childEnvironmentPath)}, JSON.stringify(process.env));
const lines = require("node:readline").createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
let turn = 0;
lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") send({ id: message.id, result: {} });
  if (message.method === "thread/start") send({ id: message.id, result: { thread: { id: "measured-thread" } } });
  if (message.method === "turn/start") {
    turn++;
    fs.appendFileSync(${JSON.stringify(childEnvironmentPath + ".turns")}, JSON.stringify(Object.keys(process.env).filter(key => ["SYMPHONY_ORCHESTRATOR_TOKEN", "SYMPHONY_RUN_ID", "SYMPHONY_ORCHESTRATOR_URL"].includes(key))) + "\\n");
    send({ id: message.id, result: { turn: { id: "turn-" + turn } } });
    setTimeout(() => {
    send({ method: "item/agentMessage/delta", params: { delta: "started" } });
    if (turn === 1) send({ method: "thread/tokenUsage/updated", params: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } });
    send({ method: "thread/tokenUsage/updated", params: { info: { total_token_usage: { input_tokens: turn * 10, output_tokens: turn * 5, total_tokens: turn * 15 }, last_token_usage: { input_tokens: 900 } } } });
    send({ method: "thread/tokenUsage/updated", params: { usage: { input_tokens: 999, output_tokens: 999 } } });
    setTimeout(() => send({ method: "turn/completed", params: {} }), 10);
    }, 20);
  }
});
`
    );
    await chmodExecutable(stub);
    const workflowPath = join(workspace, "WORKFLOW.md");
    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
runtime:
  kind: codex-app-server
  command: codex app-server
observability:
  otlp:
    enabled: true
    endpoint: env:OTLP_MISSING_ENDPOINT
    headers:
      Authorization: env:OTLP_MISSING_AUTH
---
Worker prompt.
`
    );
    const remote = join(root, "remote.git");
    await runGit(root, "init", "--bare", remote);
    await runGit(workspace, "init", "-b", "symphony/test-990");
    await runGit(workspace, "config", "user.name", "Symphony E2E");
    await runGit(workspace, "config", "user.email", "e2e@example.com");
    await runGit(workspace, "add", "WORKFLOW.md");
    await runGit(workspace, "commit", "-m", "test: seed provenance workspace");
    await runGit(workspace, "remote", "add", "origin", remote);
    const leaseServer = await createTurnLeaseServer();
    let result: Awaited<ReturnType<typeof runWorkerProcess>>;
    try {
      // Handcrafted launcher environment models the orchestrator's stripped
      // environment: no exporter variables or referenced auth values exist.
      result = await runWorkerProcess({
        cwd: repoRoot,
        env: {
          PATH: `${root}:${process.env.PATH ?? ""}`,
          HOME: root,
          CODEX_PROJECT_ID: "otlp-provenance",
          WORKING_DIRECTORY: workspace,
          WORKSPACE_RUNTIME_DIR: runtimeRoot,
          SYMPHONY_WORKFLOW_PATH: workflowPath,
          SYMPHONY_RUN_ID: "run-990",
          SYMPHONY_ISSUE_ID: "issue-990",
          SYMPHONY_ISSUE_IDENTIFIER: "test-owner/test-repo#990",
          SYMPHONY_RENDERED_PROMPT: "Measure tokens.",
          SYMPHONY_MAX_TURNS: "2",
          SYMPHONY_ASSIGNED_BRANCH: "symphony/test-990",
          TARGET_REPOSITORY_CLONE_URL: remote,
          SYMPHONY_ORCHESTRATOR_URL: leaseServer.url,
          SYMPHONY_ORCHESTRATOR_TOKEN: "lease-only-token",
        },
      });
    } finally {
      await leaseServer.close();
    }
    expect(result.exitCode, result.stderr).toBe(0);
    expect(JSON.parse(await readFile(argvPath, "utf8"))).toEqual([
      "app-server",
    ]);
    expect(
      (await readFile(childEnvironmentPath + ".turns", "utf8"))
        .trim()
        .split("\n")
    ).toEqual(["[]", "[]"]);
    const childEnv = JSON.parse(
      await readFile(childEnvironmentPath, "utf8")
    ) as NodeJS.ProcessEnv;
    expect(
      Object.keys(childEnv).filter(
        (key) => key.startsWith("OTEL_") || key.startsWith("OTLP_MISSING_")
      )
    ).toEqual([]);
    const events = result.stderr
      .split("\n")
      .filter((line) =>
        /^\{"type":"(heartbeat|codex_update|turn_started|turn_completed|turn_failed)"/.test(
          line
        )
      )
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const updates = events.filter((event) => event.type === "codex_update");
    expect(
      updates.some(
        (event) =>
          event.runtimeKind === "codex-app-server" &&
          event.tokenUsageMeasured === false
      )
    ).toBe(true);
    expect(updates).toContainEqual(
      expect.objectContaining({
        event: "thread/tokenUsage/updated",
        runtimeKind: "codex-app-server",
        tokenUsageMeasured: true,
        tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      })
    );
    const completed = events.filter((event) => event.type === "turn_completed");
    expect(completed).toHaveLength(2);
    for (const event of completed)
      expect(event).toMatchObject({
        runtimeKind: "codex-app-server",
        tokenUsageMeasured: true,
        tokenUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      });
    expect(events.at(-1)).toMatchObject({
      type: "heartbeat",
      runtimeKind: "codex-app-server",
      tokenUsageMeasured: true,
      tokenUsage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 },
    });
  });

  it("fails a built Codex worker startup with a terminal failed heartbeat", async () => {
    const root = await mkdtemp(join(tmpdir(), "worker-codex-startup-e2e-"));
    createdRoots.push(root);
    const workspace = join(root, "workspace");
    const runtimeRoot = join(root, "runtime");
    const workflowPath = join(workspace, "WORKFLOW.md");
    await mkdir(workspace, { recursive: true });
    await mkdir(runtimeRoot, { recursive: true });
    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
runtime:
  kind: codex-app-server
  command: codex app-server
---
Worker prompt.
`,
      "utf8"
    );
    const remote = join(root, "remote.git");
    await runGit(root, "init", "--bare", remote);
    await runGit(workspace, "init", "-b", "feat/assigned");
    await runGit(workspace, "config", "user.name", "Symphony E2E");
    await runGit(workspace, "config", "user.email", "e2e@example.com");
    await runGit(workspace, "add", "WORKFLOW.md");
    await runGit(
      workspace,
      "commit",
      "-m",
      "test: seed Codex startup workspace"
    );
    await runGit(workspace, "remote", "add", "origin", remote);
    await runGit(workspace, "push", "origin", "feat/assigned");

    const result = await runWorkerProcess({
      cwd: repoRoot,
      env: {
        ...process.env,
        PROJECT_ID: undefined,
        CODEX_PROJECT_ID: undefined,
        WORKING_DIRECTORY: workspace,
        SYMPHONY_ASSIGNED_BRANCH: "feat/assigned",
        TARGET_REPOSITORY_CLONE_URL: remote,
        WORKSPACE_RUNTIME_DIR: runtimeRoot,
        SYMPHONY_WORKFLOW_PATH: workflowPath,
        SYMPHONY_RENDERED_PROMPT: "Handle worker Codex startup issue.",
        SYMPHONY_RUN_ID: "run-worker-codex-startup-failure",
        SYMPHONY_ISSUE_ID: "issue-worker-codex-startup",
        SYMPHONY_ISSUE_IDENTIFIER: "test-owner/test-repo#779",
        SYMPHONY_ISSUE_STATE: "In progress",
      },
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "[worker] startup failed: PROJECT_ID or CODEX_PROJECT_ID is required."
    );
    const heartbeats = result.stderr
      .split("\n")
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((payload): payload is Record<string, unknown> => payload !== null)
      .filter((payload) => payload.type === "heartbeat");
    expect(heartbeats.at(-1)).toMatchObject({
      issueId: "issue-worker-codex-startup",
      runPhase: "failed",
      lastError: "startup failed: PROJECT_ID or CODEX_PROJECT_ID is required.",
    });

    const credentialResult = await runWorkerProcess({
      cwd: repoRoot,
      env: {
        ...process.env,
        PROJECT_ID: "e2e-project",
        CODEX_PROJECT_ID: undefined,
        GITHUB_GRAPHQL_TOKEN: undefined,
        GITHUB_TOKEN_BROKER_URL: undefined,
        GITHUB_TOKEN_BROKER_SECRET: undefined,
        WORKING_DIRECTORY: workspace,
        SYMPHONY_ASSIGNED_BRANCH: "feat/assigned",
        SYMPHONY_TRACKER_ADAPTER: "github-project",
        SYMPHONY_PROJECT_DIR: join(runtimeRoot, "managed-project"),
        TARGET_REPOSITORY_CLONE_URL: remote,
        WORKSPACE_RUNTIME_DIR: runtimeRoot,
        SYMPHONY_WORKFLOW_PATH: workflowPath,
        SYMPHONY_RENDERED_PROMPT: "Handle worker credential startup issue.",
        SYMPHONY_RUN_ID: "run-worker-credential-startup-failure",
        SYMPHONY_ISSUE_ID: "issue-worker-credential-startup",
        SYMPHONY_ISSUE_IDENTIFIER: "test-owner/test-repo#813",
        SYMPHONY_ISSUE_STATE: "In progress",
      },
    });

    expect(credentialResult.exitCode).toBe(1);
    expect(credentialResult.stderr).toContain(
      "Worker GitHub credential preflight failed"
    );
    expect(credentialResult.stderr).toContain(
      `${join(runtimeRoot, "managed-project")}/.env`
    );
    expect(credentialResult.stderr).not.toContain("sending codex initialize");
  });

  it("keeps --resume within an intra-run continuation without --fork-session", async () => {
    const harness = await createHarness("retry-then-success");

    await harness.runTurn("run-retry", {
      messages: { type: "user", text: "Initial turn." },
    });
    await harness.runTurn("run-retry", {
      messages: { type: "user", text: "Continuation turn." },
      prepare: false,
    });

    const session = await harness.readSessionFile("run-retry");
    const invocations = await harness.readInvocations();
    expect(invocations).toHaveLength(2);
    expect(invocations[1]?.argv).toContain("--resume");
    expect(valueAfter(invocations[1]!.argv, "--resume")).toBe(
      session.sessionId
    );
    expect(invocations[1]?.argv).not.toContain("--fork-session");
    expect(invocations[1]?.resumeId).toBe(session.sessionId);
  });

  it("forks from the previous run session during inter-run recover", async () => {
    const harness = await createHarness("inter-run-recover");

    await harness.runTurn("run-prev", {
      messages: { type: "user", text: "Previous run." },
    });
    const previousSession = await harness.readSessionFile("run-prev");

    await harness.runTurn("run-next", {
      previousRunId: "run-prev",
      messages: { type: "user", text: "Recovered run." },
    });
    const nextSession = await harness.readSessionFile("run-next");
    const invocations = await harness.readInvocations();
    const recoverInvocation = invocations.at(-1);

    expect(recoverInvocation?.argv).toContain("--resume");
    expect(valueAfter(recoverInvocation!.argv, "--resume")).toBe(
      previousSession.sessionId
    );
    expect(recoverInvocation?.argv).toContain("--fork-session");
    expect(nextSession.sessionId).not.toBe(previousSession.sessionId);
    expect(nextSession.sessionId).toBe(recoverInvocation?.resultSessionId);
    expect(nextSession.parentRunId).toBe("run-prev");
  });

  it("records session_invalidated when a persisted resume session is rejected", async () => {
    const harness = await createHarness("success");

    await harness.runTurn("run-invalidated", {
      messages: { type: "user", text: "Create persisted session." },
    });
    const firstSession = await harness.readSessionFile("run-invalidated");

    harness.setScenario("session-invalid-on-resume");
    const result = await harness.runTurn("run-invalidated", {
      messages: { type: "user", text: "Resume invalid session." },
    });

    expect(result.result).toBe("success");
    const replacementSession = await harness.readSessionFile("run-invalidated");
    expect(replacementSession.sessionId).not.toBe(firstSession.sessionId);

    const events = await harness.readRunEvents("run-invalidated");
    expect(events.some((event) => event.event === "session_invalidated")).toBe(
      true
    );
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "session_invalidated",
          sessionId: firstSession.sessionId,
          replacementSessionId: replacementSession.sessionId,
        }),
      ])
    );
  });
});

function agentChildCredentialFixtureValue(name: string): string {
  if (name.endsWith("_URL"))
    return `https://e2e-secret-${name.toLowerCase()}.example`;
  if (name.endsWith("_PID") || name === "GIT_CONFIG_COUNT") return "1";
  if (name === "GIT_CONFIG_NOSYSTEM") return "true";
  if (name === "GIT_CONFIG_KEY_0") return "credential.helper";
  if (name === "GIT_CONFIG_VALUE_0") return "e2e-secret-helper";
  if (name === "GITHUB_GIT_HOST") return "github.example";
  if (name.includes("PATH") || name === "GIT_DIR" || name === "GIT_WORK_TREE") {
    return `/tmp/e2e-secret-${name.toLowerCase()}`;
  }
  return `e2e-secret-${name}`;
}

function assertAgentChildEnvironment(
  childEnvironment: NodeJS.ProcessEnv,
  childHome: string,
  visibleContext: Record<string, string> = expectedVisibleContext
): void {
  expect([...AGENT_CHILD_CREDENTIAL_ENVIRONMENT_NAMES]).toEqual(
    expectedCredentialEnvironmentNames
  );
  expect([...AGENT_VISIBLE_SYMPHONY_CONTEXT_ENVIRONMENT_NAMES]).toEqual(
    Object.keys(visibleContext)
  );
  for (const name of expectedCredentialEnvironmentNames) {
    expect(childEnvironment[name], name).toBeUndefined();
  }
  expect(childEnvironment).toMatchObject({
    ...visibleContext,
    HOME: childHome,
    USERPROFILE: childHome,
    GH_CONFIG_DIR: join(childHome, "gh"),
    DOCKER_CONFIG: join(childHome, ".docker"),
    GIT_TERMINAL_PROMPT: "0",
  });
  expect(
    Object.values(childEnvironment).filter((value) =>
      String(value).includes("e2e-secret")
    )
  ).toEqual([]);
}

async function createHarness(
  initialScenario: string,
  extraEnvironment: NodeJS.ProcessEnv = {}
) {
  const root = await mkdtemp(join(tmpdir(), "claude-docker-e2e-"));
  createdRoots.push(root);
  const workspace = join(root, "workspace");
  const runtimeRoot = join(root, "runtime");
  const logDir = join(root, "stub-log");
  const issuePath = join(root, "issues.json");
  const eventsByRun = new Map<string, AgentEvent[]>();
  const flushedEventCountsByRun = new Map<string, number>();
  let scenario = initialScenario;
  let lastAdapter: ReturnType<typeof createClaudePrintRuntimeAdapter> | null =
    null;

  await mkdir(workspace, { recursive: true });
  await mkdir(runtimeRoot, { recursive: true });
  await mkdir(logDir, { recursive: true });

  const createAdapter = () => {
    const adapter = createClaudePrintRuntimeAdapter(
      {
        workingDirectory: workspace,
        runtimeRoot,
        runtimeDirectory: join(root, "workspace-runtime"),
        command: "claude",
        isolation: {
          strictMcpConfig: true,
        },
        env: {
          PATH: `${resolve(repoRoot, "test/e2e/stubs")}:${process.env.PATH ?? ""}`,
          CLAUDE_STUB_LOG_DIR: logDir,
          CLAUDE_STUB_SCENARIO: scenario,
          GITHUB_GRAPHQL_TOKEN: "stub-token",
          GITHUB_PROJECT_ID: "stub-project",
          ...extraEnvironment,
        },
      },
      {
        createSessionId: () => `generated-${randomUUID()}`,
      }
    );
    adapter.onEvent((event) => {
      const runId =
        typeof event.payload.params?.runId === "string"
          ? event.payload.params.runId
          : typeof event.payload.runId === "string"
            ? event.payload.runId
            : null;
      if (runId) {
        eventsByRun.set(runId, [...(eventsByRun.get(runId) ?? []), event]);
      }
    });
    return adapter;
  };

  return {
    root,
    setScenario(nextScenario: string) {
      scenario = nextScenario;
    },
    async writeIssues(issues: IssueFixture[]) {
      await writeFile(
        issuePath,
        `${JSON.stringify(issues, null, 2)}\n`,
        "utf8"
      );
      await appendIssueStatusEvent(root, issues[0]?.state ?? "unknown");
    },
    async readIssues(): Promise<IssueFixture[]> {
      return JSON.parse(await readFile(issuePath, "utf8")) as IssueFixture[];
    },
    async transitionIssue(issueId: string, state: string) {
      const issues = await this.readIssues();
      const updated = issues.map((issue) =>
        issue.id === issueId ? { ...issue, state } : issue
      );
      await writeFile(
        issuePath,
        `${JSON.stringify(updated, null, 2)}\n`,
        "utf8"
      );
      await appendIssueStatusEvent(root, state);
    },
    async runTurn(
      runId: string,
      input: {
        messages: Record<string, unknown> | readonly Record<string, unknown>[];
        previousRunId?: string;
        prepare?: boolean;
      }
    ) {
      const runDirectory = join(runtimeRoot, "runs", runId);
      const previousRunDirectory = input.previousRunId
        ? join(runtimeRoot, "runs", input.previousRunId)
        : undefined;
      await mkdir(runDirectory, { recursive: true });

      if (input.prepare !== false || !lastAdapter) {
        lastAdapter = createAdapter();
        await lastAdapter.prepare({
          runId,
          runDirectory,
          previousRunId: input.previousRunId,
          previousRunDirectory,
        });
      }

      const result = await lastAdapter.spawnTurn({ messages: input.messages });
      const events = eventsByRun.get(runId) ?? [];
      const flushedEventCount = flushedEventCountsByRun.get(runId) ?? 0;
      const newEvents = events.slice(flushedEventCount);
      await appendRunEvents(runDirectory, result.args, newEvents);
      flushedEventCountsByRun.set(runId, events.length);
      return result;
    },
    async readSessionFile(runId: string) {
      return JSON.parse(
        await readFile(
          join(runtimeRoot, "runs", runId, "claude-session.json"),
          "utf8"
        )
      ) as {
        sessionId: string;
        parentRunId?: string;
      };
    },
    async readInvocations(): Promise<Invocation[]> {
      const raw = await readFile(join(logDir, "invocations.ndjson"), "utf8");
      return raw
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Invocation);
    },
    async readRunEvents(runId: string) {
      const raw = await readFile(
        join(runtimeRoot, "runs", runId, "events.ndjson"),
        "utf8"
      );
      return raw
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    },
    async readIssueStatusEvents() {
      const raw = await readFile(join(root, "issue-status.ndjson"), "utf8");
      return raw
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { status: string }).status);
    },
  };
}

async function appendIssueStatusEvent(root: string, status: string) {
  const path = join(root, "issue-status.ndjson");
  const existing = await readOptional(path);
  await writeFile(
    path,
    `${existing}${JSON.stringify({ event: "issue_status", status })}\n`,
    "utf8"
  );
}

async function readStubInvocations(logDir: string): Promise<Invocation[]> {
  const raw = await readFile(join(logDir, "invocations.ndjson"), "utf8");
  return raw
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Invocation);
}

async function appendRunEvents(
  runDirectory: string,
  argv: readonly string[],
  events: readonly AgentEvent[]
) {
  const path = join(runDirectory, "events.ndjson");
  const existing = await readOptional(path);
  const records = [
    {
      event: "argv_snapshot",
      argv,
    },
    ...events.map((event) => ({
      event: event.payload.observabilityEvent ?? event.name,
      name: event.name,
      ...event.payload,
    })),
  ];
  await writeFile(
    path,
    existing +
      records.map((record) => JSON.stringify(record)).join("\n") +
      "\n",
    "utf8"
  );
}

async function readOptional(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return "";
    }
    throw error;
  }
}

function assertFinalPushHeartbeats(stderr: string) {
  const heartbeats = stderr
    .split("\n")
    .filter((line) => line.startsWith('{"type":"heartbeat"'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(
    heartbeats.filter(
      (event) =>
        event.runPhase === "succeeded" && event.gitSyncSucceeded !== true
    )
  ).toEqual([]);
  // The worker announces final sync, then the timer fires during receive-pack.
  expect(
    heartbeats.filter(
      (event) =>
        event.runPhase === "finishing" && event.gitSyncSucceeded === false
    ).length
  ).toBeGreaterThanOrEqual(2);
  expect(heartbeats.at(-1)).toMatchObject({
    runPhase: "succeeded",
    gitSyncSucceeded: true,
  });
}

async function createAuthenticatedGitServer(
  projectRoot: string,
  token: string
) {
  const authenticatedPaths: string[] = [];
  const expectedAuthorization = `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  const keyPath = join(projectRoot, "git-server-key.pem");
  const certificatePath = join(projectRoot, "git-server-cert.pem");
  await execFileAsync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    keyPath,
    "-out",
    certificatePath,
    "-subj",
    "/CN=127.0.0.1",
    "-days",
    "1",
  ]);
  const server = createHttpsServer(
    {
      key: await readFile(keyPath),
      cert: await readFile(certificatePath),
    },
    (request, response) => {
      if (request.headers.authorization !== expectedAuthorization) {
        response.writeHead(401, { "www-authenticate": 'Basic realm="Git"' });
        response.end();
        return;
      }
      authenticatedPaths.push(request.url ?? "");
      const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
      const backend = spawn("git", ["http-backend"], {
        env: {
          ...process.env,
          GIT_PROJECT_ROOT: projectRoot,
          GIT_HTTP_EXPORT_ALL: "1",
          PATH_INFO: requestUrl.pathname,
          QUERY_STRING: requestUrl.search.slice(1),
          REQUEST_METHOD: request.method ?? "GET",
          CONTENT_TYPE: request.headers["content-type"] ?? "",
          CONTENT_LENGTH: request.headers["content-length"] ?? "",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let responded = false;
      const fail = (message: Buffer | string) => {
        if (responded) return;
        responded = true;
        response.writeHead(500);
        response.end(message);
      };
      backend.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
      backend.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      backend.stdin.once("error", (error) => fail(error.message));
      backend.once("error", (error) => fail(error.message));
      backend.once("close", (exitCode) => {
        if (responded) return;
        const output = Buffer.concat(stdout);
        const separator = output.indexOf("\r\n\r\n");
        if (exitCode !== 0 || separator === -1) {
          fail(Buffer.concat(stderr));
          return;
        }
        const headerLines = output
          .subarray(0, separator)
          .toString("utf8")
          .split("\r\n");
        let status = 200;
        const headers: Record<string, string> = {};
        for (const line of headerLines) {
          const colon = line.indexOf(":");
          if (colon === -1) continue;
          const name = line.slice(0, colon).trim();
          const value = line.slice(colon + 1).trim();
          if (name.toLowerCase() === "status") {
            status = Number.parseInt(value, 10);
          } else {
            headers[name] = value;
          }
        }
        responded = true;
        response.writeHead(status, headers);
        const finish = () => response.end(output.subarray(separator + 4));
        // Hold the push response beyond one 10-second worker heartbeat.
        if (requestUrl.pathname.endsWith("/git-receive-pack"))
          setTimeout(finish, 11_000);
        else finish();
      });
      request.pipe(backend.stdin);
    }
  );
  await new Promise<void>((resolveServer, rejectServer) => {
    server.once("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectServer);
      resolveServer();
    });
  });
  const address = server.address() as AddressInfo;
  return {
    authenticatedPaths,
    host: `127.0.0.1:${address.port}`,
    url: `https://127.0.0.1:${address.port}`,
    close: () => {
      const closed = new Promise<void>((resolveClose) =>
        server.close(() => resolveClose())
      );
      server.closeAllConnections();
      return closed;
    },
  };
}

async function runGit(cwd: string, ...args: string[]) {
  return await execFileAsync("git", args, { cwd });
}

function runWorkerProcess(options: {
  cwd: string;
  env: NodeJS.ProcessEnv;
}): Promise<{
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
}> {
  return new Promise((resolveResult, reject) => {
    const child = spawn("node", ["packages/worker/dist/index.js"], {
      cwd: options.cwd,
      env: { SYMPHONY_RUNTIME_PROFILE: "default", ...options.env },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    let settled = false;
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (exitCode, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      resolveResult({ exitCode, signal, stderr });
    });
  });
}

async function createTurnLeaseServer(states: string[] = []): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = createServer((request, response) => {
    if (
      request.method === "POST" &&
      request.url === "/api/v1/worker-turn-lease"
    ) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          acquired: true,
          expiresAt: "2027-04-26T01:00:00.000Z",
        })
      );
      return;
    }
    if (request.method === "POST" && request.url === "/api/v1/tracker-state") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          ok: true,
          outcome: "confirmed",
          state: states.shift() ?? "In progress",
          routable: true,
          routableReason: null,
        })
      );
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolveServer, rejectServer) => {
    server.once("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectServer);
      resolveServer();
    });
  });
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolveServer, rejectServer) => {
        server.close((error) =>
          error ? rejectServer(error) : resolveServer()
        );
      }),
  };
}

function valueAfter(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function chmodExecutable(path: string) {
  const { chmod } = await import("node:fs/promises");
  await chmod(path, 0o755);
}
