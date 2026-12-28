import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import workflowCommand, {
  resetWorkflowCommandDependenciesForTest,
  setWorkflowCommandDependenciesForTest,
} from "./workflow.js";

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

const SAMPLE_WORKFLOW = `---
continuation_guidance: Continue after {{ cumulativeTurnCount }} turns. Summary: {{ lastTurnSummary }}
tracker:
  kind: github-project
  provider:
    project_id: project-123
    state_field: Status
  active_states:
    - Ready
    - In progress
  terminal_states:
    - Done
codex:
  command: codex app-server
---
# Issue
{{ issue.identifier }}: {{ issue.title }}

Attempt={{ attempt }}
Labels={% for label in issue.labels %}{{ label }} {% endfor %}
`;

const LINEAR_WORKFLOW = `---
tracker:
  kind: linear
  provider:
    api_key: $LINEAR_API_KEY
    project_slug: symphony-0c79b11b75ea
  active_states:
    - Todo
  terminal_states:
    - Done
runtime:
  kind: codex-app-server
  command: codex
  args:
    - app-server
---
# Issue
{{ issue.identifier }}: {{ issue.title }}
`;

// Validation checks host readiness. Keep the existing validation fixtures
// independent of the developer's Codex installation and login.
beforeEach(async () => {
  const bin = await mkdtemp(join(tmpdir(), "workflow-bin-"));
  await writeFile(join(bin, "codex"), "", { mode: 0o755 });
  vi.stubEnv("PATH", bin);
  vi.stubEnv("OPENAI_API_KEY", "fixture");
  return () => rm(bin, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetWorkflowCommandDependenciesForTest();
  process.exitCode = undefined;
});

describe("workflow command handler", () => {
  it("reports retired instructions in the selected workflow and adjacent land skill", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-retired-"));
    const path = join(root, "WORKFLOW.md");
    await writeFile(
      path,
      SAMPLE_WORKFLOW +
        "Include it as `comment_body` in the transition request."
    );
    const dir = join(root, ".codex", "skills", "land");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), '{"comment_body": "status"}');
    const stdout = captureWrites(process.stdout);
    try {
      await workflowCommand(["validate", "--file", path], {
        configDir: root,
        verbose: false,
        json: true,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }
    expect(JSON.parse(stdout.output()).warnings).toEqual(
      expect.arrayContaining(
        [path, join(dir, "SKILL.md")].map((file) =>
          expect.objectContaining({
            summary: expect.stringContaining(file),
            remediation: expect.stringContaining("remove comment_body"),
          })
        )
      )
    );
  });

  it("prints typed front-matter errors from workflow validate", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-error-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);

    await writeFile(workflowPath, "---\n- tracker\n---\nPrompt", "utf8");

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: true,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    expect(JSON.parse(stdout.output())).toMatchObject({
      error: { code: "workflow_front_matter_not_a_map" },
    });
  });

  it("validates a workflow file with strict prompt and continuation rendering", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("WORKFLOW.md validation passed");
    expect(stdout.output()).toContain(`Path: ${workflowPath}`);
    expect(stdout.output()).toContain("continuation_guidance=pass");
    expect(stdout.output()).toContain("active_states=Ready, In progress");
    expect(stdout.output()).not.toContain("path_checks=");
  });

  it.each([
    {
      name: "invalid path syntax",
      hook: "bash ./scripts/setup.sh",
      expected: 'after_create="bash ./scripts/setup.sh" (not a path)',
    },
    {
      name: "missing script",
      hook: "./scripts/missing.sh",
      expected: "(missing)",
    },
  ])("rejects $name in workflow hooks", async ({ hook, expected }) => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-hook-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);
    await writeFile(
      workflowPath,
      SAMPLE_WORKFLOW.replace(
        "codex:\n",
        `hooks:\n  after_create: ${hook}\ncodex:\n`
      ),
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stderr.restore();
    }

    expect(process.exitCode).toBe(1);
    expect(stderr.output()).toContain("Invalid WORKFLOW.md hook path");
    expect(stderr.output()).toContain(expected);
    expect(stderr.output()).toContain(
      "Create the referenced hook script(s), make them executable, or fix the hook path(s)."
    );
  });

  it("prints typed hook path errors from workflow validate", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-hook-json-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);
    await writeFile(
      workflowPath,
      SAMPLE_WORKFLOW.replace(
        "codex:\n",
        "hooks:\n  after_create: ./scripts/missing.sh\ncodex:\n"
      ),
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: true,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    expect(process.exitCode).toBe(1);
    expect(JSON.parse(stdout.output())).toMatchObject({
      error: {
        code: "workflow_validation_error",
        path: "hooks.after_create",
        message: expect.stringContaining("(missing)"),
      },
    });
  });

  it("uses the parent hooks path when multiple hook paths fail", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-hooks-json-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);
    await writeFile(
      workflowPath,
      SAMPLE_WORKFLOW.replace(
        "codex:\n",
        "hooks:\n  after_create: ./scripts/missing.sh\n  before_run: /missing/before-run.sh\ncodex:\n"
      ),
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: true,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    expect(process.exitCode).toBe(1);
    expect(JSON.parse(stdout.output())).toMatchObject({
      error: {
        code: "workflow_validation_error",
        path: "hooks",
        message: expect.stringContaining("after_create="),
      },
    });
    expect(stdout.output()).toContain("before_run=");
  });

  it("rejects a workflow hook path that is not a file", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-hook-dir-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const hookDirectory = join(root, "hook-directory");
    const stderr = captureWrites(process.stderr);
    await mkdir(hookDirectory);
    await writeFile(
      workflowPath,
      SAMPLE_WORKFLOW.replace(
        "codex:\n",
        "hooks:\n  after_create: ./hook-directory\ncodex:\n"
      ),
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stderr.restore();
    }

    expect(process.exitCode).toBe(1);
    expect(stderr.output()).toContain("after_create=");
    expect(stderr.output()).toContain("hook-directory (not file)");
  });

  it("reports checked and deferred workflow hook paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-hooks-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const hookPath = join(root, "after-create.sh");
    const stdout = captureWrites(process.stdout);
    await writeFile(hookPath, "#!/bin/sh\n", "utf8");
    await chmod(hookPath, 0o755);
    await writeFile(
      workflowPath,
      SAMPLE_WORKFLOW.replace(
        "codex:\n",
        "hooks:\n  after_create: ./after-create.sh\n  before_run: ./scripts/before-run.sh\ncodex:\n"
      ),
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("path_checks=1 checked, 1 deferred");
    expect(stdout.output()).toContain(
      "Deferred 1 repository-relative workflow hook"
    );
  });

  it("rejects a non-executable workflow hook script", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-hook-mode-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const hookPath = join(root, "after-create.sh");
    const stderr = captureWrites(process.stderr);
    await writeFile(hookPath, "#!/bin/sh\n", { mode: 0o644 });
    await writeFile(
      workflowPath,
      SAMPLE_WORKFLOW.replace(
        "codex:\n",
        "hooks:\n  after_create: ./after-create.sh\ncodex:\n"
      ),
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stderr.restore();
    }

    expect(process.exitCode).toBe(1);
    expect(stderr.output()).toContain("after_create=");
    expect(stderr.output()).toContain("(not executable)");
  });

  it.each([
    {
      name: "runtime timeout precedence",
      frontMatter: `runtime:
  kind: codex-app-server
  command: codex
  args: [app-server]
  timeouts:
    read_timeout_ms: 30000
    stall_timeout_ms: 900000
    turn_timeout_ms: 1800000
codex:
  read_timeout_ms: 7000
  stall_timeout_ms: 60000
  turn_timeout_ms: 120000`,
      expected: [30000, 900000, 1800000],
      expectedSources: [
        "runtime.timeouts",
        "runtime.timeouts",
        "runtime.timeouts",
      ],
    },
    {
      name: "legacy codex timeout fallback",
      frontMatter: `codex:
  read_timeout_ms: 7000
  stall_timeout_ms: 60000
  turn_timeout_ms: 120000`,
      expected: [7000, 60000, 120000],
      expectedSources: ["codex/defaults", "codex/defaults", "codex/defaults"],
    },
    {
      name: "legacy codex timeout fallback with a runtime block",
      frontMatter: `runtime:
  kind: codex-app-server
  command: codex
  args: [app-server]
codex:
  read_timeout_ms: 7000
  stall_timeout_ms: 60000
  turn_timeout_ms: 120000`,
      expected: [7000, 60000, 120000],
      expectedSources: ["codex/defaults", "codex/defaults", "codex/defaults"],
    },
    {
      name: "documented timeout defaults",
      frontMatter: "codex:\n  command: codex app-server",
      expected: [5000, 300000, 3600000],
      expectedSources: ["codex/defaults", "codex/defaults", "codex/defaults"],
    },
    {
      name: "partial runtime timeout precedence",
      frontMatter: `runtime:
  kind: codex-app-server
  timeouts:
    read_timeout_ms: 30000
codex:
  stall_timeout_ms: 60000
  turn_timeout_ms: 120000`,
      expected: [30000, 60000, 120000],
      expectedSources: ["runtime.timeouts", "codex/defaults", "codex/defaults"],
    },
  ])(
    "reports $name as effective runtime timeouts",
    async ({ frontMatter, expected, expectedSources }) => {
      const root = await mkdtemp(join(tmpdir(), "workflow-validate-timeouts-"));
      const workflowPath = join(root, "WORKFLOW.md");
      const stdout = captureWrites(process.stdout);

      await writeFile(
        workflowPath,
        `---\ntracker:\n  kind: github-project\n${frontMatter}\n---\nPrompt {{ issue.identifier }}\n`,
        "utf8"
      );

      try {
        await workflowCommand(["validate", "--file", workflowPath], {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        });
      } finally {
        stdout.restore();
      }

      expect(stdout.output()).toContain(
        `runtime.timeouts.read_timeout_ms=${expected[0]}`
      );
      expect(stdout.output()).toContain(
        `runtime.timeouts.stall_timeout_ms=${expected[1]}`
      );
      expect(stdout.output()).toContain(
        `runtime.timeouts.turn_timeout_ms=${expected[2]}`
      );
      expect(stdout.output()).not.toContain("codex.read_timeout_ms=");
      expect(stdout.output()).toContain(
        `runtime.timeouts.read_timeout_ms=${expected[0]} (source: ${expectedSources[0]})`
      );
      expect(stdout.output()).toContain(
        `runtime.timeouts.stall_timeout_ms=${expected[1]} (source: ${expectedSources[1]})`
      );
      expect(stdout.output()).toContain(
        `runtime.timeouts.turn_timeout_ms=${expected[2]} (source: ${expectedSources[2]})`
      );

      const jsonStdout = captureWrites(process.stdout);
      try {
        await workflowCommand(["validate", "--file", workflowPath], {
          configDir: root,
          verbose: false,
          json: true,
          noColor: false,
        });
      } finally {
        jsonStdout.restore();
      }

      const report = JSON.parse(jsonStdout.output()) as {
        summary: {
          runtimeTimeouts: Record<string, number>;
          runtimeTimeoutSources: Record<string, string>;
        };
      };
      expect(report.summary.runtimeTimeouts).toEqual({
        readTimeoutMs: expected[0],
        stallTimeoutMs: expected[1],
        turnTimeoutMs: expected[2],
      });
      expect(report.summary.runtimeTimeoutSources).toEqual({
        readTimeoutMs: expectedSources[0],
        stallTimeoutMs: expectedSources[1],
        turnTimeoutMs: expectedSources[2],
      });
    }
  );

  it("prints a typed error when a removed flat tracker key is configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-priority-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);

    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
  project_id: project-123
codex:
  command: codex app-server
---
Prompt {{ issue.identifier }}
`,
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain("tracker.project_id");
    expect(stderr.output()).toContain("tracker.provider");
    expect(process.exitCode).toBe(1);
  });

  it("includes priority precedence warnings in JSON validation output", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-json-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);

    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
  provider:
    project_id: project-123
    priority_field: Priority
    priority:
      source: disabled
codex:
  command: codex app-server
---
Prompt {{ issue.identifier }}
`,
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: true,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    const report = JSON.parse(stdout.output()) as {
      warnings: Array<{ title: string; summary: string }>;
    };
    expect(report.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Priority mapping precedence",
          summary: expect.stringContaining("explicit tracker.priority wins"),
        }),
      ])
    );
  });

  it("reports ignored per-state concurrency entries in validation output", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "workflow-validate-concurrency-")
    );
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);

    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
agent:
  max_concurrent_agents_by_state:
    Ready: 0
    Review: '2'
    " In Progress ": 2
codex:
  command: codex app-server
---
Prompt {{ issue.identifier }}
`,
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: true,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    const report = JSON.parse(stdout.output()) as {
      warnings: Array<{
        title: string;
        summary: string;
        details: { path: string };
      }>;
    };
    expect(report.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Ignored per-state concurrency entry",
          summary: expect.stringContaining(
            "agent.max_concurrent_agents_by_state.Ready"
          ),
          details: {
            path: "agent.max_concurrent_agents_by_state.Ready",
            reason: "must be greater than zero",
          },
        }),
        expect.objectContaining({
          title: "Ignored per-state concurrency entry",
          summary: expect.stringContaining(
            "agent.max_concurrent_agents_by_state.Review"
          ),
        }),
      ])
    );
  });

  it("includes normalized required labels in JSON validation output", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "workflow-validate-required-labels-")
    );
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);

    await writeFile(
      workflowPath,
      `---
tracker:
  kind: github-project
  required_labels: [" Ready ", Agent]
codex:
  command: codex app-server
---
Prompt {{ issue.identifier }}
`,
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: true,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    const report = JSON.parse(stdout.output()) as {
      summary: { requiredLabels: string[] };
    };
    expect(report.summary.requiredLabels).toEqual(["ready", "agent"]);
  });

  it("previews a workflow with the built-in sample issue", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");

    try {
      await workflowCommand(
        ["preview", "--file", workflowPath, "--attempt", "2"],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("WORKFLOW.md prompt preview");
    expect(stdout.output()).toContain("Attempt: 2");
    expect(stdout.output()).toContain(
      "octo/hello-world#157: Add workflow validate and preview commands"
    );
    expect(stdout.output()).toContain("Attempt=2");
  });

  it("previews the runtime selected by the sample issue state", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-runtime-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const workflow = SAMPLE_WORKFLOW.replace(
      "codex:",
      `runtime:
  kind: codex-app-server
runtimes:
  review:
    kind: claude-print
    model: sonnet
agent:
  runtime_by_state:
    In progress: review
codex:`
    ).replace(
      "Attempt={{ attempt }}",
      "{{ runtime.profile }}/{{ runtime.kind }}/{{ runtime.model }}"
    );
    await writeFile(workflowPath, workflow, "utf8");
    const stdout = captureWrites(process.stdout);
    try {
      await workflowCommand(["preview", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }
    expect(stdout.output()).toContain("review/claude-print/sonnet");
  });

  it("previews the normalized execution phase for planning states", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-phase-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);
    const workflow = SAMPLE_WORKFLOW.replace(
      "    state_field: Status",
      "    state_field: Status\n    planning_states:\n      - IN PROGRESS"
    ).replace(
      "{{ issue.identifier }}: {{ issue.title }}",
      "{{ issue.identifier }}: phase={{ execution_phase }}"
    );

    await writeFile(workflowPath, workflow, "utf8");

    try {
      await workflowCommand(["preview", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("octo/hello-world#157: phase=planning");
  });

  it("loads sample issue JSON for preview rendering", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-sample-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const samplePath = join(root, "sample-issue.json");
    const stdout = captureWrites(process.stdout);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");
    await writeFile(
      samplePath,
      JSON.stringify({
        id: "sample-1",
        identifier: "acme/api#9",
        number: 9,
        title: "Fix preview rendering",
        description: "Preview should use sample issue payloads.",
        state: "Ready",
        labels: ["bug"],
        blocked_by: [],
        repository: {
          owner: "acme",
          name: "api",
        },
      }),
      "utf8"
    );

    try {
      await workflowCommand(
        [
          "preview",
          "--file",
          workflowPath,
          "--sample",
          samplePath,
          "--attempt",
          "3",
        ],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain(`Sample: ${samplePath}`);
    expect(stdout.output()).toContain("acme/api#9: Fix preview rendering");
    expect(stdout.output()).toContain("Attempt=3");
  });

  it("rejects a malformed dispatchability gate in a preview sample", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "workflow-preview-dispatchable-")
    );
    const workflowPath = join(root, "WORKFLOW.md");
    const samplePath = join(root, "sample-issue.json");
    const stderr = captureWrites(process.stderr);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");
    await writeFile(
      samplePath,
      JSON.stringify({
        id: "sample-1",
        identifier: "acme/api#9",
        number: 9,
        title: "Malformed dispatchability",
        state: "Ready",
        labels: [],
        dispatchable: "false",
        blocked_by: [],
        repository: { owner: "acme", name: "api" },
      }),
      "utf8"
    );

    try {
      await workflowCommand(
        ["preview", "--file", workflowPath, "--sample", samplePath],
        { configDir: root, verbose: false, json: false, noColor: false }
      );
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      "Sample JSON field 'dispatchable' must be a boolean."
    );
    expect(process.exitCode).toBe(1);
  });

  it("loads a live GitHub Project issue for preview rendering", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-live-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");

    setWorkflowCommandDependenciesForTest({
      getGitHubTokenWithSource: () => ({
        token: "token-123",
        source: "gh",
      }),
      validateGitHubToken: vi.fn().mockResolvedValue({
        token: "token-123",
        source: "gh",
        login: "octocat",
        scopes: ["repo", "read:org", "project"],
      }),
      createGitHubClient: vi.fn().mockReturnValue({
        token: "token-123",
        apiUrl: "https://api.github.com/graphql",
        fetchImpl: fetch,
      }),
      resolveManagedProjectSelection: vi.fn().mockResolvedValue({
        kind: "resolved",
        projectId: "tenant-a",
        projectConfig: {
          projectId: "tenant-a",
          slug: "tenant-a",
          workspaceDir: "/tmp/tenant-a",
          tracker: {
            adapter: "github-project",
            bindingId: "PVT_project_123",
            settings: {
              projectId: "PVT_project_123",
            },
          },
        },
      }),
      getGitHubProjectDetail: vi.fn().mockResolvedValue({
        id: "PVT_project_123",
        title: "Acme Roadmap",
        url: "https://github.com/users/acme/projects/1",
        statusFields: [],
        textFields: [],
        linkedRepositories: [
          {
            owner: "acme",
            name: "api",
            url: "https://github.com/acme/api",
            cloneUrl: "https://github.com/acme/api.git",
          },
        ],
      }),
      fetchLiveIssue: vi.fn().mockResolvedValue({
        id: "issue-9",
        identifier: "acme/api#9",
        number: 9,
        title: "Fix preview rendering",
        description: "Preview should use live issue payloads.",
        priority: 1,
        state: "Ready",
        branchName: null,
        url: "https://github.com/acme/api/issues/9",
        labels: ["bug"],
        blockedBy: [],
        createdAt: "2026-04-01T00:00:00Z",
        updatedAt: "2026-04-02T00:00:00Z",
        repository: {
          owner: "acme",
          name: "api",
          url: "https://github.com/acme/api",
          cloneUrl: "https://github.com/acme/api.git",
        },
        tracker: {
          adapter: "github-project",
          bindingId: "PVT_project_123",
          itemId: "PVTI_issue_9",
        },
        metadata: {},
      }),
    });

    try {
      await workflowCommand(
        [
          "preview",
          "--file",
          workflowPath,
          "--issue",
          "acme/api#9",
          "--attempt",
          "2",
        ],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("Sample: live:acme/api#9");
    expect(stdout.output()).toContain("acme/api#9: Fix preview rendering");
    expect(stdout.output()).toContain("Attempt=2");
  });

  it("routes Linear identifiers through the active tracker adapter", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-linear-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stdout = captureWrites(process.stdout);
    const fetchIssueStatesByIds = vi.fn().mockResolvedValue([
      {
        id: "linear-issue-id",
        identifier: "ENG-123",
        number: 123,
        title: "Add Linear preview",
        description: "Preview should fetch through Linear.",
        priority: 2,
        state: "Todo",
        branchName: null,
        url: "https://linear.app/acme/issue/ENG-123",
        labels: ["cli"],
        blockedBy: [],
        createdAt: "2026-05-01T00:00:00Z",
        updatedAt: "2026-05-02T00:00:00Z",
        repository: {
          owner: "acme",
          name: "api",
          cloneUrl: "https://github.com/acme/api.git",
        },
        tracker: {
          adapter: "linear",
          bindingId: "symphony-0c79b11b75ea",
          itemId: "linear-issue-id",
        },
        metadata: {},
      },
    ]);
    const resolveTrackerAdapter = vi.fn().mockReturnValue({
      listIssues: vi.fn(),
      listIssuesByStates: vi.fn(),
      fetchIssueStatesByIds,
      buildWorkerEnvironment: vi.fn(),
      reviveIssue: vi.fn(),
    });
    const originalLinearApiKey = process.env.LINEAR_API_KEY;
    process.env.LINEAR_API_KEY = "lin_test_token";

    await writeFile(workflowPath, LINEAR_WORKFLOW, "utf8");

    const resolveManagedProjectSelection = vi.fn().mockResolvedValue({
      kind: "resolved",
      projectId: "repository",
      projectConfig: {
        projectId: "repository",
        slug: "api",
        workspaceDir: root,
        repository: {
          owner: "acme",
          name: "api",
          cloneUrl: "https://github.com/acme/api.git",
        },
        tracker: {
          adapter: "linear",
          bindingId: "symphony-0c79b11b75ea",
          settings: {
            projectSlug: "symphony-0c79b11b75ea",
          },
        },
      },
    });
    setWorkflowCommandDependenciesForTest({
      resolveManagedProjectSelection,
      resolveTrackerAdapter,
    });

    try {
      await workflowCommand(
        [
          "preview",
          "--file",
          workflowPath,
          "--project-id",
          "tenant-a",
          "ENG-123",
        ],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      if (originalLinearApiKey === undefined) {
        delete process.env.LINEAR_API_KEY;
      } else {
        process.env.LINEAR_API_KEY = originalLinearApiKey;
      }
      stdout.restore();
    }

    expect(resolveTrackerAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        adapter: "linear",
        bindingId: "symphony-0c79b11b75ea",
        settings: expect.objectContaining({
          projectSlug: "symphony-0c79b11b75ea",
        }),
      })
    );
    expect(resolveManagedProjectSelection).toHaveBeenCalledWith({
      configDir: root,
      requestedProjectId: "tenant-a",
    });
    expect(fetchIssueStatesByIds).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: expect.objectContaining({
          owner: "acme",
          name: "api",
        }),
      }),
      ["ENG-123"],
      { token: "lin_test_token" }
    );
    expect(stdout.output()).toContain("Sample: live:ENG-123");
    expect(stdout.output()).toContain("ENG-123: Add Linear preview");
  });

  it("rejects Linear preview when the active runtime is not bound to the workflow project", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "workflow-preview-linear-mismatch-")
    );
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);
    const resolveTrackerAdapter = vi.fn();
    const originalLinearApiKey = process.env.LINEAR_API_KEY;
    process.env.LINEAR_API_KEY = "lin_test_token";

    await writeFile(workflowPath, LINEAR_WORKFLOW, "utf8");

    setWorkflowCommandDependenciesForTest({
      resolveManagedProjectSelection: vi.fn().mockResolvedValue({
        kind: "resolved",
        projectId: "tenant-a",
        projectConfig: {
          projectId: "tenant-a",
          slug: "tenant-a",
          workspaceDir: root,
          repository: {
            owner: "acme",
            name: "api",
            cloneUrl: "https://github.com/acme/api.git",
          },
          tracker: {
            adapter: "github-project",
            bindingId: "PVT_project_123",
            settings: {
              projectId: "PVT_project_123",
            },
          },
        },
      }),
      resolveTrackerAdapter,
    });

    try {
      await workflowCommand(["preview", "--file", workflowPath, "ENG-123"], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      if (originalLinearApiKey === undefined) {
        delete process.env.LINEAR_API_KEY;
      } else {
        process.env.LINEAR_API_KEY = originalLinearApiKey;
      }
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      'Linear live issue preview requires an active standalone project initialized for project "symphony-0c79b11b75ea".'
    );
    expect(resolveTrackerAdapter).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("rejects duplicate preview issue identifiers regardless of argument order", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-duplicate-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);

    await writeFile(workflowPath, LINEAR_WORKFLOW, "utf8");

    try {
      await workflowCommand(
        ["preview", "--file", workflowPath, "ENG-123", "--issue", "ENG-124"],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      "Only one preview issue identifier can be provided."
    );
    expect(process.exitCode).toBe(1);
  });

  it("fails live preview when the repository is not linked to the bound GitHub Project", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "workflow-preview-live-missing-repo-")
    );
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");

    setWorkflowCommandDependenciesForTest({
      getGitHubTokenWithSource: () => ({
        token: "token-123",
        source: "gh",
      }),
      validateGitHubToken: vi.fn().mockResolvedValue({
        token: "token-123",
        source: "gh",
        login: "octocat",
        scopes: ["repo", "read:org", "project"],
      }),
      createGitHubClient: vi.fn().mockReturnValue({
        token: "token-123",
        apiUrl: "https://api.github.com/graphql",
        fetchImpl: fetch,
      }),
      resolveManagedProjectSelection: vi.fn().mockResolvedValue({
        kind: "resolved",
        projectId: "tenant-a",
        projectConfig: {
          projectId: "tenant-a",
          slug: "tenant-a",
          workspaceDir: "/tmp/tenant-a",
          tracker: {
            adapter: "github-project",
            bindingId: "PVT_project_123",
          },
        },
      }),
      getGitHubProjectDetail: vi.fn().mockResolvedValue({
        id: "PVT_project_123",
        title: "Acme Roadmap",
        url: "https://github.com/users/acme/projects/1",
        statusFields: [],
        textFields: [],
        linkedRepositories: [],
      }),
    });

    try {
      await workflowCommand(
        ["preview", "--file", workflowPath, "--issue", "acme/api#9"],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      'Repository acme/api is not linked to the configured GitHub Project "Acme Roadmap".'
    );
    expect(process.exitCode).toBe(1);
  });

  it("fails live preview when the issue is not in the configured GitHub Project", async () => {
    const root = await mkdtemp(
      join(tmpdir(), "workflow-preview-live-missing-issue-")
    );
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");

    setWorkflowCommandDependenciesForTest({
      getGitHubTokenWithSource: () => ({
        token: "token-123",
        source: "gh",
      }),
      validateGitHubToken: vi.fn().mockResolvedValue({
        token: "token-123",
        source: "gh",
        login: "octocat",
        scopes: ["repo", "read:org", "project"],
      }),
      createGitHubClient: vi.fn().mockReturnValue({
        token: "token-123",
        apiUrl: "https://api.github.com/graphql",
        fetchImpl: fetch,
      }),
      resolveManagedProjectSelection: vi.fn().mockResolvedValue({
        kind: "resolved",
        projectId: "tenant-a",
        projectConfig: {
          projectId: "tenant-a",
          slug: "tenant-a",
          workspaceDir: "/tmp/tenant-a",
          tracker: {
            adapter: "github-project",
            bindingId: "PVT_project_123",
          },
        },
      }),
      getGitHubProjectDetail: vi.fn().mockResolvedValue({
        id: "PVT_project_123",
        title: "Acme Roadmap",
        url: "https://github.com/users/acme/projects/1",
        statusFields: [],
        textFields: [],
        linkedRepositories: [
          {
            owner: "acme",
            name: "api",
            url: "https://github.com/acme/api",
            cloneUrl: "https://github.com/acme/api.git",
          },
        ],
      }),
      fetchLiveIssue: vi.fn().mockResolvedValue(null),
    });

    try {
      await workflowCommand(
        ["preview", "--file", workflowPath, "--issue", "acme/api#9"],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      'Issue acme/api#9 is not in the configured GitHub Project "Acme Roadmap".'
    );
    expect(process.exitCode).toBe(1);
  });

  it("fails live preview with actionable auth guidance when scopes are missing", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-live-auth-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");

    setWorkflowCommandDependenciesForTest({
      getGitHubTokenWithSource: () => ({
        token: "token-123",
        source: "gh",
      }),
      resolveManagedProjectSelection: vi.fn().mockResolvedValue({
        kind: "resolved",
        projectId: "tenant-a",
        projectConfig: {
          projectId: "tenant-a",
          slug: "tenant-a",
          workspaceDir: "/tmp/tenant-a",
          tracker: {
            adapter: "github-project",
            bindingId: "PVT_project_123",
          },
        },
      }),
      validateGitHubToken: vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Run 'gh auth refresh --scopes repo,read:org,project'. Missing scopes: project"
          )
        ),
    });

    try {
      await workflowCommand(
        ["preview", "--file", workflowPath, "--issue", "acme/api#9"],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      "GitHub authentication is required for live issue preview."
    );
    expect(stderr.output()).toContain("Missing scopes: project");
    expect(process.exitCode).toBe(1);
  });

  it("rejects unsupported continuation guidance Liquid syntax during validation", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-validate-invalid-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const stderr = captureWrites(process.stderr);

    await writeFile(
      workflowPath,
      SAMPLE_WORKFLOW.replace(
        "Continue after {{ cumulativeTurnCount }} turns. Summary: {{ lastTurnSummary }}",
        "{% if attempt %}Retry{% endif %}"
      ),
      "utf8"
    );

    try {
      await workflowCommand(["validate", "--file", workflowPath], {
        configDir: root,
        verbose: false,
        json: false,
        noColor: false,
      });
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      "continuation guidance does not support Liquid tags"
    );
    expect(process.exitCode).toBe(1);
  });

  it("reports field-aware sample JSON validation errors", async () => {
    const root = await mkdtemp(join(tmpdir(), "workflow-preview-invalid-"));
    const workflowPath = join(root, "WORKFLOW.md");
    const samplePath = join(root, "sample-issue.json");
    const stderr = captureWrites(process.stderr);

    await writeFile(workflowPath, SAMPLE_WORKFLOW, "utf8");
    await writeFile(
      samplePath,
      JSON.stringify({
        id: "sample-1",
        identifier: "acme/api#9",
        number: 9,
        title: "Fix preview rendering",
        description: 42,
        state: "Ready",
        repository: {
          owner: "acme",
          name: "api",
        },
      }),
      "utf8"
    );

    try {
      await workflowCommand(
        ["preview", "--file", workflowPath, "--sample", samplePath],
        {
          configDir: root,
          verbose: false,
          json: false,
          noColor: false,
        }
      );
    } finally {
      stderr.restore();
    }

    expect(stderr.output()).toContain(
      "Sample JSON field 'description' must be a string."
    );
    expect(process.exitCode).toBe(1);
  });
});
