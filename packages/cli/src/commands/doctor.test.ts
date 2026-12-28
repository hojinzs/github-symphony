import { generateGhProjectSkill } from "../skills/templates/gh-project.js";
import { generateLandSkill } from "../skills/templates/land.js";
import type { SkillTemplateContext } from "../skills/types.js";
import {
  access,
  chmod,
  mkdtemp,
  mkdir,
  readdir,
  symlink,
  unlink,
  realpath,
  readFile,
  writeFile,
} from "node:fs/promises";
import { constants } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWorkflowMarkdown, type TrackedIssue } from "@gh-symphony/core";
import type { CliProjectConfig } from "../config.js";
import type { GlobalOptions } from "../index.js";
import { resolveRuntimeRoot } from "../orchestrator-runtime.js";
import { createStore } from "@gh-symphony/orchestrator";
import { standaloneProjectId } from "../standalone-project.js";
import { orchestratorLogPath, projectConfigDir } from "../config.js";
import workflowCommand from "./workflow.js";
import doctorCommand, {
  type DoctorDependencies,
  type DoctorCheckResult,
  runDoctorCommand,
  runDoctorDiagnostics,
} from "./doctor.js";
import { SUPPORT_BUNDLE_LIMITS } from "../support/bundle.js";

const DOCTOR_TEST_NODE_VERSION = "v24.0.0";

function captureWrites(stream: NodeJS.WriteStream): {
  output: () => string;
  restore: () => void;
} {
  let buffer = "";
  const spy = vi.spyOn(stream, "write").mockImplementation(((
    chunk: string | Uint8Array
  ) => {
    buffer +=
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  }) as typeof stream.write);

  return {
    output: () => buffer,
    restore: () => spy.mockRestore(),
  };
}

function baseOptions(configDir: string): GlobalOptions {
  return {
    configDir,
    verbose: false,
    json: false,
    noColor: false,
  };
}

function createProjectConfig(
  workspaceDir: string,
  bindingId = "PVT_test",
  repositoryInput:
    | CliProjectConfig["repository"]
    | CliProjectConfig["repository"][] = undefined
): CliProjectConfig {
  const repository = Array.isArray(repositoryInput)
    ? repositoryInput[0]
    : repositoryInput;
  return {
    projectId: "tenant-a",
    slug: "tenant-a",
    workspaceDir,
    ...(repository ? { repository } : {}),
    tracker: {
      adapter: "github-project",
      bindingId,
    },
  };
}

function createLinearProjectConfig(
  workspaceDir: string,
  overrides: Partial<CliProjectConfig["tracker"]> = {}
): CliProjectConfig {
  return {
    projectId: "tenant-a",
    slug: "tenant-a",
    workspaceDir,
    repository: {
      owner: "acme",
      name: "widgets",
      url: "https://github.com/acme/widgets",
      cloneUrl: "https://github.com/acme/widgets.git",
    },
    tracker: {
      adapter: "linear",
      bindingId: "symphony-0c79b11b75ea",
      apiUrl: "https://linear.test/graphql",
      settings: {
        projectSlug: "symphony-0c79b11b75ea",
        activeStates: "Todo\nIn Progress",
        pickupLabels: {
          include: ["agent", "dev-ready"],
          exclude: ["no-agent"],
        },
      },
      ...overrides,
    },
  };
}

function createFileProjectConfig(workspaceDir: string): CliProjectConfig {
  return {
    projectId: "tenant-a",
    slug: "tenant-a",
    workspaceDir,
    repository: {
      owner: "acme",
      name: "widgets",
      url: "https://github.com/acme/widgets",
      cloneUrl: "https://github.com/acme/widgets.git",
    },
    tracker: {
      adapter: "file",
      bindingId: "file-tracker",
      settings: {
        issuesPath: "/tmp/doctor-file-issues.json",
        repository: "acme/widgets",
      },
    },
  };
}

function createTrackedIssue(
  overrides: Partial<TrackedIssue> = {}
): TrackedIssue {
  return {
    id: "issue-1",
    identifier: "acme/widgets#1",
    number: 1,
    title: "Smoke target",
    description: "Validate the first-run smoke path.",
    priority: 1,
    state: "Ready",
    branchName: null,
    url: "https://github.com/acme/widgets/issues/1",
    labels: [],
    blockedBy: [],
    createdAt: "2026-05-01T00:00:00Z",
    updatedAt: "2026-05-02T00:00:00Z",
    repository: {
      owner: "acme",
      name: "widgets",
      url: "https://github.com/acme/widgets",
      cloneUrl: "https://github.com/acme/widgets.git",
    },
    tracker: {
      adapter: "github-project",
      bindingId: "PVT_test",
      itemId: "item-1",
    },
    metadata: {},
    ...overrides,
  };
}

function createProjectDetail() {
  return {
    id: "PVT_test",
    title: "Acme Platform",
    url: "https://github.com/orgs/acme/projects/1",
    statusFields: [],
    textFields: [],
    linkedRepositories: [
      {
        owner: "acme",
        name: "widgets",
        url: "https://github.com/acme/widgets",
        cloneUrl: "https://github.com/acme/widgets.git",
      },
    ],
  };
}

function authDependencies(
  overrides: Partial<DoctorDependencies> = {}
): Partial<DoctorDependencies> {
  return {
    checkGhInstalled: () => true,
    checkGhAuthenticated: () => ({ authenticated: true, login: "tester" }),
    checkGhScopes: () => ({
      valid: true,
      missing: [],
      scopes: ["repo", "read:org", "project"],
    }),
    getEnvGitHubToken: () => null,
    getGhToken: () => "ghp_test",
    processVersion: DOCTOR_TEST_NODE_VERSION,
    validateGitHubToken: (async (token: string, source) =>
      ({
        source,
        token,
        login: "tester",
        scopes: ["repo", "read:org", "project"],
      }) as never) as never,
    createClient: ((token: string) => ({ token })) as never,
    ...overrides,
  };
}

const originalGraphQlToken = process.env.GITHUB_GRAPHQL_TOKEN;
const originalGraphQlApiUrl = process.env.GITHUB_GRAPHQL_API_URL;
const originalLinearApiKey = process.env.LINEAR_API_KEY;
const originalCustomLinearToken = process.env.CUSTOM_LINEAR_TOKEN;
const originalAnthropicApiKey = process.env.ANTHROPIC_API_KEY;

async function createWorkflowFixture(
  command = "fake-agent",
  options?: { includeGit?: boolean }
): Promise<{
  repoDir: string;
  pathEnv: string;
}> {
  const repoDir = await mkdtemp(join(tmpdir(), "doctor-repo-"));
  const binDir = join(repoDir, "bin");
  await mkdir(binDir, { recursive: true });
  const executable = join(binDir, "fake-agent");
  await writeFile(executable, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(executable, 0o755);
  if (options?.includeGit !== false) {
    const gitExecutable = join(binDir, "git");
    await writeFile(
      gitExecutable,
      '#!/bin/sh\nif [ "$1" = "--version" ]; then\n  echo \'git version 2.44.0\'\n  exit 0\nfi\nexit 1\n',
      "utf8"
    );
    await chmod(gitExecutable, 0o755);
  }
  await writeFile(
    join(repoDir, "WORKFLOW.md"),
    `---\ntracker:\n  kind: github-project\ncodex:\n  command: ${command}\n---\nPrompt body\n`,
    "utf8"
  );
  return { repoDir, pathEnv: binDir };
}

async function createLinearWorkflowFixture(
  command = "fake-agent",
  apiKeyReference: string | null = "$LINEAR_API_KEY"
): Promise<{
  repoDir: string;
  pathEnv: string;
}> {
  const fixture = await createWorkflowFixture(command);
  await writeFile(
    join(fixture.repoDir, "WORKFLOW.md"),
    `---\ntracker:\n  kind: linear\n  provider:\n${apiKeyReference ? `    api_key: ${apiKeyReference}\n` : ""}    project_slug: symphony-0c79b11b75ea\n    pickup_labels:\n      include:\n        - agent\n        - dev-ready\n      exclude:\n        - no-agent\n  active_states:\n    - Todo\n    - In Progress\ncodex:\n  command: ${command}\n---\nPrompt body\n`,
    "utf8"
  );
  return fixture;
}

async function createFileWorkflowFixture(command = "fake-agent"): Promise<{
  repoDir: string;
  pathEnv: string;
}> {
  const fixture = await createWorkflowFixture(command);
  await writeFile(
    join(fixture.repoDir, "WORKFLOW.md"),
    `---\ntracker:\n  kind: file\n  provider:\n    path: /tmp/doctor-file-issues.json\n    project_id: file-tracker\n  active_states:\n    - Ready\n    - In Progress\ncodex:\n  command: ${command}\n---\nPrompt body\n`,
    "utf8"
  );
  return fixture;
}

async function createWindowsWorkflowFixture(command = "agent"): Promise<{
  repoDir: string;
  pathEnv: string;
}> {
  const repoDir = await mkdtemp(join(tmpdir(), "doctor-win-repo-"));
  const binDir = join(repoDir, "bin");
  await mkdir(binDir, { recursive: true });
  const executable = join(binDir, "agent.EXE");
  await writeFile(executable, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(executable, 0o755);
  await writeFile(
    join(repoDir, "WORKFLOW.md"),
    `---\ntracker:\n  kind: github-project\ncodex:\n  command: ${command}\n---\nPrompt body\n`,
    "utf8"
  );
  return { repoDir, pathEnv: binDir };
}

async function withCwd<T>(cwd: string, action: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    return await action();
  } finally {
    process.chdir(previous);
  }
}

async function prepareDoctorPaths(
  configDir: string,
  workspaceDir?: string
): Promise<void> {
  await mkdir(resolveRuntimeRoot(configDir), { recursive: true });
  if (workspaceDir) {
    await mkdir(workspaceDir, { recursive: true });
  }
}

async function prepareBundleRuntimeFixture(input: {
  configDir: string;
  workspaceDir: string;
  projectId?: string;
}): Promise<void> {
  const projectId = input.projectId ?? "tenant-a";
  await mkdir(join(input.configDir, "projects", projectId), {
    recursive: true,
  });
  await writeFile(
    join(input.configDir, "config.json"),
    JSON.stringify(
      {
        activeProject: projectId,
        projects: [projectId],
        GITHUB_TOKEN: "ghp_xxx",
      },
      null,
      2
    ),
    "utf8"
  );
  await writeFile(
    join(input.configDir, "projects", projectId, "project.json"),
    JSON.stringify(
      {
        ...createProjectConfig(input.workspaceDir),
        projectId,
        tracker: {
          adapter: "github-project",
          bindingId: "PVT_test",
          settings: {
            GITHUB_GRAPHQL_TOKEN: "ghp_xxx",
            LINEAR_API_KEY: "lin_xxx",
          },
        },
      },
      null,
      2
    ),
    "utf8"
  );
  await writeFile(
    join(input.configDir, "status.json"),
    JSON.stringify(
      {
        health: "running",
        token: "xxx",
        repository: { owner: "acme", name: "widgets" },
      },
      null,
      2
    ),
    "utf8"
  );
  await writeFile(
    join(input.configDir, "issues.json"),
    JSON.stringify([{ id: "issue-1", secret: "xxx" }], null, 2),
    "utf8"
  );
  await mkdir(join(input.configDir, "runs", "run-1"), { recursive: true });
  await writeFile(
    join(input.configDir, "runs", "run-1", "run.json"),
    JSON.stringify(
      {
        runId: "run-1",
        status: "running",
        startedAt: "2026-05-18T00:00:00.000Z",
        updatedAt: "2026-05-18T00:01:00.000Z",
        apiKey: "xxx",
      },
      null,
      2
    ),
    "utf8"
  );
  await writeFile(
    join(input.configDir, "runs", "run-1", "events.ndjson"),
    [
      JSON.stringify({
        at: "2026-05-18T00:00:00.000Z",
        event: "worker",
        message: "Authorization: Bearer abc123",
      }),
      JSON.stringify({
        at: "2026-05-18T00:00:01.000Z",
        event: "worker",
        token: "json_token_value",
        secret: "json_secret_value",
        apiKey: "json_api_key_value",
      }),
      "OPENAI_API_KEY=sk-xxx",
    ].join("\n") + "\n",
    "utf8"
  );
  await writeFile(
    join(input.configDir, "runs", "run-1", "worker.log"),
    Array.from({ length: 650 }, (_, index) =>
      index === 649 ? "X-API-Key: xxx" : `worker line ${index}`
    ).join("\n"),
    "utf8"
  );
  await mkdir(join(input.configDir, "projects", projectId), {
    recursive: true,
  });
  await writeFile(
    orchestratorLogPath(input.configDir, projectId),
    "GITHUB_TOKEN=ghp_xxx\norchestrator ready\n",
    "utf8"
  );
}

async function readBundleFiles(root: string): Promise<string> {
  const chunks: string[] = [];
  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(path);
      } else {
        chunks.push(await readFile(path, "utf8"));
      }
    }
  }
  await visit(root);
  return chunks.join("\n");
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalGraphQlToken === undefined) {
    delete process.env.GITHUB_GRAPHQL_TOKEN;
  } else {
    process.env.GITHUB_GRAPHQL_TOKEN = originalGraphQlToken;
  }
  if (originalGraphQlApiUrl === undefined) {
    delete process.env.GITHUB_GRAPHQL_API_URL;
  } else {
    process.env.GITHUB_GRAPHQL_API_URL = originalGraphQlApiUrl;
  }
  if (originalLinearApiKey === undefined) {
    delete process.env.LINEAR_API_KEY;
  } else {
    process.env.LINEAR_API_KEY = originalLinearApiKey;
  }
  if (originalCustomLinearToken === undefined) {
    delete process.env.CUSTOM_LINEAR_TOKEN;
  } else {
    process.env.CUSTOM_LINEAR_TOKEN = originalCustomLinearToken;
  }
  if (originalAnthropicApiKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY;
  } else {
    process.env.ANTHROPIC_API_KEY = originalAnthropicApiKey;
  }
  process.exitCode = undefined;
});

beforeEach(() => {
  delete process.env.GITHUB_GRAPHQL_TOKEN;
  delete process.env.GITHUB_GRAPHQL_API_URL;
  delete process.env.LINEAR_API_KEY;
  delete process.env.CUSTOM_LINEAR_TOKEN;
  delete process.env.ANTHROPIC_API_KEY;
});

describe("runDoctorDiagnostics", () => {
  const sharedCredentials = [
    "OPENAI_API_KEY",
    "CUSTOM_AGENT_AUTH",
    "PROFILE_AUTH",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "OPENAI_PROJECT",
    "GITHUB_GRAPHQL_TOKEN",
  ];
  it.each(sharedCredentials)(
    "rejects shared %s exporter credentials before probing",
    async (name) => {
      const configDir = await mkdtemp(join(tmpdir(), "doctor-otlp-owner-"));
      const workspaceDir = join(configDir, "workspaces");
      await prepareDoctorPaths(configDir, workspaceDir);
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const workflowPath = join(repoDir, "WORKFLOW.md");
      await writeFile(
        workflowPath,
        `---
tracker:
  kind: github-project
runtime:
  kind: codex-app-server
  command: fake-agent
  auth:
    env: CUSTOM_AGENT_AUTH
runtimes:
  review:
    kind: custom
    command: reviewer
    auth:
      env: PROFILE_AUTH
  writer:
    kind: claude-print
observability:
  otlp:
    enabled: true
    endpoint: http://127.0.0.1:4318
    headers:
      Authorization: $${name}
---
Work.
`
      );
      vi.stubEnv(name, "private-export-sentinel");
      const request = vi.fn(async () => new Response(null, { status: 200 }));
      const report = await withCwd(repoDir, () =>
        runDoctorDiagnostics(baseOptions(configDir), ["--otlp-probe"], {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig: {
              ...createProjectConfig(workspaceDir),
              projectDir: repoDir,
              workflowSource: { type: "external", path: workflowPath },
            },
          }),
          getProjectDetail: (async () =>
            createProjectDetail() as never) as never,
          execFileSync: (() => "git version 2.43.0") as never,
          fetchImpl: request,
          pathEnv,
        })
      );
      expect(report.checks.find((check) => check.id === "otlp")?.status).toBe(
        "fail"
      );
      if (name === "CLAUDE_CODE_OAUTH_TOKEN" || name === "OPENAI_PROJECT") {
        const owner = name === "OPENAI_PROJECT" ? "default" : "writer";
        expect(
          report.checks.find((check) => check.id === "otlp")?.remediation
        ).toContain(
          `observability.otlp.headers conflicts with runtime profile "${owner}"`
        );
      }
      expect(request).not.toHaveBeenCalled();
      expect(JSON.stringify(report)).not.toContain("private-export-sentinel");
      vi.unstubAllEnvs();
    }
  );

  it.each([
    "      service.name: conflicting\n",
    Array.from(
      { length: 17 },
      (_, index) => `      custom${index}: value\n`
    ).join(""),
    "      issue.id: forbidden\n",
  ])(
    "rejects startup-incompatible resource metadata before probing (%s)",
    async (attributes) => {
      const configDir = await mkdtemp(join(tmpdir(), "doctor-otlp-resource-"));
      const workspaceDir = join(configDir, "workspaces");
      await prepareDoctorPaths(configDir, workspaceDir);
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const workflowPath = join(repoDir, "WORKFLOW.md");
      await writeFile(
        workflowPath,
        `---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\nobservability:\n  otlp:\n    enabled: true\n    endpoint: http://127.0.0.1:4318\n    resource_attributes:\n${attributes}---\nWork.\n`
      );
      const request = vi.fn(async () => new Response(null, { status: 200 }));
      const report = await withCwd(repoDir, () =>
        runDoctorDiagnostics(baseOptions(configDir), ["--otlp-probe"], {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig: {
              ...createProjectConfig(workspaceDir),
              projectDir: repoDir,
              workflowSource: { type: "external", path: workflowPath },
            },
          }),
          getProjectDetail: (async () =>
            createProjectDetail() as never) as never,
          execFileSync: (() => "git version 2.43.0") as never,
          fetchImpl: request,
          pathEnv,
        })
      );
      expect(report.checks.find((check) => check.id === "otlp")?.status).toBe(
        "fail"
      );
      expect(request).not.toHaveBeenCalled();
    }
  );

  it.each([false, true])(
    "keeps actionable OTLP remediation value-free in output (json=%s)",
    async (json) => {
      const configDir = await mkdtemp(join(tmpdir(), "doctor-otlp-safe-"));
      const workspaceDir = join(configDir, "workspaces");
      await prepareDoctorPaths(configDir, workspaceDir);
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const workflowPath = join(repoDir, "WORKFLOW.md");
      const output = captureWrites(process.stdout);
      const previousExitCode = process.exitCode;
      try {
        for (const [endpoint, headers, expected] of [
          [
            "http://endpoint-user:endpoint-password@localhost:4318",
            "Authorization: $DOCTOR_HEADER",
            "valid HTTP(S) OTLP endpoint",
          ],
          [
            "http://localhost:4318",
            "Authorization: $DOCTOR_HEADER",
            "unique OTLP headers",
          ],
          [
            "http://localhost:4318",
            "Authorization: $OPENAI_API_KEY",
            "distinct exporter credential name",
          ],
        ]) {
          vi.stubEnv("DOCTOR_ENDPOINT", endpoint);
          vi.stubEnv("DOCTOR_HEADER", "header-secret\r\nforbidden");
          await writeFile(
            workflowPath,
            `---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\nobservability:\n  otlp:\n    enabled: true\n    endpoint: $DOCTOR_ENDPOINT\n    headers:\n      ${headers}\n---\nWork.\n`
          );
          await withCwd(repoDir, () =>
            runDoctorCommand(
              [],
              { ...baseOptions(configDir), json },
              {
                ...authDependencies(),
                inspectManagedProjectSelection: async () => ({
                  kind: "resolved",
                  projectId: "tenant-a",
                  projectConfig: {
                    ...createProjectConfig(workspaceDir),
                    projectDir: repoDir,
                    workflowSource: { type: "external", path: workflowPath },
                  },
                }),
                getProjectDetail: (async () =>
                  createProjectDetail() as never) as never,
                execFileSync: (() => "git version 2.43.0") as never,
                pathEnv,
              }
            )
          );
          expect(output.output()).toContain(expected);
          expect(output.output()).not.toMatch(
            /endpoint-user|endpoint-password|header-secret/
          );
        }
      } finally {
        output.restore();
        process.exitCode = previousExitCode;
        vi.unstubAllEnvs();
      }
    }
  );

  it("warns on outgoing comment_body in a skill and accepts current templates", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const diagnose = () =>
      withCwd(repoDir, () =>
        runDoctorDiagnostics(baseOptions(configDir), [], {
          ...authDependencies(),
          pathEnv,
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
              {
                owner: "acme",
                name: "widgets",
                url: "https://github.com/acme/widgets",
                cloneUrl: "https://github.com/acme/widgets.git",
              },
            ]),
          }),
          getProjectDetail: (async () =>
            createProjectDetail() as never) as never,
          fetchProjectIssue: (async () => createTrackedIssue()) as never,
        })
      );
    const skill = (name: string) =>
      join(repoDir, ".agent", "skills", name, "SKILL.md");
    for (const name of ["gh-project", "land"])
      await mkdir(dirname(skill(name)), { recursive: true });
    await writeFile(
      skill("gh-project"),
      "jq -n '{type:\"transition-request\",comment_body:$comment_body}'"
    );
    const warnings = async () =>
      (await diagnose()).checks.filter(
        (check) => check.id === "tracker_state_comment_body_retired"
      );
    expect(await warnings()).toMatchObject([
      {
        status: "warn",
        summary: expect.stringContaining(skill("gh-project")),
        remediation: expect.stringContaining("remove comment_body"),
      },
    ]);
    const context: SkillTemplateContext = {
      runtime: "claude-code",
      projectId: "PVT_test",
      githubProjectTitle: "Test",
      repositories: [{ owner: "acme", name: "platform" }],
      statusColumns: [{ id: "opt_todo", name: "Todo", role: "active" }],
      statusFieldId: "PVTF_field",
      detectedEnvironment: {
        packageManager: "pnpm",
        testCommand: "pnpm test",
        lintCommand: "pnpm lint",
        buildCommand: "pnpm build",
        monorepo: false,
      },
    };

    await writeFile(skill("gh-project"), generateGhProjectSkill(context));
    await writeFile(skill("land"), generateLandSkill(context));
    expect(await warnings()).toEqual([]);
  });

  it("warns when a project workflow is a stale copy of committed repository policy", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    execFileSync("git", ["init", "-q", "--initial-branch=main", repoDir]);
    execFileSync("git", [
      "-C",
      repoDir,
      "config",
      "user.email",
      "test@example.com",
    ]);
    execFileSync("git", ["-C", repoDir, "config", "user.name", "Test User"]);
    execFileSync("git", ["-C", repoDir, "add", "WORKFLOW.md"]);
    execFileSync("git", [
      "-C",
      repoDir,
      "commit",
      "-q",
      "-m",
      "initial policy",
    ]);
    const projectDir = await mkdtemp(join(tmpdir(), "doctor-project-"));
    const projectWorkflowPath = join(projectDir, "WORKFLOW.md");
    await writeFile(
      projectWorkflowPath,
      await readFile(join(repoDir, "WORKFLOW.md"), "utf8")
    );
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\n---\nUpdated prompt\n"
    );
    execFileSync("git", ["-C", repoDir, "add", "WORKFLOW.md"]);
    execFileSync("git", ["-C", repoDir, "commit", "-q", "-m", "update policy"]);

    const doctorDependencies = {
      ...authDependencies(),
      inspectManagedProjectSelection: async () => ({
        kind: "resolved",
        projectId: "tenant-a",
        projectConfig: {
          ...createProjectConfig(workspaceDir, "PVT_test", {
            owner: "acme",
            name: "widgets",
            url: "https://github.com/acme/widgets",
            cloneUrl: ".",
          }),
          projectDir,
          workflowSource: { type: "external", path: projectWorkflowPath },
        },
      }),
      getProjectDetail: (async () =>
        ({
          id: "PVT_test",
          title: "Acme Platform",
          url: "https://github.com/orgs/acme/projects/1",
          statusFields: [],
          textFields: [],
          linkedRepositories: [],
        }) as never) as never,
      execFileSync: (() => "git version 2.43.0") as never,
      pathEnv,
    };
    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], doctorDependencies)
    );

    expect(
      report.checks.find((check) => check.id === "workflow_source_identity")
    ).toMatchObject({
      status: "warn",
      summary: expect.stringContaining("diverged copy"),
      details: {
        relationship: "stale-copy",
        contentRevision: expect.stringMatching(/^sha256:/),
        repositoryRevision: expect.stringMatching(/^sha256:/),
      },
    });

    await writeFile(
      projectWorkflowPath,
      "---\ntracker:\n  kind: github-project\nrepository:\n  base_branch: no-such-branch\ncodex:\n  command: fake-agent\n---\nCopied prompt\n"
    );
    const unavailableReport = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], doctorDependencies)
    );
    expect(
      unavailableReport.checks.find(
        (check) => check.id === "workflow_source_identity"
      )
    ).toMatchObject({
      status: "warn",
      summary: expect.stringContaining("could not be determined"),
      details: { relationship: "unavailable" },
    });
  });

  it("uses persisted project workspace identity for an HTTPS repository", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    execFileSync("git", ["init", "-q", "--initial-branch=main", repoDir]);
    execFileSync("git", [
      "-C",
      repoDir,
      "config",
      "user.email",
      "test@example.com",
    ]);
    execFileSync("git", ["-C", repoDir, "config", "user.name", "Test User"]);
    execFileSync("git", ["-C", repoDir, "add", "WORKFLOW.md"]);
    execFileSync("git", [
      "-C",
      repoDir,
      "commit",
      "-q",
      "-m",
      "initial policy",
    ]);

    const projectDir = await mkdtemp(join(tmpdir(), "doctor-project-"));
    const projectWorkflowPath = join(projectDir, "WORKFLOW.md");
    await writeFile(
      projectWorkflowPath,
      await readFile(join(repoDir, "WORKFLOW.md"), "utf8")
    );
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\n---\nUpdated prompt\n"
    );
    execFileSync("git", ["-C", repoDir, "add", "WORKFLOW.md"]);
    execFileSync("git", ["-C", repoDir, "commit", "-q", "-m", "update policy"]);

    await createStore(resolveRuntimeRoot(configDir)).saveIssueWorkspace({
      workspaceKey: "acme_widgets_1",
      projectId: "tenant-a",
      adapter: "github-project",
      issueSubjectId: "issue-1",
      issueIdentifier: "acme/widgets#1",
      workspacePath: dirname(repoDir),
      repositoryPath: repoDir,
      status: "active",
      createdAt: "2026-09-08T00:00:00Z",
      updatedAt: "2026-09-08T01:00:00Z",
      lastError: null,
    });
    const unrelatedCwd = await mkdtemp(join(tmpdir(), "doctor-unrelated-"));
    const doctorDependencies = {
      ...authDependencies(),
      inspectManagedProjectSelection: async () => ({
        kind: "resolved" as const,
        projectId: "tenant-a",
        projectConfig: {
          ...createProjectConfig(workspaceDir, "PVT_test", {
            owner: "acme",
            name: "widgets",
            url: "https://github.com/acme/widgets",
            cloneUrl: "https://github.com/acme/widgets.git",
          }),
          projectDir,
          workflowSource: {
            type: "external" as const,
            path: projectWorkflowPath,
          },
        },
      }),
      getProjectDetail: (async () =>
        ({
          id: "PVT_test",
          title: "Acme Platform",
          url: "https://github.com/orgs/acme/projects/1",
          statusFields: [],
          textFields: [],
          linkedRepositories: [],
        }) as never) as never,
      execFileSync: (() => "git version 2.43.0") as never,
      pathEnv,
    };

    const report = await withCwd(unrelatedCwd, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], doctorDependencies)
    );
    expect(
      report.checks.find((check) => check.id === "workflow_source_identity")
    ).toMatchObject({
      status: "warn",
      summary: expect.stringContaining("diverged copy"),
      details: {
        relationship: "stale-copy",
        repositoryPath: join(repoDir, "WORKFLOW.md"),
      },
    });
  });

  it("reports an independent project policy when the repository has no policy", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    execFileSync("git", ["init", "-q", "--initial-branch=main", repoDir]);
    execFileSync("git", [
      "-C",
      repoDir,
      "config",
      "user.email",
      "test@example.com",
    ]);
    execFileSync("git", ["-C", repoDir, "config", "user.name", "Test User"]);
    await writeFile(
      join(repoDir, "README.md"),
      "# Repository without policy\n"
    );
    execFileSync("git", ["-C", repoDir, "add", "README.md"]);
    execFileSync("git", ["-C", repoDir, "commit", "-q", "-m", "initial"]);

    const projectDir = await mkdtemp(join(tmpdir(), "doctor-project-"));
    const projectWorkflowPath = join(projectDir, "WORKFLOW.md");
    await writeFile(
      projectWorkflowPath,
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\n---\nIndependent prompt\n"
    );
    const report = await runDoctorDiagnostics(baseOptions(configDir), [], {
      ...authDependencies(),
      inspectManagedProjectSelection: async () => ({
        kind: "resolved" as const,
        projectId: "tenant-a",
        projectConfig: {
          ...createProjectConfig(workspaceDir, "PVT_test", {
            owner: "acme",
            name: "widgets",
            url: "https://github.com/acme/widgets",
            cloneUrl: repoDir,
          }),
          projectDir,
          workflowSource: {
            type: "external" as const,
            path: projectWorkflowPath,
          },
        },
      }),
      getProjectDetail: (async () =>
        ({
          id: "PVT_test",
          title: "Acme Platform",
          url: "https://github.com/orgs/acme/projects/1",
          statusFields: [],
          textFields: [],
          linkedRepositories: [],
        }) as never) as never,
      execFileSync: (() => "git version 2.43.0") as never,
      pathEnv,
    });

    expect(
      report.checks.find((check) => check.id === "workflow_source_identity")
    ).toMatchObject({
      status: "pass",
      summary: expect.stringContaining("no committed WORKFLOW.md"),
      details: {
        relationship: "no-repository-policy",
        repositoryCommit: expect.stringMatching(/^[0-9a-f]{40}$/),
        repositoryRevision: null,
      },
    });
  });

  it("reads the registered external project WORKFLOW.md", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    // The policy lives outside the repository, and doctor runs from a
    // directory that deliberately has no WORKFLOW.md.
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const projectDir = await mkdtemp(join(tmpdir(), "doctor-project-"));
    const projectWorkflowPath = join(projectDir, "WORKFLOW.md");
    await writeFile(
      projectWorkflowPath,
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: $SYMPHONY_DOCTOR_COMMAND\n---\nStandalone prompt\n",
      "utf8"
    );
    await writeFile(
      join(projectDir, ".env"),
      "SYMPHONY_DOCTOR_COMMAND=fake-agent\n",
      "utf8"
    );
    const emptyCwd = await mkdtemp(join(tmpdir(), "doctor-cwd-"));

    const report = await withCwd(emptyCwd, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: {
            ...createProjectConfig(workspaceDir),
            projectDir,
            workflowSource: { type: "external", path: projectWorkflowPath },
          },
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        execFileSync: (() => "git version 2.43.0") as never,
        pathEnv,
      })
    );

    const workflowCheck = report.checks.find(
      (check) => check.id === "workflow_file"
    );
    expect(workflowCheck).toMatchObject({
      status: "pass",
      title: "Project WORKFLOW.md",
    });
    expect(workflowCheck?.details).toMatchObject({
      path: projectWorkflowPath,
    });
    expect(repoDir).toBeTruthy();
  });

  it("reports success when all required checks pass", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        execFileSync: (() => "git version 2.43.0") as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(report.projectId).toBe("tenant-a");
    expect(report.authSource).toBe("gh");
    expect(report.authLogin).toBe("tester");
    expect(report.checks.every((check) => check.status === "pass")).toBe(true);
    expect(
      report.checks.find((check) => check.id === "node_runtime")
    ).toMatchObject({
      status: "pass",
      details: {
        currentVersion: DOCTOR_TEST_NODE_VERSION,
        minimumVersion: "v24.0.0",
      },
    });
    expect(
      report.checks.find((check) => check.id === "git_installation")
    ).toMatchObject({
      status: "pass",
      details: expect.objectContaining({
        version: expect.stringContaining("git version"),
      }),
    });
  });

  it.each([
    ["linear", null, [], "warn", "no required checks"],
    ["unprotected", null, [], "warn", "no required checks"],
    [
      "classic protection",
      { requiredStatusCheckContexts: ["build"] },
      [],
      "pass",
      "requires",
    ],
    ["ruleset", null, [{ type: "REQUIRED_STATUS_CHECKS" }], "pass", "requires"],
    ["unavailable", null, null, "warn", "Could not verify"],
  ] as const)(
    "checks default branch CI for %s",
    async (scenario, refUpdateRule, nodes, status, message) => {
      const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
      const workspaceDir = join(configDir, "workspaces");
      await prepareDoctorPaths(configDir, workspaceDir);
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const detail = createProjectDetail();
      const report = await withCwd(repoDir, () =>
        runDoctorDiagnostics(baseOptions(configDir), [], {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig:
              scenario === "linear"
                ? createLinearProjectConfig(workspaceDir)
                : createProjectConfig(
                    workspaceDir,
                    detail.id,
                    detail.linkedRepositories
                  ),
          }),
          getProjectDetail: async () => detail,
          createClient: (token) => ({
            token,
            apiUrl: "https://api.github.test/graphql",
            fetchImpl: async () =>
              nodes
                ? Response.json({
                    data: {
                      repository: {
                        defaultBranchRef: {
                          name: "trunk",
                          refUpdateRule,
                          rules: { nodes, pageInfo: { hasNextPage: false } },
                        },
                      },
                    },
                  })
                : new Response(null, { status: 403 }),
          }),
          pathEnv,
        })
      );
      expect(
        report.checks.find((check) => check.id === "github_required_checks")
      ).toMatchObject({
        status,
        summary: expect.stringContaining(message),
      });
    }
  );

  it("snapshots provider deprecation guidance for flat GitHub keys", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      `---
tracker:
  kind: github-project
  project_id: PVT_test
  pickup_labels:
    include:
      - agent-ready
    exclude:
      - blocked
codex:
  command: fake-agent
---
Prompt body
`,
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () => createProjectDetail()) as never,
        execFileSync: (() => "git version 2.43.0") as never,
        pathEnv,
      })
    );

    expect(report.checks.find((check) => check.id === "provider_deprecation"))
      .toMatchInlineSnapshot(`
      {
        "details": {
          "deprecatedKeys": [
            "project_id",
            "pickup_labels",
          ],
          "providerBlock": "\`\`\`yaml
      tracker:
        provider:
          project_id: "PVT_test"
          pickup_labels:
            include:
              - "agent-ready"
            exclude:
              - "blocked"
      \`\`\`",
        },
        "id": "provider_deprecation",
        "remediation": "Move them under tracker.provider:

      \`\`\`yaml
      tracker:
        provider:
          project_id: "PVT_test"
          pickup_labels:
            include:
              - "agent-ready"
            exclude:
              - "blocked"
      \`\`\`",
        "required": true,
        "status": "fail",
        "summary": "Flat tracker key(s) project_id, pickup_labels are rejected in this major release.",
        "title": "Deprecated tracker provider keys",
      }
    `);

    const providerBlock = (
      report.checks.find((check) => check.id === "provider_deprecation")
        ?.details as { providerBlock: string }
    ).providerBlock;
    const migratedWorkflow = parseWorkflowMarkdown(
      `---
${providerBlock.replace(/^```yaml\n|\n```$/g, "")}
---
Prompt body`
    );

    expect(migratedWorkflow.tracker.provider).toMatchObject({
      project_id: "PVT_test",
      pickup_labels: {
        include: ["agent-ready"],
        exclude: ["blocked"],
      },
    });
  });

  it("validates GitHub auth against the configured GraphQL endpoint", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const validateGitHubToken = vi.fn(async (_token: string, source) => ({
      source,
      token: "ghp_test",
      login: "tester",
      scopes: ["repo", "read:org", "project"],
    }));
    const checkGhAuthenticated = vi.fn(() => ({
      authenticated: true,
      login: "tester",
    }));
    const checkGhScopes = vi.fn(() => ({
      valid: true,
      missing: [],
      scopes: ["repo", "read:org", "project"],
    }));
    const getGhToken = vi.fn(() => "ghp_test");
    const projectConfig = createProjectConfig(workspaceDir);
    projectConfig.tracker.apiUrl = "https://github.example/api/graphql";

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies({
          checkGhAuthenticated: checkGhAuthenticated as never,
          checkGhScopes: checkGhScopes as never,
          getGhToken: getGhToken as never,
          validateGitHubToken: validateGitHubToken as never,
        }),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig,
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        execFileSync: (() => "git version 2.43.0") as never,
        pathEnv,
      })
    );

    expect(validateGitHubToken).toHaveBeenCalledWith("ghp_test", "gh", {
      apiUrl: "https://github.example/api/graphql",
    });
    expect(checkGhAuthenticated).toHaveBeenCalledWith({
      hostname: "github.example",
    });
    expect(checkGhScopes).toHaveBeenCalledWith({
      hostname: "github.example",
    });
    expect(getGhToken).toHaveBeenCalledWith({
      allowEnv: false,
      hostname: "github.example",
    });
    expect(
      report.checks.find((check) => check.id === "github_graphql_endpoint")
    ).toMatchObject({
      status: "pass",
      summary:
        "Resolved GitHub GraphQL endpoint: https://github.example/api/graphql.",
      details: expect.objectContaining({
        resolvedEndpoint: "https://github.example/api/graphql",
        source: "tracker",
      }),
    });
  });

  it("does not warn for equivalent GitHub GraphQL endpoint spellings", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const projectConfig = createProjectConfig(workspaceDir);
    projectConfig.tracker.apiUrl = "https://GitHub.Example/api/graphql/";
    process.env.GITHUB_GRAPHQL_API_URL = "https://github.example/api/graphql";

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig,
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        execFileSync: (() => "git version 2.43.0") as never,
        pathEnv,
      })
    );

    expect(
      report.checks.find((check) => check.id === "github_graphql_endpoint")
    ).toMatchObject({
      status: "pass",
      summary:
        "Resolved GitHub GraphQL endpoint: https://github.example/api/graphql.",
      details: expect.objectContaining({
        resolvedEndpoint: "https://github.example/api/graphql",
        envApiUrl: "https://github.example/api/graphql",
        trackerApiUrl: "https://github.example/api/graphql",
      }),
    });
  });

  it("warns when configured and environment GitHub GraphQL endpoints differ", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const projectConfig = createProjectConfig(workspaceDir);
    projectConfig.tracker.apiUrl = "https://github.example/api/graphql";
    process.env.GITHUB_GRAPHQL_API_URL =
      "https://other-ghes.example/api/graphql";

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig,
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        execFileSync: (() => "git version 2.43.0") as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(true);
    expect(
      report.checks.find((check) => check.id === "github_graphql_endpoint")
    ).toMatchObject({
      status: "warn",
      summary: expect.stringContaining("GITHUB_GRAPHQL_API_URL"),
      remediation: expect.stringContaining("aligned"),
      details: expect.objectContaining({
        resolvedEndpoint: "https://github.example/api/graphql",
        envApiUrl: "https://other-ghes.example/api/graphql",
        trackerApiUrl: "https://github.example/api/graphql",
      }),
    });
  });

  it("redacts managed project values from Claude errors without runtime profiles", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture("claude");
    await writeFile(
      join(repoDir, ".env"),
      "CUSTOM_SETTING=postgres://u:dummy@db/x y\n"
    );
    vi.stubEnv("CUSTOM_SETTING", "overridden");
    try {
      const report = await withCwd(repoDir, () =>
        runDoctorDiagnostics(
          baseOptions(join(repoDir, "missing")),
          [],
          authDependencies({
            pathEnv,
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: {
                ...createProjectConfig(repoDir),
                projectDir: repoDir,
              },
            }),
            getProjectDetail: (async () => createProjectDetail()) as never,
            execFileSync: ((command: string, args: string[] = []) => {
              if (command === "claude" && args[0] === "--version") {
                throw {
                  status: 1,
                  stderr: "mise ERROR parsing line: postgres://u:dummy@db/x y",
                };
              }
              return "ok";
            }) as never,
          })
        )
      );
      expect(
        report.checks.find((check) => check.id === "claude_binary")?.summary
      ).toContain("mise ERROR parsing line: [REDACTED]");
      expect(JSON.stringify(report)).not.toContain("dummy@db");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses and redacts Claude dotenv credentials before registration", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const agent = join(pathEnv, "fake-agent");
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      `---
tracker:
  kind: github-project
runtime:
  kind: claude-print
  command: ${agent}
runtimes:
  review:
    kind: claude-print
    command: ${agent}
---
Prompt`
    );
    await writeFile(
      join(repoDir, ".env"),
      "ANTHROPIC_API_KEY=fixture-key\nCUSTOM_SETTING=fixture-value\n"
    );
    vi.stubEnv("ANTHROPIC_API_KEY", undefined);
    try {
      const report = await withCwd(repoDir, () =>
        runDoctorDiagnostics(
          baseOptions(join(repoDir, "missing")),
          [],
          authDependencies({
            pathEnv,
            execFileSync: ((
              command: string,
              args: string[],
              options: { env: NodeJS.ProcessEnv }
            ) => {
              if (command === agent && args[0] === "--version") {
                expect(options.env.ANTHROPIC_API_KEY).toBeUndefined();
                throw {
                  status: 1,
                  stderr: "mise ERROR parsing fixture-key and fixture-value",
                };
              }
              return "ok";
            }) as never,
          })
        )
      );
      expect(
        report.checks.find((check) => check.id === "runtime_auth")?.status
      ).toBe("pass");
      expect(
        report.checks.find((check) => check.id === "claude_binary")?.summary
      ).toContain("mise ERROR parsing [REDACTED] and [REDACTED]");
      expect(JSON.stringify(report)).not.toMatch(/fixture-(key|value)/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("adds Claude readiness checks for Claude runtime commands", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture("claude");
    const claudeExecutable = join(pathEnv, "claude");
    await writeFile(claudeExecutable, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(claudeExecutable, 0o755);
    await writeFile(join(repoDir, ".mcp.json"), '{"mcpServers":{}}\n', "utf8");
    process.env.ANTHROPIC_API_KEY = "sk-test";

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        execFileSync: ((command: string, args: readonly string[] = []) => {
          if (command === "git") {
            return "git version 2.43.0";
          }
          if (command === "which") {
            return join(pathEnv, String(args[0]));
          }
          if (command === "claude" && args[0] === "--version") {
            return "claude 1.2.3";
          }
          return "";
        }) as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.find((check) => check.id === "claude_binary")
    ).toMatchObject({
      status: "pass",
      summary: expect.stringContaining("1.2.3"),
    });
    expect(
      report.checks.find((check) => check.id === "anthropic_api_key")
    ).toMatchObject({ status: "pass" });
    expect(
      report.checks.find((check) => check.id === "claude_mcp_config")
    ).toMatchObject({ status: "pass" });
  });

  it("reports Claude missing API key with a concrete fix", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture("claude");
    const claudeExecutable = join(pathEnv, "claude");
    await writeFile(claudeExecutable, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(claudeExecutable, 0o755);

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        execFileSync: ((command: string, args: readonly string[] = []) => {
          if (command === "git") {
            return "git version 2.43.0";
          }
          if (command === "which") {
            return join(pathEnv, String(args[0]));
          }
          if (command === "claude" && args[0] === "--version") {
            return "claude 1.2.3";
          }
          return "";
        }) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "anthropic_api_key")
    ).toMatchObject({
      status: "fail",
      remediation: expect.stringContaining("Set ANTHROPIC_API_KEY"),
    });
    expect(
      report.checks.find((check) => check.id === "claude_mcp_config")
    ).toMatchObject({ status: "warn" });
  });

  it("includes official runtime install URLs when runtime commands are missing", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);

    for (const [command, expectedUrl] of [
      ["codex", "https://developers.openai.com/codex/cli/"],
      ["claude", "https://code.claude.com/docs/en/quickstart"],
    ] as const) {
      const { repoDir, pathEnv } = await createWorkflowFixture(command);

      const report = await withCwd(repoDir, () =>
        runDoctorDiagnostics(baseOptions(configDir), [], {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig: createProjectConfig(workspaceDir),
          }),
          getProjectDetail: (async () =>
            ({
              id: "PVT_test",
              title: "Acme Platform",
              url: "https://github.com/orgs/acme/projects/1",
              statusFields: [],
              textFields: [],
              linkedRepositories: [],
            }) as never) as never,
          pathEnv,
        })
      );

      expect(report.ok).toBe(false);
      expect(
        report.checks.find((check) => check.id === "runtime_command")
      ).toMatchObject({
        status: "fail",
        remediation: expect.stringContaining(expectedUrl),
      });
    }
  });

  it("accepts direct Anthropic credentials for Claude", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture("claude");
    const claudeExecutable = join(pathEnv, "claude");
    await writeFile(claudeExecutable, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(claudeExecutable, 0o755);
    process.env.ANTHROPIC_API_KEY = "sk-direct";

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        execFileSync: ((command: string, args: readonly string[] = []) => {
          if (command === "git") {
            return "git version 2.43.0";
          }
          if (command === "which") {
            return join(pathEnv, String(args[0]));
          }
          if (command === "claude" && args[0] === "--version") {
            return "claude 1.2.3";
          }
          return "";
        }) as never,
        pathEnv,
      })
    );

    expect(
      report.checks.find((check) => check.id === "anthropic_api_key")
    ).toMatchObject({
      status: "pass",
      details: expect.objectContaining({ source: "env" }),
    });
  });

  it("reports an actionable failure for unsupported Node.js versions", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv,
        processVersion: "v22.11.0",
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "node_runtime")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("v22.11.0"),
      remediation: expect.stringContaining("v24.0.0"),
      details: {
        currentVersion: "v22.11.0",
        minimumVersion: "v24.0.0",
      },
    });
  });

  it("reports an actionable failure when Git is missing from PATH", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture("fake-agent", {
      includeGit: false,
    });

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv,
        execFileSync: (() => {
          const error = new Error("git: command not found") as Error & {
            code?: string;
          };
          error.code = "ENOENT";
          throw error;
        }) as never,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "git_installation")
    ).toMatchObject({
      status: "fail",
      summary: "Git could not be found on PATH.",
      remediation: expect.stringContaining("git --version"),
    });
  });

  it("fails the Git prerequisite when git --version cannot execute", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await mkdir(workspaceDir, { recursive: true });
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv,
        execFileSync: (() => {
          throw new Error("permission denied");
        }) as never,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "git_installation")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("permission denied"),
      remediation: expect.stringContaining("git --version"),
      details: expect.objectContaining({ error: "permission denied" }),
    });
  });

  it.each([false, true])(
    "checks prerequisites before first start (workflow present: %s)",
    async (present) => {
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const cwd = present
        ? repoDir
        : await mkdtemp(join(tmpdir(), "doctor-empty-"));
      const stdout = captureWrites(process.stdout);
      try {
        await withCwd(cwd, () =>
          runDoctorCommand(
            [],
            baseOptions(join(cwd, "missing")),
            authDependencies({ pathEnv })
          )
        );
      } finally {
        stdout.restore();
      }
      expect(process.exitCode).toBe(0);
      expect(stdout.output()).toContain(
        present ? "gh-symphony project start" : "gh-symphony setup"
      );
      expect(stdout.output()).not.toContain(
        present ? "gh-symphony setup" : "project start"
      );
      expect(stdout.output()).not.toContain("FAIL");
    }
  );

  it.each([false, true])(
    "reads credentials beside the workflow before registration (named=%s)",
    async (named) => {
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const command = join(pathEnv, "fake-agent");
      const profiles = named
        ? `runtimes:
  ship:
    kind: custom
    command: ${command}
    auth:
      env: [DOCTOR_SHIP_ID, DOCTOR_SHIP_KEY]
`
        : "";
      await writeFile(
        join(repoDir, "WORKFLOW.md"),
        `---
tracker:
  kind: github-project
runtime:
  kind: custom
  command: ${command}
  auth:
    env: DOCTOR_DEFAULT_KEY
${profiles}---
Prompt`
      );
      const keys = ["DOCTOR_DEFAULT_KEY", "DOCTOR_SHIP_ID", "DOCTOR_SHIP_KEY"];
      await writeFile(
        join(repoDir, ".env"),
        keys.map((key) => `${key}=sentinel-${key}`).join("\n")
      );
      for (const key of keys) vi.stubEnv(key, undefined);
      try {
        const report = await withCwd(repoDir, () =>
          runDoctorDiagnostics(
            baseOptions(join(repoDir, "missing")),
            [],
            authDependencies({ pathEnv })
          )
        );
        expect(report.ok).toBe(true);
        expect(
          report.checks
            .filter((check) => check.id === "runtime_auth")
            .map((check) => check.details?.profile)
        ).toEqual(named ? ["default", "ship"] : ["default"]);
        expect(JSON.stringify(report)).not.toContain("sentinel-");
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );

  it("keeps missing authentication fatal before project registration", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(configDir),
        [],
        authDependencies({
          checkGhAuthenticated: () => ({ authenticated: false }),
          pathEnv,
        })
      )
    );
    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "gh_authentication")
    ).toMatchObject({
      status: "fail",
      remediation: expect.stringContaining("gh auth login"),
    });
    expect(
      report.checks
        .filter((check) => !check.details?.withheld)
        .map((check) => check.id)
    ).toEqual([
      "node_runtime",
      "git_installation",
      "gh_installation",
      "gh_authentication",
      "gh_scopes",
    ]);
  });

  it.each([true, false])(
    "distinguishes lost project config from an incomplete start (status present: %s)",
    async (started) => {
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const configDir = join(repoDir, "custom config");
      const projectId = standaloneProjectId(await realpath(repoDir));
      const cache = projectConfigDir(configDir, projectId);
      await mkdir(cache, { recursive: true });
      if (started) {
        await writeFile(join(cache, "status.json"), "{}");
      }
      const stdout = captureWrites(process.stdout);
      try {
        await withCwd(repoDir, () =>
          runDoctorCommand(
            [],
            { ...baseOptions(configDir), configDirSource: "cli" },
            authDependencies({ pathEnv })
          )
        );
      } finally {
        stdout.restore();
      }
      expect(process.exitCode).toBe(started ? 1 : 0);
      if (started) {
        expect(stdout.output()).toContain("FAIL Managed project selection");
        expect(stdout.output()).toContain(projectId);
      } else {
        expect(stdout.output()).toContain(
          `Next step: gh-symphony --config '${configDir}' project start --once`
        );
      }
    }
  );

  it("leaves invalid custom policy for manual repair after losing project.json", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const configDir = join(repoDir, "config");
    const cache = projectConfigDir(
      configDir,
      standaloneProjectId(await realpath(repoDir))
    );
    await mkdir(cache, { recursive: true });
    await writeFile(join(cache, "status.json"), "{}");
    const path = join(repoDir, "WORKFLOW.md");
    const custom = "---\ntracker: [\n---\nKeep this policy.";
    await writeFile(path, custom);
    const spawnSync = vi.fn().mockReturnValue({ status: 1 });
    const stdout = captureWrites(process.stdout);
    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--fix"],
          baseOptions(configDir),
          authDependencies({
            pathEnv,
            spawnSync,
            stdinIsTTY: true,
            stdoutIsTTY: true,
            cliArgv: ["node", "cli.js"],
          })
        )
      );
    } finally {
      stdout.restore();
    }
    expect(spawnSync).not.toHaveBeenCalled();
    expect(stdout.output()).toContain("workflow_validation_error");
    expect(stdout.output()).not.toContain("workflow init");
    expect(await readFile(path, "utf8")).toBe(custom);
  });

  it("prints the selected folder for manual recovery from another project", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const target = join(repoDir, "other project");
    await mkdir(target);
    await writeFile(
      join(target, "WORKFLOW.md"),
      await readFile(join(repoDir, "WORKFLOW.md"))
    );
    const configDir = join(repoDir, "config");
    const spawnSync = vi.fn();
    const stdout = captureWrites(process.stdout);
    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--fix", "--project-dir", target],
          baseOptions(configDir),
          authDependencies({
            pathEnv,
            spawnSync,
            stdinIsTTY: true,
            stdoutIsTTY: true,
            cliArgv: ["node", "cli.js"],
          })
        )
      );
    } finally {
      stdout.restore();
    }
    const command = `gh-symphony --config ${configDir} project start --once --project-dir '${target}'`;
    expect(stdout.output()).toContain(`Command: ${command}`);
    expect(stdout.output()).toContain(`Fix: Run ${command}`);
    expect(stdout.output()).not.toContain("Interactive terminal not available");
    expect(stdout.output()).toContain("may start workers");
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "recovers lost project.json with custom policy (json: %s)",
    async (json) => {
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const configDir = join(repoDir, "custom config");
      const cache = projectConfigDir(
        configDir,
        standaloneProjectId(await realpath(repoDir))
      );
      await mkdir(cache, { recursive: true });
      await writeFile(join(cache, "status.json"), "{}");
      const path = join(repoDir, "WORKFLOW.md");
      const custom =
        (await readFile(path, "utf8")) + "Keep this custom policy.";
      await writeFile(path, custom);
      const spawnSync = vi.fn().mockReturnValue({ status: 0 });
      const stdout = captureWrites(process.stdout);
      try {
        await withCwd(repoDir, () =>
          runDoctorCommand(
            ["--fix"],
            { ...baseOptions(configDir), json },
            authDependencies({
              pathEnv,
              spawnSync,
              stdinIsTTY: true,
              stdoutIsTTY: true,
              cliArgv: ["node", "cli.js"],
            })
          )
        );
      } finally {
        stdout.restore();
      }
      const command = `gh-symphony --config '${configDir}' project start --once`;
      if (json) {
        const report = JSON.parse(stdout.output());
        expect(report.checks).toContainEqual(
          expect.objectContaining({
            id: "managed_project",
            remediation: expect.stringContaining(command),
          })
        );
        expect(report.remediation.steps).toContainEqual(
          expect.objectContaining({
            checkId: "managed_project",
            command,
            status: "manual",
          })
        );
        expect(spawnSync).not.toHaveBeenCalled();
      } else {
        expect(stdout.output()).toContain(`Command: ${command}`);
        expect(stdout.output()).toContain(`Fix: Run ${command}`);
        expect(spawnSync).toHaveBeenCalledWith(
          expect.any(String),
          ["cli.js", "--config", configDir, "project", "start", "--once"],
          { stdio: "inherit" }
        );
      }
      expect(await readFile(path, "utf8")).toBe(custom);
    }
  );

  it("reports missing runtime and hooks before suggesting first start", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture(
      "missing-agent\nhooks:\n  after_create: hooks/missing.sh"
    );
    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(repoDir),
        [],
        authDependencies({ pathEnv })
      )
    );
    expect(
      report.checks
        .filter((check) => check.status === "fail")
        .map((check) => check.id)
    ).toEqual(["workflow_hooks", "runtime_command"]);
    expect(report.nextStep).toBeUndefined();
  });

  it("only suggests starting a valid unstarted workflow for smoke checks", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(repoDir),
        ["--smoke"],
        authDependencies({ pathEnv })
      )
    );
    expect(report.ok).toBe(false);
    expect(JSON.stringify(report)).toContain("project start --once");
    expect(JSON.stringify(report)).not.toContain("gh-symphony setup");
  });

  it("no longer emits the worker GitHub credential check", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        pathEnv,
      })
    );

    expect(
      report.checks.some((check) => check.title === "Worker GitHub credential")
    ).toBe(false);
  });

  it("accepts env-token auth when gh CLI is unavailable", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        checkGhInstalled: () => false,
        processVersion: DOCTOR_TEST_NODE_VERSION,
        getEnvGitHubToken: () => "env-token",
        validateGitHubToken: (async () =>
          ({
            source: "env",
            token: "env-token",
            login: "env-user",
            scopes: ["repo", "read:org", "project"],
          }) as never) as never,
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        createClient: ((token: string) => ({ token })) as never,
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        execFileSync: (() => "git version 2.44.0") as never,
        processVersion: DOCTOR_TEST_NODE_VERSION,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.find((check) => check.id === "gh_installation")
    ).toMatchObject({
      status: "pass",
      summary: expect.stringContaining("gh is optional"),
    });
    expect(
      report.checks.find((check) => check.id === "gh_authentication")
    ).toMatchObject({
      status: "pass",
      summary: "Using GITHUB_GRAPHQL_TOKEN as env-user.",
    });
  });

  it("falls back to gh auth without reusing an invalid env token", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const getGhToken = vi.fn(() => "gh-token");
    const validateGitHubToken = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("GITHUB_GRAPHQL_TOKEN is invalid or expired.")
      )
      .mockResolvedValueOnce({
        source: "gh",
        token: "gh-token",
        login: "gh-user",
        scopes: ["repo", "read:org", "project"],
      });

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        checkGhInstalled: () => true,
        processVersion: DOCTOR_TEST_NODE_VERSION,
        checkGhAuthenticated: () => ({ authenticated: true, login: "gh-user" }),
        checkGhScopes: () => ({
          valid: true,
          missing: [],
          scopes: ["repo", "read:org", "project"],
        }),
        getEnvGitHubToken: () => "bad-env-token",
        getGhToken: getGhToken as never,
        validateGitHubToken: validateGitHubToken as never,
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        createClient: ((token: string) => ({ token })) as never,
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        execFileSync: (() => "git version 2.44.0") as never,
        processVersion: DOCTOR_TEST_NODE_VERSION,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(getGhToken).toHaveBeenCalledWith({
      allowEnv: false,
      hostname: "github.com",
    });
    expect(validateGitHubToken).toHaveBeenNthCalledWith(
      1,
      "bad-env-token",
      "env",
      { apiUrl: "https://api.github.com/graphql" }
    );
    expect(validateGitHubToken).toHaveBeenNthCalledWith(2, "gh-token", "gh", {
      apiUrl: "https://api.github.com/graphql",
    });
    expect(
      report.checks.find((check) => check.id === "gh_authentication")
    ).toMatchObject({
      status: "pass",
      summary: "Using gh CLI as gh-user.",
    });
  });

  it("reports missing scopes with a refresh command", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies({
          checkGhScopes: () => ({
            valid: false,
            missing: ["project"],
            scopes: ["repo", "read:org"],
          }),
        }),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        pathEnv: "",
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "gh_scopes")
    ).toMatchObject({
      status: "fail",
      remediation: expect.stringContaining("gh auth refresh --scopes"),
      details: expect.objectContaining({ missing: ["project"] }),
    });
  });

  it("reports unterminated front matter and blocks runtime command validation", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const repoDir = await mkdtemp(join(tmpdir(), "doctor-repo-"));
    await writeFile(join(repoDir, "WORKFLOW.md"), "---\ntracker:\n", "utf8");

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        checkGhInstalled: () => false,
        inspectManagedProjectSelection: async () => ({
          kind: "no_projects",
          message:
            "No repository runtime config is configured. Run 'gh-symphony repo init' first.",
        }),
      })
    );

    expect(
      report.checks.find((check) => check.id === "workflow_file")
    ).toMatchObject({
      status: "fail",
      summary: "WORKFLOW.md could not be parsed.",
      details: expect.objectContaining({
        error: expect.stringContaining("workflow_parse_error"),
      }),
    });
    expect(
      report.checks.find((check) => check.id === "runtime_command")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("WORKFLOW.md is missing or invalid"),
    });
  });

  it("reports a prompt-only workflow as non-dispatchable", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const repoDir = await mkdtemp(join(tmpdir(), "doctor-repo-"));
    await writeFile(join(repoDir, "WORKFLOW.md"), "Prompt only", "utf8");

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        checkGhInstalled: () => false,
        inspectManagedProjectSelection: async () => ({
          kind: "no_projects",
          message:
            "No repository runtime config is configured. Run 'gh-symphony repo init' first.",
        }),
      })
    );

    expect(
      report.checks.find((check) => check.id === "workflow_file")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("no tracker.kind"),
      remediation: expect.stringContaining("tracker.kind"),
    });
  });

  it("uses env auth when GITHUB_GRAPHQL_TOKEN is present and gh is unavailable", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await mkdir(workspaceDir, { recursive: true });
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies({
          checkGhInstalled: () => false,
          getEnvGitHubToken: () => "env-token",
          validateGitHubToken: (async () =>
            ({
              source: "env",
              token: "env-token",
              login: "env-user",
              scopes: ["repo", "read:org", "project"],
            }) as never) as never,
        }),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(report.authSource).toBe("env");
    expect(report.authLogin).toBe("env-user");
    expect(
      report.checks.find((check) => check.id === "gh_installation")
    ).toMatchObject({
      status: "pass",
      details: expect.objectContaining({ authSource: "env" }),
    });
    expect(
      report.checks.find((check) => check.id === "gh_authentication")
    ).toMatchObject({
      status: "pass",
      details: expect.objectContaining({
        authSource: "env",
        login: "env-user",
      }),
    });
  });

  it("fails writable-path checks when a configured path points to a file", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "doctor-path-file-"));
    const configPath = join(rootDir, "config-file");
    const workspacePath = join(rootDir, "workspace-file");
    await writeFile(configPath, "not a directory", "utf8");
    await writeFile(workspacePath, "not a directory", "utf8");
    const { repoDir } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configPath), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspacePath),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv: "",
      })
    );

    expect(
      report.checks.find((check) => check.id === "config_directory")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("not a directory"),
    });
    expect(
      report.checks.find((check) => check.id === "workspace_root")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("not a directory"),
    });
  });

  it("does not create missing directories during diagnostics", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "doctor-missing-paths-"));
    const configDir = join(rootDir, "config");
    const workspaceDir = join(rootDir, "workspace");
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        checkGhInstalled: () => true,
        checkGhAuthenticated: () => ({ authenticated: true, login: "tester" }),
        checkGhScopes: () => ({
          valid: true,
          missing: [],
          scopes: ["repo", "read:org", "project"],
        }),
        getGhToken: () => "ghp_test",
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        createClient: ((token: string) => ({ token })) as never,
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    await expect(access(configDir, constants.F_OK)).rejects.toBeDefined();
    await expect(access(workspaceDir, constants.F_OK)).rejects.toBeDefined();
    expect(
      report.checks.find((check) => check.id === "config_directory")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("does not exist"),
      remediation: expect.stringContaining("mkdir -p"),
    });
  });

  it("ignores a legacy repositoryDir when checking the workspace root", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "doctor-embedded-root-"));
    const configDir = join(rootDir, "config");
    const workspaceDir = join(rootDir, "configured-workspaces");
    const repositoryDir = join(rootDir, "repository-file");
    await prepareDoctorPaths(configDir, workspaceDir);
    await writeFile(repositoryDir, "not a directory", "utf8");
    const { repoDir } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: {
            ...createProjectConfig(workspaceDir),
            repositoryDir,
          } as never,
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv: "",
      })
    );

    expect(
      report.checks.find((check) => check.id === "workspace_root")
    ).toMatchObject({
      status: "pass",
      summary: expect.stringContaining(workspaceDir),
    });
  });

  it("reports token retrieval errors distinctly from auth failures", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies({
          getGhToken: () => {
            throw new Error("keychain locked");
          },
        }),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        pathEnv: "",
      })
    );

    expect(
      report.checks.find((check) => check.id === "github_project_resolution")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("token could not be retrieved"),
      remediation: expect.stringContaining("gh auth token"),
      details: expect.objectContaining({ error: "keychain locked" }),
    });
  });

  it("reports a missing GitHub project binding with targeted remediation", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir, ""),
        }),
        pathEnv: "",
      })
    );

    expect(
      report.checks.find((check) => check.id === "github_project_resolution")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("is not bound to a GitHub Project"),
      remediation: expect.stringContaining("setup"),
    });
  });

  it("validates Linear tracker configs without resolving a GitHub Project node", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createLinearWorkflowFixture(
      "fake-agent",
      "$CUSTOM_LINEAR_TOKEN"
    );
    process.env.CUSTOM_LINEAR_TOKEN = "lin_custom_token";
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          projects: {
            nodes: [
              {
                id: "project-1",
                name: "Symphony",
                slugId: "symphony-0c79b11b75ea",
              },
            ],
          },
        },
      }),
    }));
    const getProjectDetail = vi.fn(async () => {
      throw new Error("GitHub project resolution should be skipped");
    });

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createLinearProjectConfig(workspaceDir),
        }),
        getProjectDetail: getProjectDetail as never,
        fetchImpl: fetchImpl as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    const [, fetchInit] = fetchImpl.mock.calls[0] ?? [];
    const requestBody = JSON.parse(String(fetchInit?.body));

    expect(getProjectDetail).not.toHaveBeenCalled();
    expect(
      report.checks.find((check) => check.id === "github_project_resolution")
    ).toBeUndefined();
    expect(
      report.checks.find((check) => check.id === "linear_tracker_resolution")
    ).toMatchObject({
      status: "pass",
      summary: expect.stringContaining("Resolved Linear project"),
      details: expect.objectContaining({
        projectSlug: "symphony-0c79b11b75ea",
        activeStates: ["Todo", "In Progress"],
        pickupLabels: {
          include: ["agent", "dev-ready"],
          exclude: ["no-agent"],
        },
      }),
    });
    expect(requestBody.query).toContain("slugId");
    expect(requestBody.variables).toEqual({
      slug: "symphony-0c79b11b75ea",
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://linear.test/graphql",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "lin_custom_token",
        }),
      })
    );
  });

  it("falls back to LINEAR_API_KEY when the Linear workflow omits api_key", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createLinearWorkflowFixture(
      "fake-agent",
      null
    );
    process.env.LINEAR_API_KEY = "lin_environment_token";
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          projects: {
            nodes: [
              {
                id: "project-1",
                name: "Symphony",
                slugId: "symphony-0c79b11b75ea",
              },
            ],
          },
        },
      }),
    }));

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createLinearProjectConfig(workspaceDir),
        }),
        fetchImpl: fetchImpl as never,
        pathEnv,
      })
    );

    expect(
      report.checks.find((check) => check.id === "linear_tracker_resolution")
    ).toMatchObject({ status: "pass" });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://linear.test/graphql",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "lin_environment_token",
        }),
      })
    );
  });

  it("reads a Linear smoke issue without a GitHub Project binding", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createLinearWorkflowFixture();
    process.env.LINEAR_API_KEY = "lin_test_token";
    const linearIssue = createTrackedIssue({
      id: "linear-issue-54",
      identifier: "DEV-54",
      number: 54,
      state: "In Progress",
      url: "https://linear.app/acme/issue/DEV-54",
      tracker: {
        adapter: "linear",
        bindingId: "symphony-0c79b11b75ea",
        itemId: "linear-issue-54",
      },
    });
    const listIssues = vi.fn(async () => [linearIssue]);
    const resolveTrackerAdapter = vi.fn(() => ({
      listIssues,
      listIssuesByStates: vi.fn(),
      fetchIssueStatesByIds: vi.fn(),
    }));
    const getProjectDetail = vi.fn(async () => {
      throw new Error("GitHub project resolution should be skipped");
    });
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          projects: {
            nodes: [
              {
                id: "project-1",
                name: "Symphony",
                slugId: "symphony-0c79b11b75ea",
              },
            ],
          },
        },
      }),
    }));
    const dependencies = {
      ...authDependencies(),
      inspectManagedProjectSelection: async () => ({
        kind: "resolved" as const,
        projectId: "tenant-a",
        projectConfig: createLinearProjectConfig(workspaceDir),
      }),
      getProjectDetail: getProjectDetail as never,
      resolveTrackerAdapter,
      fetchImpl: fetchImpl as never,
      pathEnv,
    };

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], dependencies)
    );

    expect(report.ok).toBe(true);
    expect(getProjectDetail).not.toHaveBeenCalled();
    expect(listIssues).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "tenant-a" }),
      { token: "lin_test_token", fetchImpl }
    );
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "pass",
      summary: expect.stringContaining("DEV-54"),
      details: expect.objectContaining({ issue: "DEV-54", source: "auto" }),
    });
    expect(
      report.checks.find((check) => check.id === "project_repository_link")
    ).toBeUndefined();
  });

  it("accepts a Linear identifier for an explicit smoke issue", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createLinearWorkflowFixture();
    process.env.LINEAR_API_KEY = "lin_test_token";
    const linearIssue = createTrackedIssue({
      id: "linear-issue-54",
      identifier: "DEV-54",
      number: 54,
      state: "In Progress",
      tracker: {
        adapter: "linear",
        bindingId: "symphony-0c79b11b75ea",
        itemId: "linear-issue-54",
      },
    });
    const fetchIssueStatesByIds = vi.fn(async () => [linearIssue]);
    const resolveTrackerAdapter = vi.fn(() => ({
      listIssues: vi.fn(),
      listIssuesByStates: vi.fn(),
      fetchIssueStatesByIds,
    }));
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          projects: {
            nodes: [
              {
                id: "project-1",
                name: "Symphony",
                slugId: "symphony-0c79b11b75ea",
              },
            ],
          },
        },
      }),
    }));
    const projectConfig = createLinearProjectConfig(workspaceDir);
    const dependencies = {
      ...authDependencies(),
      inspectManagedProjectSelection: async () => ({
        kind: "resolved" as const,
        projectId: "tenant-a",
        projectConfig,
      }),
      resolveTrackerAdapter,
      fetchImpl: fetchImpl as never,
      pathEnv,
    };

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(configDir),
        ["--smoke", "--issue", "DEV-54"],
        dependencies
      )
    );

    expect(report.ok).toBe(true);
    expect(fetchIssueStatesByIds).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "tenant-a",
        tracker: projectConfig.tracker,
      }),
      ["DEV-54"],
      { token: "lin_test_token", fetchImpl }
    );
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "pass",
      details: expect.objectContaining({ issue: "DEV-54", source: "explicit" }),
    });
  });

  it("normalizes lowercase Linear identifiers for explicit smoke issues", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createLinearWorkflowFixture();
    process.env.LINEAR_API_KEY = "lin_test_token";
    const fetchIssueStatesByIds = vi.fn(async () => [
      createTrackedIssue({
        identifier: "DEV-54",
        tracker: {
          adapter: "linear",
          bindingId: "symphony-0c79b11b75ea",
          itemId: "linear-issue-54",
        },
      }),
    ]);

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(configDir),
        ["--smoke", "--issue", "dev-54"],
        {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved" as const,
            projectId: "tenant-a",
            projectConfig: createLinearProjectConfig(workspaceDir),
          }),
          resolveTrackerAdapter: vi.fn(() => ({
            listIssues: vi.fn(),
            listIssuesByStates: vi.fn(),
            fetchIssueStatesByIds,
          })),
          fetchImpl: vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                projects: {
                  nodes: [
                    {
                      id: "project-1",
                      name: "Symphony",
                      slugId: "symphony-0c79b11b75ea",
                    },
                  ],
                },
              },
            }),
          })) as never,
          pathEnv,
        }
      )
    );

    expect(report.ok).toBe(true);
    expect(fetchIssueStatesByIds).toHaveBeenCalledWith(
      expect.anything(),
      ["DEV-54"],
      expect.anything()
    );
  });

  it("uses the configured file tracker adapter for automatic smoke reads", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createFileWorkflowFixture();
    const listIssues = vi.fn(async () => [
      createTrackedIssue({
        id: "file-issue-1",
        identifier: "file-issue-1",
        tracker: {
          adapter: "file",
          bindingId: "file-tracker",
          itemId: "file-issue-1",
        },
      }),
    ]);

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved" as const,
          projectId: "tenant-a",
          projectConfig: createFileProjectConfig(workspaceDir),
        }),
        getProjectDetail: vi.fn(async () => {
          throw new Error("GitHub project resolution should be skipped");
        }) as never,
        resolveTrackerAdapter: vi.fn(() => ({
          listIssues,
          listIssuesByStates: vi.fn(),
          fetchIssueStatesByIds: vi.fn(),
        })),
        pathEnv,
      })
    );

    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({ status: "pass" });
    expect(listIssues).toHaveBeenCalledWith(expect.anything(), {
      fetchImpl: expect.any(Function),
      token: undefined,
    });
  });

  it("reports unsupported tracker adapters as smoke diagnostics", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createFileWorkflowFixture();
    const projectConfig = createFileProjectConfig(workspaceDir);
    projectConfig.tracker.adapter = "jira" as never;

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved" as const,
          projectId: "tenant-a",
          projectConfig,
        }),
        resolveTrackerAdapter: vi.fn(() => {
          throw new Error("Unsupported tracker adapter: jira");
        }),
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining('does not support the "jira"'),
      details: expect.objectContaining({
        adapter: "jira",
        error: "Unsupported tracker adapter: jira",
      }),
    });
  });

  it("reports a missing repository mapping for non-GitHub smoke checks", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createLinearWorkflowFixture();
    process.env.LINEAR_API_KEY = "lin_test_token";
    const projectConfig = createLinearProjectConfig(workspaceDir);
    delete projectConfig.repository;

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved" as const,
          projectId: "tenant-a",
          projectConfig,
        }),
        pathEnv,
      })
    );

    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("no repository mapping"),
    });
  });

  it("reports an unresolved tracker.api_key as a Linear tracker diagnostic", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createLinearWorkflowFixture();
    const fetchImpl = vi.fn();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createLinearProjectConfig(workspaceDir),
        }),
        fetchImpl: fetchImpl as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(
      report.checks.find((check) => check.id === "github_project_resolution")
    ).toBeUndefined();
    expect(
      report.checks.find((check) => check.id === "linear_tracker_resolution")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining(
        "neither tracker.api_key nor LINEAR_API_KEY resolved"
      ),
      remediation: expect.stringContaining(
        "environment variable referenced by WORKFLOW.md"
      ),
      details: expect.objectContaining({
        reason: "missing_token",
        projectSlug: "symphony-0c79b11b75ea",
      }),
    });
  });

  it("detects Windows runtime commands via PATHEXT", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWindowsWorkflowFixture("agent");

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            id: "PVT_test",
            title: "Acme Platform",
            url: "https://github.com/orgs/acme/projects/1",
            statusFields: [],
            textFields: [],
            linkedRepositories: [],
          }) as never) as never,
        pathEnv,
        pathExtEnv: ".EXE;.CMD",
        platform: "win32",
      })
    );

    expect(
      report.checks.find((check) => check.id === "runtime_command")
    ).toMatchObject({
      status: "pass",
      details: expect.objectContaining({ binary: "agent" }),
    });
  });
});

describe("doctor command handler", () => {
  it("prints JSON output and exits 0 on success", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          [],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: createProjectConfig(workspaceDir),
            }),
            getProjectDetail: (async () =>
              ({
                id: "PVT_test",
                title: "Acme Platform",
                url: "https://github.com/orgs/acme/projects/1",
                statusFields: [],
                textFields: [],
                linkedRepositories: [],
              }) as never) as never,
            execFileSync: (() => "git version 2.43.0") as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const report = JSON.parse(stdout.output()) as {
      ok: boolean;
      authSource: string | null;
      checks: Array<{ id: string }>;
    };
    expect(report.ok).toBe(true);
    expect(report.authSource).toBe("gh");
    expect(process.exitCode).toBe(0);
    expect(report.checks.some((check) => check.id === "runtime_command")).toBe(
      true
    );
    expect(
      report.checks.find((check) => check.id === "node_runtime")?.details
    ).toMatchObject({
      currentVersion: DOCTOR_TEST_NODE_VERSION,
      minimumVersion: "v24.0.0",
    });
  });

  it("redacts API error secrets from JSON output", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-json-redaction-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const secret = "gho_11AA22bb33CC44dd55EE66ff";
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--smoke"],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
                {
                  owner: "acme",
                  name: "widgets",
                  url: "https://github.com/acme/widgets",
                  cloneUrl: "https://github.com/acme/widgets.git",
                },
              ]),
            }),
            getProjectDetail: (async () =>
              createProjectDetail() as never) as never,
            fetchProjectIssues: (async () => {
              throw new Error(`GitHub Project query failed with ${secret}`);
            }) as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const report = JSON.parse(stdout.output()) as {
      checks: Array<{
        id: string;
        details?: { error?: string };
      }>;
    };
    expect(
      report.checks.find((check) => check.id === "smoke_issue")?.details?.error
    ).toBe("GitHub Project query failed with [REDACTED]");
    expect(stdout.output()).not.toContain(secret);
  });

  it("sets exit code 2 for invalid args", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const stderr = captureWrites(process.stderr);

    try {
      await doctorCommand(["--project-id"], baseOptions(configDir));
    } finally {
      stderr.restore();
    }

    expect(process.exitCode).toBe(2);
    expect(stderr.output()).toContain("Usage: gh-symphony doctor");
  });

  it("redacts secrets from top-level stderr output", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const secret = "github_pat_11AA22bb33CC44dd55EE66ff";
    const stderr = captureWrites(process.stderr);

    try {
      await doctorCommand([`--${secret}`], baseOptions(configDir));
    } finally {
      stderr.restore();
    }

    expect(process.exitCode).toBe(2);
    expect(stderr.output()).toContain("[REDACTED]");
    expect(stderr.output()).not.toContain(secret);
  });

  it("applies missing directory fixes and reports structured JSON remediation steps", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "doctor-fix-paths-"));
    const configDir = join(rootDir, "config");
    const workspaceDir = join(rootDir, "workspace");
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--fix"],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: createProjectConfig(workspaceDir),
            }),
            getProjectDetail: (async () =>
              ({
                id: "PVT_test",
                title: "Acme Platform",
                url: "https://github.com/orgs/acme/projects/1",
                statusFields: [],
                textFields: [],
                linkedRepositories: [],
              }) as never) as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const report = JSON.parse(stdout.output()) as {
      ok: boolean;
      remediation?: {
        attempted: boolean;
        steps: Array<{ checkId: string; status: string }>;
      };
      checks: Array<{ id: string; status: string }>;
    };
    expect(report.ok).toBe(true);
    expect(report.remediation).toMatchObject({
      attempted: true,
    });
    expect(report.remediation?.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          checkId: "config_directory",
          status: "applied",
        }),
        expect.objectContaining({
          checkId: "runtime_root",
          status: "applied",
        }),
        expect.objectContaining({
          checkId: "workspace_root",
          status: "applied",
        }),
      ])
    );
    expect(
      report.checks.find((check) => check.id === "config_directory")
    ).toMatchObject({ status: "pass" });
  });

  it("reports manual remediation commands in non-interactive fix mode", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const repoDir = await mkdtemp(join(tmpdir(), "doctor-empty-"));
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--fix"],
          { ...baseOptions(configDir), json: true },
          {
            checkGhInstalled: () => true,
            checkGhAuthenticated: () => ({ authenticated: false }),
            inspectManagedProjectSelection: async () => ({
              kind: "no_projects",
              message:
                "No repository runtime config is configured. Run 'gh-symphony repo init' first.",
            }),
            stdinIsTTY: false,
            stdoutIsTTY: false,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).not.toContain("workflow init");
    const report = JSON.parse(stdout.output()) as {
      ok: boolean;
      remediation?: {
        steps: Array<{ checkId: string; status: string; command?: string }>;
      };
    };
    expect(report.ok).toBe(false);
    expect(report.remediation?.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          checkId: "gh_authentication",
          status: "manual",
          command: "gh auth login --scopes repo,read:org,project",
        }),
        expect.objectContaining({
          checkId: "managed_project",
          status: "manual",
          command: `gh-symphony --config ${configDir} setup`,
        }),
      ])
    );
  });

  it("reports workflow init for missing workflow file remediation", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "doctor-missing-workflow-"));
    const configDir = join(rootDir, "config");
    const workspaceDir = join(rootDir, "workspace");
    const repoDir = join(rootDir, "repo");
    const binDir = join(rootDir, "bin");
    await mkdir(repoDir, { recursive: true });
    await mkdir(binDir, { recursive: true });
    await prepareDoctorPaths(configDir, workspaceDir);

    const gitExecutable = join(binDir, "git");
    await writeFile(
      gitExecutable,
      '#!/bin/sh\nif [ "$1" = "--version" ]; then\n  echo \'git version 2.44.0\'\n  exit 0\nfi\nexit 1\n',
      "utf8"
    );
    await chmod(gitExecutable, 0o755);

    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--fix"],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: createProjectConfig(workspaceDir),
            }),
            getProjectDetail: (async () =>
              createProjectDetail() as never) as never,
            pathEnv: binDir,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const report = JSON.parse(stdout.output()) as {
      remediation?: {
        steps: Array<{ checkId: string; status: string; command?: string }>;
      };
    };
    expect(report.remediation?.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          checkId: "workflow_file",
          status: "manual",
          command: `gh-symphony --config ${configDir} workflow init`,
        }),
      ])
    );
  });

  it("does not launch remediation subprocesses while preserving JSON-only stdout", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-json-fix-"));
    const repoDir = await mkdtemp(join(tmpdir(), "doctor-empty-"));
    const stdout = captureWrites(process.stdout);
    const spawnSync = vi.fn(() => ({
      status: 0,
      pid: 1,
      signal: null,
      stdout: "",
      stderr: "",
      output: [null, "", ""],
    })) as never;

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--fix"],
          { ...baseOptions(configDir), json: true },
          {
            checkGhInstalled: () => true,
            checkGhAuthenticated: () => ({ authenticated: false }),
            inspectManagedProjectSelection: async () => ({
              kind: "no_projects",
              message:
                "No repository runtime config is configured. Run 'gh-symphony repo init' first.",
            }),
            stdinIsTTY: true,
            stdoutIsTTY: true,
            spawnSync,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    expect(spawnSync).not.toHaveBeenCalled();
    expect(stdout.output()).not.toContain("workflow init");
    const report = JSON.parse(stdout.output()) as {
      remediation?: { steps: Array<{ checkId: string; status: string }> };
    };
    expect(report.remediation?.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          checkId: "gh_authentication",
          status: "manual",
        }),
        expect.objectContaining({
          checkId: "managed_project",
          status: "manual",
        }),
      ])
    );
  });

  it("forwards config context to interactive remediation subprocesses", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-fix-config-"));
    const repoDir = await mkdtemp(join(tmpdir(), "doctor-empty-"));
    const stdout = captureWrites(process.stdout);
    const spawnSync = vi
      .fn()
      .mockReturnValueOnce({
        status: 0,
        pid: 1,
        signal: null,
        stdout: "",
        stderr: "",
        output: [null, "", ""],
      })
      .mockReturnValue({
        status: 0,
        pid: 2,
        signal: null,
        stdout: "",
        stderr: "",
        output: [null, "", ""],
      }) as never;

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(["--fix"], baseOptions(configDir), {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "no_projects",
            message:
              "No repository runtime config is configured. Run 'gh-symphony repo init' first.",
          }),
          stdinIsTTY: true,
          stdoutIsTTY: true,
          execPath: process.execPath,
          cliArgv: [process.execPath, "/tmp/gh-symphony.js"],
          spawnSync,
        })
      );
    } finally {
      stdout.restore();
    }

    expect(spawnSync).toHaveBeenCalledTimes(1);
    expect(spawnSync).toHaveBeenCalledWith(
      process.execPath,
      ["/tmp/gh-symphony.js", "--config", configDir, "setup"],
      { stdio: "inherit" }
    );
  });

  it("creates a redacted support bundle at an explicit path", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-bundle-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    await prepareBundleRuntimeFixture({ configDir, workspaceDir });
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\n---\nAuthorization: Bearer abc123\n",
      "utf8"
    );
    const outputSecret = "github_pat_11AA22bb33CC44dd55EE66ff";
    const outputPath = join(repoDir, "tmp", `support-bundle-${outputSecret}`);
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--bundle", outputPath],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async (input) => ({
              kind: "resolved",
              projectId: input.requestedProjectId ?? "tenant-a",
              projectConfig: createProjectConfig(workspaceDir),
            }),
            getProjectDetail: (async () =>
              createProjectDetail() as never) as never,
            execFileSync: (() => "git version 2.43.0") as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const summary = JSON.parse(stdout.output()) as {
      outputPath: string;
      includedCount: number;
      missingCount: number;
      redactionCount: number;
      redactionClasses: Array<{ class: string; count: number }>;
      truncationCount: number;
    };
    expect(summary.outputPath).toContain("[REDACTED]");
    expect(stdout.output()).not.toContain(outputSecret);
    expect(summary.includedCount).toBeGreaterThanOrEqual(9);
    expect(summary.missingCount).toBe(0);
    expect(summary.redactionCount).toBeGreaterThan(0);
    expect(summary.redactionClasses.map((entry) => entry.class)).toEqual(
      expect.arrayContaining([
        "authorization_header",
        "env_token",
        "api_key",
        "secret_key",
      ])
    );
    expect(summary.truncationCount).toBeGreaterThanOrEqual(1);

    const manifest = JSON.parse(
      await readFile(join(outputPath, "manifest.json"), "utf8")
    ) as {
      projectId: string;
      included: string[];
      truncations: Array<{ path: string }>;
    };
    expect(manifest.projectId).toBe("tenant-a");
    expect(manifest.included).toEqual(
      expect.arrayContaining([
        "doctor.json",
        "config/config.json",
        "config/project.json",
        "repo/WORKFLOW.md",
        "runtime/status.json",
        "runtime/issues.json",
        "runtime/orchestrator.log.tail",
        "runs/run-1/run.json",
        "runs/run-1/events.ndjson.tail",
        "runs/run-1/worker.log.tail",
      ])
    );
    expect(manifest.truncations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "runs/run-1/worker.log.tail" }),
      ])
    );

    const bundleContent = await readBundleFiles(outputPath);
    for (const secret of [
      "abc123",
      "ghp_xxx",
      "lin_xxx",
      "sk-xxx",
      "json_token_value",
      "json_secret_value",
      "json_api_key_value",
    ]) {
      expect(bundleContent).not.toContain(secret);
    }
  });

  it("preserves bounded tails for oversized single-line logs", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-bundle-tail-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    await prepareBundleRuntimeFixture({ configDir, workspaceDir });
    await writeFile(
      join(configDir, "runs", "run-1", "worker.log"),
      "x".repeat(SUPPORT_BUNDLE_LIMITS.maxLogBytes + 1024) + "tail-marker",
      "utf8"
    );
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const outputPath = join(repoDir, "bundle-single-line-tail");
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--bundle", outputPath],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: createProjectConfig(workspaceDir),
            }),
            getProjectDetail: (async () =>
              createProjectDetail() as never) as never,
            execFileSync: (() => "git version 2.43.0") as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const tail = await readFile(
      join(outputPath, "runs", "run-1", "worker.log.tail"),
      "utf8"
    );
    expect(tail).toContain("tail-marker");
    expect(tail.length).toBeGreaterThan(0);
    const manifest = JSON.parse(
      await readFile(join(outputPath, "manifest.json"), "utf8")
    ) as { truncations: Array<{ path: string; reason: string }> };
    expect(manifest.truncations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "runs/run-1/worker.log.tail",
          reason: expect.stringContaining("partialLine"),
        }),
      ])
    );
  });

  it("creates a timestamped support bundle by default and records missing optional artifacts", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-bundle-default-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    await mkdir(join(configDir, "projects", "tenant-a"), { recursive: true });
    await writeFile(
      join(configDir, "config.json"),
      JSON.stringify({ activeProject: "tenant-a", projects: ["tenant-a"] }),
      "utf8"
    );
    await writeFile(
      join(configDir, "projects", "tenant-a", "project.json"),
      JSON.stringify(createProjectConfig(workspaceDir)),
      "utf8"
    );
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--bundle"],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: createProjectConfig(workspaceDir),
            }),
            getProjectDetail: (async () =>
              createProjectDetail() as never) as never,
            execFileSync: (() => "git version 2.43.0") as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const summary = JSON.parse(stdout.output()) as {
      outputPath: string;
      missingCount: number;
    };
    expect(summary.outputPath).toContain("gh-symphony-support-bundle-");
    expect(summary.missingCount).toBeGreaterThan(0);
    const manifest = JSON.parse(
      await readFile(join(summary.outputPath, "manifest.json"), "utf8")
    ) as { missing: Array<{ path: string }> };
    expect(manifest.missing.map((entry) => entry.path)).toEqual(
      expect.arrayContaining([
        "runtime/status.json",
        "runtime/issues.json",
        "runtime/orchestrator.log.tail",
        "runs",
      ])
    );
  });

  it("records malformed optional JSON artifacts as missing", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-bundle-bad-json-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    await mkdir(join(configDir, "projects", "tenant-a"), { recursive: true });
    await writeFile(join(configDir, "config.json"), "{ bad json", "utf8");
    await writeFile(
      join(configDir, "projects", "tenant-a", "project.json"),
      "{ also bad json",
      "utf8"
    );
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const outputPath = join(repoDir, "bundle-bad-json");
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--bundle", outputPath],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: createProjectConfig(workspaceDir),
            }),
            getProjectDetail: (async () =>
              createProjectDetail() as never) as never,
            execFileSync: (() => "git version 2.43.0") as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const summary = JSON.parse(stdout.output()) as { missingCount: number };
    expect(summary.missingCount).toBeGreaterThanOrEqual(2);
    const manifest = JSON.parse(
      await readFile(join(outputPath, "manifest.json"), "utf8")
    ) as { missing: Array<{ path: string; reason: string }> };
    expect(manifest.missing).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "config/config.json" }),
        expect.objectContaining({ path: "config/project.json" }),
      ])
    );
  });

  it("honors explicit project selection for support bundles", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-bundle-project-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    await prepareBundleRuntimeFixture({
      configDir,
      workspaceDir,
      projectId: "project-b",
    });
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const outputPath = join(repoDir, "bundle-project-b");
    const requestedProjectIds: Array<string | undefined> = [];
    const stdout = captureWrites(process.stdout);

    try {
      await withCwd(repoDir, () =>
        runDoctorCommand(
          ["--bundle", outputPath, "--project-id", "project-b"],
          { ...baseOptions(configDir), json: true },
          {
            ...authDependencies(),
            inspectManagedProjectSelection: async (input) => {
              requestedProjectIds.push(input.requestedProjectId);
              return {
                kind: "resolved",
                projectId: input.requestedProjectId ?? "tenant-a",
                projectConfig: createProjectConfig(workspaceDir),
              };
            },
            getProjectDetail: (async () =>
              createProjectDetail() as never) as never,
            execFileSync: (() => "git version 2.43.0") as never,
            pathEnv,
          }
        )
      );
    } finally {
      stdout.restore();
    }

    const summary = JSON.parse(stdout.output()) as { projectId: string };
    expect(summary.projectId).toBe("project-b");
    expect(requestedProjectIds).toContain("project-b");
    const manifest = JSON.parse(
      await readFile(join(outputPath, "manifest.json"), "utf8")
    ) as { projectId: string };
    expect(manifest.projectId).toBe("project-b");
  });

  it("rejects --fix with support bundle export", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-bundle-fix-"));
    const stderr = captureWrites(process.stderr);

    try {
      await doctorCommand(["--bundle", "--fix"], baseOptions(configDir));
    } finally {
      stderr.restore();
    }

    expect(process.exitCode).toBe(2);
    expect(stderr.output()).toContain(
      "Option '--fix' cannot be used with '--bundle'"
    );
  });

  it("reports no managed project for smoke checks", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "no_projects",
          message:
            "No repository runtime config is configured. Run 'gh-symphony repo init' first.",
        }),
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("managed project selection failed"),
      details: { blockedBy: "managed_project" },
    });
  });

  it("fails smoke checks when no representative live issue is active", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
            {
              owner: "acme",
              name: "widgets",
              url: "https://github.com/acme/widgets",
              cloneUrl: "https://github.com/acme/widgets.git",
            },
          ]),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        fetchProjectIssues: (async () => [
          createTrackedIssue({ state: "Done" }),
        ]) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("No active live issue was found"),
      remediation: expect.stringContaining("--issue owner/repo#number"),
    });
  });

  it("scopes smoke issue lookup to the configured repository", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const fetchProjectIssues = vi.fn(async () => [
      createTrackedIssue({ state: "In progress" }),
    ]);
    const projectConfig = createProjectConfig(workspaceDir, "PVT_test", {
      owner: "acme",
      name: "widgets",
      url: "https://github.com/acme/widgets",
      cloneUrl: "https://github.com/acme/widgets.git",
    });

    projectConfig.tracker.settings = {
      repository: "acme/widgets",
    };

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig,
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        fetchProjectIssues: fetchProjectIssues as never,
        pathEnv,
      })
    );

    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({ status: "pass" });
    expect(fetchProjectIssues).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryFilter: { owner: "acme", name: "widgets" },
      })
    );
  });

  it("reports tracker fetch failures as smoke diagnostics", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
            {
              owner: "acme",
              name: "widgets",
              url: "https://github.com/acme/widgets",
              cloneUrl: "https://github.com/acme/widgets.git",
            },
          ]),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        fetchProjectIssues: (async () => {
          throw new Error("GitHub Project query failed");
        }) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("could not read live issues"),
      remediation: expect.stringContaining("token scopes"),
      details: expect.objectContaining({
        error: "GitHub Project query failed",
      }),
    });
  });

  it("rejects --issue outside smoke mode", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));

    await expect(
      runDoctorDiagnostics(baseOptions(configDir), [
        "--issue",
        "acme/widgets#1",
      ])
    ).rejects.toThrow("Option '--issue' requires '--smoke'");
  });

  it("reports malformed explicit smoke issues as diagnostics", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(configDir),
        ["--smoke", "--issue", "garbage"],
        {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
              {
                owner: "acme",
                name: "widgets",
                url: "https://github.com/acme/widgets",
                cloneUrl: "https://github.com/acme/widgets.git",
              },
            ]),
          }),
          getProjectDetail: (async () =>
            createProjectDetail() as never) as never,
          pathEnv,
        }
      )
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("issue reference is invalid"),
      remediation: expect.stringContaining("owner/repo#number"),
      details: expect.objectContaining({
        issue: "garbage",
        expectedFormat: "owner/repo#number",
      }),
    });
  });

  it("reports prompt render failures in smoke checks", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\n---\nPrompt {{ issue.not_a_real_field }}\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), ["--smoke"], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
            {
              owner: "acme",
              name: "widgets",
              url: "https://github.com/acme/widgets",
              cloneUrl: "https://github.com/acme/widgets.git",
            },
          ]),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        fetchProjectIssues: (async () => [
          createTrackedIssue({ state: "In progress" }),
        ]) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "workflow_prompt_render")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("failed to render"),
      remediation: expect.stringContaining("workflow preview"),
    });
  });

  it("passes smoke checks for an explicit readable project issue", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await mkdir(join(repoDir, "hooks"), { recursive: true });
    await writeFile(
      join(repoDir, "hooks", "after_create.sh"),
      "#!/bin/sh\n",
      "utf8"
    );
    await chmod(join(repoDir, "hooks", "after_create.sh"), 0o755);
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\nhooks:\n  after_create: hooks/after_create.sh\n---\nPrompt {{ issue.identifier }}\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(configDir),
        ["--smoke", "--issue", "acme/widgets#1"],
        {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
              {
                owner: "acme",
                name: "widgets",
                url: "https://github.com/acme/widgets",
                cloneUrl: "https://github.com/acme/widgets.git",
              },
            ]),
          }),
          getProjectDetail: (async () =>
            createProjectDetail() as never) as never,
          fetchProjectIssue: (async () => createTrackedIssue()) as never,
          pathEnv,
        }
      )
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.find((check) => check.id === "smoke_issue")
    ).toMatchObject({
      status: "pass",
      details: expect.objectContaining({ source: "explicit" }),
    });
    expect(
      report.checks.find((check) => check.id === "workflow_prompt_render")
    ).toMatchObject({ status: "pass" });
    expect(
      report.checks.find((check) => check.id === "workflow_hooks")
    ).toMatchObject({ status: "pass" });
  });

  it("fails the default checks for an absent workflow hook path", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\nhooks:\n  after_create: hooks/missing.sh\n  before_run: hooks/before_run.sh\n---\nPrompt {{ issue.identifier }}\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
            {
              owner: "acme",
              name: "widgets",
              url: "https://github.com/acme/widgets",
              cloneUrl: "https://github.com/acme/widgets.git",
            },
          ]),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        fetchProjectIssue: (async () => createTrackedIssue()) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "workflow_hooks")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining(
        "Deferred 1 repository-relative workflow hook"
      ),
      details: expect.objectContaining({
        pathsChecked: 0,
        deferred: 1,
        unresolved: [
          expect.objectContaining({
            hook: "after_create",
            command: "hooks/missing.sh",
            path: expect.stringMatching(/\/hooks\/missing\.sh$/),
            reason: "missing",
          }),
        ],
      }),
    });
    expect(
      report.checks.find((check) => check.id === "workflow_hooks")?.details
    ).toEqual(expect.objectContaining({ deferred: 1 }));
  });

  it("fails the default checks for a non-executable workflow hook path", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await mkdir(join(repoDir, "hooks"), { recursive: true });
    await writeFile(join(repoDir, "hooks", "after_create.sh"), "#!/bin/sh\n", {
      mode: 0o644,
    });
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\ncodex:\n  command: fake-agent\nhooks:\n  after_create: hooks/after_create.sh\n---\nPrompt {{ issue.identifier }}\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir, "PVT_test", [
            {
              owner: "acme",
              name: "widgets",
              url: "https://github.com/acme/widgets",
              cloneUrl: "https://github.com/acme/widgets.git",
            },
          ]),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(false);
    expect(
      report.checks.find((check) => check.id === "workflow_hooks")
    ).toMatchObject({
      status: "fail",
      summary: expect.stringContaining(
        `${join(repoDir, "hooks", "after_create.sh")} (not executable)`
      ),
      details: expect.objectContaining({
        unresolved: [expect.objectContaining({ reason: "not_executable" })],
      }),
    });
  });

  it("warns for legacy-only priority_field without failing doctor", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\n  provider:\n    priority_field: Priority\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.find(
        (check) =>
          check.id === "priority_mapping" &&
          check.title === "Legacy priority mapping"
      )
    ).toMatchObject({
      status: "warn",
      summary: expect.stringContaining("deprecated"),
    });
  });

  it("warns that explicit priority wins over legacy priority_field", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\n  provider:\n    priority_field: Priority\n    priority:\n      source: disabled\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.find(
        (check) =>
          check.id === "priority_mapping" &&
          check.title === "Priority mapping precedence"
      )
    ).toMatchObject({
      status: "warn",
      summary: expect.stringContaining("explicit tracker.priority wins"),
    });
  });

  it.each([
    ["doctor", true],
    ["doctor", false],
    ["validate", true],
    ["validate", false],
  ] as const)(
    "%s warns about ignored runtime entries without failing (json=%s)",
    async (command, json) => {
      const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
      const workspaceDir = join(configDir, "workspaces");
      await prepareDoctorPaths(configDir, workspaceDir);
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const file = join(repoDir, "WORKFLOW.md");
      await writeFile(
        file,
        `---
tracker:
  kind: github-project
  active_states: [Ready]
runtime:
  kind: custom
  command: ${join(pathEnv, "fake-agent")}
runtimes:
  plan:
    kind: custom
    command: ${join(pathEnv, "fake-agent")}
agent:
  runtime_by_state:
    Done: plan
    Ready: plan
    " ready ": default
  max_concurrent_agents_by_runtime:
    missing: 1
    plan: 0
---
Prompt body
`
      );
      const options = { ...baseOptions(configDir), json };
      const stdout = captureWrites(process.stdout);
      try {
        if (command === "doctor") {
          await withCwd(repoDir, () =>
            runDoctorCommand([], options, {
              ...authDependencies(),
              inspectManagedProjectSelection: async () => ({
                kind: "resolved",
                projectId: "tenant-a",
                projectConfig: createProjectConfig(workspaceDir),
              }),
              getProjectDetail: (async () =>
                createProjectDetail() as never) as never,
              pathEnv,
            })
          );
        } else {
          await workflowCommand(["validate", "--file", file], options);
        }
      } finally {
        stdout.restore();
      }
      expect(process.exitCode ?? 0).toBe(0);
      const output = stdout.output();
      const report = json ? JSON.parse(output) : undefined;
      if (json) expect(report.ok).toBe(true);
      for (const [code, path] of [
        ["state_runtime_entry_ignored", "agent.runtime_by_state.Done"],
        ["state_runtime_entry_ignored", "agent.runtime_by_state.Ready"],
        [
          "runtime_concurrency_entry_ignored",
          "agent.max_concurrent_agents_by_runtime.missing",
        ],
        [
          "runtime_concurrency_entry_ignored",
          "agent.max_concurrent_agents_by_runtime.plan",
        ],
      ]) {
        if (json) {
          expect(
            command === "doctor" ? report.checks : report.warnings
          ).toContainEqual(
            expect.objectContaining({
              ...(command === "doctor" ? { status: "warn" } : {}),
              details: expect.objectContaining({ code, path }),
              summary: expect.stringContaining(path),
            })
          );
        } else {
          expect(
            output
              .split("\n")
              .some((line) => line.includes(code) && line.includes(path))
          ).toBe(true);
        }
      }
    }
  );

  it.each([
    ["doctor", true],
    ["doctor", false],
    ["validate", true],
    ["validate", false],
  ] as const)(
    "%s checks unused runtime profiles with a healthy default (json=%s)",
    async (command, json) => {
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const file = join(repoDir, "WORKFLOW.md");
      const options = { ...baseOptions(join(repoDir, "missing")), json };
      await writeFile(
        file,
        `---
tracker:
  kind: github-project
runtime:
  kind: custom
  command: ${join(pathEnv, "fake-agent")}
runtimes:
  missing-bin:
    kind: custom
    command: ${join(pathEnv, "absent")}
  review:
    kind: claude-print
    command: ${join(pathEnv, "fake-agent")}
    isolation:
      bare: true
  ship:
    kind: custom
    command: ${join(pathEnv, "fake-agent")}
    auth:
      env: SHIP_TOKEN
---
Prompt
`
      );
      vi.stubEnv("SHIP_TOKEN", undefined);
      const stdout = captureWrites(process.stdout);
      try {
        if (command === "doctor") {
          await withCwd(repoDir, () =>
            runDoctorCommand([], options, authDependencies({ pathEnv }))
          );
        } else {
          await workflowCommand(["validate", "--file", file], options);
        }
      } finally {
        stdout.restore();
        vi.unstubAllEnvs();
      }
      const missing = command === "doctor" ? "fail" : "warn";
      expect(process.exitCode ?? 0).toBe(command === "doctor" ? 1 : 0);
      const output = stdout.output();
      if (json) {
        const report = JSON.parse(output);
        expect(report.ok).toBe(command === "validate");
        expect(report.nextStep).toBeUndefined();
        const checks =
          command === "doctor" ? report.checks : report.checks.runtimes;
        for (const [profile, id, status] of [
          ["default", "runtime_command", "pass"],
          ["missing-bin", "runtime_command", missing],
          ["review", "runtime_command", "pass"],
          ["review", "runtime_auth", missing],
          ["ship", "runtime_auth", missing],
        ]) {
          expect(checks).toContainEqual(
            expect.objectContaining({
              id,
              status,
              details: expect.objectContaining({ profile }),
            })
          );
        }
      } else {
        expect(output).toContain(
          "[default] Configured runtime command is available"
        );
        expect(output).toContain(
          "[missing-bin] Configured runtime command could not be found"
        );
        if (command === "validate") expect(output).toContain("WARN [review]");
        expect(output).toContain("[review] Runtime credentials are missing");
        expect(output).toContain("Set ANTHROPIC_API_KEY");
        expect(output).toContain("[ship] Runtime credentials are missing");
        expect(output).toContain("Set SHIP_TOKEN");
      }
    }
  );

  it("keeps missing single-runtime prerequisites advisory", async () => {
    const { repoDir } = await createWorkflowFixture("missing-codex-1108");
    vi.stubEnv("OPENAI_API_KEY", undefined);
    vi.stubEnv("CODEX_HOME", repoDir);
    const stdout = captureWrites(process.stdout);
    try {
      await workflowCommand(
        ["validate", "--file", join(repoDir, "WORKFLOW.md")],
        { ...baseOptions(repoDir), json: true }
      );
      const report = JSON.parse(stdout.output());
      expect(
        report.checks.runtimes.map((check: DoctorCheckResult) => check.status)
      ).toEqual(["warn", "warn"]);
      expect(report.ok).toBe(true);
      expect(process.exitCode ?? 0).toBe(0);
    } finally {
      stdout.restore();
      vi.unstubAllEnvs();
    }
  });

  it("runs bounded version probes for Claude profiles and reports malformed MCP once", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const agent = join(pathEnv, "agent with spaces");
    await writeFile(agent, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    await writeFile(join(repoDir, ".mcp.json"), "{");
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      `---
tracker:
  kind: github-project
runtime:
  kind: claude-print
  command: ${agent}
runtimes:
  review:
    kind: claude-print
    command: ${agent}
---
Prompt
`
    );
    const exec = vi.fn((command: string) => {
      if (command === agent)
        throw Object.assign(new Error("slow"), { code: "ETIMEDOUT" });
      return "1.0";
    });
    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(join(repoDir, "missing")),
        [],
        authDependencies({ pathEnv, execFileSync: exec as never })
      )
    );
    expect(
      report.checks
        .filter((c) => c.id === "claude_mcp_config")
        .map((c) => c.status)
    ).toEqual(["fail"]);
    expect(
      report.checks
        .filter((c) => c.id === "claude_binary")
        .map((c) => c.details?.profile)
    ).toEqual(["default", "review"]);
    expect(report.checks.find((c) => c.id === "claude_binary")).toMatchObject({
      status: "fail",
      summary: expect.stringContaining("timed out"),
    });
    expect(exec).toHaveBeenCalledWith(
      agent,
      ["--version"],
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it("uses managed credentials and literal executable paths for both reports", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(join(pathEnv, "agent tools"), "", { mode: 0o755 });
    const file = join(repoDir, "WORKFLOW.md");
    await writeFile(
      file,
      `---
tracker:
  kind: github-project
runtime:
  kind: custom
  command: ./bin/agent tools
  auth:
    env: SHIP_TOKEN
runtimes:
  ship:
    kind: codex-app-server
    command: ${join(pathEnv, "fake-agent")} app-server
---
Prompt
`
    );
    await writeFile(
      join(repoDir, ".env"),
      "SHIP_TOKEN=dummy-managed\nOPENAI_API_KEY=dummy-managed\n"
    );
    vi.stubEnv("SHIP_TOKEN", undefined);
    vi.stubEnv("OPENAI_API_KEY", undefined);
    vi.stubEnv("CODEX_HOME", repoDir);
    const stdout = captureWrites(process.stdout);
    try {
      await workflowCommand(["validate", "--file", file], {
        ...baseOptions(repoDir),
        json: true,
      });
      const doctor = await withCwd(repoDir, () =>
        runDoctorDiagnostics(
          baseOptions(join(repoDir, "missing")),
          [],
          authDependencies({
            pathEnv,
            inspectManagedProjectSelection: async () => ({
              kind: "resolved",
              projectId: "tenant-a",
              projectConfig: {
                ...createProjectConfig(repoDir),
                projectDir: repoDir,
              },
            }),
            getProjectDetail: (async () => createProjectDetail()) as never,
          })
        )
      );
      for (const checks of [
        JSON.parse(stdout.output()).checks.runtimes,
        doctor.checks,
      ]) {
        expect(
          checks
            .filter((c: DoctorCheckResult) => c.details?.profile)
            .map((c: DoctorCheckResult) => c.status)
        ).toEqual(Array(checks === doctor.checks ? 6 : 4).fill("pass"));
        expect(JSON.stringify(checks)).not.toContain("dummy-managed");
      }
    } finally {
      stdout.restore();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_AUTH_TOKEN",
    "AWS_BEARER_TOKEN_BEDROCK",
  ])(
    "accepts alternative Claude sign-in %s only outside bare mode",
    async (name) => {
      const { repoDir, pathEnv } = await createWorkflowFixture();
      const file = join(repoDir, "WORKFLOW.md");
      await writeFile(
        file,
        `---
tracker:
  kind: github-project
runtime:
  kind: claude-print
  command: ${join(pathEnv, "fake-agent")}
runtimes:
  strict:
    kind: claude-print
    command: ${join(pathEnv, "fake-agent")}
    isolation:
      bare: true
  strict-args:
    kind: claude-print
    command: ${join(pathEnv, "fake-agent")}
    args: [--bare]
---
Prompt
`
      );
      vi.stubEnv("HOME", repoDir);
      vi.stubEnv(name, "dummy-token");
      try {
        const doctor = await withCwd(repoDir, () =>
          runDoctorDiagnostics(
            baseOptions(join(repoDir, "missing")),
            [],
            authDependencies({ pathEnv })
          )
        );
        expect(
          doctor.checks
            .filter((c) => c.id === "runtime_auth")
            .map((c) => c.status)
        ).toEqual(["pass", "fail", "fail"]);
        expect(JSON.stringify(doctor)).not.toContain("dummy-token");
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );

  it("checks default and named local logins without exposing credentials", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      `---
tracker:
  kind: github-project
runtime:
  kind: codex-app-server
  command: fake-agent
runtimes:
  review:
    kind: claude-print
    command: fake-agent
---
Prompt
`
    );
    const diagnose = (platform: NodeJS.Platform = "linux") =>
      withCwd(repoDir, () =>
        runDoctorDiagnostics(baseOptions(configDir), [], {
          ...authDependencies(),
          inspectManagedProjectSelection: async () => ({
            kind: "resolved",
            projectId: "tenant-a",
            projectConfig: {
              ...createProjectConfig(workspaceDir),
              projectDir: repoDir,
            },
          }),
          getProjectDetail: (async () =>
            createProjectDetail() as never) as never,
          platform,
          execFileSync: (() => "1.0") as never,
          pathEnv,
        })
      );
    await writeFile(
      join(repoDir, ".env"),
      `HOME=${repoDir}\nCODEX_HOME=${configDir}\n`
    );
    vi.stubEnv("HOME", undefined);
    vi.stubEnv("CODEX_HOME", repoDir);
    for (const key of [
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_AUTH_TOKEN",
      "AWS_BEARER_TOKEN_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY",
      "CLAUDE_CODE_USE_BEDROCK",
    ])
      vi.stubEnv(key, undefined);
    vi.stubEnv("AWS_PROFILE", "profile-only");
    vi.stubEnv("OPENAI_API_KEY", undefined);
    try {
      const claudeStatus = async (platform: NodeJS.Platform) =>
        (await diagnose(platform)).checks.find(
          (check) =>
            check.id === "runtime_auth" && check.details?.profile === "review"
        )?.status;
      expect(await claudeStatus("darwin")).toBe("warn");
      for (const flag of [
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
      ]) {
        vi.stubEnv(flag, "1");
        expect(await claudeStatus("linux")).toBe("warn");
        vi.stubEnv(flag, undefined);
      }
      const missing = await diagnose();
      expect(
        missing.checks
          .filter((check) => check.status === "fail")
          .map((check) => check.details?.profile)
      ).toEqual(["default", "review"]);
      await writeFile(
        join(repoDir, "private.json"),
        JSON.stringify({ tokens: { access_token: "private-link" } })
      );
      await symlink(
        join(repoDir, "private.json"),
        join(configDir, "auth.json")
      );
      expect(
        (await diagnose()).checks.find((c) => c.id === "runtime_auth")?.status
      ).toBe("fail");
      await unlink(join(configDir, "auth.json"));
      await writeFile(
        join(configDir, "auth.json"),
        JSON.stringify({ tokens: { access_token: "private-codex" } })
      );
      await mkdir(join(repoDir, ".claude"));
      await writeFile(
        join(repoDir, ".claude", ".credentials.json"),
        JSON.stringify({ claudeAiOauth: { accessToken: "private-claude" } })
      );
      vi.stubEnv("CODEX_HOME", " ");
      expect((await diagnose()).ok).toBe(true);
      vi.stubEnv("CODEX_HOME", repoDir);
      const ready = await diagnose();
      expect(
        ready.checks.filter((c) => c.id === "runtime_auth").map((c) => c.status)
      ).toEqual(["pass", "pass"]);
      expect(ready.ok).toBe(true);
      expect(JSON.stringify(ready)).not.toContain("private-");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([true, false])(
    "reports withheld names without values and requires both custom keys (json=%s)",
    async (json) => {
      const { repoDir, pathEnv } = await createWorkflowFixture();
      await writeFile(
        join(repoDir, "WORKFLOW.md"),
        `---
tracker:
  kind: github-project
runtime:
  kind: custom
  command: ${join(pathEnv, "fake-agent")}
  auth:
    env: DEFAULT_TOKEN
runtimes:
  ship:
    kind: custom
    command: ${join(pathEnv, "fake-agent")}
    auth:
      env: [SHIP_ID, SHIP_TOKEN]
---
Prompt`
      );
      vi.stubEnv("DEFAULT_TOKEN", "sentinel-default");
      vi.stubEnv("SHIP_ID", "sentinel-id");
      vi.stubEnv("SHIP_TOKEN", undefined);
      const options = { ...baseOptions(join(repoDir, "missing")), json };
      const stdout = captureWrites(process.stdout);
      try {
        await withCwd(repoDir, () =>
          runDoctorCommand([], options, authDependencies({ pathEnv }))
        );
        const output = stdout.output();
        expect(output).not.toContain("sentinel-");
        expect(output).toMatch(
          /\[default\] Withheld environment variables: [^.]*SHIP_ID/
        );
        expect(output).toMatch(
          /\[ship\] Withheld environment variables: [^.]*DEFAULT_TOKEN/
        );
        expect(output).toContain("Set SHIP_TOKEN.");
        vi.stubEnv("SHIP_TOKEN", "sentinel-token");
        const ready = await withCwd(repoDir, () =>
          runDoctorDiagnostics(options, [], authDependencies({ pathEnv }))
        );
        expect(ready.ok).toBe(true);
        expect(JSON.stringify(ready)).not.toContain("sentinel-");
        expect(
          ready.checks.find(
            (check) =>
              check.details?.profile === "ship" && check.details.withheld
          )?.details?.withheld
        ).not.toContain("SHIP_ID");
      } finally {
        stdout.restore();
        vi.unstubAllEnvs();
      }
    }
  );

  it("keeps the single runtime doctor check unchanged", async () => {
    const { repoDir, pathEnv } = await createWorkflowFixture();
    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(
        baseOptions(join(repoDir, "missing")),
        [],
        authDependencies({ pathEnv })
      )
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.filter(
        (check) => check.id === "runtime_command" || check.id === "runtime_auth"
      )
    ).toEqual([]);
  });

  it("warns about ignored per-state concurrency entries", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\nagent:\n  max_concurrent_agents_by_state:\n    Ready: 0\n    Review: '2'\n    In-progress: 2\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        pathEnv,
      })
    );

    expect(report.ok).toBe(true);
    expect(
      report.checks.filter((check) => check.id === "state_concurrency")
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "warn",
          title: "Ignored per-state concurrency entry",
          summary: expect.stringContaining(
            "agent.max_concurrent_agents_by_state.Ready"
          ),
          details: expect.objectContaining({
            path: "agent.max_concurrent_agents_by_state.Ready",
            reason: "must be greater than zero",
          }),
        }),
      ])
    );
  });

  it("warns for project-field priority drift without failing doctor", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\n  provider:\n    priority:\n      source: project-field\n      field: Priority\n      values:\n        High: 1\n        Missing: 2\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            ...createProjectDetail(),
            statusFields: [
              {
                id: "priority",
                name: "Priority",
                options: [
                  { id: "p0", name: "High", description: null, color: null },
                  { id: "p1", name: "Low", description: null, color: null },
                ],
              },
            ],
          }) as never) as never,
        fetchProjectIssues: (async () => [
          createTrackedIssue({
            state: "In progress",
            priority: null,
            metadata: { Priority: "Low" },
          }),
        ]) as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.filter((check) => check.id === "priority_mapping")
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "warn",
          title: "Unmapped priority Project options",
        }),
        expect.objectContaining({
          status: "warn",
          title: "Missing priority Project options",
        }),
        expect.objectContaining({
          status: "warn",
          title: "Active issues with unmapped priority values",
        }),
      ])
    );
  });

  it("warns when the configured priority Project field is missing", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\n  provider:\n    priority:\n      source: project-field\n      field: Priority\n      values:\n        High: 1\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () =>
          ({
            ...createProjectDetail(),
            statusFields: [
              {
                id: "severity",
                name: "Severity",
                options: [],
              },
            ],
          }) as never) as never,
        fetchProjectIssues: (async () => []) as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.find(
        (check) =>
          check.id === "priority_mapping" &&
          check.title === "Priority Project field drift"
      )
    ).toMatchObject({
      status: "warn",
      summary: expect.stringContaining("was not found"),
    });
  });

  it("warns for label priority drift and active label conflicts", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\n  provider:\n    priority:\n      source: labels\n      labels:\n        P0: 0\n        P1: 1\n        P9: 9\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        listRepositoryLabels: (async () => [
          { name: "P0" },
          { name: "P1" },
        ]) as never,
        fetchProjectIssues: (async () => [
          createTrackedIssue({
            state: "In progress",
            labels: ["p0", "p1", "p2"],
          }),
        ]) as never,
        pathEnv,
      })
    );
    expect(report.ok).toBe(true);
    expect(
      report.checks.filter((check) => check.id === "priority_mapping")
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "warn",
          title: "Missing configured priority labels",
        }),
        expect.objectContaining({
          status: "warn",
          title: "Stale priority label mappings",
        }),
        expect.objectContaining({
          status: "warn",
          title: "Active issues with multiple priority labels",
        }),
        expect.objectContaining({
          status: "warn",
          title: "Active issues with unmapped priority labels",
          details: {
            activeUnmapped: [{ issue: "acme/widgets#1", labels: ["p2"] }],
          },
        }),
      ])
    );
  });

  it("does not report stale label drift when repository labels cannot be read", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\n  provider:\n    priority:\n      source: labels\n      labels:\n        P0: 0\n        P1: 1\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        listRepositoryLabels: (async () => {
          throw new Error("labels unavailable");
        }) as never,
        fetchProjectIssues: (async () => [
          createTrackedIssue({
            state: "In progress",
            labels: ["p0", "p1", "p2"],
          }),
        ]) as never,
        pathEnv,
      })
    );

    const priorityChecks = report.checks.filter(
      (check) => check.id === "priority_mapping"
    );
    expect(report.ok).toBe(true);
    expect(priorityChecks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "warn",
          title: "Priority label drift",
        }),
        expect.objectContaining({
          status: "warn",
          title: "Active issues with multiple priority labels",
        }),
        expect.objectContaining({
          status: "warn",
          title: "Active issues with unmapped priority labels",
          details: {
            activeUnmapped: [{ issue: "acme/widgets#1", labels: ["p2"] }],
          },
        }),
      ])
    );
    expect(priorityChecks).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Missing configured priority labels",
        }),
        expect.objectContaining({ title: "Stale priority label mappings" }),
      ])
    );
  });

  it("does not report mapped priority labels as unmapped when active issue labels are normalized", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "doctor-config-"));
    const workspaceDir = join(configDir, "workspaces");
    await prepareDoctorPaths(configDir, workspaceDir);
    const { repoDir, pathEnv } = await createWorkflowFixture();
    await writeFile(
      join(repoDir, "WORKFLOW.md"),
      "---\ntracker:\n  kind: github-project\n  provider:\n    priority:\n      source: labels\n      labels:\n        P0: 0\n        P1: 1\ncodex:\n  command: fake-agent\n---\nPrompt body\n",
      "utf8"
    );

    const report = await withCwd(repoDir, () =>
      runDoctorDiagnostics(baseOptions(configDir), [], {
        ...authDependencies(),
        inspectManagedProjectSelection: async () => ({
          kind: "resolved",
          projectId: "tenant-a",
          projectConfig: createProjectConfig(workspaceDir),
        }),
        getProjectDetail: (async () => createProjectDetail() as never) as never,
        listRepositoryLabels: (async () => [
          { name: "P0" },
          { name: "P1" },
        ]) as never,
        fetchProjectIssues: (async () => [
          createTrackedIssue({
            state: "In progress",
            labels: ["p0"],
          }),
        ]) as never,
        pathEnv,
      })
    );

    const priorityChecks = report.checks.filter(
      (check) => check.id === "priority_mapping"
    );
    expect(report.ok).toBe(true);
    expect(priorityChecks).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Active issues with unmapped priority labels",
        }),
      ])
    );
    expect(priorityChecks).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Active issues with multiple priority labels",
        }),
      ])
    );
  });
});
