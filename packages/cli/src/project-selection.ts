import * as p from "@clack/prompts";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  projectConfigDir,
  projectConfigPath,
  loadGlobalConfig,
  loadProjectConfig,
  type CliProjectConfig,
} from "./config.js";
import { writeCliError } from "./cli-error.js";
import { standaloneProjectId } from "./standalone-project.js";

type ResolveProjectSelectionInput = {
  configDir: string;
  requestedProjectId?: string;
  cwd?: string;
  json?: boolean;
};

export type ManagedProjectResolution =
  | {
      kind: "resolved";
      projectId: string;
      projectConfig: CliProjectConfig;
    }
  | {
      kind:
        | "missing_global_config"
        | "no_projects"
        | "requested_project_missing"
        | "configured_project_missing"
        | "multiple_projects_require_selection";
      message: string;
      projectId?: string;
    };

function isInteractiveTerminal(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

function explicitProjectRequiredMessage(): string {
  return "Multiple legacy repository runtime configs are present. Run 'gh-symphony setup' from the target repository to create a standalone project.\n";
}

function diagnosticProjectRequiredMessage(): string {
  return "Multiple managed projects are configured, cwd has no cached standalone runtime config, and no active project is set. Choose a configured project folder and run the diagnostic from that folder, or pass '--project-id <project-id>' to select one. Run 'gh-symphony project list' to see configured project ids. For doctor, you can also pass '--project-dir <path>'.";
}

function projectConfigRemediation(): string {
  return "Check the project id with 'gh-symphony project list' or select an existing project folder.";
}

function missingProjectConfigMessage(projectId: string): string {
  return `Project "${projectId}" is not configured. ${projectConfigRemediation()}`;
}

async function loadStandaloneProjectFromCwd(
  configDir: string,
  cwd: string
): Promise<ManagedProjectResolution | null> {
  const resolvedCwd = resolve(cwd);
  const projectId = standaloneProjectId(resolvedCwd);
  const projectConfig = await loadProjectConfig(configDir, projectId);
  if (
    projectConfig?.projectDir &&
    resolve(projectConfig.projectDir) === resolvedCwd
  ) {
    return { kind: "resolved", projectId, projectConfig };
  }
  // A failed first start can leave an empty directory. A status snapshot
  // survives a lost project.json even without a global project registration.
  if (
    existsSync(join(projectConfigDir(configDir, projectId), "status.json")) ||
    existsSync(projectConfigPath(configDir, projectId))
  ) {
    return {
      kind: "configured_project_missing",
      projectId,
      message: `Cached configuration for "${projectId}" is missing or invalid for this folder.`,
    };
  }
  return null;
}

export async function inspectManagedProjectSelection(
  input: ResolveProjectSelectionInput
): Promise<ManagedProjectResolution> {
  if (input.requestedProjectId) {
    const projectConfig = await loadProjectConfig(
      input.configDir,
      input.requestedProjectId
    );
    if (!projectConfig) {
      return {
        kind: "requested_project_missing",
        projectId: input.requestedProjectId,
        message: missingProjectConfigMessage(input.requestedProjectId),
      };
    }

    return {
      kind: "resolved",
      projectId: input.requestedProjectId,
      projectConfig,
    };
  }

  const cwdProject = await loadStandaloneProjectFromCwd(
    input.configDir,
    input.cwd ?? process.cwd()
  );
  if (cwdProject) {
    return cwdProject;
  }

  const global = await loadGlobalConfig(input.configDir);
  if (!global) {
    return {
      kind: "missing_global_config",
      message:
        "No standalone project config found. Run 'gh-symphony setup' in a new project folder.",
    };
  }

  const projectIds = global.projects ?? [];
  if (projectIds.length === 0) {
    return {
      kind: "no_projects",
      message:
        "No standalone project config is configured. Run 'gh-symphony setup' in a new project folder.",
    };
  }

  if (projectIds.length === 1) {
    const projectId = projectIds[0]!;
    const projectConfig = await loadProjectConfig(input.configDir, projectId);
    if (!projectConfig) {
      return {
        kind: "configured_project_missing",
        projectId,
        message: missingProjectConfigMessage(projectId),
      };
    }

    return {
      kind: "resolved",
      projectId,
      projectConfig,
    };
  }

  return {
    kind: "multiple_projects_require_selection",
    message: diagnosticProjectRequiredMessage(),
  };
}

export async function resolveManagedProjectConfig(
  input: ResolveProjectSelectionInput
): Promise<CliProjectConfig | null> {
  if (input.requestedProjectId) {
    return loadProjectConfig(input.configDir, input.requestedProjectId);
  }

  const global = await loadGlobalConfig(input.configDir);
  const projectIds = global?.projects ?? [];

  if (projectIds.length === 0) {
    return null;
  }

  if (projectIds.length === 1) {
    return loadProjectConfig(input.configDir, projectIds[0]!);
  }

  if (!isInteractiveTerminal()) {
    writeCliError({
      code: "missing_repository_runtime_config",
      message: explicitProjectRequiredMessage().trimEnd(),
      json: input.json,
    });
    return null;
  }

  const projects = await Promise.all(
    projectIds.map(async (projectId) => ({
      projectId,
      config: await loadProjectConfig(input.configDir, projectId),
    }))
  );

  const selected = await p.select({
    message: "Select a project:",
    options: projects.map(({ projectId, config }) => ({
      value: projectId,
      label: config?.displayName ?? config?.slug ?? projectId,
      hint:
        projectId === global?.activeProject
          ? "current"
          : config && config.displayName && config.displayName !== projectId
            ? projectId
            : undefined,
    })),
    maxItems: 10,
  });

  if (p.isCancel(selected)) {
    p.cancel("Cancelled.");
    process.exitCode = 130;
    return null;
  }

  return loadProjectConfig(input.configDir, selected);
}

export function handleMissingManagedProjectConfig(options?: {
  json?: boolean;
  message?: string;
}): void {
  if (process.exitCode) {
    return;
  }

  writeCliError({
    code: "missing_repository_runtime_config",
    message:
      options?.message ??
      "No standalone project config found. Run 'gh-symphony project start --project-dir <path>' first.",
    json: options?.json,
  });
}
