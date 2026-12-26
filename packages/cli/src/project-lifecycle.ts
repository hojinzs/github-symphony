import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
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

export const validCommandId = validUuid;

function validUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  );
}

// Serialize only the read/rename and read/unlink pairs across CLI processes.
// Never hold the lock during fsync or signal delivery. A crashed owner leaves
// its PID in the link. Bounded contention follows the storage warning path.
function updateIntent(path: string, update: () => void): void {
  const lock = path + ".lock";
  for (let attempt = 0; ; attempt++) {
    try {
      symlinkSync(String(process.pid), lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 100)
        throw error;
      try {
        const pid = Number(readlinkSync(lock));
        if (Number.isSafeInteger(pid) && pid > 0) process.kill(pid, 0);
      } catch (probe) {
        const code = (probe as NodeJS.ErrnoException).code;
        if (code === "ENOENT") continue;
        if (code === "ESRCH") {
          rmSync(lock, { force: true });
          continue;
        }
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
    }
  }
  try {
    update();
  } finally {
    unlinkSync(lock);
  }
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
    updateIntent(path, () => {
      if (!intent.signaledAt) {
        const previous = readRecord<StopIntent>(path);
        if (
          previous?.signaledAt &&
          previous.target?.pid === intent.target.pid &&
          previous.target.processIdentity === intent.target.processIdentity &&
          previous.target.instanceId === intent.target.instanceId
        )
          return;
      }
      renameSync(temp, path);
    });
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
  const intent = {
    requestId: randomUUID(),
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
  } satisfies StopIntent & { requestId: string };
  try {
    mkdirSync(directory, { recursive: true });
    writeIntent(path, intent);
  } catch {
    process.stderr.write(
      "Unable to persist lifecycle/stop-intent.json. Attempting stop anyway.\n"
    );
    signal();
    return;
  }
  try {
    signal();
  } catch (error) {
    try {
      updateIntent(path, () => {
        if (readRecord<typeof intent>(path)?.requestId === intent.requestId) {
          rmSync(path, { force: true });
        }
      });
    } catch {
      process.stderr.write("Unable to remove lifecycle/stop-intent.json.\n");
    }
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
) {
  let requestedBy: StopIntent["requestedBy"] | undefined;
  try {
    const intent = readRecord<StopIntent>(join(directory, "stop-intent.json"));
    if (reason === "signal" && intent?.target) {
      const exit = classifyExit(start, intent, null, Date.now());
      if (exit.kind === "operator_stop") {
        reason = exit.kind;
        if (exit.requestedBy === "agent" || exit.requestedBy === "local-cli")
          requestedBy = exit.requestedBy;
      }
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
  return { reason, requestedBy };
}

// Snapshot before start.json is replaced and stale stop intent is removed.
export function previousLifecycle(directory: string) {
  const start = readRecord<StartRecord>(join(directory, "start.json"));
  const previousInstanceId = validUuid(start?.instanceId)
    ? start.instanceId
    : undefined;
  if (!previousInstanceId)
    return { previousInstanceId, previousExitReason: undefined };
  // A rejected preflight can overwrite last-exit without ever owning start.json.
  // Keep matching signaled intent available even when that exit is unrelated.
  const exit = readRecord<ExitRecord>(join(directory, "last-exit.json"));
  const { lastExitReason } = readStatus(
    directory,
    start,
    exit?.instanceId === previousInstanceId ? exit : null
  );
  return { previousInstanceId, previousExitReason: lastExitReason };
}

export function lifecycleStatus(directory: string) {
  return readStatus(
    directory,
    readRecord<StartRecord>(join(directory, "start.json")),
    readRecord<ExitRecord>(join(directory, "last-exit.json"))
  );
}

function readStatus(
  directory: string,
  start: StartRecord | null,
  exit: ExitRecord | null
) {
  const startCause = START_CAUSES.find((cause) => cause === start?.startCause);
  const intent = readRecord<StopIntent>(join(directory, "stop-intent.json"));
  if (
    intent?.signaledAt &&
    classifyExit(start, intent, exit, Date.now()).kind === "operator_stop"
  ) {
    return { startCause, lastExitReason: "operator_stop" as const };
  }
  if (exit?.instanceId && start && exit.instanceId !== start.instanceId) {
    return { startCause, lastExitReason: undefined };
  }
  const lastExitReason = (
    [
      "operator_stop",
      "signal",
      "lease_lost",
      "fatal_startup",
      "fatal_runtime",
      "completed",
    ] as const
  ).find((reason) => reason === exit?.reason);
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
