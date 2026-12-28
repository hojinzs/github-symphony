import { describe, it, expect } from "vitest";
import { buildProjectMetricProjection } from "./metric-projection.js";
import {
  buildProjectSnapshot,
  type SnapshotInput,
} from "./snapshot-builder.js";
import type {
  OrchestratorProjectConfig,
  OrchestratorRunRecord,
} from "../contracts/status-surface.js";
import type { IssueWorkspaceRecord } from "../domain/issue.js";
import { DEFAULT_WORKFLOW_DEFINITION } from "../workflow/config.js";

/**
 * Helper to create a minimal OrchestratorProjectConfig for testing
 */
function mockProject(
  overrides?: Partial<OrchestratorProjectConfig>
): OrchestratorProjectConfig {
  return {
    projectId: "tenant-123",
    slug: "test-tenant",
    workspaceDir: "/tmp/runtime",
    repository: {
      owner: "acme",
      name: "platform",
      cloneUrl: "https://github.com/acme/platform.git",
    },
    tracker: {
      adapter: "github",
      bindingId: "binding-456",
    },
    ...overrides,
  };
}

/**
 * Helper to create a minimal OrchestratorRunRecord for testing
 */
function mockRun(
  overrides?: Partial<OrchestratorRunRecord>
): OrchestratorRunRecord {
  return {
    runId: "run-001",
    projectId: "tenant-123",
    projectSlug: "test-tenant",
    issueId: "issue-001",
    issueSubjectId: "subject-001",
    issueIdentifier: "acme/platform#42",
    issueUrl: "https://github.com/acme/platform/issues/42",
    issueState: "In Progress",
    repository: {
      owner: "acme",
      name: "platform",
      cloneUrl: "https://github.com/acme/platform.git",
    },
    status: "running",
    attempt: 1,
    processId: 12345,
    port: 5000,
    workingDirectory: "/tmp/work",
    issueWorkspaceKey: "key-001",
    workspaceRuntimeDir: "/tmp/runtime",
    workflowPath: "WORKFLOW.md",
    retryKind: null,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:05:00Z",
    startedAt: "2024-01-01T00:01:00Z",
    completedAt: null,
    lastError: null,
    nextRetryAt: null,
    ...overrides,
  };
}

function mockIssueWorkspace(
  overrides?: Partial<IssueWorkspaceRecord>
): IssueWorkspaceRecord {
  return {
    workspaceKey: "key-001",
    projectId: "tenant-123",
    adapter: "github",
    issueSubjectId: "subject-001",
    issueIdentifier: "acme/platform#42",
    workspacePath: "/tmp/workspace",
    repositoryPath: "/tmp/work/repository",
    status: "active",
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    lastError: null,
    ...overrides,
  };
}

describe("buildProjectSnapshot", () => {
  it("groups retained usage by model and counts only running slots", () => {
    const tokenUsage = { inputTokens: 2, outputTokens: 3, totalTokens: 5 };
    const first = mockRun({
      runtimeProfile: "default",
      runtimeKind: "codex-app-server",
      model: "alpha",
      tokenUsage,
    });
    const second = mockRun({
      runId: "other",
      runtimeProfile: "review",
      runtimeKind: "claude-print",
      model: "beta",
      tokenUsage,
    });
    const retry = mockRun({
      runId: "retry",
      status: "retrying",
      model: "alpha",
      tokenUsage,
    });
    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [first, second, retry],
      allRuns: [
        first,
        second,
        retry,
        mockRun({
          runId: "past",
          status: "succeeded",
          model: "beta",
          tokenUsage,
        }),
      ],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: first.updatedAt,
      lastError: null,
      workflowResolution: {
        workflowPath: "/tmp/WORKFLOW.md",
        workflow: {
          ...DEFAULT_WORKFLOW_DEFINITION,
          agent: {
            ...DEFAULT_WORKFLOW_DEFINITION.agent,
            maxConcurrentAgentsByRuntime: { default: 2, review: 1, idle: 3 },
          },
        },
        lifecycle: DEFAULT_WORKFLOW_DEFINITION.lifecycle,
        promptTemplate: DEFAULT_WORKFLOW_DEFINITION.promptTemplate,
        agentCommand: DEFAULT_WORKFLOW_DEFINITION.agentCommand,
        hookPath: "",
        revision: "sha256:123456789abc",
        loadedAt: "2026-08-26T12:00:00.000Z",
        isValid: true,
        usedLastKnownGood: false,
        validationError: null,
      },
    });
    expect(snapshot.activeRuns[1]).toMatchObject({
      runtimeProfile: "review",
      runtimeKind: "claude-print",
      model: "beta",
    });
    expect(snapshot.runtimeSlots).toEqual({
      default: { running: 1, limit: 2 },
      review: { running: 1, limit: 1 },
      idle: { running: 0, limit: 3 },
    });
    const pair = { inputTokens: 4, outputTokens: 6, totalTokens: 10 };
    expect(snapshot.tokenTotalsByModel).toEqual({ alpha: pair, beta: pair });
    expect(snapshot.codexTotals?.totalTokens).toBe(20);
  });

  it("keeps legacy usage and an uncapped default slot without inferring a model", () => {
    const tokenUsage = { inputTokens: 1, outputTokens: 2, totalTokens: 3 };
    const run = mockRun({ tokenUsage });
    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: run.updatedAt,
      lastError: null,
    });
    expect(snapshot.runtimeSlots).toEqual({
      default: { running: 1, limit: null },
    });
    expect(snapshot.activeRuns[0]).toMatchObject({
      runtimeProfile: "default",
      runtimeKind: null,
      model: null,
      tokenUsage,
    });
    expect(snapshot.tokenTotalsByModel).toEqual({ unknown: tokenUsage });
    expect(snapshot.codexTotals).toMatchObject(tokenUsage);
  });

  it("exposes the workflow revision applied during the snapshot tick", () => {
    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [],
      summary: { dispatched: 0, suppressed: 0, recovered: 0 },
      lastTickAt: "2026-08-26T12:00:00.000Z",
      lastError: null,
      workflowResolution: {
        workflowPath: "/tmp/WORKFLOW.md",
        workflow: DEFAULT_WORKFLOW_DEFINITION,
        lifecycle: DEFAULT_WORKFLOW_DEFINITION.lifecycle,
        promptTemplate: DEFAULT_WORKFLOW_DEFINITION.promptTemplate,
        agentCommand: DEFAULT_WORKFLOW_DEFINITION.agentCommand,
        hookPath: "",
        revision: "sha256:123456789abc",
        loadedAt: "2026-08-26T12:00:00.000Z",
        isValid: true,
        usedLastKnownGood: false,
        validationError: null,
      },
      workflowSourceIdentity: {
        path: "/projects/acme/WORKFLOW.md",
        relationship: "stale-copy",
        contentRevision: "sha256:aaaaaaaaaaaa",
        repositoryPath: "/repos/acme/WORKFLOW.md",
        repositoryRef: "main",
        repositoryCommit: "1111111111111111111111111111111111111111",
        repositoryRevision: "sha256:bbbbbbbbbbbb",
        matchedRepositoryCommit: "0000000000000000000000000000000000000000",
      },
    });

    expect(snapshot.workflow).toEqual({
      revision: "sha256:123456789abc",
      loadedAt: "2026-08-26T12:00:00.000Z",
      isValid: true,
      usedLastKnownGood: false,
      source: {
        path: "/projects/acme/WORKFLOW.md",
        relationship: "stale-copy",
        contentRevision: "sha256:aaaaaaaaaaaa",
        repositoryPath: "/repos/acme/WORKFLOW.md",
        repositoryRef: "main",
        repositoryCommit: "1111111111111111111111111111111111111111",
        repositoryRevision: "sha256:bbbbbbbbbbbb",
        matchedRepositoryCommit: "0000000000000000000000000000000000000000",
      },
    });
  });
  it("returns idle health when no active runs and no error", () => {
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [],
      summary: { dispatched: 0, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.health).toBe("idle");
    expect(snapshot.activeRuns).toHaveLength(0);
    expect(snapshot.retryQueue).toHaveLength(0);
    expect(snapshot.summary.activeRuns).toBe(0);
    expect(snapshot.workflow).toBeUndefined();
  });

  it("returns running health when active runs present", () => {
    const run = mockRun({ status: "running", executionPhase: "planning" });
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.health).toBe("running");
    expect(snapshot.activeRuns).toHaveLength(1);
    expect(snapshot.activeRuns[0].runId).toBe("run-001");
    expect(snapshot.activeRuns[0].issueIdentifier).toBe("acme/platform#42");
    expect(snapshot.activeRuns[0].issueUrl).toBe(
      "https://github.com/acme/platform/issues/42"
    );
    expect(snapshot.activeRuns[0].executionPhase).toBe("planning");
    expect(snapshot.summary.activeRuns).toBe(1);
  });

  it("returns degraded health when lastError is present", () => {
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [],
      summary: { dispatched: 0, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: "Worker process crashed unexpectedly",
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.health).toBe("degraded");
    expect(snapshot.lastError).toBe("Worker process crashed unexpectedly");
  });

  it("prioritizes degraded over running when both error and active runs present", () => {
    const run = mockRun({ status: "running" });
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: "Critical error occurred",
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.health).toBe("degraded");
  });

  it("partitions retrying runs into retryQueue", () => {
    const runningRun = mockRun({
      runId: "run-001",
      status: "running",
      retryKind: null,
    });
    const retryingRun = mockRun({
      runId: "run-002",
      status: "retrying",
      retryKind: "failure",
      nextRetryAt: "2024-01-01T00:15:00Z",
      lastError: "worker failed",
    });
    const anotherRetrying = mockRun({
      runId: "run-003",
      status: "retrying",
      retryKind: "recovery",
      nextRetryAt: "2024-01-01T00:20:00Z",
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [runningRun, retryingRun, anotherRetrying],
      summary: { dispatched: 3, suppressed: 0, recovered: 1 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.activeRuns).toHaveLength(3);
    expect(snapshot.retryQueue).toHaveLength(2);
    expect(snapshot.retryQueue[0].runId).toBe("run-002");
    expect(snapshot.retryQueue[0].issueUrl).toBe(
      "https://github.com/acme/platform/issues/42"
    );
    expect(snapshot.retryQueue[0]).toMatchObject({
      issueId: "issue-001",
      attempt: 1,
      error: "worker failed",
    });
    expect(snapshot.retryQueue[0].retryKind).toBe("failure");
    expect(snapshot.retryQueue[1].runId).toBe("run-003");
    expect(snapshot.retryQueue[1].retryKind).toBe("recovery");
  });

  it("aggregates token usage across multiple runs", () => {
    const run1 = mockRun({
      runId: "run-001",
      tokenUsage: {
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
      },
      startedAt: "2024-01-01T00:00:00Z",
      completedAt: "2024-01-01T00:05:00Z",
    });
    const run2 = mockRun({
      runId: "run-002",
      createdAt: "2024-01-01T00:06:00Z",
      tokenUsage: {
        inputTokens: 2000,
        outputTokens: 1000,
        totalTokens: 3000,
      },
      startedAt: "2024-01-01T00:06:00Z",
      completedAt: null,
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run1, run2],
      allRuns: [run1, run2],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.codexTotals!.inputTokens).toBe(3000);
    expect(snapshot.codexTotals!.outputTokens).toBe(1500);
    expect(snapshot.codexTotals!.totalTokens).toBe(4500);
    expect(snapshot.codexTotals!.secondsRunning).toBe(540);
  });

  it("handles runs with missing tokenUsage gracefully", () => {
    const runWithTokens = mockRun({
      runId: "run-001",
      tokenUsage: {
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
      },
    });
    const runWithoutTokens = mockRun({
      runId: "run-002",
      tokenUsage: undefined,
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [runWithTokens, runWithoutTokens],
      allRuns: [runWithTokens, runWithoutTokens],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.codexTotals!.inputTokens).toBe(1000);
    expect(snapshot.codexTotals!.outputTokens).toBe(500);
    expect(snapshot.codexTotals!.totalTokens).toBe(1500);
  });

  it("handles runs with missing runtimeSession gracefully", () => {
    const runWithSession = mockRun({
      runId: "run-001",
      runtimeSession: {
        sessionId: "session-001",
        threadId: "thread-001",
        status: "active",
        startedAt: "2024-01-01T00:00:00Z",
        updatedAt: "2024-01-01T00:05:00Z",
        exitClassification: null,
      },
    });
    const runWithoutSession = mockRun({
      runId: "run-002",
      runtimeSession: undefined,
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [runWithSession, runWithoutSession],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    // Verify no crash when runs have/lack runtimeSession
    expect(snapshot.activeRuns).toHaveLength(2);
  });

  it("exposes repository and tracker metadata in snapshot", () => {
    const project = mockProject({
      repository: {
        owner: "octo",
        name: "repo",
        cloneUrl: "https://github.com/octo/repo.git",
      },
      tracker: {
        adapter: "github",
        bindingId: "custom-binding",
        settings: {
          projectId: "PVT_project_123",
        },
      },
    });

    const input: SnapshotInput = {
      project,
      activeRuns: [],
      summary: { dispatched: 0, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot).not.toHaveProperty("projectId");
    expect(snapshot).not.toHaveProperty("slug");
    expect(snapshot.repository).toEqual({
      owner: "octo",
      name: "repo",
      cloneUrl: "https://github.com/octo/repo.git",
    });
    expect(snapshot.tracker.adapter).toBe("github");
    expect(snapshot.tracker.bindingId).toBe("custom-binding");
    expect(snapshot.tracker.settings).toEqual({
      projectId: "PVT_project_123",
    });
  });

  it("includes summary counts in snapshot", () => {
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [],
      summary: { dispatched: 5, suppressed: 2, recovered: 1, skipped: 3 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.summary.dispatched).toBe(5);
    expect(snapshot.summary.suppressed).toBe(2);
    expect(snapshot.summary.recovered).toBe(1);
    expect(snapshot.summary.skipped).toBe(3);
  });

  it("surfaces the latest incomplete-turn dirty-workspace recovery", () => {
    const olderRun = mockRun({
      runId: "run-old",
      status: "suppressed",
      updatedAt: "2024-01-01T00:05:00Z",
      recovery: {
        kind: "incomplete-turn-dirty-workspace",
        runId: "run-old",
        issueId: "issue-001",
        issueIdentifier: "acme/platform#42",
        workspacePath: "/tmp/work/old",
        dirtyFiles: ["old.txt"],
        lastEvent: "heartbeat",
        lastEventAt: "2024-01-01T00:04:00Z",
        sessionId: "session-old",
        threadId: "thread-old",
        suggestedCommand: "cd /tmp/work/old && git status --short && git diff",
        detectedAt: "2024-01-01T00:05:00Z",
      },
    });
    const latestRun = mockRun({
      runId: "run-new",
      status: "suppressed",
      updatedAt: "2024-01-01T00:07:00Z",
      recovery: {
        kind: "incomplete-turn-dirty-workspace",
        runId: "run-new",
        issueId: "issue-002",
        issueIdentifier: "acme/platform#43",
        workspacePath: "/tmp/work/new",
        dirtyFiles: ["new.txt"],
        lastEvent: "heartbeat",
        lastEventAt: "2024-01-01T00:06:30Z",
        sessionId: "session-new",
        threadId: "thread-new",
        suggestedCommand: "cd /tmp/work/new && git status --short && git diff",
        detectedAt: "2024-01-01T00:07:00Z",
      },
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [],
      allRuns: [olderRun, latestRun],
      summary: { dispatched: 0, suppressed: 1, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    });

    expect(snapshot.recovery).toEqual(latestRun.recovery);
  });

  it("does not surface incomplete-turn recovery for a removed issue workspace", () => {
    const run = mockRun({
      runId: "run-removed",
      status: "suppressed",
      issueWorkspaceKey: "key-removed",
      updatedAt: "2024-01-01T00:07:00Z",
      recovery: {
        kind: "incomplete-turn-dirty-workspace",
        runId: "run-removed",
        issueId: "issue-001",
        issueIdentifier: "acme/platform#42",
        workspacePath: "/tmp/work/removed-repository",
        dirtyFiles: ["partial.txt"],
        lastEvent: "heartbeat",
        lastEventAt: "2024-01-01T00:06:30Z",
        sessionId: "session-removed",
        threadId: "thread-removed",
        suggestedCommand:
          "cd /tmp/work/removed-repository && git status --short && git diff",
        detectedAt: "2024-01-01T00:07:00Z",
      },
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [],
      allRuns: [run],
      issueWorkspaces: [
        mockIssueWorkspace({
          workspaceKey: "key-removed",
          repositoryPath: "/tmp/work/removed-repository",
          status: "removed",
        }),
      ],
      summary: { dispatched: 0, suppressed: 1, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    });

    expect(snapshot.recovery).toBeNull();
  });

  it("surfaces incomplete-turn recovery for an active issue workspace", () => {
    const run = mockRun({
      runId: "run-active",
      status: "suppressed",
      issueWorkspaceKey: "key-active",
      updatedAt: "2024-01-01T00:07:00Z",
      recovery: {
        kind: "incomplete-turn-dirty-workspace",
        runId: "run-active",
        issueId: "issue-001",
        issueIdentifier: "acme/platform#42",
        workspacePath: "/tmp/work/active-repository",
        dirtyFiles: ["partial.txt"],
        lastEvent: "heartbeat",
        lastEventAt: "2024-01-01T00:06:30Z",
        sessionId: "session-active",
        threadId: "thread-active",
        suggestedCommand:
          "cd /tmp/work/active-repository && git status --short && git diff",
        detectedAt: "2024-01-01T00:07:00Z",
      },
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [],
      allRuns: [run],
      issueWorkspaces: [
        mockIssueWorkspace({
          workspaceKey: "key-active",
          repositoryPath: "/tmp/work/active-repository",
          status: "active",
        }),
      ],
      summary: { dispatched: 0, suppressed: 1, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    });

    expect(snapshot.recovery).toEqual(run.recovery);
  });

  it("does not surface stale recovery after the recovery run completes", () => {
    const suppressedRun = mockRun({
      runId: "run-suppressed",
      status: "suppressed",
      updatedAt: "2024-01-01T00:05:00Z",
      recovery: {
        kind: "incomplete-turn-dirty-workspace",
        runId: "run-suppressed",
        issueId: "issue-001",
        issueIdentifier: "acme/platform#42",
        workspacePath: "/tmp/work/recovered",
        dirtyFiles: ["partial.txt"],
        lastEvent: "heartbeat",
        lastEventAt: "2024-01-01T00:04:00Z",
        sessionId: "session-old",
        threadId: "thread-old",
        suggestedCommand:
          "cd /tmp/work/recovered && git status --short && git diff",
        detectedAt: "2024-01-01T00:05:00Z",
      },
    });
    const completedRecoveryRun = mockRun({
      runId: "run-recovery",
      status: "succeeded",
      retryKind: "recovery",
      updatedAt: "2024-01-01T00:07:00Z",
      recovery: suppressedRun.recovery,
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [],
      allRuns: [suppressedRun, completedRecoveryRun],
      summary: { dispatched: 1, suppressed: 1, recovered: 1 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    });

    expect(snapshot.recovery).toBeNull();
  });

  it("chooses the newest unresolved recovery deterministically", () => {
    const olderRunningRun = mockRun({
      runId: "run-old",
      status: "running",
      retryKind: "recovery",
      updatedAt: "2024-01-01T00:05:00Z",
      recovery: {
        kind: "incomplete-turn-dirty-workspace",
        runId: "run-old",
        issueId: "issue-001",
        issueIdentifier: "acme/platform#42",
        workspacePath: "/tmp/work/old",
        dirtyFiles: ["old.txt"],
        lastEvent: "heartbeat",
        lastEventAt: "2024-01-01T00:04:00Z",
        sessionId: "session-old",
        threadId: "thread-old",
        suggestedCommand: "cd /tmp/work/old && git status --short && git diff",
        detectedAt: "2024-01-01T00:05:00Z",
      },
    });
    const latestRetryingRun = mockRun({
      runId: "run-new",
      status: "retrying",
      retryKind: "recovery",
      updatedAt: "2024-01-01T00:07:00Z",
      recovery: {
        kind: "incomplete-turn-dirty-workspace",
        runId: "run-new",
        issueId: "issue-002",
        issueIdentifier: "acme/platform#43",
        workspacePath: "/tmp/work/new",
        dirtyFiles: ["new.txt"],
        lastEvent: "heartbeat",
        lastEventAt: "2024-01-01T00:06:30Z",
        sessionId: "session-new",
        threadId: "thread-new",
        suggestedCommand: "cd /tmp/work/new && git status --short && git diff",
        detectedAt: "2024-01-01T00:07:00Z",
      },
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [olderRunningRun, latestRetryingRun],
      allRuns: [],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    });

    expect(snapshot.recovery).toEqual(latestRetryingRun.recovery);
  });

  it("uses allRuns for token aggregation when provided, falls back to activeRuns", () => {
    const activeRun = mockRun({
      runId: "run-001",
      status: "running",
      tokenUsage: {
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
      },
    });
    const completedRun = mockRun({
      runId: "run-002",
      status: "succeeded",
      tokenUsage: {
        inputTokens: 2000,
        outputTokens: 1000,
        totalTokens: 3000,
      },
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [activeRun],
      allRuns: [activeRun, completedRun],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    // Should aggregate from allRuns, not just activeRuns
    expect(snapshot.codexTotals!.inputTokens).toBe(3000);
    expect(snapshot.codexTotals!.outputTokens).toBe(1500);
    expect(snapshot.codexTotals!.totalTokens).toBe(4500);
  });

  it("falls back to activeRuns for token aggregation when allRuns not provided", () => {
    const run = mockRun({
      tokenUsage: {
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
      },
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      // allRuns not provided
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.codexTotals!.inputTokens).toBe(1000);
    expect(snapshot.codexTotals!.outputTokens).toBe(500);
    expect(snapshot.codexTotals!.totalTokens).toBe(1500);
  });

  it("handles rateLimits when provided", () => {
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [],
      summary: { dispatched: 0, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
      rateLimits: {
        remaining: 4500,
        limit: 5000,
        resetAt: "2024-01-01T01:00:00Z",
      },
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.rateLimits).toEqual({
      remaining: 4500,
      limit: 5000,
      resetAt: "2024-01-01T01:00:00Z",
    });
  });

  it("handles dispatchSuppressedUntil when provided", () => {
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [],
      summary: { dispatched: 0, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: "Rate limit near exhaustion",
      rateLimits: {
        source: "github",
        remaining: 100,
        limit: 5000,
        resetAt: "2024-01-01T01:00:00Z",
      },
      dispatchSuppressedUntil: "2024-01-01T01:00:00Z",
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.dispatchSuppressedUntil).toBe("2024-01-01T01:00:00Z");
  });

  it("defaults rateLimits to null when not provided", () => {
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [],
      summary: { dispatched: 0, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
      // rateLimits not provided
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.rateLimits).toBeNull();
    expect(snapshot.dispatchSuppressedUntil).toBeNull();
  });

  it("maps all activeRun fields correctly", () => {
    const run = mockRun({
      runId: "run-123",
      issueIdentifier: "acme/platform#99",
      issueState: "Approved",
      status: "running",
      retryKind: null,
      port: 5001,
      runtimeSession: {
        sessionId: "session-abc",
        threadId: "thread-xyz",
        status: "active",
        startedAt: "2024-01-01T00:00:00Z",
        updatedAt: "2024-01-01T00:05:00Z",
        exitClassification: null,
      },
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.activeRuns[0]).toMatchObject({
      runId: "run-123",
      issueIdentifier: "acme/platform#99",
      issueState: "Approved",
      status: "running",
      retryKind: null,
      port: 5001,
    });
  });

  it("calculates secondsRunning correctly from startedAt and completedAt", () => {
    const run = mockRun({
      startedAt: "2024-01-01T00:00:00Z",
      completedAt: "2024-01-01T00:10:00Z",
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      allRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:15:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    // 10 minutes = 600 seconds
    expect(snapshot.codexTotals!.secondsRunning).toBe(600);
  });

  it("uses lastTickAt as end time when completedAt is null", () => {
    const run = mockRun({
      startedAt: "2024-01-01T00:00:00Z",
      completedAt: null,
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      allRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:05:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    // 5 minutes = 300 seconds
    expect(snapshot.codexTotals!.secondsRunning).toBe(300);
  });

  it("accumulates completed retry sessions without counting retry gaps", () => {
    const initialStartedAt = "2024-01-01T00:00:00Z";
    const completedSession = mockRun({
      runId: "run-001",
      status: "failed",
      createdAt: initialStartedAt,
      updatedAt: "2024-01-01T00:02:00Z",
      startedAt: initialStartedAt,
      completedAt: "2024-01-01T00:02:00Z",
    });
    const retrySession = mockRun({
      runId: "run-002",
      status: "failed",
      createdAt: initialStartedAt,
      updatedAt: "2024-01-01T00:09:00Z",
      startedAt: "2024-01-01T00:07:00Z",
      completedAt: "2024-01-01T00:09:00Z",
      cumulativeRuntimeMs: 120_000,
    });
    const activeSession = mockRun({
      runId: "run-003",
      status: "running",
      createdAt: initialStartedAt,
      updatedAt: "2024-01-01T00:12:00Z",
      startedAt: "2024-01-01T00:11:00Z",
      completedAt: null,
      cumulativeRuntimeMs: 240_000,
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [activeSession],
      allRuns: [completedSession, retrySession, activeSession],
      summary: { dispatched: 3, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:14:00Z",
      lastError: null,
    });

    // 2 min + 2 min + 3 min active; retry gaps (5 min and 2 min) are excluded.
    expect(snapshot.codexTotals!.secondsRunning).toBe(420);
  });

  it("accumulates a tick-dispatched retry with a fresh createdAt exactly once", () => {
    const completedSession = mockRun({
      runId: "run-001",
      status: "failed",
      createdAt: "2024-01-01T00:00:00Z",
      updatedAt: "2024-01-01T00:02:00Z",
      startedAt: "2024-01-01T00:00:00Z",
      completedAt: "2024-01-01T00:02:00Z",
      runtimeLifecycleId: "run-001",
    });
    const activeRetry = mockRun({
      runId: "run-002",
      status: "running",
      createdAt: "2024-01-01T00:07:00Z",
      updatedAt: "2024-01-01T00:09:00Z",
      startedAt: "2024-01-01T00:07:00Z",
      completedAt: null,
      cumulativeRuntimeMs: 120_000,
      runtimeLifecycleId: "run-001",
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [activeRetry],
      allRuns: [completedSession, activeRetry],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:09:00Z",
      lastError: null,
    });

    expect(snapshot.codexTotals!.secondsRunning).toBe(240);
  });

  it("uses frozen retry runtime instead of capacity wait bookkeeping time", () => {
    const retryingRun = mockRun({
      status: "retrying",
      startedAt: null,
      completedAt: "2024-01-01T00:02:00Z",
      updatedAt: "2024-01-01T00:07:00Z",
      cumulativeRuntimeMs: 120_000,
      runtimeLifecycleId: "run-001",
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [],
      allRuns: [retryingRun],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:07:00Z",
      lastError: null,
    });

    expect(snapshot.codexTotals!.secondsRunning).toBe(120);
  });

  it("sums legacy lifecycle sessions without cumulative runtime", () => {
    const firstSession = mockRun({
      runId: "run-001",
      status: "failed",
      createdAt: "2024-01-01T00:00:00Z",
      startedAt: "2024-01-01T00:00:00Z",
      completedAt: "2024-01-01T00:02:00Z",
      updatedAt: "2024-01-01T00:02:00Z",
    });
    const secondSession = mockRun({
      runId: "run-002",
      status: "failed",
      createdAt: "2024-01-01T00:00:00Z",
      startedAt: "2024-01-01T00:07:00Z",
      completedAt: "2024-01-01T00:09:00Z",
      updatedAt: "2024-01-01T00:09:00Z",
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [],
      allRuns: [firstSession, secondSession],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:09:00Z",
      lastError: null,
    });

    expect(snapshot.codexTotals!.secondsRunning).toBe(240);
  });

  it("does not double count a lifecycle that crosses the runtime upgrade", () => {
    const legacySession = mockRun({
      runId: "run-001",
      status: "failed",
      createdAt: "2024-01-01T00:00:00Z",
      startedAt: "2024-01-01T00:00:00Z",
      completedAt: "2024-01-01T00:02:00Z",
      updatedAt: "2024-01-01T00:02:00Z",
    });
    const activeRetry = mockRun({
      runId: "run-002",
      status: "running",
      createdAt: "2024-01-01T00:07:00Z",
      startedAt: "2024-01-01T00:07:00Z",
      completedAt: null,
      updatedAt: "2024-01-01T00:09:00Z",
      cumulativeRuntimeMs: 120_000,
      runtimeLifecycleId: "2024-01-01T00:00:00Z",
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [activeRetry],
      allRuns: [legacySession, activeRetry],
      summary: { dispatched: 2, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:09:00Z",
      lastError: null,
    });

    expect(snapshot.codexTotals!.secondsRunning).toBe(240);
  });

  it("handles retrying run with null retryKind by defaulting to 'failure'", () => {
    const run = mockRun({
      status: "retrying",
      retryKind: null,
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    // retrying status without retryKind should not appear in retryQueue
    expect(snapshot.retryQueue).toHaveLength(0);
  });

  it("passes through processId, environmentDigest, turnCount, startedAt, lastEvent, lastEventAt, tokenUsage to activeRuns", () => {
    const run = mockRun({
      runId: "run-live-001",
      environmentDigest:
        "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      issueId: "issue-live-001",
      processId: 54321,
      turnCount: 5,
      startedAt: "2024-01-01T00:01:00Z",
      lastEvent: "Analyzing code structure",
      lastEventAt: "2024-01-01T00:04:30Z",
      tokenUsage: {
        inputTokens: 2500,
        outputTokens: 1200,
        totalTokens: 3700,
      },
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.activeRuns).toHaveLength(1);
    expect(snapshot.activeRuns[0].processId).toBe(54321);
    expect(snapshot.activeRuns[0].environmentDigest).toBe(
      "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    );
    expect(snapshot.activeRuns[0].turnCount).toBe(5);
    expect(snapshot.activeRuns[0].startedAt).toBe("2024-01-01T00:01:00Z");
    expect(snapshot.activeRuns[0].lastEvent).toBe("Analyzing code structure");
    expect(snapshot.activeRuns[0].lastEventAt).toBe("2024-01-01T00:04:30Z");
    expect(snapshot.activeRuns[0].tokenUsage?.inputTokens).toBe(2500);
    expect(snapshot.activeRuns[0].tokenUsage?.outputTokens).toBe(1200);
    expect(snapshot.activeRuns[0].tokenUsage?.totalTokens).toBe(3700);
    expect(snapshot.activeRuns[0].tokenUsage?.cumulativeInputTokens).toBe(2500);
    expect(snapshot.activeRuns[0].tokenUsage?.cumulativeOutputTokens).toBe(
      1200
    );
    expect(snapshot.activeRuns[0].tokenUsage?.cumulativeTotalTokens).toBe(3700);
  });

  it("normalizes an absent environment digest to null", () => {
    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [mockRun({ environmentDigest: undefined })],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.activeRuns[0].environmentDigest).toBeNull();
  });

  it("annotates active run token usage with cumulative issue totals", () => {
    const currentRun = mockRun({
      runId: "run-live-current",
      issueId: "issue-live-shared",
      issueIdentifier: "acme/repo#99",
      tokenUsage: {
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
      },
    });
    const previousRun = mockRun({
      runId: "run-live-previous",
      issueId: "issue-live-shared",
      issueIdentifier: "acme/repo#99",
      status: "succeeded",
      tokenUsage: {
        inputTokens: 400,
        outputTokens: 100,
        totalTokens: 500,
      },
    });

    const snapshot = buildProjectSnapshot({
      project: mockProject(),
      activeRuns: [currentRun],
      allRuns: [currentRun, previousRun],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    });

    expect(snapshot.activeRuns[0].tokenUsage).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      cumulativeInputTokens: 500,
      cumulativeOutputTokens: 150,
      cumulativeTotalTokens: 650,
    });
  });

  it("sets live fields to null/undefined when missing from run record", () => {
    const run = mockRun({
      runId: "run-live-002",
      processId: null,
      turnCount: undefined,
      startedAt: null,
      lastEvent: undefined,
      lastEventAt: null,
      tokenUsage: undefined,
    });

    const input: SnapshotInput = {
      project: mockProject(),
      activeRuns: [run],
      summary: { dispatched: 1, suppressed: 0, recovered: 0 },
      lastTickAt: "2024-01-01T00:10:00Z",
      lastError: null,
    };

    const snapshot = buildProjectSnapshot(input);

    expect(snapshot.activeRuns).toHaveLength(1);
    expect(snapshot.activeRuns[0].processId).toBeNull();
    expect(snapshot.activeRuns[0].turnCount).toBeUndefined();
    expect(snapshot.activeRuns[0].startedAt).toBeNull();
    expect(snapshot.activeRuns[0].lastEvent).toBeNull();
    expect(snapshot.activeRuns[0].lastEventAt).toBeNull();
    expect(snapshot.activeRuns[0].tokenUsage).toBeUndefined();
  });
});

// OT-06/OT-08: projection fixtures deliberately preserve legacy API arithmetic.
describe("authoritative metric projection", () => {
  function fixture(runs: OrchestratorRunRecord[]) {
    return buildProjectSnapshot({
      project: mockProject(),
      activeRuns: runs.filter(
        (run) => run.status === "running" || run.status === "retrying"
      ),
      allRuns: runs,
      summary: { dispatched: 2, suppressed: 3, recovered: 1 },
      lastTickAt: "2024-01-01T00:06:00Z",
      lastError: null,
      effectivePollIntervalMs: 1000,
    });
  }

  it("projects current reservations and per-tick decisions without tracker labels", () => {
    const runs = [
      mockRun(),
      mockRun({ runId: "retry", status: "retrying", retryKind: "recovery" }),
    ];
    const snapshot = fixture(runs);
    expect(buildProjectMetricProjection(snapshot, runs)).toEqual({
      sourceTime: snapshot.lastTickAt,
      activeRuns: 2,
      retryingRuns: 1,
      health: { idle: 0, running: 1, degraded: 0 },
      pollIntervalMs: 1000,
      tickOutcomes: { dispatched: 2, suppressed: 3, recovered: 1, skipped: 0 },
      tokensSupported: { codex: 1, claude: 0 },
      tokenTotals: null,
      runtimeSeconds: 540,
    });
    const withoutPoll = {
      ...snapshot,
      effectivePollIntervalMs: undefined,
      health: "degraded" as const,
    };
    expect(buildProjectMetricProjection(withoutPoll, runs)).not.toHaveProperty(
      "pollIntervalMs"
    );
    expect(buildProjectMetricProjection(withoutPoll, runs).health).toEqual({
      idle: 0,
      running: 0,
      degraded: 1,
    });
    expect(buildProjectMetricProjection(fixture([]), []).health.idle).toBe(1);
  });

  it("distinguishes measured zero from initialized, absent and unknown usage", () => {
    const zero = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    const measured = mockRun({
      runtimeKind: "codex-app-server",
      tokenUsageMeasured: true,
      tokenUsage: zero,
    });
    expect(
      buildProjectMetricProjection(fixture([measured]), [measured]).tokenTotals
    ).toEqual(zero);
    for (const unmeasured of [
      mockRun({ tokenUsage: zero }),
      mockRun({ runtimeKind: "codex-app-server", tokenUsage: zero }),
      mockRun({
        runtimeKind: "codex-app-server",
        tokenUsageMeasured: false,
        tokenUsage: zero,
      }),
      mockRun({ runtimeKind: "codex-app-server", tokenUsageMeasured: true }),
      mockRun({ tokenUsageMeasured: true, tokenUsage: zero }),
      mockRun({
        runtimeKind: "claude-print",
        tokenUsageMeasured: true,
        tokenUsage: zero,
      }),
      mockRun({
        runtimeKind: "custom",
        tokenUsageMeasured: true,
        tokenUsage: zero,
      }),
    ]) {
      expect(
        buildProjectMetricProjection(fixture([unmeasured]), [unmeasured])
          .tokenTotals
      ).toBeNull();
    }
  });

  it("keeps null persisted token usage absent even with measured provenance", () => {
    const run = mockRun({
      runtimeKind: "codex-app-server",
      tokenUsageMeasured: true,
    });
    // Legacy JSON can carry null even though the typed contract uses undefined.
    const reloaded: OrchestratorRunRecord = JSON.parse(
      JSON.stringify({ ...run, tokenUsage: null })
    );
    expect(
      buildProjectMetricProjection(fixture([reloaded]), [reloaded]).tokenTotals
    ).toBeNull();
  });

  it("sums measured session deltas only and leaves mixed-runtime snapshot totals unchanged", () => {
    const usage = {
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      cumulativeTotalTokens: 999,
    };
    const runs = [
      mockRun({
        runtimeKind: "codex-app-server",
        tokenUsageMeasured: true,
        tokenUsage: usage,
      }),
      mockRun({
        runId: "next",
        runtimeKind: "codex-app-server",
        tokenUsageMeasured: true,
        tokenUsage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
      }),
      mockRun({
        runId: "claude",
        runtimeKind: "claude-print",
        tokenUsageMeasured: true,
        tokenUsage: usage,
      }),
      mockRun({ runId: "legacy", tokenUsage: usage }),
    ];
    const snapshot = fixture(runs);
    expect(snapshot.codexTotals).toMatchObject({
      inputTokens: 32,
      outputTokens: 16,
      totalTokens: 48,
    });
    expect(buildProjectMetricProjection(snapshot, runs).tokenTotals).toEqual({
      inputTokens: 12,
      outputTokens: 6,
      totalTokens: 18,
    });
    // Reloaded attribution does not depend on today's workflow runtime.
    const reloaded: OrchestratorRunRecord[] = JSON.parse(JSON.stringify(runs));
    expect(
      buildProjectMetricProjection(fixture(reloaded), reloaded).tokenTotals
    ).toEqual({ inputTokens: 12, outputTokens: 6, totalTokens: 18 });
  });

  it("repeated absolute updates and projection reads never accumulate or mutate inputs", () => {
    const run = mockRun({
      runtimeKind: "codex-app-server",
      tokenUsageMeasured: true,
      tokenUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    });
    for (const total of [15, 15, 18, 18]) {
      run.tokenUsage = {
        inputTokens: total - 5,
        outputTokens: 5,
        totalTokens: total,
      };
      const snapshot = fixture([run]);
      const before = JSON.stringify({ run, snapshot });
      const first = buildProjectMetricProjection(snapshot, [run]);
      expect(first.tokenTotals?.totalTokens).toBe(total);
      expect(buildProjectMetricProjection(snapshot, [run])).toEqual(first);
      expect(JSON.stringify({ run, snapshot })).toBe(before);
      expect(Object.isFrozen(first)).toBe(true);
      for (const nested of [
        first.health,
        first.tickOutcomes,
        first.tokensSupported,
        first.tokenTotals,
      ]) {
        expect(Object.isFrozen(nested)).toBe(true);
      }
    }
  });

  it("reuses authoritative recovery lifecycle runtime including legacy sessions", () => {
    const runs = [
      mockRun({
        runId: "old",
        status: "suppressed",
        runtimeLifecycleId: "life",
        cumulativeRuntimeMs: 0,
        startedAt: "2024-01-01T00:01:00Z",
        completedAt: "2024-01-01T00:02:00Z",
        updatedAt: "2024-01-01T00:02:00Z",
      }),
      mockRun({
        runId: "recovery",
        runtimeLifecycleId: "life",
        cumulativeRuntimeMs: 60000,
        retryKind: "recovery",
        startedAt: "2024-01-01T00:05:00Z",
      }),
      mockRun({
        runId: "legacy",
        issueId: "other",
        status: "succeeded",
        completedAt: "2024-01-01T00:02:00Z",
      }),
    ];
    const snapshot = fixture(runs);
    expect(snapshot.codexTotals?.secondsRunning).toBe(180);
    expect(buildProjectMetricProjection(snapshot, runs).runtimeSeconds).toBe(
      180
    );
    expect(
      buildProjectMetricProjection(
        { ...snapshot, codexTotals: undefined },
        runs
      ).runtimeSeconds
    ).toBe(180);
  });
});
