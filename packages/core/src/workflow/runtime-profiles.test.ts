import { expect, it } from "vitest";
import {
  resolveRuntimeForState,
  resolveWorkflowRuntimeCommand,
  resolveWorkflowRuntimeTimeouts,
} from "./config.js";
import { parseWorkflowMarkdown, WorkflowValidationError } from "./parser.js";

function parse(fields: string) {
  return parseWorkflowMarkdown(
    `---
tracker:
  kind: file
  active_states: [Ready, In progress, Land]
${fields}
---
Prompt`,
    {}
  );
}

const base = `runtime:
  kind: codex-app-server`;

it("preserves the legacy Codex definition and fallback", () => {
  const workflow = parse(`codex:
  command: legacy
  read_timeout_ms: 8000`);
  expect(workflow).toMatchInlineSnapshot(`
    {
      "agent": {
        "maxConcurrentAgents": 10,
        "maxConcurrentAgentsByRuntime": {},
        "maxConcurrentAgentsByState": {},
        "maxFailureRetries": 10,
        "maxRetryBackoffMs": 300000,
        "maxTurns": 20,
        "retryBaseDelayMs": 10000,
        "runtimeByState": {},
      },
      "agentCommand": "legacy",
      "codex": {
        "approvalPolicy": null,
        "command": "legacy",
        "readTimeoutMs": 8000,
        "stallTimeoutMs": 300000,
        "threadSandbox": null,
        "turnSandboxPolicy": null,
        "turnTimeoutMs": 3600000,
      },
      "continuationGuidance": null,
      "diagnostics": [],
      "format": "front-matter",
      "githubProjectId": null,
      "hookPath": null,
      "hooks": {
        "afterCreate": null,
        "afterRun": null,
        "beforeRemove": null,
        "beforeRun": null,
        "timeoutMs": 60000,
      },
      "lifecycle": {
        "activeStates": [
          "Ready",
          "In progress",
          "Land",
        ],
        "planningStates": [],
        "requiredLabels": [],
        "stateFieldName": "Status",
        "terminalStates": [
          "Done",
        ],
      },
      "maxConcurrentByState": {},
      "observability": {
        "otlp": null,
      },
      "polling": {
        "intervalMs": 30000,
      },
      "promptTemplate": "Prompt",
      "repository": null,
      "runtime": null,
      "runtimeProfiles": {},
      "server": {
        "port": null,
      },
      "tracker": {
        "activeStates": [
          "Ready",
          "In progress",
          "Land",
        ],
        "apiKey": null,
        "blockerCheckStates": [
          "Ready",
        ],
        "deprecatedKeys": [],
        "endpoint": null,
        "kind": "file",
        "pickupLabels": {
          "exclude": [],
          "include": [],
        },
        "planningStates": [],
        "priority": null,
        "priorityFieldName": null,
        "projectId": null,
        "projectSlug": null,
        "provider": {},
        "requiredLabels": [],
        "stateFieldName": "Status",
        "terminalStates": [
          "Done",
        ],
      },
      "workspace": {
        "root": null,
      },
    }
  `);
  expect(resolveRuntimeForState(workflow, "Ready")).toBeNull();
  expect(resolveWorkflowRuntimeTimeouts(workflow.runtime, workflow.codex)).toBe(
    workflow.codex
  );
});

it("resolves normalized routes and inherits only omitted timeout blocks", () => {
  const workflow = parse(`
codex:
  read_timeout_ms: 7000
runtime:
  kind: codex-app-server
  model: main
  command: local
  args: [app-server]
  timeouts:
    read_timeout_ms: 8000
runtimes:
  plan-1:
    kind: claude-print
  land:
    kind: custom
    command: ship
    args: [fast]
    model: small
    timeouts:
      turn_timeout_ms: 9000
agent:
  runtime_by_state:
    " READY ": plan-1
    Land: land
  max_concurrent_agents_by_runtime:
    default: 3
    plan-1: 1
`);
  expect(workflow.agentCommand).toBe("local app-server");
  expect(workflow.agent.maxConcurrentAgentsByRuntime).toEqual({
    default: 3,
    "plan-1": 1,
  });
  expect(workflow.runtime?.model).toBe("main");
  expect(resolveRuntimeForState(workflow, "In progress")).toEqual({
    profileId: "default",
    runtime: workflow.runtime,
  });
  expect(resolveRuntimeForState(workflow, " ready ")).toMatchObject({
    profileId: "plan-1",
    runtime: {
      model: null,
      command: "claude",
      args: [],
      timeouts: workflow.runtime?.timeouts,
      timeoutSources: workflow.runtime?.timeoutSources,
    },
  });
  const land = resolveRuntimeForState(workflow, "LAND")!;
  expect(land.runtime.model).toBe("small");
  expect(resolveWorkflowRuntimeCommand(land.runtime, workflow.codex)).toBe(
    "ship fast"
  );
  expect(
    resolveWorkflowRuntimeTimeouts(land.runtime, workflow.codex)
  ).toMatchObject({ readTimeoutMs: 7000, turnTimeoutMs: 9000 });
  expect(workflow.diagnostics).toEqual([]);
});

it.each(["timeouts:", "timeouts: null"])(
  "inherits default timeouts and sources for %s",
  (entry) => {
    const workflow = parse(`${base}
  timeouts:
    read_timeout_ms: 7000
runtimes:
  plan:
    kind: claude-print
    ${entry}`);
    expect(workflow.runtimeProfiles.plan).toMatchObject({
      timeouts: workflow.runtime?.timeouts,
      timeoutSources: workflow.runtime?.timeoutSources,
    });
  }
);

it("preserves model arguments when model is omitted", () => {
  const workflow = parse(`${base}
  args: [-c, "model=one"]
runtimes:
  plan:
    kind: claude-print
    args: [--model, two]`);
  expect(workflow.runtime).toMatchObject({
    model: null,
    args: ["-c", "model=one"],
  });
  expect(workflow.runtimeProfiles.plan).toMatchObject({
    model: null,
    args: ["--model", "two"],
  });
});

it.each([
  [
    "unknown profile",
    `${base}
agent:
  runtime_by_state:
    Ready: constructor`,
    "agent.runtime_by_state.Ready",
  ],
  [
    "reserved name",
    `${base}
runtimes:
  default:
    kind: claude-print`,
    "runtimes.default",
  ],
  [
    "prototype key",
    `${base}
runtimes:
  __proto__:
    kind: claude-print`,
    "runtimes.__proto__",
  ],
  [
    "invalid name",
    `${base}
runtimes:
  Bad_name:
    kind: claude-print`,
    "runtimes.Bad_name",
  ],
  [
    "profiles without runtime",
    `runtimes:
  plan:
    kind: claude-print`,
    "runtime",
  ],
  [
    "routes without runtime",
    `agent:
  runtime_by_state:
    Ready: default`,
    "runtime",
  ],
  [
    "empty default model",
    `${base}
  model: ""`,
    "runtime.model",
  ],
  [
    "empty profile model",
    `${base}
runtimes:
  plan:
    kind: claude-print
    model: ""`,
    "runtimes.plan.model",
  ],
  [
    "named Codex model conflict",
    `${base}
runtimes:
  plan:
    kind: codex-app-server
    model: one
    args: [-c, "model=two"]`,
    "runtimes.plan.model",
  ],
  [
    "default Claude model conflict",
    `runtime:
  kind: claude-print
  model: one
  args: [--model, two]`,
    "runtime.model",
  ],
  [
    "Codex model conflict",
    `runtime:
  kind: codex-app-server
  model: one
  args: [-c,"model=two"]`,
    "runtime.model",
  ],
  [
    "Claude model conflict",
    `${base}
runtimes:
  plan:
    kind: claude-print
    model: one
    args: [--model=two]`,
    "runtimes.plan.model",
  ],
])("rejects %s", (_, fields, path) => {
  expect(() => parse(fields)).toThrowError(WorkflowValidationError);
  expect(() => parse(fields)).toThrowError(expect.objectContaining({ path }));
});

it("drops inactive routes and keeps the last normalized mapping", () => {
  const workflow = parse(`${base}
runtimes:
  plan:
    kind: claude-print
agent:
  runtime_by_state:
    Done: plan
    Ready: plan
    " ready ": default`);
  expect(workflow.agent.runtimeByState).toEqual({ ready: "default" });
  expect(workflow.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ["state_runtime_entry_ignored", "agent.runtime_by_state.Done"],
    ["state_runtime_entry_ignored", "agent.runtime_by_state.Ready"],
  ]);
});

it.each([
  "missing: 1",
  "default: 0",
  "default: -1",
  "default: 1.5",
  'default: "2"',
])("ignores runtime limit %s", (entry) => {
  const workflow = parse(`${base}
agent:
  max_concurrent_agents_by_runtime:
    ${entry}`);
  expect(workflow.agent.maxConcurrentAgentsByRuntime).toEqual({});
  expect(workflow.diagnostics).toMatchObject([
    {
      code: "runtime_concurrency_entry_ignored",
      path: "agent.max_concurrent_agents_by_runtime." + entry.split(":")[0],
    },
  ]);
});

it.each(["--session-id", "-m", "one\ntwo", "one\t", "one\u0085two"])(
  "rejects default model %j",
  (model) => {
    expect(() =>
      parse(`runtime:
  kind: claude-print
  model: ${JSON.stringify(model)}`)
    ).toThrowError(expect.objectContaining({ path: "runtime.model" }));
  }
);

it.each(["--session-id", "one\ntwo"])("rejects profile model %j", (model) => {
  expect(() =>
    parse(`${base}
runtimes:
  plan:
    kind: claude-print
    model: ${JSON.stringify(model)}`)
  ).toThrowError(expect.objectContaining({ path: "runtimes.plan.model" }));
});

it("preserves punctuation in runtime model names", () => {
  const workflow = parse(`${base}
  model: "provider/model-1.2:latest"
runtimes:
  plan:
    kind: claude-print
    model: "sonnet[1m]"`);
  expect(workflow.runtime?.model).toBe("provider/model-1.2:latest");
  expect(workflow.runtimeProfiles.plan?.model).toBe("sonnet[1m]");
});

it.each(["HOME", "SHELL", "USERPROFILE", "GH_CONFIG_DIR", "SYMPHONY_ISSUE_ID"])(
  "rejects %s at runtime.auth.env",
  (name) => {
    expect(() =>
      parse(`runtime:
  kind: claude-print
  auth:
    env: ${name}`)
    ).toThrowError(
      expect.objectContaining({
        path: "runtime.auth.env",
        message: expect.stringContaining(
          `"runtime.auth.env" cannot use reserved environment name "${name}"`
        ),
      })
    );
  }
);

it("reports the full profile path when a custom command claims PATH", () => {
  expect(() =>
    parse(`${base}
runtimes:
  plan:
    kind: custom
    command: plan
    auth:
      env: PATH`)
  ).toThrowError(
    expect.objectContaining({
      path: "runtimes.plan.auth.env",
      message: expect.stringContaining(
        '"runtimes.plan.auth.env" cannot use reserved environment name "PATH"'
      ),
    })
  );
});

it("preserves a single auth variable for the default runtime and a profile", () => {
  const workflow = parse(`runtime:
  kind: claude-print
  auth:
    env: ACME_TOKEN
runtimes:
  plan:
    kind: custom
    command: plan
    auth:
      env: PLAN_TOKEN`);
  expect(workflow.runtime?.auth.env).toBe("ACME_TOKEN");
  expect(workflow.runtimeProfiles.plan?.auth.env).toBe("PLAN_TOKEN");
});

it.each(["PATH", "GITHUB_TOKEN"])(
  "rejects unset reserved %s at the list index",
  (name) => {
    expect(() =>
      parse(`${base}
runtimes:
  plan:
    kind: custom
    command: plan
    auth:
      env: [PLAN_TOKEN, ${name}]`)
    ).toThrowError(
      expect.objectContaining({
        path: "runtimes.plan.auth.env[1]",
        message: expect.stringContaining(
          '"runtimes.plan.auth.env[1]" cannot use reserved'
        ),
      })
    );
  }
);

const invalidAuthName =
  "must be an environment name without whitespace, control characters or '='";

it.each([
  ["[]", "must contain at least one environment name"],
  ['"TOKEN=private-value"', invalidAuthName],
  ['" token"', invalidAuthName],
])(
  "rejects invalid default auth.env %s without echoing input",
  (value, reason) => {
    expect(() =>
      parse(`${base}
  auth:
    env: ${value}`)
    ).toThrowError(
      expect.objectContaining({
        path: "runtime.auth.env",
        message: `Workflow front matter field "runtime.auth.env" ${reason}.`,
      })
    );
  }
);

it.each([
  ["PLAN_TOKEN", "duplicates an earlier environment name"],
  ["plan_token", "duplicates an earlier environment name"],
  ["PLAN TOKEN", invalidAuthName],
  ["KEY=private-value", invalidAuthName],
  ["KEY\u0000TOKEN", invalidAuthName],
])("reports invalid profile auth entry %j at its index", (name, reason) => {
  expect(() =>
    parse(`${base}
runtimes:
  plan:
    kind: custom
    command: plan
    auth:
      env: [PLAN_TOKEN, ${JSON.stringify(name)}]`)
  ).toThrowError(
    expect.objectContaining({
      path: "runtimes.plan.auth.env[1]",
      message: `Invalid profile runtimes.plan. Workflow front matter field "runtimes.plan.auth.env[1]" ${reason}.`,
    })
  );
});

it("preserves custom key spelling and allows reuse across profiles", () => {
  const workflow = parse(`runtime:
  kind: custom
  command: run
  auth:
    env: 1.Acme-key
runtimes:
  plan:
    kind: custom
    command: plan
    auth:
      env: [1.Acme-key, Acme_Key]`);
  expect(workflow.runtime?.auth.env).toBe("1.Acme-key");
  expect(workflow.runtimeProfiles.plan?.auth.env).toEqual([
    "1.Acme-key",
    "Acme_Key",
  ]);
});
