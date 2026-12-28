import { describe, expect, it } from "vitest";
import { parseWorkflowMarkdown } from "../workflow/parser.js";
import { buildCustomRuntimeChildEnvironment } from "./custom-child-env.js";
import {
  extractEnvForCodex,
  foreignRuntimeEnvironmentNames,
  profileAuthEnvironmentNames,
} from "./credentials.js";

describe("extractEnvForCodex", () => {
  it("keeps the existing OpenAI runtime keys only", () => {
    expect(
      extractEnvForCodex({
        OPENAI_API_KEY: "sk-openai",
        OPENAI_BASE_URL: "https://openai.example.test/v1",
        OPENAI_PROJECT: "project-123",
        ANTHROPIC_API_KEY: "sk-anthropic",
        CUSTOM_ID: "id",
        CUSTOM_TOKEN: "token",
      })
    ).toEqual({
      OPENAI_API_KEY: "sk-openai",
      OPENAI_BASE_URL: "https://openai.example.test/v1",
      OPENAI_PROJECT: "project-123",
    });
  });
});

function parseCustomDefault(profiles = "") {
  return parseWorkflowMarkdown(`---
tracker:
  kind: github-project
  active_states: [Ready]
  terminal_states: [Done]
runtime:
  kind: custom
  command: tool
  auth:
    env: DEFAULT_SECRET
  isolation:
    inherit_environment: true
${profiles}
---
Prompt`);
}

it("retains default credential ownership after selecting a named runtime", () => {
  const workflow = parseCustomDefault(`runtimes:
  writer:
    kind: claude-print
  helper:
    kind: custom
    command: helper`);
  for (const runtime of Object.values(workflow.runtimeProfiles)) {
    const names = profileAuthEnvironmentNames({ ...workflow, runtime });
    expect(names).toContain("DEFAULT_SECRET");
  }
});

it("preserves Claude login and alternate provider credentials on collisions", () => {
  const login = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "AWS_BEARER_TOKEN_BEDROCK",
    "ANTHROPIC_FOUNDRY_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
  ];
  const excluded = foreignRuntimeEnvironmentNames("claude-print", login);
  expect(login.filter((name) => excluded.has(name))).toEqual([]);
});

it("keeps inherited provider settings for a standalone custom runtime", () => {
  const workflow = parseCustomDefault();
  const source = {
    OPENAI_API_KEY: "key",
    OPENAI_BASE_URL: "https://example.test",
    ANTHROPIC_API_KEY: "claude",
  };
  const child = buildCustomRuntimeChildEnvironment({
    childHome: "/runtime/child-home",
    source,
    input: {},
    authEnvKey: "DEFAULT_SECRET",
    profileAuthNames: profileAuthEnvironmentNames(workflow),
    inheritEnvironment: true,
  });
  for (const [name, value] of Object.entries(source))
    expect(child[name]).toBe(value);
});

it("excludes both credentials from an unrelated inherited custom child", () => {
  const child = buildCustomRuntimeChildEnvironment({
    childHome: "/runtime/child-home",
    source: { CUSTOM_ID: "id", CUSTOM_TOKEN: "token" },
    inheritEnvironment: true,
    profileAuthNames: ["CUSTOM_ID", "CUSTOM_TOKEN"],
  });
  expect(child).not.toHaveProperty("CUSTOM_ID");
  expect(child).not.toHaveProperty("CUSTOM_TOKEN");
});
