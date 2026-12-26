import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OrchestratorService,
  createStore,
} from "../packages/orchestrator/dist/index.js";

// Simulate a GraphQL quota error over HTTP 200 at the last allowed retry.
// No network access or real credentials are needed.
const root = await mkdtemp(join(tmpdir(), "tracker-quota-"));
const workflow = join(root, "WORKFLOW.md");
const project = {
  projectId: "p",
  slug: "o/r",
  projectDir: root,
  workspaceDir: join(root, "work"),
  repository: { owner: "o", name: "r", cloneUrl: root },
  tracker: {
    adapter: "github-project",
    bindingId: "project-123",
    settings: { projectId: "project-123", repository: "o/r" },
  },
  workflowSource: { type: "external", path: workflow },
};
const store = createStore(join(root, "runtime"));
const now = new Date();
const at = now.toISOString();
const reset = Math.floor(now.getTime() / 1000) + 3600;
process.env.GITHUB_GRAPHQL_TOKEN = "fixture-only";
try {
  await writeFile(
    workflow,
    `---
tracker:
  kind: github-project
  provider:
    project_id: project-123
    state_field: Status
  active_states: [Ready]
  terminal_states: [Done]
agent:
  max_failure_retries: 3
---
Work on {{issue.identifier}}.
`
  );
  await store.saveProjectConfig(project);
  await store.saveProjectIssueOrchestrations("p", [
    {
      issueId: "i",
      identifier: "o/r#1",
      workspaceKey: "o_r_1",
      completedOnce: false,
      failureRetryCount: 2,
      state: "retry_queued",
      currentRunId: "r1",
      retryEntry: { attempt: 3, dueAt: at, error: "worker failed" },
      updatedAt: at,
    },
  ]);
  await store.saveRun({
    runId: "r1",
    projectId: "p",
    projectSlug: project.slug,
    issueId: "i",
    issueSubjectId: "i",
    issueIdentifier: "o/r#1",
    issueState: "Ready",
    repository: project.repository,
    status: "retrying",
    attempt: 3,
    processId: null,
    port: null,
    workingDirectory: root,
    workspaceRuntimeDir: root,
    workflowPath: workflow,
    retryKind: "failure",
    createdAt: at,
    updatedAt: at,
    startedAt: null,
    completedAt: at,
    lastError: "worker failed",
    nextRetryAt: at,
  });
  const service = new OrchestratorService(store, project, {
    now: () => now,
    fetchImpl: async () =>
      Response.json(
        { errors: [{ type: "RATE_LIMITED", message: "Quota exhausted" }] },
        {
          status: 200,
          headers: {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-limit": "5000",
            "x-ratelimit-reset": String(reset),
            "x-ratelimit-resource": "graphql",
          },
        }
      ),
  });
  const snapshot = await service.runOnce();
  const [record] = await store.loadProjectIssueOrchestrations("p");
  const retry = snapshot.retryQueue[0];
  console.log(
    "Reached quota reservation check",
    retry,
    record.failureRetryCount
  );
  assert.deepEqual(
    [
      record.failureRetryCount,
      retry?.attempt,
      retry?.trackerRateLimited,
      retry?.nextRetryAt,
    ],
    [2, 3, true, new Date(reset * 1000).toISOString()],
    "quota reservation"
  );
  await service.shutdown();
} finally {
  await rm(root, { recursive: true, force: true });
}
