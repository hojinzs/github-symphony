import { once } from "node:events";
import { constants as osConstants } from "node:os";
import { spawn } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import {
  createInvalidWorkflowResolution,
  createDefaultWorkflowResolution,
  formatRecoveryPath,
  formatWorkflowValidationError,
  WorkflowConfigStore,
  type OrchestratorTrackerAdapter,
  type RepositoryRef,
  type WorkflowResolution,
} from "@gh-symphony/core";
import { workspaceGitArgs, workspaceGitEnvironment } from "./workspace-git.js";
import { getSupportedTrackerKinds } from "./tracker-adapters.js";

const defaultWorkflowConfigStore = new WorkflowConfigStore({
  supportedTrackerKinds: getSupportedTrackerKinds(),
});
type WorkflowTrackerAdapterHooks = Pick<
  OrchestratorTrackerAdapter,
  "validateProviderConfig" | "defaultLifecycle" | "secretEnvironmentNames"
>;
const workflowConfigStores = new WeakMap<
  WorkflowTrackerAdapterHooks,
  WorkflowConfigStore
>();
export type PullRequestBranchCheckoutTarget = {
  headRefName: string;
};

export async function ensureIssueWorkspaceRepository(input: {
  repository: RepositoryRef;
  issueWorkspacePath: string;
  existingWorkspace: boolean;
}): Promise<string> {
  const repositoryDirectory = join(input.issueWorkspacePath, "repository");
  await mkdir(repositoryDirectory, { recursive: true, mode: 0o700 });
  return repositoryDirectory;
}

export function renderIssueBranchName(input: {
  template?: string | null;
  projectSlug: string;
  issueIdentifier: string;
}): string {
  const projectSlug = sanitizeBranchSegment(input.projectSlug);
  const issueId = sanitizeBranchSegment(input.issueIdentifier);
  const template =
    input.template?.trim() || "symphony/{project_slug}/{sanitized_issue_id}";
  const branch = template
    .replaceAll("{project_slug}", projectSlug)
    .replaceAll("{sanitized_issue_id}", issueId);
  if (!branch || branch.includes("{") || branch.includes("}")) {
    throw new Error(
      `Invalid issue worktree branch template ${JSON.stringify(template)}.`
    );
  }
  return branch;
}

function sanitizeBranchSegment(value: string): string {
  const sanitized = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!sanitized) {
    throw new Error(
      `Cannot derive a worktree branch segment from ${JSON.stringify(value)}.`
    );
  }
  return sanitized;
}

export type IssueWorkspaceDirtyStatus = {
  repositoryDirectory: string;
  dirty: boolean;
  dirtyFiles: string[];
  summary: string | null;
};

export async function inspectIssueWorkspaceDirtyStatus(input: {
  issueWorkspacePath: string;
}): Promise<IssueWorkspaceDirtyStatus | null> {
  const repositoryDirectory = join(input.issueWorkspacePath, "repository");
  const hasGit = await pathExists(join(repositoryDirectory, ".git"));
  if (!hasGit) {
    return null;
  }

  const entries = parseGitStatus(
    await readGitStatusPorcelain(repositoryDirectory)
  );
  return {
    repositoryDirectory,
    dirty: entries.length > 0,
    dirtyFiles: entries.map((entry) => entry.path),
    summary: summarizeGitStatus(entries),
  };
}

export async function readGitCurrentBranch(
  repositoryDirectory: string
): Promise<string | null> {
  try {
    const branch = await runCommandCapture("git", [
      "-C",
      repositoryDirectory,
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ]);
    const trimmed = branch.trim();
    return trimmed && trimmed !== "HEAD" ? trimmed : null;
  } catch {
    return null;
  }
}

export async function loadRepositoryWorkflow(
  repositoryDirectory: string,
  _repository: RepositoryRef,
  env: NodeJS.ProcessEnv = process.env,
  trackerAdapter?: WorkflowTrackerAdapterHooks
): Promise<WorkflowResolution> {
  return loadWorkflowFile(
    join(repositoryDirectory, "WORKFLOW.md"),
    env,
    trackerAdapter
  );
}

/** Load a workflow from an explicitly selected file without repository lookup. */
export async function loadWorkflowFile(
  workflowPath: string,
  env: NodeJS.ProcessEnv = process.env,
  trackerAdapter?: WorkflowTrackerAdapterHooks
): Promise<WorkflowResolution> {
  try {
    return await getWorkflowConfigStore(trackerAdapter).load(workflowPath, env);
  } catch (error) {
    if (isMissingFileError(error)) {
      return createDefaultWorkflowResolution();
    }

    return createInvalidWorkflowResolution(
      workflowPath,
      formatWorkflowValidationError(error)
    );
  }
}

function getWorkflowConfigStore(
  trackerAdapter?: WorkflowTrackerAdapterHooks
): WorkflowConfigStore {
  if (!trackerAdapter) {
    return defaultWorkflowConfigStore;
  }

  let store = workflowConfigStores.get(trackerAdapter);
  if (!store) {
    store = new WorkflowConfigStore({
      supportedTrackerKinds: getSupportedTrackerKinds(),
      trackerAdapter,
    });
    workflowConfigStores.set(trackerAdapter, store);
  }
  return store;
}

export function runGitCommand(args: string[]): Promise<void> {
  return runCommand("git", args);
}

function runCommand(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, workspaceGitArgs(args), {
      env: workspaceGitEnvironment(),
      stdio: "pipe",
    });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          stderr.trim() || `${command} exited with code ${code ?? "unknown"}`
        )
      );
    });
  });
}

type GitStatusEntry = { path: string; description: string };

function parseGitStatus(status: string): GitStatusEntry[] {
  const fields = status.split("\0");
  const entries: GitStatusEntry[] = [];
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i];
    if (!record) continue;
    const code = record.slice(0, 2);
    const path = record.slice(3);
    // Porcelain v1 -z puts the destination first and the source in a separate field.
    const description = /[RC]/.test(code)
      ? `${code} ${formatRecoveryPath(fields[++i]!)} -> ${formatRecoveryPath(path)}`
      : `${code} ${formatRecoveryPath(path)}`;
    entries.push({ path, description });
  }
  return entries;
}

function summarizeGitStatus(entries: GitStatusEntry[]): string | null {
  if (!entries.length) return null;
  const summary = entries
    .slice(0, 5)
    .map(({ description }) => normalizeWhitespace(description))
    .join("; ");
  return entries.length > 5 ? `${summary}; ...` : summary;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

async function readGitStatusPorcelain(
  repositoryDirectory: string
): Promise<string> {
  return runCommandCapture(
    "git",
    [
      "-C",
      repositoryDirectory,
      "--no-optional-locks",
      "status",
      "--porcelain=v1",
      "-z",
    ],
    10_000
  );
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function runGitCommandCapture(args: string[]): Promise<string> {
  return runCommandCapture("git", args).then((output) => output.trim());
}

export class GitInspectionTimeoutError extends Error {}

function runCommandCapture(
  command: string,
  args: string[],
  timeout?: number
): Promise<string> {
  const child = spawn(command, workspaceGitArgs(args), {
    env: workspaceGitEnvironment(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });

  // A clean filter can inherit stderr and keep "close" pending after Git exits.
  let timer: NodeJS.Timeout | undefined;
  return new Promise<string>((resolve, reject) => {
    if (timeout) {
      timer = setTimeout(() => {
        reject(
          new GitInspectionTimeoutError(
            `${command} timed out after ${timeout}ms`
          )
        );
        child.kill(osConstants.signals.SIGKILL);
      }, timeout);
    }
    child.stderr.once("error", reject);
    const exited = once(child, "exit").then(([code]) => {
      if (code !== 0) {
        throw new Error(
          stderr.trim() || `${command} exited with code ${code ?? "unknown"}`
        );
      }
    });
    Promise.all([exited, once(child.stdout, "end")]).then(
      () => resolve(stdout),
      reject
    );
  }).finally(() => {
    clearTimeout(timer);
    child.stdout.destroy();
    child.stderr.destroy();
  });
}

export function isMissingFileError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
