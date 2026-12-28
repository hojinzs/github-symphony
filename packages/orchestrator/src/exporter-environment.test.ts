import { describe, expect, it } from "vitest";
import { parseWorkflowMarkdown } from "@gh-symphony/core";
import {
  validateExporterCredentialNames,
  stripExporterCredentials,
} from "./exporter-environment.js";

describe("OT-09 exporter credential ownership", () => {
  function namedProfiles(reference: string) {
    return parseWorkflowMarkdown(
      `---
runtime:
  kind: codex-app-server
runtimes:
  plan:
    kind: custom
    command: planner
    auth:
      env: PLAN_AUTH
  review:
    kind: custom
    command: reviewer
    auth:
      env: [REVIEW_ID, REVIEW_AUTH]
observability:
  otlp:
    enabled: false
    headers:
      Authorization: $${reference}
---
Prompt`,
      {}
    );
  }

  it("rejects a credential owned only by an unselected named profile", () => {
    expect(() =>
      validateExporterCredentialNames(namedProfiles("REVIEW_AUTH"), [])
    ).toThrow(/use a distinct exporter credential name/);
  });

  it("returns only the unrelated exporter reference for stripping", () => {
    expect(
      validateExporterCredentialNames(namedProfiles("EXPORT_AUTH"), [])
    ).toEqual(new Set(["EXPORT_AUTH"]));
  });

  it.each([
    ["CLAUDE_CODE_OAUTH_TOKEN", "claude-print", "codex-app-server", "default"],
    ["AWS_SECRET_ACCESS_KEY", "codex-app-server", "claude-print", "review"],
    ["OPENAI_PROJECT", "claude-print", "codex-app-server", "review"],
  ])(
    "identifies the metrics header and owner of %s",
    (name, kind, other, owner) => {
      const workflow = parseWorkflowMarkdown(`---
runtime:
  kind: ${kind}
runtimes:
  review:
    kind: ${other}
observability:
  otlp:
    metrics:
      headers: env:${name}
---
Prompt`);
      expect(() => validateExporterCredentialNames(workflow, [])).toThrow(
        `observability.otlp.metrics.headers conflicts with runtime profile "${owner}"`
      );
    }
  );

  it("checks the implicit Codex default for legacy workflows", () => {
    const workflow = parseWorkflowMarkdown(`---
observability:
  otlp:
    logs:
      headers:
        Authorization: $OPENAI_ORG_ID
---
Prompt`);
    expect(() => validateExporterCredentialNames(workflow, [])).toThrow(
      'observability.otlp.logs.headers conflicts with runtime profile "default"'
    );
  });

  it("accepts a Claude-only reference without a Claude runtime", () => {
    expect(
      validateExporterCredentialNames(
        namedProfiles("AWS_SECRET_ACCESS_KEY"),
        []
      )
    ).toEqual(new Set(["AWS_SECRET_ACCESS_KEY"]));
  });

  it.each([false, true])(
    "strips all final sources when enabled=%s",
    (enabled) => {
      const workflow = parseWorkflowMarkdown(
        `---
observability:
  otlp:
    enabled: ${enabled}
    headers:
      Authorization: $ARBITRARY_AUTH
---
Prompt`,
        {}
      );
      const names = validateExporterCredentialNames(workflow, ["TRACKER_AUTH"]);
      expect(
        stripExporterCredentials(
          {
            ARBITRARY_AUTH: "explicit-secret",
            OTEL_EXPORTER_OTLP_HEADERS: "project-secret",
            OTEL_EXPORTER_OTLP_LOGS_CLIENT_KEY: "process-secret",
            OTEL_EXPORTER_OTLP_METRICS_CLIENT_CERTIFICATE: "certificate",
            OPENAI_API_KEY: "agent-secret",
            TRACKER_AUTH: "tracker-secret",
            NON_SECRET: "unchanged",
          },
          names
        )
      ).toEqual({
        OPENAI_API_KEY: "agent-secret",
        TRACKER_AUTH: "tracker-secret",
        NON_SECRET: "unchanged",
      });
    }
  );

  it.each([
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "CUSTOM_AUTH",
    "TRACKER_AUTH",
    "OTEL_EXPORTER_OTLP_HEADERS",
  ])("rejects shared name %s without reading a value", (name) => {
    const workflow = parseWorkflowMarkdown(
      `---
runtime:
  kind: custom
  command: agent
  auth:
    env: ${name === "CUSTOM_AUTH" || name === "OTEL_EXPORTER_OTLP_HEADERS" ? name : "CUSTOM_AUTH"}
observability:
  otlp:
    enabled: false
    headers:
      Authorization: $${name}
---
Prompt`,
      {}
    );
    expect(() =>
      validateExporterCredentialNames(workflow, ["TRACKER_AUTH"])
    ).toThrow(/use a distinct exporter credential name/);
  });
});
