/**
 * Builds a machine-readable `ProjectStatusSnapshot` from orchestration state.
 *
 * This centralizes snapshot construction so the orchestrator service and any
 * future status surface consumers use consistent logic for deriving health,
 * active runs, retry queue, and aggregate summary fields.
 */

import type {
  IncompleteTurnRecoveryInfo,
  OrchestratorRunRecord,
  OrchestratorProjectConfig,
  ProjectStatusSnapshot,
  WorkflowResolution,
} from "../contracts/status-surface.js";
import { aggregateTokenUsage } from "./run-accounting.js";
import type { IssueWorkspaceRecord } from "../domain/issue.js";

export type SnapshotInput = {
  project: OrchestratorProjectConfig;
  activeRuns: OrchestratorRunRecord[];
  heldIssues?: ProjectStatusSnapshot["heldIssues"];
  allRuns?: OrchestratorRunRecord[];
  summary: {
    dispatched: number;
    suppressed: number;
    recovered: number;
    skipped?: number;
  };
  lastTickAt: string;
  lastError: string | null;
  rateLimits?: Record<string, unknown> | null;
  effectivePollIntervalMs?: number;
  dispatchSuppressedUntil?: string | null;
  issueWorkspaces?: readonly IssueWorkspaceRecord[];
  warnings?: string[];
  workflowResolution?: WorkflowResolution | null;
  workflowSourceIdentity?: NonNullable<
    ProjectStatusSnapshot["workflow"]
  >["source"];
};

/**
 * Construct a `ProjectStatusSnapshot` from reconciliation state.
 *
 * Active runs are partitioned into active execution rows and retry queue rows.
 * Health is derived from the presence of errors and active runs.
 */
export function buildProjectSnapshot(
  input: SnapshotInput
): ProjectStatusSnapshot {
  const {
    project,
    activeRuns,
    allRuns,
    summary,
    lastTickAt,
    lastError,
    rateLimits,
    effectivePollIntervalMs,
    dispatchSuppressedUntil,
    issueWorkspaces,
    warnings,
    workflowResolution,
    workflowSourceIdentity,
  } = input;
  const runs = allRuns ?? activeRuns;
  const cumulativeTokenUsageByIssue = aggregateTokenUsageBy(
    runs,
    (run) => run.issueId
  );
  const workflow = workflowResolution?.workflow;
  const limits = new Map(
    Object.entries(workflow?.agent.maxConcurrentAgentsByRuntime ?? {})
  );
  const counts = new Map<string, number>();
  for (const profile of [
    "default",
    ...Object.keys(workflow?.runtimeProfiles ?? {}),
    ...limits.keys(),
  ]) {
    counts.set(profile, 0);
  }
  for (const run of activeRuns) {
    const profile = run.runtimeProfile ?? "default";
    counts.set(
      profile,
      (counts.get(profile) ?? 0) + (run.status === "running" ? 1 : 0)
    );
  }

  return {
    repository: project.repository,
    tracker: {
      adapter: project.tracker.adapter,
      bindingId: project.tracker.bindingId,
      settings: project.tracker.settings,
    },
    lastTickAt,
    ...(workflowResolution
      ? {
          workflow: {
            revision: workflowResolution.revision,
            loadedAt: workflowResolution.loadedAt,
            isValid: workflowResolution.isValid,
            usedLastKnownGood: workflowResolution.usedLastKnownGood,
            ...(workflowSourceIdentity
              ? { source: workflowSourceIdentity }
              : {}),
          },
        }
      : {}),
    warnings: warnings ?? [],
    health: lastError ? "degraded" : activeRuns.length > 0 ? "running" : "idle",
    summary: {
      dispatched: summary.dispatched,
      suppressed: summary.suppressed,
      recovered: summary.recovered,
      skipped: summary.skipped ?? 0,
      activeRuns: activeRuns.length,
    },
    runtimeSlots: Object.fromEntries(
      Array.from(counts, ([profile, running]) => [
        profile,
        { running, limit: limits.get(profile) ?? null },
      ])
    ),
    heldIssues: input.heldIssues ?? [],
    tokenTotalsByModel: Object.fromEntries(
      aggregateTokenUsageBy(runs, (run) => run.model ?? "unknown")
    ),
    activeRuns: activeRuns.map((run) => ({
      runId: run.runId,
      runtimeProfile: run.runtimeProfile ?? "default",
      runtimeKind: run.runtimeKind ?? null,
      model: run.model ?? null,
      issueIdentifier: run.issueIdentifier,
      issueUrl: run.issueUrl ?? null,
      issueWorkspaceKey: run.issueWorkspaceKey ?? null,
      issueState: run.issueState,
      status: run.status,
      retryKind: run.retryKind,
      port: run.port,
      environmentDigest: run.environmentDigest ?? null,
      runtimeSession: run.runtimeSession ?? null,
      // New fields from live worker data
      processId: run.processId ?? null,
      turnCount: run.turnCount,
      startedAt: run.startedAt ?? null,
      lastEvent: run.lastEvent ?? null,
      lastEventAt: run.lastEventAt ?? null,
      executionPhase: run.executionPhase ?? null,
      runPhase: run.runPhase ?? null,
      unpublishedWorktree: run.unpublishedWorktree ?? null,
      tokenUsage: attachCumulativeTokenUsage(
        run.tokenUsage,
        cumulativeTokenUsageByIssue.get(run.issueId)
      ),
    })),
    issueWorkspaces: (issueWorkspaces ?? []).map((workspace) => ({
      issueIdentifier: workspace.issueIdentifier,
      workspaceKey: workspace.workspaceKey,
      status: workspace.status,
      unpublishedWorktree: workspace.unpublishedWorktree ?? null,
    })),
    retryQueue: activeRuns
      .filter(
        (run) =>
          run.trackerRateLimited || (run.status === "retrying" && run.retryKind)
      )
      .map((run) => ({
        runId: run.runId,
        issueId: run.issueId,
        issueIdentifier: run.issueIdentifier,
        issueUrl: run.issueUrl ?? null,
        attempt: run.attempt,
        ...(run.trackerRateLimited ? { trackerRateLimited: true } : {}),
        error: run.trackerRateLimited
          ? "Waiting for tracker rate limit reset"
          : run.lastError,
        retryKind: run.retryKind ?? "continuation",
        nextRetryAt: run.nextRetryAt,
      })),
    recovery: findLatestRecovery(
      [...(allRuns ?? []), ...activeRuns],
      issueWorkspaces ?? []
    ),
    lastError,
    codexTotals: aggregateTokenUsage(runs, lastTickAt),
    rateLimits: rateLimits ?? null,
    ...(effectivePollIntervalMs === undefined
      ? {}
      : { effectivePollIntervalMs }),
    dispatchSuppressedUntil: dispatchSuppressedUntil ?? null,
  };
}

function findLatestRecovery(
  runs: OrchestratorRunRecord[],
  issueWorkspaces: readonly IssueWorkspaceRecord[]
): ProjectStatusSnapshot["recovery"] {
  return (
    [...runs]
      .filter((run) => isUnresolvedRecoveryRun(run, runs, issueWorkspaces))
      .sort((left, right) => {
        const leftTime = new Date(left.updatedAt).getTime();
        const rightTime = new Date(right.updatedAt).getTime();
        return rightTime - leftTime;
      })
      .find((run) => run.recovery)?.recovery ?? null
  );
}

function isUnresolvedRecoveryRun(
  run: OrchestratorRunRecord,
  runs: OrchestratorRunRecord[],
  issueWorkspaces: readonly IssueWorkspaceRecord[]
): boolean {
  if (!run.recovery) {
    return false;
  }

  if (!isRecoveryWorkspaceActionable(run, run.recovery, issueWorkspaces)) {
    return false;
  }

  if (
    run.status === "suppressed" &&
    runs.some(
      (candidate) =>
        candidate.runId !== run.runId &&
        candidate.retryKind === "recovery" &&
        candidate.recovery?.runId === run.recovery?.runId &&
        new Date(candidate.updatedAt).getTime() >
          new Date(run.updatedAt).getTime() &&
        candidate.status !== "running" &&
        candidate.status !== "retrying"
    )
  ) {
    return false;
  }

  return (
    run.status === "suppressed" ||
    (run.retryKind === "recovery" &&
      (run.status === "running" || run.status === "retrying"))
  );
}

export function isRecoveryWorkspaceActionable(
  run: OrchestratorRunRecord,
  recovery: IncompleteTurnRecoveryInfo,
  issueWorkspaces: readonly IssueWorkspaceRecord[]
): boolean {
  const workspaceRecord = findRecoveryWorkspaceRecord(
    run,
    recovery,
    issueWorkspaces
  );

  return !workspaceRecord || workspaceRecord.status === "active";
}

function findRecoveryWorkspaceRecord(
  run: OrchestratorRunRecord,
  recovery: IncompleteTurnRecoveryInfo,
  issueWorkspaces: readonly IssueWorkspaceRecord[]
): IssueWorkspaceRecord | null {
  const projectWorkspaces = issueWorkspaces.filter(
    (workspace) => workspace.projectId === run.projectId
  );

  if (run.issueWorkspaceKey) {
    const byKey = projectWorkspaces.find(
      (workspace) => workspace.workspaceKey === run.issueWorkspaceKey
    );
    if (byKey) {
      return byKey;
    }
  }

  const byPath = projectWorkspaces.find(
    (workspace) =>
      workspace.repositoryPath === recovery.workspacePath ||
      workspace.workspacePath === recovery.workspacePath
  );
  if (byPath) {
    return byPath;
  }

  const bySubject = projectWorkspaces.find(
    (workspace) => workspace.issueSubjectId === run.issueSubjectId
  );
  if (bySubject) {
    return bySubject;
  }

  return (
    projectWorkspaces.find(
      (workspace) => workspace.issueIdentifier === recovery.issueIdentifier
    ) ?? null
  );
}

function aggregateTokenUsageBy(
  runs: OrchestratorRunRecord[],
  keyFor: (run: OrchestratorRunRecord) => string
): Map<string, NonNullable<OrchestratorRunRecord["tokenUsage"]>> {
  const totals = new Map<
    string,
    NonNullable<OrchestratorRunRecord["tokenUsage"]>
  >();

  for (const run of runs) {
    if (!run.tokenUsage) {
      continue;
    }

    const key = keyFor(run);
    const current = totals.get(key) ?? {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    };
    current.inputTokens += run.tokenUsage.inputTokens;
    current.outputTokens += run.tokenUsage.outputTokens;
    current.totalTokens += run.tokenUsage.totalTokens;
    totals.set(key, current);
  }

  return totals;
}

function attachCumulativeTokenUsage(
  tokenUsage: OrchestratorRunRecord["tokenUsage"] | undefined,
  cumulative: OrchestratorRunRecord["tokenUsage"] | undefined
): OrchestratorRunRecord["tokenUsage"] | undefined {
  if (!tokenUsage) {
    return undefined;
  }

  return {
    ...tokenUsage,
    cumulativeInputTokens: cumulative?.inputTokens ?? tokenUsage.inputTokens,
    cumulativeOutputTokens: cumulative?.outputTokens ?? tokenUsage.outputTokens,
    cumulativeTotalTokens: cumulative?.totalTokens ?? tokenUsage.totalTokens,
  };
}
