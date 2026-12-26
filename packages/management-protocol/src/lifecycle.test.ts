import { describe, expect, it } from "vitest";
import { classifyExit, type ExitRecord, type StopIntent } from "./index.js";

const startedAt = new Date(0).toISOString();
const start = { instanceId: "a", pid: 42, processIdentity: "birth", startedAt };
const intent: StopIntent = {
  version: 1,
  requestedBy: "local-cli",
  requestedAt: startedAt,
  target: start,
  force: true,
};
const failure: ExitRecord = {
  version: 1,
  reason: "fatal_startup",
  exitedAt: new Date(1000).toISOString(),
  diagnostic: { code: "workflow_parse_error" },
};

describe("classifyExit", () => {
  it("SL-05 preserves a signaled force stop across reboot without an exit", () => {
    expect(
      classifyExit(
        start,
        { ...intent, signaledAt: startedAt },
        null,
        86_400_000
      )
    ).toEqual({ kind: "operator_stop", requestedBy: "local-cli" });
  });

  it("SL-11 expires an unconfirmed stop only after 60 seconds", () => {
    expect(classifyExit(start, intent, null, 60_000).kind).toBe(
      "operator_stop"
    );
    expect(classifyExit(start, intent, null, 60_001).kind).toBe("unexpected");
  });

  it("SL-11 requires both PID and birth identity when no instance ID is available", () => {
    const agent = {
      ...intent,
      requestedBy: "agent" as const,
      target: { pid: 42, processIdentity: "birth" },
    };
    expect(classifyExit(start, agent, null, 1)).toEqual({
      kind: "operator_stop",
      requestedBy: "agent",
    });
    for (const change of [
      { pid: 43 },
      { processIdentity: "other" },
      { instanceId: "b" },
    ]) {
      expect(
        classifyExit(
          start,
          { ...agent, target: { ...agent.target, ...change } },
          null,
          1
        ).kind
      ).toBe("unexpected");
    }
  });

  it("SL-08 blocks workflow failures before and after acquiring locks", () => {
    const blocked = { kind: "blocked_config", code: "workflow_parse_error" };
    expect(classifyExit(null, null, failure, 1000)).toEqual(blocked);
    expect(classifyExit(start, intent, failure, 1000)).toEqual(blocked);
    expect(
      classifyExit(start, null, { ...failure, instanceId: "a" }, 1000)
    ).toEqual(blocked);
  });

  it("preserves a confirmed stop at or after a failed preflight", () => {
    for (const ms of [1000, 2000]) {
      const requestedAt = new Date(ms).toISOString();
      expect(
        classifyExit(
          start,
          { ...intent, requestedAt, signaledAt: requestedAt },
          failure,
          86_400_000
        ).kind
      ).toBe("operator_stop");
    }
  });

  it("ignores stale failures and treats an exit alone as unexpected", () => {
    const later = { ...start, startedAt: new Date(2000).toISOString() };
    expect(classifyExit(later, null, failure, 3000)).toEqual({
      kind: "unexpected",
      reason: "unknown",
    });
    expect(
      classifyExit(start, null, { ...failure, instanceId: "b" }, 3000).kind
    ).toBe("unexpected");
    expect(
      classifyExit(
        start,
        null,
        { ...failure, instanceId: "a", reason: "signal" },
        3000
      )
    ).toEqual({ kind: "unexpected", reason: "signal" });
  });
});
