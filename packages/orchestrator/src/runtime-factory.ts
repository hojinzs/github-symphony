import { join } from "node:path";
import type {
  AgentRuntimeAdapter,
  AgentRuntimeEvent,
  AgentRuntimeEventHandler,
  AgentRuntimeEventSubscription,
  WorkflowDefinition,
} from "@gh-symphony/core";
import {
  buildCustomRuntimeChildEnvironment,
  extractEnvForCodex,
  readAgentVisibleSymphonyContext,
  prepareAgentChildHome,
  configuredAuthEnvironmentNames,
  profileAuthEnvironmentNames,
  readTrackerSecretEnvironmentNames,
  resolveAgentChildHome,
  resolveRuntimeByProfile,
  resolveWorkflowRuntimeCommand,
  stageGitUserIdentity,
} from "@gh-symphony/core";
import {
  createCodexRuntimeAdapter,
  type CodexRuntimeAdapter,
  type CodexRuntimeDependencies,
} from "@gh-symphony/runtime-codex";
import {
  createClaudePrintRuntimeAdapter,
  spawnClaudeTurn,
  type ClaudePrintRuntimeAdapter,
  type ClaudeSpawnDependencies,
  type ClaudeSpawnTurnResult,
} from "@gh-symphony/runtime-claude";

export type WorkflowRuntimeFactoryContext = {
  projectId: string;
  workingDirectory: string;
  runtimeDirectory?: string;
  mcpConfigPath?: string;
  env?: NodeJS.ProcessEnv;
  /**
   * Optional dependencies for codex-app-server. When omitted, the codex
   * adapter uses its production filesystem/process defaults.
   */
  codexDependencies?: CodexRuntimeDependencies;
  /**
   * Temporary shared process-spawn dependencies for claude-print and custom.
   * TODO(#254): rename/split once custom process spawning leaves the Claude
   * adapter layer.
   */
  claudeDependencies?: ClaudeSpawnDependencies;
};

export type WorkflowRuntimeAdapter =
  | CodexRuntimeAdapter
  | ClaudePrintRuntimeAdapter
  | CustomCommandRuntimeAdapter;

export type CustomCommandRuntimeConfig = {
  workingDirectory: string;
  command: string;
  args: readonly string[];
  model?: string;
  authEnvKeys?: readonly string[];
  authEnvKey?: string;
  profileAuthNames?: readonly string[];
  env?: NodeJS.ProcessEnv;
  inheritEnvironment?: boolean;
  runtimeDirectory?: string;
};

export type CustomRuntimeTurnInput = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  command?: string;
  args?: readonly string[];
  /** Rendered workflow prompt for custom commands that consume it from env. */
  prompt?: string;
};

export class CustomCommandRuntimeAdapter implements AgentRuntimeAdapter<
  void,
  CustomRuntimeTurnInput,
  ClaudeSpawnTurnResult,
  AgentRuntimeEvent
> {
  private preparation: Promise<void> | null = null;

  constructor(
    private readonly config: CustomCommandRuntimeConfig,
    private readonly dependencies: ClaudeSpawnDependencies = {}
  ) {}

  async prepare(): Promise<void> {
    this.preparation ??= this.prepareChildHome();
    await this.preparation;
  }

  // TODO(#254): replace ClaudeSpawnTurnResult with a generic turn result once
  // custom process spawning is separated from the Claude adapter layer.
  async spawnTurn(
    input: CustomRuntimeTurnInput
  ): Promise<ClaudeSpawnTurnResult> {
    await this.prepare();
    const env = buildCustomRuntimeChildEnvironment({
      childHome: this.resolveChildHome(),
      source: this.config.env,
      input: input.env,
      authEnvKeys: this.config.authEnvKeys,
      authEnvKey: this.config.authEnvKey,
      profileAuthNames: this.config.profileAuthNames,
      inheritEnvironment: this.config.inheritEnvironment,
    });
    env.SYMPHONY_RENDERED_PROMPT = input.prompt ?? "";
    if (this.config.model === undefined) {
      delete env.SYMPHONY_AGENT_MODEL;
    } else {
      env.SYMPHONY_AGENT_MODEL = this.config.model;
    }
    return await spawnClaudeTurn(
      {
        command: input.command ?? this.config.command,
        args: input.args ?? this.config.args,
        cwd: input.cwd ?? this.config.workingDirectory,
        env,
        // Custom runtimes do not expose Claude wire-protocol stdin.
        stdinMessages: [],
      },
      this.dependencies
    );
  }

  onEvent(
    _handler: AgentRuntimeEventHandler<AgentRuntimeEvent>
  ): AgentRuntimeEventSubscription {
    // Custom runtimes currently expose only process-level turn results; they do
    // not emit structured runtime events.
    return () => {};
  }

  shutdown(): void {}

  cancel(): void {}

  private resolveChildHome(): string {
    return resolveAgentChildHome({
      workingDirectory: this.config.workingDirectory,
      runtimeDirectory: this.config.runtimeDirectory,
    });
  }

  private async prepareChildHome(): Promise<void> {
    const childHome = this.resolveChildHome();
    await prepareAgentChildHome(childHome);
    await stageGitUserIdentity({
      sourceHome: this.config.env?.HOME ?? process.env.HOME ?? "",
      destination: join(childHome, ".gitconfig"),
    });
  }
}

function codexEnvironment(env: NodeJS.ProcessEnv = {}) {
  return {
    agentEnv: extractEnvForCodex(env),
    extraEnv: {
      ...readAgentVisibleSymphonyContext(env),
      HOME: env.HOME,
      CODEX_HOME: env.CODEX_HOME,
      WORKSPACE_RUNTIME_DIR: env.WORKSPACE_RUNTIME_DIR,
    },
    trackerSecretEnvironmentNames: readTrackerSecretEnvironmentNames(env),
  };
}

export function createWorkflowRuntimeAdapter(
  workflow: WorkflowDefinition,
  context: WorkflowRuntimeFactoryContext
): WorkflowRuntimeAdapter {
  const runtime = resolveRuntimeByProfile(
    workflow,
    context.env?.SYMPHONY_RUNTIME_PROFILE ?? "default"
  );

  if (!runtime) {
    return createCodexRuntimeAdapter(
      {
        projectId: context.projectId,
        workingDirectory: context.workingDirectory,
        agentCommand: workflow.codex.command,
        ...codexEnvironment(context.env),
      },
      context.codexDependencies
    );
  }

  switch (runtime.kind) {
    case "codex-app-server":
      return createCodexRuntimeAdapter(
        {
          projectId: context.projectId,
          workingDirectory: context.workingDirectory,
          model: runtime.model,
          agentCommand: resolveWorkflowRuntimeCommand(runtime, workflow.codex),
          ...codexEnvironment(context.env),
        },
        context.codexDependencies
      );
    case "claude-print":
      return createClaudePrintRuntimeAdapter(
        {
          workingDirectory: context.workingDirectory,
          command: runtime.command,
          args: runtime.args,
          model: runtime.model ?? undefined,
          env: context.env,
          authEnvKeys: configuredAuthEnvironmentNames(runtime.auth.env),
          profileAuthNames: profileAuthEnvironmentNames(workflow),
          isolation: {
            bare: runtime.isolation.bare,
            strictMcpConfig: runtime.isolation.strictMcpConfig,
            mcpConfigPath: resolveMcpConfigPath(runtime, context),
          },
        },
        context.claudeDependencies
      );
    case "custom":
      return new CustomCommandRuntimeAdapter(
        {
          workingDirectory: context.workingDirectory,
          command: runtime.command,
          args: runtime.args,
          model: runtime.model ?? undefined,
          env: context.env,
          authEnvKeys: configuredAuthEnvironmentNames(runtime.auth.env),
          profileAuthNames: profileAuthEnvironmentNames(workflow),
          inheritEnvironment: runtime.isolation.inheritEnvironment,
          runtimeDirectory:
            context.runtimeDirectory ?? context.env?.WORKSPACE_RUNTIME_DIR,
        },
        context.claudeDependencies
      );
  }
}

function resolveMcpConfigPath(
  runtime: NonNullable<WorkflowDefinition["runtime"]>,
  context: WorkflowRuntimeFactoryContext
): string | undefined {
  if (!runtime.isolation.strictMcpConfig) {
    return undefined;
  }

  return context.mcpConfigPath ?? defaultEphemeralMcpConfigPath(context);
}

function defaultEphemeralMcpConfigPath(
  context: Pick<WorkflowRuntimeFactoryContext, "workingDirectory">
): string {
  return join(context.workingDirectory, ".runtime", "mcp.json");
}
