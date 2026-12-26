import type { UUID, UtcTimestamp } from "./contracts.js";

interface Instance {
  instanceId: UUID;
  pid: number;
  processIdentity: string | null;
}

export interface StopIntent {
  version: 1;
  requestedAt: UtcTimestamp;
  requestedBy: "local-cli" | "agent";
  commandId?: UUID;
  target: Omit<Instance, "instanceId"> & { instanceId?: UUID };
  force: boolean;
  signaledAt?: UtcTimestamp;
}

export interface ExitRecord {
  version: 1;
  instanceId?: UUID;
  exitedAt: UtcTimestamp;
  reason:
    | "operator_stop"
    | "signal"
    | "lease_lost"
    | "fatal_startup"
    | "fatal_runtime"
    | "completed";
  signal?: string;
  diagnostic?: { code: string };
}

export type ExitClassification =
  | { kind: "operator_stop"; requestedBy: StopIntent["requestedBy"] }
  | { kind: "blocked_config"; code: string }
  | { kind: "unexpected"; reason: ExitRecord["reason"] | "unknown" };

function matches(start: Instance, intent: StopIntent, nowMs: number): boolean {
  const age = nowMs - Date.parse(intent.requestedAt);
  if (!intent.signaledAt && !(age >= 0 && age <= 60_000)) return false;
  const target = intent.target;
  if (target.instanceId) return target.instanceId === start.instanceId;
  return (
    target.pid === start.pid &&
    !!target.processIdentity &&
    target.processIdentity === start.processIdentity
  );
}

/** Pass observation time explicitly so replay never depends on the host clock. */
export function classifyExit(
  start: (Instance & { startedAt: UtcTimestamp }) | null,
  intent: StopIntent | null,
  exit: ExitRecord | null,
  nowMs: number
): ExitClassification {
  // A preflight failure may follow an older instance's successful stop.
  const preflight =
    exit &&
    !exit.instanceId &&
    exit.reason === "fatal_startup" &&
    (!start || Date.parse(exit.exitedAt) >= Date.parse(start.startedAt));
  if (
    start &&
    intent?.target &&
    matches(start, intent, nowMs) &&
    (!preflight || Date.parse(exit.exitedAt) <= Date.parse(intent.requestedAt))
  ) {
    return { kind: "operator_stop", requestedBy: intent.requestedBy };
  }
  if (!exit || (!preflight && exit.instanceId !== start?.instanceId)) {
    return { kind: "unexpected", reason: "unknown" };
  }
  const code = exit.diagnostic?.code;
  if (exit.reason === "fatal_startup" && code?.startsWith("workflow_")) {
    return { kind: "blocked_config", code };
  }
  return { kind: "unexpected", reason: exit.reason };
}
