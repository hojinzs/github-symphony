import { WorkflowValidationError } from "@gh-symphony/core";
import { readFile, readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  getProcessIdentity,
  isProcessRunning,
} from "@gh-symphony/orchestrator";
import {
  loadProjectConfig,
  writeJsonFile,
  REPO_RUNTIME_DIR,
  type CliProjectConfig,
} from "./config.js";
import { standaloneProjectId } from "./standalone-project.js";

export interface CanonicalRuntime {
  configDir: string;
  runtimeProjectId: string;
  project: CliProjectConfig;
}
export async function findCanonicalRuntimes(
  configDir: string,
  canonicalPath: string
): Promise<CanonicalRuntime[]> {
  const roots = [
    ...new Set([resolve(configDir), join(canonicalPath, REPO_RUNTIME_DIR)]),
  ];
  const matches: CanonicalRuntime[] = [];
  for (const directory of roots) {
    let ids: string[];
    try {
      ids = await readdir(join(directory, "projects"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const id of ids.sort()) {
      const project = await loadProjectConfig(directory, id);
      if (!project) continue;
      const paths = [
        project.projectDir,
        project.workflowSource?.type === "external"
          ? resolve(project.workflowSource.path, "..")
          : undefined,
      ];
      if (
        (
          await Promise.all(
            paths.map(async (path) => {
              if (!path) return false;
              try {
                return (await realpath(path)) === canonicalPath;
              } catch {
                return false;
              }
            })
          )
        ).some(Boolean)
      )
        matches.push({ configDir: directory, runtimeProjectId: id, project });
    }
  }
  return matches;
}

async function hasLiveOwner(directory: string): Promise<boolean> {
  for (const name of ["daemon.pid", ".lock"]) {
    try {
      const record = JSON.parse(
        await readFile(join(directory, name), "utf8")
      ) as { pid?: unknown; processIdentity?: unknown };
      if (
        typeof record.pid === "number" &&
        isProcessRunning(record.pid) &&
        typeof record.processIdentity === "string" &&
        getProcessIdentity(record.pid) === record.processIdentity
      ) {
        return true;
      }
    } catch {
      /* Strict inspection remains authoritative. */
    }
  }
  return false;
}

/** Resolve aliases using configured folder paths, retaining the stored runtime ID. */
export async function resolveCanonicalRuntime(
  configDir: string,
  folder: string
): Promise<CanonicalRuntime | null> {
  let canonicalPath: string;
  try {
    canonicalPath = await realpath(folder);
  } catch {
    return null;
  }
  const candidates = await findCanonicalRuntimes(configDir, canonicalPath);
  const live: CanonicalRuntime[] = [];
  for (const candidate of candidates) {
    if (
      await hasLiveOwner(
        join(candidate.configDir, "projects", candidate.runtimeProjectId)
      )
    ) {
      live.push(candidate);
    }
  }
  if (live.length > 1)
    throw new Error(
      "process_unverified: multiple runtimes address the canonical folder"
    );
  return (
    live[0] ??
    candidates.find(
      (candidate) =>
        candidate.runtimeProjectId === standaloneProjectId(canonicalPath)
    ) ??
    candidates[0] ??
    null
  );
}

export async function resolveLifecycleDirectory(
  configDir: string,
  projectId: string,
  projectDir?: string
): Promise<string> {
  const runtime = projectDir
    ? await resolveCanonicalRuntime(configDir, projectDir)
    : null;
  return join(
    runtime?.configDir ?? configDir,
    "projects",
    runtime?.runtimeProjectId ?? projectId,
    "lifecycle"
  );
}

function workflowFailureCode(error: unknown): string {
  if (error instanceof WorkflowValidationError) return error.code;

  // Standalone discovery wraps the read error with CLI guidance. Preflight
  // can also receive the filesystem error directly.
  const failure = (error instanceof Error ? (error.cause ?? error) : error) as
    | NodeJS.ErrnoException
    | undefined;
  if (failure?.code === "ENOENT") return "workflow_not_found";
  if (failure?.syscall) return "workflow_read_error";
  return "workflow_validation_error";
}

// Keep raw parser errors (which can contain workflow values) off disk.
export async function recordWorkflowFailure(
  configDir: string,
  projectId: string,
  projectDir: string | undefined,
  error: unknown
): Promise<void> {
  const code = workflowFailureCode(error);
  try {
    const directory = await resolveLifecycleDirectory(
      configDir,
      projectId,
      projectDir
    );
    // A rejected second start cannot describe the running owner's eventual exit.
    if (await hasLiveOwner(join(directory, ".."))) return;
    await writeJsonFile(join(directory, "last-exit.json"), {
      version: 1,
      exitedAt: new Date().toISOString(),
      reason: "fatal_startup",
      diagnostic: { code },
    });
  } catch {
    process.stderr.write(
      "Unable to persist workflow failure in lifecycle/last-exit.json.\n"
    );
  }
}
