import { join } from "node:path";
import { readEnvFile } from "@gh-symphony/core";
import type { OrchestratorProjectConfig } from "@gh-symphony/core";

/**
 * Matches the daemon's managed-project directory layout and environment
 * precedence for CLI consumers that inspect a configured workflow.
 */
export function resolveManagedProjectEnvironment(
  projectConfig: Pick<OrchestratorProjectConfig, "projectDir" | "projectId">,
  runtimeRoot: string
): NodeJS.ProcessEnv {
  const projectDirectory = resolveManagedProjectDirectory(
    projectConfig,
    runtimeRoot
  );
  return resolveWorkflowEnvironment(projectDirectory);
}

export function resolveWorkflowEnvironment(
  projectDirectory: string
): NodeJS.ProcessEnv {
  const envPath = join(projectDirectory, ".env");

  try {
    const projectEnv = readEnvFile(envPath);
    const merged = { ...projectEnv, ...process.env };
    // Match the daemon's dedicated login selection even with a blank override.
    const home = [projectEnv.CODEX_HOME, process.env.CODEX_HOME].find((value) =>
      value?.trim()
    );
    if (home) merged.CODEX_HOME = home;
    else delete merged.CODEX_HOME;
    return merged;
  } catch {
    // The daemon warns and continues when the managed project env cannot be
    // read; diagnostics and preflight must not become stricter than runtime.
    return process.env;
  }
}

export function resolveManagedProjectDirectory(
  projectConfig: Pick<OrchestratorProjectConfig, "projectDir" | "projectId">,
  runtimeRoot: string
): string {
  return (
    projectConfig.projectDir ??
    join(runtimeRoot, "projects", encodeURIComponent(projectConfig.projectId))
  );
}
