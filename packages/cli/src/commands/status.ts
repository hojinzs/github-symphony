import { lifecycleStatus, renderLifecycle } from "../project-lifecycle.js";
import { renderOtlpStatus } from "../otlp-diagnostics.js";
import type { GlobalOptions } from "../index.js";
import {
  DEFAULT_POLL_INTERVAL_MS,
  formatRecoveryPath,
  WorkflowConfigStore,
  deriveLegacyWorkspaceKey,
  type ProjectStatusSnapshot,
} from "@gh-symphony/core";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveRuntimeRoot } from "../orchestrator-runtime.js";
import {
  handleMissingManagedProjectConfig,
  resolveManagedProjectConfig,
} from "../project-selection.js";
import { rejectRemovedProjectId } from "../removed-project-id.js";
import { writeCliError } from "../cli-error.js";
import { bold, dim, green, red, yellow, cyan, stripAnsi } from "../ansi.js";
import { clearScreen, showCursor, hideCursor } from "../ansi.js";
import { renderDashboard } from "../dashboard/renderer.js";
import { formatRepositoryDisplay } from "../format/repository.js";
import { resolveDaemonLiveness } from "../daemon-liveness.js";
import { resolveAdaptivePollIntervalMs } from "@gh-symphony/orchestrator";
import {
  createStatusLivenessBanner,
  relativeTime,
  renderStatusLivenessBanner,
  type StatusLivenessRuntime,
} from "../status-liveness-banner.js";

export { relativeTime };

const workflowConfigStore = new WorkflowConfigStore();

type RuntimeStatus = StatusLivenessRuntime;

async function resolveStaleThresholdMs(
  workspaceDir: string,
  snapshot: ProjectStatusSnapshot
): Promise<number> {
  if (snapshot.effectivePollIntervalMs !== undefined) {
    return snapshot.effectivePollIntervalMs * 3;
  }
  try {
    const resolution = await workflowConfigStore.load(
      join(workspaceDir, "WORKFLOW.md")
    );
    return (
      resolveAdaptivePollIntervalMs(
        resolution.workflow.polling.intervalMs,
        snapshot.rateLimits ?? null
      ) * 3
    );
  } catch {
    return (
      resolveAdaptivePollIntervalMs(
        DEFAULT_POLL_INTERVAL_MS,
        snapshot.rateLimits ?? null
      ) * 3
    );
  }
}

function isLastTickStale(
  lastTickAt: string,
  thresholdMs: number,
  nowMs: number = Date.now()
): boolean {
  const lastTickMs = new Date(lastTickAt).getTime();
  return Number.isFinite(lastTickMs) && nowMs - lastTickMs > thresholdMs;
}

async function resolveRuntimeStatus(options: {
  configDir: string;
  projectId: string;
  workspaceDir: string;
  snapshot: ProjectStatusSnapshot | null;
}): Promise<RuntimeStatus> {
  const liveness = await resolveDaemonLiveness(options);
  if (!liveness.running) {
    return { daemonRunning: false, lastTickStale: false };
  }
  if (!options.snapshot) {
    return { daemonRunning: true, lastTickStale: false };
  }
  const staleThresholdMs = await resolveStaleThresholdMs(
    options.workspaceDir,
    options.snapshot
  );
  return {
    daemonRunning: true,
    lastTickStale: isLastTickStale(
      options.snapshot.lastTickAt,
      staleThresholdMs
    ),
  };
}

function withDaemonRunning(
  snapshot: ProjectStatusSnapshot | null,
  daemonRunning: boolean
): (ProjectStatusSnapshot & { daemonRunning: boolean }) | null {
  return snapshot ? { ...snapshot, daemonRunning } : null;
}

function truncate(s: string, len: number): string {
  if (s.length <= len) return s;
  return s.slice(0, len - 3) + "...";
}

function formatTokenPair(delta: number, cumulative: number): string {
  return `${delta.toLocaleString("en-US")} / ${cumulative.toLocaleString("en-US")}`;
}

function resolveProjectTokenDelta(snapshot: ProjectStatusSnapshot): number {
  return snapshot.activeRuns.reduce(
    (sum, run) => sum + (run.tokenUsage?.totalTokens ?? 0),
    0
  );
}

function renderLegacyStatus(
  snapshot: ProjectStatusSnapshot,
  noColor: boolean,
  runtimeStatus: RuntimeStatus,
  startCommandName = "gh-symphony project start --project-dir <path>"
): string {
  const apply = noColor ? (s: string) => stripAnsi(s) : (s: string) => s;

  const lines: string[] = [];

  // Header
  const headerTitle = `gh-symphony ∙ ${formatRepositoryDisplay(snapshot)}`;
  const headerWidth = 45;
  const headerPadding = Math.max(
    0,
    headerWidth - stripAnsi(headerTitle).length
  );
  lines.push("╭" + "─".repeat(headerWidth) + "╮");
  lines.push(
    "│  " + apply(bold(headerTitle)) + " ".repeat(headerPadding) + "│"
  );
  lines.push("╰" + "─".repeat(headerWidth) + "╯");
  lines.push("");

  // Health and last tick
  lines.push(
    ...renderStatusLivenessBanner(
      createStatusLivenessBanner(
        snapshot,
        runtimeStatus,
        undefined,
        startCommandName
      ),
      { layout: "legacy", noColor }
    )
  );
  lines.push("");

  if (snapshot.workflow) {
    const revision = snapshot.workflow.revision ?? "unavailable";
    const loadedAt = snapshot.workflow.loadedAt
      ? relativeTime(snapshot.workflow.loadedAt)
      : "unknown";
    lines.push(`  Workflow: ${revision} · loaded ${loadedAt}`);
    if (snapshot.workflow.source) {
      const source = snapshot.workflow.source;
      lines.push(
        `  Workflow source: ${source.relationship} · ${source.contentRevision ?? "unavailable"} · ${source.path}`
      );
      if (source.repositoryRevision) {
        lines.push(
          `  Repository policy: ${source.repositoryRevision} · ${source.repositoryRef ?? "HEAD"} · ${source.repositoryPath ?? "unavailable"}`
        );
      }
    }
    lines.push("");
  }

  lines.push(
    ...renderOtlpStatus(
      (
        snapshot as ProjectStatusSnapshot & {
          telemetry?: Parameters<typeof renderOtlpStatus>[0];
        }
      ).telemetry
    )
  );

  // Summary stats
  const dispatchedStr = apply(`Dispatched   ${snapshot.summary.dispatched}`);
  const activeRunsStr = apply(`Active Runs  ${snapshot.summary.activeRuns}`);
  const suppressedStr = apply(`Suppressed   ${snapshot.summary.suppressed}`);
  const recoveredStr = apply(`Recovered    ${snapshot.summary.recovered}`);
  const skippedStr = apply(`Skipped      ${snapshot.summary.skipped ?? 0}`);

  lines.push(
    `  ${dispatchedStr}${" ".repeat(Math.max(0, 20 - stripAnsi(dispatchedStr).length))}${activeRunsStr}`
  );
  lines.push(
    `  ${suppressedStr}${" ".repeat(Math.max(0, 20 - stripAnsi(suppressedStr).length))}${recoveredStr}`
  );
  lines.push(`  ${skippedStr}`);
  lines.push("");

  // Active runs table
  if (snapshot.activeRuns.length > 0) {
    lines.push("  Active Runs:");
    for (const run of snapshot.activeRuns) {
      const runIdDisplay = truncate(run.runId, 12);
      const stateStr = apply(cyan(run.issueState));
      const statusColor =
        run.status === "running"
          ? green
          : run.status === "failed"
            ? red
            : run.status === "succeeded"
              ? green
              : dim;
      const statusStr = apply(statusColor(run.status));
      lines.push(
        `    ${runIdDisplay}  ${run.issueIdentifier}  ${stateStr}  ${statusStr}`
      );
      if (run.environmentDigest) {
        lines.push(`      Project environment: ${run.environmentDigest}`);
      }
      if (
        run.issueWorkspaceKey ===
          deriveLegacyWorkspaceKey(run.issueIdentifier) &&
        run.issueWorkspaceKey !== run.issueIdentifier
      ) {
        lines.push(`      Workspace key: legacy (${run.issueWorkspaceKey})`);
      }
    }
    lines.push("");
  } else {
    lines.push("  No active runs.");
    lines.push("");
  }

  const idleLegacyWorkspaces = (snapshot.issueWorkspaces ?? []).filter(
    (workspace) =>
      workspace.status === "active" &&
      workspace.workspaceKey ===
        deriveLegacyWorkspaceKey(workspace.issueIdentifier) &&
      workspace.workspaceKey !== workspace.issueIdentifier &&
      !snapshot.activeRuns.some(
        (run) => run.issueWorkspaceKey === workspace.workspaceKey
      )
  );
  if (idleLegacyWorkspaces.length > 0) {
    lines.push("  Legacy Workspaces:");
    for (const workspace of idleLegacyWorkspaces) {
      lines.push(
        `    ${workspace.issueIdentifier}  Workspace key: legacy (${workspace.workspaceKey})`
      );
    }
    lines.push("");
  }

  // Retry queue
  if (snapshot.retryQueue.length > 0) {
    lines.push("  Retry Queue:");
    for (const retry of snapshot.retryQueue) {
      const runIdDisplay = truncate(retry.runId, 12);
      const kind = retry.trackerRateLimited
        ? "waiting for tracker rate limit reset"
        : retry.retryKind;
      const nextRetryDisplay = retry.nextRetryAt
        ? retry.trackerRateLimited
          ? retry.nextRetryAt
          : relativeTime(retry.nextRetryAt)
        : "pending";
      lines.push(
        `    ${runIdDisplay}  ${retry.issueIdentifier}  ${apply(yellow(kind))}  ${nextRetryDisplay}`
      );
    }
    lines.push("");
  }

  if (snapshot.recovery) {
    const recovery = snapshot.recovery;
    lines.push(apply(yellow("  Recoverable incomplete turn:")));
    lines.push(`    Run        ${recovery.runId}`);
    lines.push(`    Issue      ${recovery.issueId}`);
    lines.push(`    Workspace  ${recovery.workspacePath}`);
    lines.push(
      `    Dirty      ${recovery.dirtyFiles.length > 0 ? recovery.dirtyFiles.map(formatRecoveryPath).join(", ") : "none"}`
    );
    lines.push(`    Last       ${recovery.lastEvent ?? "unknown"}`);
    lines.push(`    At         ${recovery.lastEventAt ?? "unknown"}`);
    lines.push(`    Session    ${recovery.sessionId ?? "unknown"}`);
    lines.push(`    Thread     ${recovery.threadId ?? "unknown"}`);
    lines.push(`    Command    ${recovery.suggestedCommand}`);
    lines.push("");
  }

  // Last error
  if (snapshot.lastError) {
    lines.push(apply(red(`  ✗ ${snapshot.lastError}`)));
    lines.push("");
  }

  for (const warning of snapshot.warnings ?? []) {
    lines.push(apply(yellow(`  ⚠ ${warning}`)));
  }
  if ((snapshot.warnings?.length ?? 0) > 0) {
    lines.push("");
  }

  // Token usage
  if (snapshot.codexTotals) {
    const tokenDelta = resolveProjectTokenDelta(snapshot);
    const tokenStr = apply(
      `Tokens: ${formatTokenPair(tokenDelta, snapshot.codexTotals.totalTokens)} total`
    );
    lines.push(`  ${tokenStr}`);
  } else {
    lines.push("  Tokens: 0 / 0 total");
  }

  return lines.join("\n");
}

function parseStatusArgs(args: string[]): {
  watch: boolean;
  error?: string;
} {
  const parsed: { watch: boolean; error?: string } = {
    watch: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--watch" || arg === "-w") {
      parsed.watch = true;
      continue;
    }
    if (arg?.startsWith("-")) {
      parsed.error = `Unknown option '${arg}'`;
      return parsed;
    }
  }

  return parsed;
}

async function readStatusSnapshot(
  runtimeRoot: string,
  projectId: string
): Promise<ProjectStatusSnapshot | null> {
  for (const statusPath of [
    join(runtimeRoot, "status.json"),
    join(runtimeRoot, "projects", projectId, "status.json"),
  ]) {
    try {
      const content = await readFile(statusPath, "utf-8");
      return JSON.parse(content) as ProjectStatusSnapshot;
    } catch {
      // Try the next known runtime layout.
    }
  }
  return null;
}

const handler = async (
  args: string[],
  options: GlobalOptions
): Promise<void> => {
  if (rejectRemovedProjectId(args)) {
    return;
  }
  const parsed = parseStatusArgs(args);
  if (parsed.error) {
    writeCliError({
      code: "invalid_arguments",
      message: parsed.error,
      usage: `Usage: gh-symphony ${options.invocation === "project" ? "project" : "repo"} status [--watch]`,
      json: options.json,
      exitCode: 2,
    });
    return;
  }

  const projectConfig = await resolveManagedProjectConfig({
    configDir: options.configDir,
    requestedProjectId: options.projectId,
    json: options.json,
  });
  if (!projectConfig) {
    handleMissingManagedProjectConfig({ json: options.json });
    return;
  }

  const runtimeRoot = resolveRuntimeRoot(options.configDir);
  const projectId = projectConfig.projectId;
  const directory = join(runtimeRoot, "projects", projectId, "lifecycle");
  if (parsed.watch) {
    const isTTY = process.stdout.isTTY === true;
    let terminalWidth = process.stdout.columns ?? 115;
    let runPromise: Promise<void> | null = null;

    const run = async () => {
      const snapshot = await readStatusSnapshot(runtimeRoot, projectId);
      const lifecycle = lifecycleStatus(directory);
      const runtimeStatus = await resolveRuntimeStatus({
        configDir: options.configDir,
        projectId,
        workspaceDir: projectConfig.workspaceDir,
        snapshot,
      });
      if (options.json || !isTTY) {
        process.stdout.write(
          JSON.stringify(
            snapshot
              ? {
                  ...withDaemonRunning(snapshot, runtimeStatus.daemonRunning),
                  ...lifecycle,
                }
              : { daemonRunning: runtimeStatus.daemonRunning, ...lifecycle },
            null,
            2
          ) + "\n"
        );
      } else {
        if (!snapshot) {
          process.stdout.write(
            clearScreen() +
              renderLifecycle(lifecycle) +
              "Unable to read status snapshot.\n"
          );
          return;
        }
        process.stdout.write(
          clearScreen() +
            renderLifecycle(lifecycle) +
            renderDashboard([snapshot], {
              terminalWidth,
              noColor: options.noColor,
              runtimeStatus: {
                ...runtimeStatus,
                lastTickLabel: relativeTime(snapshot.lastTickAt),
              },
            }) +
            "\n" +
            renderOtlpStatus(
              (
                snapshot as ProjectStatusSnapshot & {
                  telemetry?: Parameters<typeof renderOtlpStatus>[0];
                }
              ).telemetry
            ).join("\n") +
            "\n"
        );
      }
    };
    const tick = () => {
      if (runPromise) {
        return;
      }
      runPromise = run().finally(() => {
        runPromise = null;
      });
    };

    if (isTTY) {
      process.stdout.write(hideCursor());
    }

    tick();
    await runPromise;
    const interval = setInterval(tick, 2000);

    process.on("SIGWINCH", () => {
      terminalWidth = process.stdout.columns ?? terminalWidth;
    });

    const shutdown = () => {
      clearInterval(interval);
      process.stdout.write(showCursor() + "\n");
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    await new Promise(() => {});
  }

  // Single status query
  const snapshot = await readStatusSnapshot(runtimeRoot, projectId);
  const lifecycle = lifecycleStatus(directory);
  if (snapshot) {
    const runtimeStatus = await resolveRuntimeStatus({
      configDir: options.configDir,
      projectId,
      workspaceDir: projectConfig.workspaceDir,
      snapshot,
    });
    if (options.json) {
      process.stdout.write(
        JSON.stringify(
          {
            ...withDaemonRunning(snapshot, runtimeStatus.daemonRunning),
            ...lifecycle,
          },
          null,
          2
        ) + "\n"
      );
    } else {
      process.stdout.write(
        renderLifecycle(lifecycle) +
          renderLegacyStatus(
            snapshot,
            options.noColor,
            runtimeStatus,
            options.invocation === "project"
              ? "gh-symphony project start"
              : "gh-symphony project start --project-dir <path>"
          ) +
          "\n"
      );
    }
  } else {
    const runtimeStatus = await resolveRuntimeStatus({
      configDir: options.configDir,
      projectId,
      workspaceDir: projectConfig.workspaceDir,
      snapshot: null,
    });
    if (options.json) {
      process.stdout.write(
        JSON.stringify(
          {
            ...lifecycle,
            daemonRunning: runtimeStatus.daemonRunning,
            error: {
              code: "status_snapshot_unavailable",
              message: "Unable to read status snapshot.",
            },
          },
          null,
          2
        ) + "\n"
      );
      process.exitCode = 1;
    } else {
      if (renderLifecycle(lifecycle))
        process.stdout.write(renderLifecycle(lifecycle));
      writeCliError({
        code: "status_snapshot_unavailable",
        message: "Unable to read status snapshot.",
      });
    }
  }
};

export default handler;
