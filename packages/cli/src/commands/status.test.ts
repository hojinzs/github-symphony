import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import statusCommand, { relativeTime } from "./status.js";
import type { CliProjectConfig } from "../config.js";

const daemonProcessMocks = vi.hoisted(() => ({
  getProcessCwd: vi.fn(),
  getProcessIdentity: vi.fn(),
  resolveAdaptivePollIntervalMs: vi.fn(
    (basePollIntervalMs: number) => basePollIntervalMs
  ),
}));

vi.mock("@gh-symphony/orchestrator", () => ({
  getProcessCwd: daemonProcessMocks.getProcessCwd,
  getProcessIdentity: daemonProcessMocks.getProcessIdentity,
  resolveAdaptivePollIntervalMs:
    daemonProcessMocks.resolveAdaptivePollIntervalMs,
}));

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

function createProject(projectId: string): CliProjectConfig {
  return {
    projectId,
    slug: projectId,
    displayName: projectId.toUpperCase(),
    workspaceDir: join("/tmp", projectId),
    tracker: {
      adapter: "github-project",
      bindingId: `${projectId}-binding`,
    },
  };
}

async function createConfigFixture(
  statusLayout: "flat" | "legacy" = "flat"
): Promise<string> {
  const configDir = await mkdtemp(join(tmpdir(), "cli-status-"));
  const projectId = "tenant-a";

  await writeFile(
    join(configDir, "config.json"),
    JSON.stringify(
      {
        activeProject: projectId,
        projects: [projectId],
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  const projectDir = join(configDir, "projects", projectId);
  await mkdir(projectDir, { recursive: true });
  await writeFile(
    join(projectDir, "project.json"),
    JSON.stringify(createProject(projectId), null, 2) + "\n",
    "utf8"
  );

  const statusDir =
    statusLayout === "flat"
      ? configDir
      : join(configDir, "projects", projectId);
  await mkdir(statusDir, { recursive: true });
  await writeFile(
    join(statusDir, "status.json"),
    JSON.stringify(
      {
        projectId,
        slug: projectId,
        tracker: { adapter: "github-project", bindingId: "project-1" },
        lastTickAt: "2026-03-30T11:00:00.000Z",
        workflow: {
          revision: "sha256:123456789abc",
          loadedAt: "2026-03-30T11:00:00.000Z",
          isValid: true,
          usedLastKnownGood: false,
          source: {
            path: "/projects/acme/WORKFLOW.md",
            relationship: "synchronized-copy",
            contentRevision: "sha256:aaaaaaaaaaaa",
            repositoryPath: "/repos/acme/WORKFLOW.md",
            repositoryRef: "main",
            repositoryCommit: "1111111111111111111111111111111111111111",
            repositoryRevision: "sha256:aaaaaaaaaaaa",
            matchedRepositoryCommit: "1111111111111111111111111111111111111111",
          },
        },
        health: "running",
        summary: {
          dispatched: 2,
          suppressed: 0,
          recovered: 0,
          activeRuns: 1,
        },
        activeRuns: [
          {
            runId: "run-1",
            environmentDigest:
              "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            issueIdentifier: "acme/repo#1",
            issueWorkspaceKey: "acme_repo_1",
            issueState: "In Progress",
            status: "running",
            retryKind: null,
            port: null,
            tokenUsage: {
              inputTokens: 500,
              outputTokens: 100,
              totalTokens: 600,
              cumulativeInputTokens: 1400,
              cumulativeOutputTokens: 300,
              cumulativeTotalTokens: 1700,
            },
          },
        ],
        retryQueue: [],
        codexTotals: {
          inputTokens: 1400,
          outputTokens: 300,
          totalTokens: 1700,
          secondsRunning: 60,
        },
        lastError: null,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  return configDir;
}

async function writeDaemonPid(
  configDir: string,
  options: { pid?: number; identity?: string; cwd?: string } = {}
): Promise<void> {
  await writeFile(
    join(configDir, "projects", "tenant-a", "daemon.pid"),
    JSON.stringify({
      pid: options.pid ?? 111,
      startedAt: "2026-03-30T11:00:00.000Z",
      processIdentity: options.identity ?? "live-daemon",
      cwd: options.cwd ?? join("/tmp", "tenant-a"),
    }) + "\n",
    "utf8"
  );
}

async function writeProjectLock(
  configDir: string,
  pid = 222,
  cwd?: string
): Promise<void> {
  await writeFile(
    join(configDir, "projects", "tenant-a", ".lock"),
    JSON.stringify({
      ownerToken: `${pid}:owner`,
      pid,
      startedAt: "2026-03-30T11:00:00.000Z",
      heartbeatAt: "2026-03-30T11:00:00.000Z",
      processIdentity: null,
      ...(cwd ? { cwd } : {}),
    }) + "\n",
    "utf8"
  );
}

beforeEach(() => {
  daemonProcessMocks.getProcessCwd.mockReset();
  daemonProcessMocks.getProcessIdentity.mockReset();
  daemonProcessMocks.resolveAdaptivePollIntervalMs.mockReset();
  daemonProcessMocks.resolveAdaptivePollIntervalMs.mockImplementation(
    (basePollIntervalMs: number) => basePollIntervalMs
  );
  daemonProcessMocks.getProcessCwd.mockReturnValue(join("/tmp", "tenant-a"));
  daemonProcessMocks.getProcessIdentity.mockReturnValue("live-daemon");
});

afterEach(() => {
  daemonProcessMocks.getProcessCwd.mockReset();
  daemonProcessMocks.getProcessIdentity.mockReset();
  daemonProcessMocks.resolveAdaptivePollIntervalMs.mockReset();
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("status command", () => {
  it("shows lifecycle fields in text and JSON without diagnostics", async () => {
    const configDir = await createConfigFixture();
    const dir = join(configDir, "projects", "tenant-a", "lifecycle");
    await mkdir(dir);
    await writeFile(
      join(dir, "start.json"),
      JSON.stringify({ version: 1, startCause: "boot_recovery" })
    );
    await writeFile(
      join(dir, "last-exit.json"),
      JSON.stringify({
        version: 1,
        reason: "fatal_startup",
        diagnostic: "secret-canary",
      })
    );
    for (const json of [true, false]) {
      const out = captureWrites(process.stdout);
      try {
        await statusCommand([], {
          configDir,
          verbose: false,
          noColor: true,
          json,
        });
      } finally {
        out.restore();
      }
      expect(out.output()).toContain("boot_recovery");
      expect(out.output()).toContain("fatal_startup");
      expect(out.output()).not.toContain("secret-canary");
    }
  });

  it("shows the tracker rate limit reset deadline in the retry queue", async () => {
    const configDir = await createConfigFixture();
    const statusPath = join(configDir, "status.json");
    const status = JSON.parse(await readFile(statusPath, "utf8"));
    const nextRetryAt = new Date(Date.now() + 60000).toISOString();
    status.retryQueue = [
      {
        runId: "run-1",
        issueIdentifier: "acme/repo#1",
        retryKind: "failure",
        trackerRateLimited: true,
        nextRetryAt,
      },
    ];
    await writeFile(statusPath, JSON.stringify(status));
    const stdout = captureWrites(process.stdout);
    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }
    expect(stdout.output()).toContain(
      `waiting for tracker rate limit reset  ${nextRetryAt}`
    );
  });

  it("shows the opaque project-environment digest for active runs", async () => {
    const configDir = await createConfigFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain(
      "Project environment: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    );
    expect(stdout.output()).toContain("Workflow source: synchronized-copy");
    expect(stdout.output()).toContain("Repository policy: sha256:aaaaaaaaaaaa");
  });

  it("omits the project-environment line when an active run has no digest", async () => {
    const configDir = await createConfigFixture();
    const statusPath = join(configDir, "status.json");
    const status = JSON.parse(await readFile(statusPath, "utf8"));
    status.activeRuns[0].environmentDigest = null;
    await writeFile(statusPath, JSON.stringify(status));
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).not.toContain("Project environment:");
  });

  it("labels a suffixless legacy workspace key", async () => {
    const configDir = await createConfigFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("Workspace key: legacy (acme_repo_1)");
  });

  it("labels an idle suffixless legacy workspace key", async () => {
    const configDir = await createConfigFixture();
    const statusPath = join(configDir, "status.json");
    const snapshot = JSON.parse(await readFile(statusPath, "utf8")) as Record<
      string,
      unknown
    >;
    snapshot.activeRuns = [];
    snapshot.issueWorkspaces = [
      {
        issueIdentifier: "acme/repo#1",
        workspaceKey: "acme_repo_1",
        status: "active",
      },
    ];
    await writeFile(statusPath, JSON.stringify(snapshot), "utf8");
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("Legacy Workspaces:");
    expect(stdout.output()).toContain("Workspace key: legacy (acme_repo_1)");
  });

  it("renders a stopped banner and restart hint when the PID file is missing", async () => {
    const configDir = await createConfigFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("● Health    stopped");
    expect(stdout.output()).toContain(
      "daemon not running — run 'gh-symphony project start --project-dir <path>'"
    );
    expect(stdout.output()).toContain("Last known state: running");
  });

  it("recognizes a live foreground daemon from the project lock", async () => {
    const configDir = await createConfigFixture();
    await writeProjectLock(configDir);
    daemonProcessMocks.getProcessIdentity.mockReturnValue(null);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(Date, "now").mockReturnValue(
      new Date("2026-03-30T11:00:30.000Z").getTime()
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: true,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(JSON.parse(stdout.output())).toMatchObject({
      health: "running",
      daemonRunning: true,
    });
  });

  it("uses the foreground daemon CWD recorded in the project lock", async () => {
    const configDir = await createConfigFixture();
    const foregroundCwd = join("/tmp", "foreground-daemon");
    await writeProjectLock(configDir, 222, foregroundCwd);
    daemonProcessMocks.getProcessCwd.mockReturnValue(foregroundCwd);
    daemonProcessMocks.getProcessIdentity.mockReturnValue(null);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(Date, "now").mockReturnValue(
      new Date("2026-03-30T11:00:30.000Z").getTime()
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: true,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(JSON.parse(stdout.output())).toMatchObject({ daemonRunning: true });
  });

  it("recognizes a live foreground daemon when the PID file is malformed", async () => {
    const configDir = await createConfigFixture();
    await writeFile(
      join(configDir, "projects", "tenant-a", "daemon.pid"),
      "partially-written-pid-record\n",
      "utf8"
    );
    await writeProjectLock(configDir);
    daemonProcessMocks.getProcessIdentity.mockReturnValue(null);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(Date, "now").mockReturnValue(
      new Date("2026-03-30T11:00:30.000Z").getTime()
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: true,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(JSON.parse(stdout.output())).toMatchObject({
      health: "running",
      daemonRunning: true,
    });
  });

  it("renders a stopped banner for a stale PID", async () => {
    const configDir = await createConfigFixture();
    await writeDaemonPid(configDir, { pid: 999_999 });
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("● Health    stopped");
  });

  it("keeps live daemon health and annotates a stale last tick", async () => {
    const configDir = await createConfigFixture();
    await writeDaemonPid(configDir);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(Date, "now").mockReturnValue(
      new Date("2026-03-30T11:02:00.000Z").getTime()
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("● Health    running");
    expect(stdout.output()).toContain("Last tick  2m ago (stale)");
    expect(stdout.output()).not.toContain("daemon not running");
  });

  it("keeps fresh live daemon output free of stopped and stale warnings", async () => {
    const configDir = await createConfigFixture();
    await writeDaemonPid(configDir);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(Date, "now").mockReturnValue(
      new Date("2026-03-30T11:00:30.000Z").getTime()
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("● Health    running");
    expect(stdout.output()).not.toContain("stopped");
    expect(stdout.output()).not.toContain("stale");
  });

  it("uses the adaptive rate-limit poll interval for stale detection", async () => {
    const configDir = await createConfigFixture();
    await writeDaemonPid(configDir);
    await writeFile(
      join(configDir, "status.json"),
      JSON.stringify({
        ...JSON.parse(await readFile(join(configDir, "status.json"), "utf8")),
        rateLimits: { limit: 5_000, remaining: 0 },
      }) + "\n",
      "utf8"
    );
    daemonProcessMocks.resolveAdaptivePollIntervalMs.mockReturnValue(300_000);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(Date, "now").mockReturnValue(
      new Date("2026-03-30T11:02:00.000Z").getTime()
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).not.toContain("(stale)");
    expect(
      daemonProcessMocks.resolveAdaptivePollIntervalMs
    ).toHaveBeenCalledWith(30_000, { limit: 5_000, remaining: 0 });
  });

  it("uses the daemon's recorded tracker polling interval for stale detection", async () => {
    const configDir = await createConfigFixture();
    await writeDaemonPid(configDir);
    await writeFile(
      join(configDir, "status.json"),
      JSON.stringify({
        ...JSON.parse(await readFile(join(configDir, "status.json"), "utf8")),
        effectivePollIntervalMs: 300_000,
        rateLimits: { source: "codex", limit: 5_000, remaining: 5_000 },
      }) + "\n",
      "utf8"
    );
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(Date, "now").mockReturnValue(
      new Date("2026-03-30T11:02:00.000Z").getTime()
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).not.toContain("(stale)");
    expect(
      daemonProcessMocks.resolveAdaptivePollIntervalMs
    ).not.toHaveBeenCalled();
  });

  it("adds daemonRunning to JSON output", async () => {
    const configDir = await createConfigFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: true,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(JSON.parse(stdout.output())).toMatchObject({
      health: "running",
      daemonRunning: false,
    });
  });

  it("renders durations of at least 48 hours in days", () => {
    const now = new Date("2026-04-01T12:00:00.000Z").getTime();
    expect(relativeTime("2026-03-30T11:00:00.000Z", now)).toBe("2d ago");
  });

  it("prints JSON for missing runtime config when --json is set", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "cli-status-missing-"));
    const stdout = captureWrites(process.stdout);
    const stderr = captureWrites(process.stderr);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: true,
        noColor: true,
      });
    } finally {
      stdout.restore();
      stderr.restore();
    }

    expect(process.exitCode).toBe(1);
    expect(stderr.output()).toBe("");
    expect(JSON.parse(stdout.output())).toEqual({
      error: {
        code: "missing_repository_runtime_config",
        message:
          "No standalone project config found. Run 'gh-symphony project start --project-dir <path>' first.",
      },
    });
  });

  it("includes daemonRunning when JSON status has no snapshot", async () => {
    const configDir = await createConfigFixture();
    await rm(join(configDir, "status.json"));
    await writeDaemonPid(configDir);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: true,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(process.exitCode).toBe(1);
    expect(JSON.parse(stdout.output())).toEqual({
      daemonRunning: true,
      error: {
        code: "status_snapshot_unavailable",
        message: "Unable to read status snapshot.",
      },
    });
  });

  it("preserves live daemon liveness in non-TTY watch JSON without a snapshot", async () => {
    const configDir = await createConfigFixture();
    await rm(join(configDir, "status.json"));
    await writeDaemonPid(configDir);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const isTTYDescriptor = Object.getOwnPropertyDescriptor(
      process.stdout,
      "isTTY"
    );
    Object.defineProperty(process.stdout, "isTTY", {
      configurable: true,
      value: false,
    });
    const stdout = captureWrites(process.stdout);

    try {
      void statusCommand(["--watch"], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
      await vi.waitFor(() => {
        expect(JSON.parse(stdout.output())).toEqual({ daemonRunning: true });
      });
      process.emit("SIGTERM", "SIGTERM");
    } finally {
      stdout.restore();
      if (isTTYDescriptor) {
        Object.defineProperty(process.stdout, "isTTY", isTTYDescriptor);
      } else {
        delete (process.stdout as { isTTY?: boolean }).isTTY;
      }
    }
  });

  it.each([false, true])(
    "renders applied and pending OTLP settings (watch=%s)",
    async (watch) => {
      const configDir = await createConfigFixture();
      const statusPath = join(configDir, "status.json");
      const snapshot = JSON.parse(await readFile(statusPath, "utf8"));
      snapshot.telemetry = {
        state: "healthy",
        applied: {
          enabled: true,
          signals: { logs: { endpoint: "https://applied.example/v1/logs" } },
        },
        pending: { enabled: false, signals: {} },
        restartRequired: true,
      };
      await writeFile(statusPath, JSON.stringify(snapshot));
      const descriptor = Object.getOwnPropertyDescriptor(
        process.stdout,
        "isTTY"
      );
      Object.defineProperty(process.stdout, "isTTY", {
        configurable: true,
        value: true,
      });
      vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
      const stdout = captureWrites(process.stdout);
      try {
        if (watch) {
          void statusCommand(["--watch"], {
            configDir,
            verbose: false,
            json: false,
            noColor: true,
          });
          await vi.waitFor(() =>
            expect(stdout.output()).toContain("Pending: disabled")
          );
        } else {
          await statusCommand([], {
            configDir,
            verbose: false,
            json: false,
            noColor: true,
          });
        }
        expect(stdout.output()).toContain(
          "Applied: enabled · logs: https://applied.example/v1/logs"
        );
        expect(stdout.output()).toContain("Pending: disabled");
        expect(stdout.output()).toContain(
          "Restart required; the applied exporter remains active until restart."
        );
      } finally {
        if (watch) process.emit("SIGTERM", "SIGTERM");
        stdout.restore();
        if (descriptor)
          Object.defineProperty(process.stdout, "isTTY", descriptor);
        else delete (process.stdout as { isTTY?: boolean }).isTTY;
      }
    }
  );

  it("renders project tokens from the flat runtime status snapshot", async () => {
    const configDir = await createConfigFixture();
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("Tokens: 600 / 1,700 total");
  });

  it("does not render incomplete-turn recovery when snapshot recovery is null", async () => {
    const configDir = await createConfigFixture();
    const projectId = "tenant-a";
    await writeFile(
      join(configDir, "status.json"),
      JSON.stringify(
        {
          projectId,
          slug: projectId,
          tracker: { adapter: "github-project", bindingId: "project-1" },
          lastTickAt: "2026-03-30T11:00:00.000Z",
          health: "idle",
          summary: {
            dispatched: 2,
            suppressed: 1,
            recovered: 0,
            activeRuns: 0,
          },
          activeRuns: [],
          retryQueue: [],
          codexTotals: {
            inputTokens: 1400,
            outputTokens: 300,
            totalTokens: 1700,
            secondsRunning: 60,
          },
          lastError: null,
          recovery: null,
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).not.toContain("Recoverable incomplete turn:");
  });

  it("renders incomplete-turn recovery details in text status output", async () => {
    const configDir = await createConfigFixture();
    const projectId = "tenant-a";
    await writeFile(
      join(configDir, "status.json"),
      JSON.stringify(
        {
          projectId,
          slug: projectId,
          tracker: { adapter: "github-project", bindingId: "project-1" },
          lastTickAt: "2026-03-30T11:00:00.000Z",
          health: "degraded",
          summary: {
            dispatched: 2,
            suppressed: 1,
            recovered: 0,
            activeRuns: 0,
          },
          activeRuns: [],
          retryQueue: [],
          codexTotals: {
            inputTokens: 1400,
            outputTokens: 300,
            totalTokens: 1700,
            secondsRunning: 60,
          },
          lastError: null,
          recovery: {
            kind: "incomplete-turn-dirty-workspace",
            runId: "repository-acme-repo-78-mpmc5cl9",
            issueId: "issue-78",
            workspacePath: "/tmp/work/repository",
            dirtyFiles: [
              "apps/admin-v1/src/app/router.tsx",
              "apps/admin-v1/src/widgets/sidebar/Sidebar.tsx",
              "x\nFake\u001b\u2028",
            ],
            lastEvent: "heartbeat",
            lastEventAt: "2026-05-26T08:20:42.912Z",
            sessionId: "session-123",
            threadId: "thread-456",
            suggestedCommand:
              "cd /tmp/work/repository && git status --short && git diff",
          },
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    const output = stdout.output();
    expect(output).toContain("Recoverable incomplete turn:");
    expect(output).toContain("Run        repository-acme-repo-78-mpmc5cl9");
    expect(output).toContain("Issue      issue-78");
    expect(output).toContain("Workspace  /tmp/work/repository");
    expect(output).toContain("apps/admin-v1/src/app/router.tsx");
    expect(output).toContain('"x\\nFake\\u001b\\u2028"');
    expect(output).toContain("Last       heartbeat");
    expect(output).toContain("At         2026-05-26T08:20:42.912Z");
    expect(output).toContain("Session    session-123");
    expect(output).toContain("Thread     thread-456");
    expect(output).toContain(
      "Command    cd /tmp/work/repository && git status --short && git diff"
    );
  });

  it("does not render incomplete-turn recovery details when snapshot recovery is null", async () => {
    const configDir = await createConfigFixture();
    const projectId = "tenant-a";
    await writeFile(
      join(configDir, "status.json"),
      JSON.stringify(
        {
          projectId,
          slug: projectId,
          tracker: { adapter: "github-project", bindingId: "project-1" },
          lastTickAt: "2026-03-30T11:00:00.000Z",
          health: "idle",
          summary: {
            dispatched: 2,
            suppressed: 1,
            recovered: 0,
            activeRuns: 0,
          },
          activeRuns: [],
          retryQueue: [],
          codexTotals: {
            inputTokens: 1400,
            outputTokens: 300,
            totalTokens: 1700,
            secondsRunning: 60,
          },
          lastError: null,
          recovery: null,
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    const output = stdout.output();
    expect(output).not.toContain("Recoverable incomplete turn:");
    expect(output).not.toContain("Workspace  /tmp/work/repository");
  });

  it("falls back to the legacy per-project status snapshot path", async () => {
    const configDir = await createConfigFixture("legacy");
    const stdout = captureWrites(process.stdout);

    try {
      await statusCommand([], {
        configDir,
        verbose: false,
        json: false,
        noColor: true,
      });
    } finally {
      stdout.restore();
    }

    expect(stdout.output()).toContain("Tokens: 600 / 1,700 total");
  });
});
