import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  parseWorkflowMarkdown,
  resolveRuntimeForState,
  WorkflowValidationError,
} from "@gh-symphony/core";
import {
  getSupportedTrackerKinds,
  resolveWorkflowConfigTrackerAdapter,
} from "@gh-symphony/orchestrator";
import { writeCliError } from "../cli-error.js";
import type { CommandHandler } from "../index.js";

const explain: CommandHandler = async ([file], options) => {
  const workflowPath = resolve(file ?? "WORKFLOW.md");
  try {
    const markdown = await readFile(workflowPath, "utf8");
    const workflow = parseWorkflowMarkdown(markdown, process.env, {
      supportedTrackerKinds: getSupportedTrackerKinds(),
      resolveTrackerAdapter: resolveWorkflowConfigTrackerAdapter,
      workflowPath,
    });
    const limits = workflow.agent.maxConcurrentAgentsByRuntime;
    const states = workflow.lifecycle.activeStates.map((state) => {
      const resolved = resolveRuntimeForState(workflow, state);
      const profile = resolved?.profileId ?? "default";
      return {
        state,
        profile,
        kind: resolved?.runtime.kind ?? "codex-app-server",
        model: resolved?.runtime.model ?? null,
        limit: Object.hasOwn(limits, profile) ? limits[profile] : null,
      };
    });

    if (options.json) {
      process.stdout.write(
        JSON.stringify({ workflowPath, states }, null, 2) + "\n"
      );
      return;
    }
    process.stdout.write("Active state runtime profiles\n");
    for (const { state, profile, kind, model, limit } of states) {
      process.stdout.write(
        `${state}: profile=${profile} kind=${kind} model=${model ?? "unset"} max_concurrent_agents_by_runtime=${limit ?? "unset"}\n`
      );
    }
  } catch (error) {
    writeCliError({
      code:
        error instanceof WorkflowValidationError
          ? error.code
          : "workflow_load_failed",
      path:
        error instanceof WorkflowValidationError ? error.path : workflowPath,
      message: error instanceof Error ? error.message : String(error),
      json: options.json,
    });
  }
};

export default explain;
