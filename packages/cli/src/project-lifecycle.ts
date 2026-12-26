import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  classifyExit,
  type ExitRecord,
  type StopIntent,
} from "@gh-symphony/management-protocol";
import { WorkflowValidationError } from "@gh-symphony/core";
import { writeJsonFile } from "./config.js";
import { START_CAUSES } from "./standalone-project.js";

export interface StartRecord {
  version: 1;
  instanceId: string;
  pid: number;
  processIdentity: string | null;
  startedAt: string;
  startCause: (typeof START_CAUSES)[number];
  cliVersion: string;
}

// The OS identity includes argv, which may contain credentials.
export function fingerprint(identity: string | null): string | null {
  return identity ? createHash("sha256").update(identity).digest("hex") : null;
}

function readRecord<T extends { version: 1 }>(path: string): T | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    return value?.version === 1 ? value : null;
  } catch {
    return null;
  }
}

export function validCommandId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  );
}

// Keep the final identity check, self-signal and confirmation in one event
// loop turn. A SIGTERM handler can run as soon as the socket callback yields.
function writeIntent(path: string, intent: StopIntent): void {
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, JSON.stringify(intent) + "\n", {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function signalWithIntent(
  directory: string,
  target: { pid: number; processIdentity: string | null; commandId?: string },
  force: boolean,
  signal: () => void
): void {
  const path = join(directory, "stop-intent.json");
  const start = readRecord<StartRecord>(join(directory, "start.json"));
  const processIdentity = fingerprint(target.processIdentity);
  const matches =
    start &&
    start.pid === target.pid &&
    processIdentity &&
    (start.processIdentity === processIdentity ||
      start.processIdentity === target.processIdentity);
  const intent: StopIntent = {
    version: 1,
    requestedAt: new Date().toISOString(),
    force,
    ...(validCommandId(target.commandId)
      ? { requestedBy: "agent", commandId: target.commandId }
      : { requestedBy: "local-cli" }),
    target: {
      pid: target.pid,
      processIdentity,
      ...(matches ? { instanceId: start.instanceId } : {}),
    },
  };
  mkdirSync(directory, { recursive: true });
  writeIntent(path, intent);
  try {
    signal();
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  try {
    writeIntent(path, { ...intent, signaledAt: new Date().toISOString() });
  } catch {
    process.stderr.write(
      "Unable to confirm delivery in lifecycle/stop-intent.json.\n"
    );
  }
}

export async function recordExit(
  directory: string,
  start: StartRecord | null,
  reason: ExitRecord["reason"],
  signal?: NodeJS.Signals,
  error?: unknown
): Promise<void> {
  try {
    const intent = readRecord<StopIntent>(join(directory, "stop-intent.json"));
    if (
      reason === "signal" &&
      intent?.target &&
      classifyExit(start, intent, null, Date.now()).kind === "operator_stop"
    ) {
      reason = "operator_stop";
    }
    await writeJsonFile(join(directory, "last-exit.json"), {
      version: 1,
      instanceId: start?.instanceId,
      exitedAt: new Date().toISOString(),
      reason,
      signal,
      ...(error instanceof WorkflowValidationError
        ? { diagnostic: { code: error.code } }
        : {}),
    } satisfies ExitRecord);
  } catch {
    process.stderr.write("Unable to persist lifecycle/last-exit.json.\n");
  }
}

export function lifecycleStatus(directory: string) {
  const start = readRecord<StartRecord>(join(directory, "start.json"));
  const exit = readRecord<ExitRecord>(join(directory, "last-exit.json"));
  const startCause = START_CAUSES.find((cause) => cause === start?.startCause);
  const lastExitReason = [
    "operator_stop",
    "signal",
    "lease_lost",
    "fatal_startup",
    "fatal_runtime",
    "completed",
  ].find((reason) => reason === exit?.reason);
  return { startCause, lastExitReason };
}

export function renderLifecycle(
  status: ReturnType<typeof lifecycleStatus>
): string {
  return (
    (status.startCause ? "Start cause: " + status.startCause + "\n" : "") +
    (status.lastExitReason ? "Last exit: " + status.lastExitReason + "\n" : "")
  );
}
