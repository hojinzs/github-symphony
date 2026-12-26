import * as p from "@clack/prompts";
import { access, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { GlobalOptions } from "../index.js";
import {
  createClient,
  validateToken,
  checkRequiredScopes,
  listUserProjects,
  getProjectDetail,
  GitHubScopeError,
  type GitHubClient,
  type ProjectDetail,
  type ProjectSummary,
} from "../github/client.js";
import {
  ensureGhAuth,
  formatGhAuthRemediation,
  getGhToken,
  GhAuthError,
  REQUIRED_GH_SCOPES,
} from "../github/gh-auth.js";
import {
  abortIfCancelled,
  buildAutomaticStateMappings,
  planWorkflowArtifacts,
  resolvePriorityField,
  promptPriorityConfig,
  collectPriorityLabelNames,
  renderDryRunPreview,
  resolveStatusField,
  writeEcosystem,
  writeWorkflowPlan,
  promptStateMappings,
  promptBlockerCheck,
  promptLegacyGhSymphonyCleanup,
  warnDeprecatedSkipContext,
} from "./workflow-init.js";
import { commandExistsOnPath } from "../utils/command-exists-on-path.js";
import {
  toWorkflowLifecycleConfig,
  validateStateMapping,
} from "../mapping/smart-defaults.js";
import {
  isSupportedInitRuntime,
  normalizeInitRuntime,
  resolveRuntimeCommand,
  type InitRuntimeKind,
} from "../workflow/workflow-runtime.js";

type SetupFlags = {
  nonInteractive: boolean;
  output?: string;
  runtime?: string;
  skipSkills: boolean;
  skipContext: boolean;
};

const SETUP_RUNTIME_CHOICES = "codex-app-server, claude-print";

function parseSetupFlags(args: string[]): SetupFlags {
  const flags: SetupFlags = {
    nonInteractive: false,
    skipSkills: false,
    skipContext: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = args[i + 1];

    switch (arg) {
      case "--non-interactive":
        flags.nonInteractive = true;
        break;
      case "--output":
        if (!next || next.startsWith("-")) {
          throw new Error("Option '--output' argument missing");
        }
        flags.output = next;
        i += 1;
        break;
      case "--runtime":
        if (!next || next.startsWith("-")) {
          throw new Error("Option '--runtime' argument missing");
        }
        flags.runtime = next;
        i += 1;
        break;
      case "--skip-skills":
        flags.skipSkills = true;
        break;
      case "--skip-context":
        flags.skipContext = true;
        break;
      default:
        if (arg?.startsWith("-")) {
          throw new Error(
            `Unknown option '${arg}'. Removed project/workspace flags are no longer supported; run 'gh-symphony setup' from inside the target repository. Supported flags: --non-interactive, --output, --runtime, --skip-skills. Deprecated no-op: --skip-context.`
          );
        }
    }
  }

  return flags;
}

function resolveSetupRuntime(runtime: string | undefined): string {
  return normalizeInitRuntime(runtime ?? "codex-app-server");
}

function validateSetupRuntime(runtime: string): string | null {
  if (isSupportedInitRuntime(runtime)) {
    return null;
  }
  return `Unsupported runtime '${runtime}'. Choose one of: ${SETUP_RUNTIME_CHOICES}.`;
}

async function promptRuntimeSelection(): Promise<InitRuntimeKind> {
  return abortIfCancelled(
    p.select({
      message: "Step 1/5 — Select the agent runtime:",
      options: [
        {
          value: "codex-app-server",
          label: "codex-app-server",
          hint: "Codex app-server JSON-RPC runtime",
        },
        {
          value: "claude-print",
          label: "claude-print",
          hint: "Claude Code non-interactive stream-json runtime",
        },
      ],
    })
  );
}

function runtimeInstallHint(runtime: string): string {
  const command = resolveRuntimeCommand(runtime);
  if (runtime === "claude-print") {
    return `Selected runtime '${runtime}' requires the '${command}' command, but it was not found on PATH. Install Claude Code and confirm '${command} --version' works before running 'gh-symphony project start --project-dir <path>'.`;
  }
  return `Selected runtime '${runtime}' requires the '${command}' command, but it was not found on PATH. Install Codex and confirm '${command} --version' works before running 'gh-symphony project start --project-dir <path>'.`;
}

async function checkRuntimeInstall(runtime: string): Promise<boolean> {
  const command = resolveRuntimeCommand(runtime);
  return commandExistsOnPath(command, {
    access,
    pathEnv: process.env.PATH,
    pathExtEnv: process.env.PATHEXT,
    platform: process.platform,
  });
}

async function warnIfRuntimeMissing(
  runtime: string,
  options: Pick<GlobalOptions, "json">
): Promise<void> {
  if (!(await checkRuntimeInstall(runtime))) {
    const hint = runtimeInstallHint(runtime);
    if (options.json) {
      process.stderr.write(`Warning: ${hint}\n`);
      return;
    }
    p.log.warn(hint);
  }
}

function displayScopeError(
  error: GitHubScopeError,
  retryCommand: string
): void {
  const plural = error.requiredScopes.length === 1 ? "" : "s";
  p.log.error(
    `Token is missing required scope${plural}: ${error.requiredScopes.join(", ")}`
  );
  const currentSet = new Set(error.currentScopes.map((s) => s.toLowerCase()));
  const scopesToAdd = REQUIRED_GH_SCOPES.filter((s) => !currentSet.has(s));
  const scopeArg =
    scopesToAdd.length > 0
      ? scopesToAdd.join(",")
      : error.requiredScopes.join(",");
  p.note(
    `gh auth refresh --scopes ${scopeArg}\n\nThen re-run: ${retryCommand}`,
    "Fix missing scope"
  );
}

function displayGhAuthError(error: GhAuthError): void {
  const remediation = formatGhAuthRemediation(error, {
    retryCommand: "gh-symphony setup",
  });

  p.log.error(`${remediation.title}: ${remediation.message}`);
  p.log.error(remediation.hint);
}

async function resolveProjectDetail(
  client: GitHubClient
): Promise<ProjectDetail> {
  const projects = await listUserProjects(client);

  if (projects.length === 0) {
    throw new Error(
      "No GitHub Projects found. Create a project first and re-run setup."
    );
  }

  if (projects.length === 1) {
    return getProjectDetail(client, projects[0]!.id);
  }

  throw new Error(
    "Error: non-interactive setup requires exactly one GitHub Project. Use 'gh-symphony workflow init' for project selection, then run 'gh-symphony project start --project-dir <path>'."
  );
}

async function selectProjectSummary(
  client: GitHubClient
): Promise<ProjectSummary> {
  const projects = await listUserProjects(client);
  if (projects.length === 0) {
    throw new Error(
      "No GitHub Projects found. Create a project at https://github.com/orgs/YOUR_ORG/projects and re-run."
    );
  }

  const selectedProjectId = await abortIfCancelled(
    p.select({
      message: "Step 2/5 — Select a GitHub Project board:",
      options: projects.map((project) => ({
        value: project.id,
        label: `${project.owner.login}/${project.title}`,
        hint: `${project.openItemCount} items`,
      })),
      maxItems: 15,
    })
  );

  return projects.find((project) => project.id === selectedProjectId)!;
}

function printNonInteractiveSummary(input: {
  githubProjectTitle: string;
  githubProjectId: string;
  workflowPath: string;
  runtime: string;
  repository?: string;
}): void {
  process.stdout.write(
    [
      `GitHub Project   ${input.githubProjectTitle}  (${input.githubProjectId})`,
      ...(input.repository ? [`Repository       ${input.repository}`] : []),
      `WORKFLOW.md      ${input.workflowPath}`,
      `Agent runtime    ${input.runtime}`,
      "Ready. Run 'gh-symphony project start --project-dir <path>' to begin orchestration.",
    ]
      .map((line) => `  ${line}`)
      .join("\n") + "\n"
  );
}

const handler = async (
  args: string[],
  options: GlobalOptions
): Promise<void> => {
  let flags: SetupFlags;
  try {
    flags = parseSetupFlags(args);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Invalid setup arguments"}\n`
    );
    process.exitCode = 2;
    return;
  }
  if (flags.skipContext) {
    warnDeprecatedSkipContext();
  }

  if (flags.nonInteractive) {
    await runNonInteractive(flags, options);
    return;
  }

  await runInteractive(flags, options);
};

export default handler;

function refuseWorkflowReplacement(): void {
  process.stderr.write(
    "Error: WORKFLOW.md already exists. Run 'gh-symphony project start --once' to refresh the project or run interactive setup to confirm replacement.\n"
  );
  process.exitCode = 1;
}

async function runNonInteractive(
  flags: SetupFlags,
  options: GlobalOptions
): Promise<void> {
  const selectedRuntime = resolveSetupRuntime(flags.runtime);
  const runtimeError = validateSetupRuntime(selectedRuntime);
  if (runtimeError) {
    process.stderr.write(`Error: ${runtimeError}\n`);
    process.exitCode = 1;
    return;
  }

  const workflowPath = resolve(flags.output ?? "WORKFLOW.md");
  const standaloneWorkflowPath = resolve(process.cwd(), "WORKFLOW.md");
  if (workflowPath !== standaloneWorkflowPath) {
    process.stderr.write(
      `Error: setup writes the standalone project workflow at ${standaloneWorkflowPath}. Use 'gh-symphony workflow init --output <path>' for a custom output file.\n`
    );
    process.exitCode = 2;
    return;
  }
  if (existsSync(workflowPath)) {
    refuseWorkflowReplacement();
    return;
  }

  let token: string;
  try {
    token = getGhToken();
  } catch {
    process.stderr.write(
      "Error: GitHub token not found. Run 'gh auth login --scopes repo,read:org,project' or set GITHUB_GRAPHQL_TOKEN.\n"
    );
    process.exitCode = 1;
    return;
  }

  const client = createClient(token);

  let viewer;
  try {
    viewer = await validateToken(client);
  } catch {
    process.stderr.write("Error: Invalid GitHub token.\n");
    process.exitCode = 1;
    return;
  }

  const scopeCheck = checkRequiredScopes(viewer.scopes);
  if (!scopeCheck.valid) {
    process.stderr.write(
      `Error: Missing required PAT scopes: ${scopeCheck.missing.join(", ")}\n`
    );
    process.exitCode = 1;
    return;
  }

  let projectDetail: ProjectDetail;
  try {
    projectDetail = await resolveProjectDetail(client);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Unknown error"}\n`
    );
    process.exitCode = 1;
    return;
  }

  const statusField = resolveStatusField(projectDetail);
  if (!statusField) {
    process.stderr.write("Error: No status field found on the project.\n");
    process.exitCode = 1;
    return;
  }

  const mappings = buildAutomaticStateMappings(statusField);
  const { field: priorityField, ambiguous: ambiguousPriorityFields } =
    resolvePriorityField(projectDetail, statusField);
  if (ambiguousPriorityFields.length > 0) {
    process.stderr.write(
      `Warning: Multiple priority-like single-select fields found (${ambiguousPriorityFields.map((field) => `"${field.name}"`).join(", ")}). Writing disabled priority scaffold in non-interactive mode.\n`
    );
  }
  const priority = priorityField
    ? {
        source: "project-field" as const,
        field: priorityField.name,
        values: Object.fromEntries(
          priorityField.options.map((option, index) => [option.name, index])
        ),
      }
    : { source: "disabled" as const };
  const workflowValidation = validateStateMapping(mappings);
  if (!workflowValidation.valid) {
    process.stderr.write(
      `Error: Cannot auto-map columns. ${workflowValidation.errors.join("; ")}\nRun setup without --non-interactive for manual mapping.\n`
    );
    process.exitCode = 1;
    return;
  }

  const { workflowPlan, repository } = await planWorkflowArtifacts({
    cwd: process.cwd(),
    outputPath: workflowPath,
    projectDetail,
    statusField,
    priorityField,
    priority,
    includePriorityTemplates: !priorityField,
    mappings,
    runtime: selectedRuntime,
    skipSkills: flags.skipSkills,
    skipContext: flags.skipContext,
  });

  try {
    await writeFile(workflowPath, workflowPlan.content, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    refuseWorkflowReplacement();
    return;
  }
  await writeEcosystem({
    cwd: process.cwd(),
    projectDetail,
    statusField,
    priorityField,
    priority,
    includePriorityTemplates: !priorityField,
    runtime: selectedRuntime,
    skipSkills: flags.skipSkills,
    skipContext: flags.skipContext,
  });

  const repositoryName = repository
    ? `${repository.owner}/${repository.name}`
    : undefined;

  await warnIfRuntimeMissing(selectedRuntime, options);
  if (options.json) {
    process.stdout.write(
      JSON.stringify({
        status: "created",
        output: workflowPath,
        runtime: selectedRuntime,
        ...(repositoryName ? { repository: repositoryName } : {}),
        githubProjectId: projectDetail.id,
      }) + "\n"
    );
    return;
  }

  printNonInteractiveSummary({
    githubProjectTitle: projectDetail.title,
    githubProjectId: projectDetail.id,
    workflowPath,
    runtime: selectedRuntime,
    repository: repositoryName,
  });
}

async function runInteractive(
  flags: SetupFlags,
  options: GlobalOptions
): Promise<void> {
  p.intro("gh-symphony — One-command Setup");

  const authSpinner = p.spinner();
  authSpinner.start("Checking gh CLI authentication...");

  let login: string;
  let client: GitHubClient;

  try {
    const auth = ensureGhAuth();
    login = auth.login;
    client = createClient(auth.token);
    authSpinner.stop(`Authenticated as ${login}`);
  } catch (error) {
    authSpinner.stop("Authentication failed.");
    if (error instanceof GhAuthError) {
      displayGhAuthError(error);
    } else {
      p.log.error(error instanceof Error ? error.message : "Unknown error");
    }
    process.exitCode = 1;
    return;
  }

  const selectedRuntime = await promptRuntimeSelection();

  const projectsSpinner = p.spinner();
  projectsSpinner.start("Loading GitHub Project boards...");

  let selectedProject: ProjectSummary;
  try {
    selectedProject = await selectProjectSummary(client);
    projectsSpinner.stop(`Selected: ${selectedProject.title}`);
  } catch (error) {
    projectsSpinner.stop("Failed to load projects.");
    if (error instanceof GitHubScopeError) {
      displayScopeError(error, "gh-symphony setup");
    } else {
      p.log.error(error instanceof Error ? error.message : "Unknown error");
    }
    process.exitCode = 1;
    return;
  }

  const detailSpinner = p.spinner();
  detailSpinner.start("Loading project details...");

  let projectDetail: ProjectDetail;
  try {
    projectDetail = await getProjectDetail(client, selectedProject.id);
    detailSpinner.stop(`Loaded: ${projectDetail.title}`);
  } catch (error) {
    detailSpinner.stop("Failed to load project details.");
    p.log.error(error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
    return;
  }

  const statusField = resolveStatusField(projectDetail);
  if (!statusField) {
    p.log.error(
      "No status field found on the project. The project needs a single-select 'Status' field."
    );
    process.exitCode = 1;
    return;
  }

  const priorityResolution = resolvePriorityField(projectDetail, statusField);
  const priorityLabelNames = await collectPriorityLabelNames(
    client,
    projectDetail.linkedRepositories
  );
  const mappings = await promptStateMappings(statusField, {
    stepLabel: "Step 3/5",
  });
  const workflowValidation = validateStateMapping(mappings);
  if (!workflowValidation.valid) {
    p.log.error("Mapping validation failed:");
    for (const error of workflowValidation.errors) {
      p.log.error(`  • ${error}`);
    }
    process.exitCode = 1;
    return;
  }
  for (const warning of workflowValidation.warnings) {
    p.log.warn(`  ⚠ ${warning}`);
  }

  const lifecycleBase = toWorkflowLifecycleConfig(statusField.name, mappings);
  const blockerCheckStates = await promptBlockerCheck(lifecycleBase, {
    stepLabel: "Step 4/5",
  });
  const lifecycle = toWorkflowLifecycleConfig(statusField.name, mappings, {
    blockerCheckStates,
    planningStates: blockerCheckStates,
  });

  const { priority, priorityField } = await promptPriorityConfig({
    priorityResolution,
    labelNames: priorityLabelNames,
    stepLabel: "Step 5/5",
  });

  const workflowPath = resolve(flags.output ?? "WORKFLOW.md");
  const { workflowPlan, ecosystemPlan, repository } =
    await planWorkflowArtifacts({
      cwd: process.cwd(),
      outputPath: workflowPath,
      projectDetail,
      statusField,
      priorityField,
      priority,
      includePriorityTemplates: priority.source === "disabled",
      mappings,
      lifecycle,
      runtime: selectedRuntime,
      skipSkills: flags.skipSkills,
      skipContext: flags.skipContext,
    });

  p.note(
    [
      `GitHub Project: ${projectDetail.title}`,
      `Authenticated:  ${login}`,
      `Agent runtime:  ${selectedRuntime}`,
      `Repository:     current working directory`,
      "",
      renderDryRunPreview(workflowPath, workflowPlan, ecosystemPlan).trimEnd(),
    ].join("\n"),
    "Final summary"
  );

  const confirmed = await abortIfCancelled(
    p.confirm(
      workflowPlan.status === "update"
        ? {
            message: `Replace existing ${workflowPath} and write setup files?`,
            initialValue: false,
          }
        : { message: "Write files and register this managed project?" }
    )
  );

  if (!confirmed) {
    p.cancel("Setup cancelled.");
    process.exitCode = 130;
    return;
  }

  await promptLegacyGhSymphonyCleanup(process.cwd());

  const writeSpinner = p.spinner();
  writeSpinner.start("Writing setup files...");

  try {
    if (workflowPlan.status === "create") {
      await mkdir(dirname(workflowPath), { recursive: true });
      await writeFile(workflowPath, workflowPlan.content, { flag: "wx" });
    } else {
      await writeWorkflowPlan(workflowPlan);
    }
    await writeEcosystem({
      cwd: process.cwd(),
      projectDetail,
      statusField,
      priorityField,
      priority,
      lifecycle,
      includePriorityTemplates: priority.source === "disabled",
      runtime: selectedRuntime,
      skipSkills: flags.skipSkills,
      skipContext: flags.skipContext,
    });
    writeSpinner.stop(
      repository
        ? `Setup saved for ${repository.owner}/${repository.name}.`
        : "Setup saved."
    );
  } catch (error) {
    writeSpinner.stop("Setup failed.");
    p.log.error(error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
    return;
  }

  await warnIfRuntimeMissing(selectedRuntime, options);
  p.outro(
    `Project runtime is ready for ${selectedRuntime}.\n  Run 'gh-symphony project start --project-dir <path>' to begin orchestration.`
  );
}
