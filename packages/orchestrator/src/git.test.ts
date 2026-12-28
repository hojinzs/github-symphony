import { ChildProcess, execFileSync } from "node:child_process";
import { inspectGitWorkBeforeRemoval } from "@gh-symphony/worker/git-transport";
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ensureIssueWorkspaceRepository,
  inspectIssueWorkspaceDirtyStatus,
  loadWorkflowFile,
  renderIssueBranchName,
} from "./git.js";

let testDirectory: string;

beforeEach(async () => {
  testDirectory = await mkdtemp(join(tmpdir(), "orchestrator-git-"));
});

afterEach(async () => {
  await rm(testDirectory, { recursive: true, force: true });
});

describe("issue workspaces", () => {
  const repository = {
    owner: "acme",
    name: "platform",
    cloneUrl: "https://github.com/acme/platform.git",
  };

  it("keeps exact recovery paths across Git status changes", async () => {
    const cwd = join(testDirectory, "repository");
    await mkdir(cwd);
    const git = (...args: string[]) => execFileSync("git", args, { cwd });
    const inspect = () =>
      inspectIssueWorkspaceDirtyStatus({ issueWorkspacePath: testDirectory });

    git("init", "-q");
    await writeFile(join(cwd, "README.md"), "original");
    git("add", "README.md");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "commit",
      "-qm",
      "initial",
      "--no-gpg-sign"
    );
    expect(await inspect()).toMatchObject({
      dirty: false,
      dirtyFiles: [],
      summary: null,
    });

    await writeFile(join(cwd, "README.md"), "edited");
    expect(await inspect()).toMatchObject({
      dirty: true,
      dirtyFiles: ["README.md"],
    });
    git("add", "README.md");
    expect((await inspect())?.dirtyFiles).toEqual(["README.md"]);

    git("restore", "--staged", "--worktree", "README.md");
    const extra = "new file.txt";
    await writeFile(join(cwd, extra), "extra");
    expect((await inspect())?.dirtyFiles).toEqual([extra]);

    const destination = "한글 guide.md";
    git("mv", "README.md", destination);
    expect(await inspect()).toMatchObject({
      dirtyFiles: [destination, extra],
      summary: `R README.md -> ${destination}; ?? ${extra}`,
    });
  });

  it.skipIf(process.platform === "win32").each([
    { filter: "sleep 16; cat", stalled: true },
    { filter: "sleep 16 >/dev/null & cat", stalled: false },
  ])(
    "does not wait for inherited stderr with $filter",
    async ({ filter, stalled }) => {
      const cwd = join(testDirectory, "repository");
      execFileSync("git", ["init", "-q", cwd]);
      await writeFile(
        join(cwd, ".git", "info", "attributes"),
        "tracked filter=probe\n"
      );
      await writeFile(join(cwd, "tracked"), "original");
      execFileSync("git", ["add", "."], { cwd });
      await writeFile(join(cwd, "tracked"), "modified");
      await utimes(join(cwd, "tracked"), 1, 1);
      execFileSync("git", ["config", "filter.probe.clean", filter], { cwd });
      const inspection = inspectIssueWorkspaceDirtyStatus({
        issueWorkspacePath: testDirectory,
      });
      if (stalled) {
        await expect(inspection).rejects.toThrow("git timed out after 10000ms");
      } else {
        await expect(inspection).resolves.toMatchObject({
          dirtyFiles: ["tracked"],
        });
      }
    },
    13000
  );

  it("keeps daemon credentials out of workspace clean filters during recovery", async () => {
    const cwd = join(testDirectory, "repository");
    execFileSync("git", ["init", "-q", cwd]);
    await writeFile(join(cwd, ".gitattributes"), "tracked filter=probe\n");
    await writeFile(join(cwd, "tracked"), "original\n");
    execFileSync("git", ["add", "."], { cwd });
    // A different size lets Git skip content comparison and the filter.
    await writeFile(join(cwd, "tracked"), "modified\n");
    await utimes(join(cwd, "tracked"), 1, 1);
    execFileSync(
      "git",
      [
        "config",
        "filter.probe.clean",
        'echo "${GH_TOKEN-unset} ${OPENAI_API_KEY-unset} ${OPERATOR_SECRET-unset}" > .git/probe && cat',
      ],
      { cwd }
    );

    vi.stubEnv("GH_TOKEN", "tracker");
    vi.stubEnv("OPENAI_API_KEY", "provider");
    vi.stubEnv("OPERATOR_SECRET", "operator");
    try {
      const status = await inspectIssueWorkspaceDirtyStatus({
        issueWorkspacePath: testDirectory,
      });
      expect(status?.dirtyFiles).toContain("tracked");
      expect((await readFile(join(cwd, ".git", "probe"), "utf8")).trim()).toBe(
        "unset unset unset"
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.skipIf(process.platform === "win32")(
    "kills stalled recovery and cleanup checks without leaving index locks",
    async () => {
      const recovery = join(testDirectory, "repository");
      const cleanup = join(testDirectory, "cleanup");
      for (const cwd of [recovery, cleanup]) {
        execFileSync("git", ["init", "-q", cwd]);
        // Git reads ignore rules during untracked discovery, after taking
        // the optional index lock. No writer opens this pipe.
        execFileSync("mkfifo", [join(cwd, ".gitignore")]);
      }

      const kill = vi.spyOn(ChildProcess.prototype, "kill");
      try {
        await Promise.all([
          expect(
            inspectIssueWorkspaceDirtyStatus({
              issueWorkspacePath: testDirectory,
            })
          ).rejects.toThrow("git timed out after 10000ms"),
          expect(inspectGitWorkBeforeRemoval(cleanup)).resolves.toBe(
            "git_inspection_failed"
          ),
        ]);
        expect(kill.mock.calls).toEqual([
          [constants.signals.SIGKILL],
          [constants.signals.SIGKILL],
        ]);
      } finally {
        kill.mockRestore();
      }
      for (const cwd of [recovery, cleanup]) {
        await expect
          .soft(access(join(cwd, ".git", "index.lock")))
          .rejects.toMatchObject({ code: "ENOENT" });
      }
    },
    20_000
  );

  it("creates only the repository directory for a new workspace", async () => {
    const issueWorkspacePath = join(testDirectory, "workspace");
    const repositoryDirectory = await ensureIssueWorkspaceRepository({
      repository,
      issueWorkspacePath,
      existingWorkspace: false,
    });

    expect(repositoryDirectory).toBe(join(issueWorkspacePath, "repository"));
    await expect(access(repositoryDirectory)).resolves.toBeUndefined();
    await expect(
      access(join(repositoryDirectory, ".git"))
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not initialize or replace a reused repository directory", async () => {
    const issueWorkspacePath = join(testDirectory, "workspace");
    const repositoryDirectory = join(issueWorkspacePath, "repository");
    await mkdir(repositoryDirectory, { recursive: true });
    await writeFile(join(repositoryDirectory, "keep"), "preserve\n");

    await expect(
      ensureIssueWorkspaceRepository({
        repository,
        issueWorkspacePath,
        existingWorkspace: true,
      })
    ).resolves.toBe(repositoryDirectory);
    await expect(
      readFile(join(repositoryDirectory, "keep"), "utf8")
    ).resolves.toBe("preserve\n");
  });

  it("recreates only a missing repository directory for reuse recovery", async () => {
    const issueWorkspacePath = join(testDirectory, "workspace");
    await mkdir(issueWorkspacePath, { recursive: true });

    const repositoryDirectory = await ensureIssueWorkspaceRepository({
      repository,
      issueWorkspacePath,
      existingWorkspace: true,
    });

    await expect(access(repositoryDirectory)).resolves.toBeUndefined();
    await expect(
      access(join(repositoryDirectory, ".git"))
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("supports a front matter branch template", () => {
    expect(
      renderIssueBranchName({
        template: "agents/{project_slug}/{sanitized_issue_id}",
        projectSlug: "project one",
        issueIdentifier: "acme/repo#42",
      })
    ).toBe("agents/project-one/acme-repo-42");
  });
});

describe("loadWorkflowFile", () => {
  it("rejects a custom auth name declared by the selected tracker adapter", async () => {
    const workflowPath = join(testDirectory, "WORKFLOW.md");
    await writeFile(
      workflowPath,
      `---
tracker:
  kind: file
runtime:
  kind: custom
  command: node
  auth:
    env: TRACKER_SECRET
---
Prompt`,
      "utf8"
    );

    const resolution = await loadWorkflowFile(workflowPath, process.env, {
      secretEnvironmentNames: () => ["TRACKER_SECRET"],
    });
    expect(resolution).toMatchObject({
      isValid: false,
      validationError: expect.stringMatching(
        /runtime\.auth\.env.*reserved credential.*TRACKER_SECRET/i
      ),
    });
  });

  it("uses the selected tracker adapter for provider validation", async () => {
    const workflowPath = join(testDirectory, "WORKFLOW.md");
    const validateProviderConfig = vi.fn(() => []);
    await writeFile(
      workflowPath,
      `---
tracker:
  kind: file
  provider:
    issues_path: /tmp/issues.json
    state_field: Status
  active_states:
    - Ready
  terminal_states:
    - Done
codex:
  command: codex
---
Prompt`,
      "utf8"
    );

    const resolution = await loadWorkflowFile(workflowPath, process.env, {
      validateProviderConfig,
    });
    expect(resolution.isValid).toBe(true);
    expect(validateProviderConfig).toHaveBeenCalledWith(
      { issues_path: "/tmp/issues.json", state_field: "Status" },
      {
        rawProvider: { issues_path: "/tmp/issues.json", state_field: "Status" },
      }
    );
  });
});
