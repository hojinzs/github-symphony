import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OrchestratorService,
  createStore,
} from "../packages/orchestrator/dist/index.js";

for (const missing of ["deleted", "empty Status"]) {
  const root = await mkdtemp(join(tmpdir(), "partial-refresh-"));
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
    const records = [1, 2, 3].map((number) => ({
      issueId: "issue-" + number,
      identifier: "o/r#" + number,
      workspaceKey: "o_r_" + number,
      completedOnce: false,
      failureRetryCount: 3,
      failureRetrySuppressedState: "Ready",
      state: "released",
      currentRunId: null,
      retryEntry: null,
      updatedAt: at,
    }));
    await store.saveProjectIssueOrchestrations("p", records);
    for (const record of records) {
      const workspacePath = join(store.projectDir("p"), record.workspaceKey);
      const repositoryPath = join(workspacePath, "repository");
      await mkdir(repositoryPath, { recursive: true });
      await store.saveIssueWorkspace({
        projectId: "p",
        adapter: "github-project",
        workspaceKey: record.workspaceKey,
        issueSubjectId: record.issueId,
        issueIdentifier: record.identifier,
        workspacePath,
        repositoryPath,
        status: "active",
        createdAt: at,
        updatedAt: at,
        lastError: null,
      });
    }
    const service = new OrchestratorService(store, project, {
      fetchImpl: async (_, init) => {
        const { issueIds } = JSON.parse(init.body).variables;
        const pageInfo = { hasNextPage: false, endCursor: null };
        if (!issueIds)
          return Response.json({
            data: { node: { items: { nodes: [], pageInfo } } },
          });
        const nodes = issueIds.map((id) => {
          const number = Number(id.split("-")[1]);
          if (number === 2 && missing === "deleted") return null;
          const state = number === 1 ? "Done" : "Backlog";
          return {
            __typename: "Issue",
            id,
            number,
            title: id,
            state: "OPEN",
            url: "https://github.com/o/r/issues/" + number,
            body: null,
            createdAt: at,
            updatedAt: at,
            repository: {
              name: "r",
              owner: { login: "o" },
              url: "https://github.com/o/r",
            },
            labels: { nodes: [] },
            assignees: { nodes: [] },
            blockedBy: { nodes: [] },
            closedByPullRequestsReferences: { nodes: [], pageInfo },
            projectItems: {
              pageInfo,
              nodes: [
                {
                  id: "card-" + number,
                  project: { id: "project-123" },
                  updatedAt: at,
                  fieldValues: {
                    nodes:
                      number === 2
                        ? []
                        : [
                            {
                              __typename: "ProjectV2ItemFieldSingleSelectValue",
                              name: state,
                              field: { name: "Status" },
                            },
                          ],
                  },
                },
              ],
            },
          };
        });
        const errors =
          missing === "deleted"
            ? [
                {
                  type: "NOT_FOUND",
                  message: "Could not resolve to a node",
                  path: ["nodes", issueIds.indexOf("issue-2")],
                },
              ]
            : [];
        return Response.json({ data: { nodes }, errors });
      },
    });
    const snapshot = await service.runOnce();
    const workspaces = await store.loadIssueWorkspaces("p");
    const saved = await store.loadProjectIssueOrchestrations("p");
    const observed = records.map(({ issueId }) => [
      workspaces.find((w) => w.issueSubjectId === issueId)?.status,
      saved.find((r) => r.issueId === issueId)?.failureRetryCount,
    ]);
    console.log(
      "Reached partial refresh checks",
      missing,
      observed,
      snapshot.warnings
    );
    assert.deepEqual(observed, [
      ["removed", 0],
      ["active", 3],
      ["active", 0],
    ]);
    assert.ok(
      snapshot.warnings.some(
        (w) =>
          w.includes("Workspace state refresh skipped 1") &&
          w.includes(missing === "deleted" ? "issue-2" : "o/r#2")
      )
    );
    await service.shutdown();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
