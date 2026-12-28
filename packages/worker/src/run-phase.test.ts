import { describe, expect, it } from "vitest";
import { isTerminalRunPhase, resolveExitRunPhase } from "./run-phase.js";

describe("resolveExitRunPhase", () => {
  it("marks successful exits as succeeded from non-terminal phases", () => {
    expect(
      resolveExitRunPhase("initializing_session", { code: 0, signal: null })
    ).toBe("succeeded");
  });

  it("marks failed exits as failed from non-terminal phases", () => {
    expect(
      resolveExitRunPhase("launching_agent", { code: 1, signal: null })
    ).toBe("failed");
  });

  it("keeps a child exit from completing the worker during final sync", () => {
    expect(resolveExitRunPhase("finishing", { code: 0, signal: null })).toBe(
      "finishing"
    );
  });

  it("preserves an existing terminal phase", () => {
    expect(
      resolveExitRunPhase("timed_out", { code: 1, signal: "SIGTERM" })
    ).toBe("timed_out");
  });

  it("recognizes every terminal phase before a child exit is handled", () => {
    expect(isTerminalRunPhase("failed")).toBe(true);
    expect(isTerminalRunPhase("timed_out")).toBe(true);
    expect(isTerminalRunPhase("canceled_by_reconciliation")).toBe(true);
    expect(isTerminalRunPhase("streaming_turn")).toBe(false);
  });
});
