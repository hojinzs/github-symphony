import * as fs from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createConnection, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectLockHandle } from "@gh-symphony/orchestrator";
import type { CliProjectConfig, DaemonPidRecord } from "./config.js";

const probes = vi.hoisted(() => ({
  cwd: vi.fn(),
  identity: vi.fn(),
  running: vi.fn(),
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual };
});

vi.mock("@gh-symphony/orchestrator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@gh-symphony/orchestrator")>()),
  getProcessCwd: probes.cwd,
  getProcessIdentity: probes.identity,
  isProcessRunning: probes.running,
}));

import {
  expectedStopSocketPath,
  inspectExpectedStopTarget,
  installExpectedStopProcessIdentity,
  startExpectedStopServer,
  stopExpectedTarget,
  type ExpectedStopContext,
} from "./expected-stop.js";
import { recordWorkflowFailure } from "./local-project-runtime.js";
import {
  lifecycleStatus,
  previousLifecycle,
  signalWithIntent,
  fingerprint,
} from "./project-lifecycle.js";
import stopCommand from "./commands/stop.js";

let root: string;
let context: ExpectedStopContext;
let paths: string[];
let contents: string[];
let server: Server | undefined;
const target = { pid: process.pid, processIdentity: "fixture-start-identity" };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "expected-stop-"));
  context = { configDir: root, projectId: "fixture", projectDir: root };
  await mkdir(join(root, "projects", "fixture"), { recursive: true });
  const lock: ProjectLockHandle = {
    lockPath: "unused",
    pid: target.pid,
    processIdentity: target.processIdentity,
    ownerToken: "fixture-owner",
    startedAt: new Date().toISOString(),
    heartbeatAt: new Date().toISOString(),
    cwd: root,
  };
  const pid: DaemonPidRecord = {
    pid: target.pid,
    processIdentity: target.processIdentity,
    startedAt: lock.startedAt,
    cwd: root,
  };
  paths = [
    join(root, "projects", "fixture", "daemon.pid"),
    join(root, "projects", "fixture", ".lock"),
    join(root, ".gh-symphony-start.lock"),
  ];
  contents = [JSON.stringify(pid), JSON.stringify(lock), JSON.stringify(lock)];
  await Promise.all(
    paths.map((path, index) => writeFile(path, contents[index]!))
  );
  probes.cwd.mockReturnValue(root);
  probes.identity.mockReturnValue(target.processIdentity);
  probes.running.mockReturnValue(true);
  vi.spyOn(process, "kill").mockReturnValue(true);
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolveClose) =>
      server!.close(() => resolveClose())
    );
    server = undefined;
  }
  await rm(root, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.resetAllMocks();
  process.exitCode = undefined;
});

async function assertRecordsPreserved(): Promise<void> {
  expect(
    await Promise.all(paths.map((path) => readFile(path, "utf8")))
  ).toEqual(contents);
}

async function requestSocket(expected: typeof target): Promise<string> {
  return new Promise((resolveResponse, reject) => {
    const socket = createConnection(expectedStopSocketPath(context));
    socket.setEncoding("utf8");
    socket.on("error", reject);
    socket.on("connect", () => socket.write(`${JSON.stringify(expected)}\n`));
    let response = "";
    socket.on("data", (chunk) => {
      response += chunk;
    });
    socket.on("end", () => resolveResponse(response.trim()));
  });
}

describe("expected-target local stop", () => {
  it("makes each OS-visible process identity unique even within one start-time second", () => {
    const original = process.title;
    const restoreA = installExpectedStopProcessIdentity();
    const a = process.title;
    restoreA();
    expect(process.title).toBe(original);
    const restoreB = installExpectedStopProcessIdentity();
    const b = process.title;
    restoreB();
    expect(a).toMatch(/^gh-symphony [0-9a-f-]{36} project start$/);
    expect(b).toMatch(/^gh-symphony [0-9a-f-]{36} project start$/);
    expect(a).not.toBe(b);
    expect(process.title).toBe(original);
  });
  it("fails closed without changing records when the socket directory owner is untrusted", async () => {
    const originalLstat = fs.lstatSync;
    vi.spyOn(fs, "lstatSync").mockImplementation((...args) =>
      Object.assign(originalLstat(...args), { uid: -1 })
    );
    await expect(startExpectedStopServer(context)).rejects.toThrow(
      "Untrusted expected-stop socket directory"
    );
    expect(await stopExpectedTarget(context, target)).toBe(
      "process_unverified"
    );
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it("persists agent command provenance through the socket", async () => {
    server = await startExpectedStopServer(context);
    const commandId = crypto.randomUUID();
    expect(await stopExpectedTarget(context, { ...target, commandId })).toBe(
      "signal_sent"
    );
    const raw = await readFile(
      join(root, "projects", "fixture", "lifecycle", "stop-intent.json"),
      "utf8"
    );
    expect(JSON.parse(raw)).toMatchObject({
      requestedBy: "agent",
      commandId,
      signaledAt: expect.any(String),
    });
    expect(raw).not.toContain(target.processIdentity);
  });

  it.each(["ENOSPC", "EROFS"])("warns and still signals on %s", (code) => {
    vi.spyOn(fs, "writeFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("secret-canary"), { code });
    });
    const signal = vi.fn();
    signalWithIntent(root, target, code === "ENOSPC", signal);
    expect(signal).toHaveBeenCalledOnce();
    expect(process.stderr.write).toHaveBeenCalledWith(
      expect.stringContaining("Attempting stop anyway")
    );
    expect(process.stderr.write).not.toHaveBeenCalledWith(
      expect.stringContaining("secret-canary")
    );
  });

  it("recovers a crashed intent writer and unlocks before signaling", () => {
    const lock = join(root, "stop-intent.json.lock");
    fs.symlinkSync("42", lock);
    vi.mocked(process.kill).mockImplementationOnce(() => {
      throw Object.assign(new Error("gone"), { code: "ESRCH" });
    });
    signalWithIntent(root, target, true, () => {
      expect(fs.readdirSync(root)).not.toContain("stop-intent.json.lock");
    });
    expect(process.kill).toHaveBeenCalledWith(42, 0);
    expect(fs.readdirSync(root)).not.toContain("stop-intent.json.lock");
    expect(
      JSON.parse(fs.readFileSync(join(root, "stop-intent.json"), "utf8"))
        .signaledAt
    ).toEqual(expect.any(String));
  });

  it("keeps a concurrent confirmation when delivery fails", () => {
    const path = join(root, "stop-intent.json");
    const fail = () => {
      throw new Error("superseded");
    };
    expect(() =>
      signalWithIntent(root, target, true, () => {
        signalWithIntent(root, target, true, () => {});
        fail();
      })
    ).toThrow("superseded");
    expect(() => signalWithIntent(root, target, true, fail)).toThrow(
      "superseded"
    );
    expect(JSON.parse(fs.readFileSync(path, "utf8")).signaledAt).toEqual(
      expect.any(String)
    );
  });

  it("does not record a failed second start as the live owner's exit", async () => {
    await recordWorkflowFailure(
      root,
      "fixture",
      undefined,
      new Error("invalid")
    );
    expect(
      fs.existsSync(
        join(root, "projects", "fixture", "lifecycle", "last-exit.json")
      )
    ).toBe(false);
  });

  it("reports a confirmed force stop instead of a previous instance's exit", async () => {
    await writeFile(
      join(root, "start.json"),
      JSON.stringify({
        version: 1,
        instanceId: "current",
        pid: target.pid,
        processIdentity: fingerprint(target.processIdentity),
      })
    );
    await writeFile(
      join(root, "last-exit.json"),
      JSON.stringify({ version: 1, instanceId: "old", reason: "lease_lost" })
    );
    expect(lifecycleStatus(root).lastExitReason).toBeUndefined();
    signalWithIntent(root, target, true, () => {});
    expect(lifecycleStatus(root).lastExitReason).toBe("operator_stop");
  });

  it("writes force intent before delivery, cleans up EPERM and confirms success", async () => {
    const dir = join(root, "projects", "fixture");
    await writeFile(
      join(dir, "project.json"),
      JSON.stringify({
        projectId: "fixture",
        slug: "fixture",
        projectDir: root,
        workspaceDir: root,
        tracker: { adapter: "file", bindingId: "fixture" },
      })
    );
    const path = join(dir, "lifecycle", "stop-intent.json");
    const stop = () =>
      stopCommand(["--force"], {
        configDir: root,
        projectId: "fixture",
        invocation: "project",
        verbose: false,
        json: false,
        noColor: true,
      });
    let before;
    vi.mocked(process.kill).mockImplementation((_, signal) => {
      if (signal === "SIGKILL") {
        before = JSON.parse(fs.readFileSync(path, "utf8"));
        throw Object.assign(new Error("denied"), { code: "EPERM" });
      }
      return true;
    });
    await stop();
    expect(before).toMatchObject({ force: true, requestedBy: "local-cli" });
    expect(before).not.toHaveProperty("signaledAt");
    expect(fs.existsSync(path)).toBe(false);
    vi.mocked(process.kill).mockReturnValue(true);
    probes.identity
      .mockReturnValueOnce(target.processIdentity)
      .mockReturnValueOnce("replacement");
    vi.mocked(process.kill).mockClear();
    await stop();
    expect(process.kill).not.toHaveBeenCalledWith(target.pid, "SIGKILL");
    expect(fs.existsSync(path)).toBe(false);
    await stop();
    expect(JSON.parse(await readFile(path, "utf8")).signaledAt).toEqual(
      expect.any(String)
    );
  });

  it("delivers graceful self-signal through a verified socket and retains all records", async () => {
    server = await startExpectedStopServer(context);
    expect(await stopExpectedTarget(context, target)).toBe("signal_sent");
    expect(process.kill).toHaveBeenCalledExactlyOnceWith(
      process.pid,
      "SIGTERM"
    );
    await assertRecordsPreserved();
  });

  it.each([0, 1, 2])(
    "rejects replacement PID ownership in record %i without signals or deletion",
    async (index) => {
      contents[index] = contents[index]!.replace(
        `"pid":${target.pid}`,
        `"pid":${target.pid + 1}`
      );
      await writeFile(paths[index]!, contents[index]!);
      expect(await stopExpectedTarget(context, target)).toBe(
        "superseded_target"
      );
      expect(process.kill).not.toHaveBeenCalled();
      await assertRecordsPreserved();
    }
  );

  it("rejects PID reuse with a different OS identity", async () => {
    probes.identity.mockReturnValue("replacement-start-identity");
    expect(await stopExpectedTarget(context, target)).toBe("superseded_target");
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it("rejects changed recorded identity without legacy command-line fallback", async () => {
    contents[0] = contents[0]!.replace(
      target.processIdentity,
      "node gh-symphony repo start"
    );
    await writeFile(paths[0]!, contents[0]!);
    expect(await stopExpectedTarget(context, target)).toBe("superseded_target");
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it.each(["identity", "cwd", "lock", "record", "legacy", "record-cwd"])(
    "fails closed on missing/invalid %s evidence",
    async (kind) => {
      if (kind === "identity") probes.identity.mockReturnValue(null);
      if (kind === "cwd") probes.cwd.mockReturnValue(tmpdir());
      if (kind === "lock") await rm(paths[2]!);
      if (kind === "record") await writeFile(paths[0]!, "{invalid");
      if (kind === "legacy") await writeFile(paths[0]!, String(target.pid));
      if (kind === "record-cwd")
        await writeFile(paths[1]!, contents[1]!.replace(root, tmpdir()));
      const before = await Promise.all(
        paths.map((path) => readFile(path, "utf8").catch(() => null))
      );
      expect(inspectExpectedStopTarget(context, target)).toBe(
        "process_unverified"
      );
      expect(await stopExpectedTarget(context, target)).toBe(
        "process_unverified"
      );
      expect(process.kill).not.toHaveBeenCalled();
      expect(
        await Promise.all(
          paths.map((path) => readFile(path, "utf8").catch(() => null))
        )
      ).toEqual(before);
    }
  );

  it("requires exit and released records before reporting already stopped", async () => {
    probes.identity.mockReturnValue(null);
    probes.running.mockReturnValue(false);
    expect(inspectExpectedStopTarget(context, target)).toBe(
      "process_unverified"
    );
    await Promise.all(paths.slice(1).map((path) => rm(path)));
    expect(await stopExpectedTarget(context, target)).toBe("already_stopped");
    expect(await readFile(paths[0]!, "utf8")).toBe(contents[0]);
    expect(process.kill).not.toHaveBeenCalled();
  });

  it("fails closed for an older daemon with no local endpoint", async () => {
    expect(await stopExpectedTarget(context, target)).toBe(
      "process_unverified"
    );
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it("rechecks ownership at the server after caller verification", async () => {
    server = await startExpectedStopServer(context);
    expect(inspectExpectedStopTarget(context, target)).toBe("verified");
    contents[2] = contents[2]!.replace(
      `"pid":${target.pid}`,
      `"pid":${target.pid + 1}`
    );
    await writeFile(paths[2]!, contents[2]!);
    expect(await requestSocket(target)).toBe("superseded_target");
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it("rejects a connection to replacement B even if the caller verified A", async () => {
    server = await startExpectedStopServer(context);
    expect(await requestSocket({ ...target, pid: process.pid + 1 })).toBe(
      "superseded_target"
    );
    expect(
      await requestSocket({ ...target, processIdentity: "old-target-A" })
    ).toBe("superseded_target");
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it("fails closed when server-side OS identity evidence disappears after verification", async () => {
    server = await startExpectedStopServer(context);
    expect(inspectExpectedStopTarget(context, target)).toBe("verified");
    probes.identity.mockReturnValue(null);
    expect(await requestSocket(target)).toBe("process_unverified");
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it.each(
    [
      ["--expected-pid", "123"],
      ["--expected-process-identity", "identity"],
      ["--expected-pid", "0", "--expected-process-identity", "identity"],
      ["--expected-pid", "1.5", "--expected-process-identity", "identity"],
      [
        "--expected-pid",
        "9007199254740992",
        "--expected-process-identity",
        "identity",
      ],
      ["--expected-pid", "123", "--expected-process-identity", " "],
      ["--expected-pid", "123", "--expected-process-identity"],
      [
        "--expected-pid",
        "123",
        "--expected-pid",
        "123",
        "--expected-process-identity",
        "identity",
      ],
      [
        "--expected-pid",
        "123",
        "--expected-process-identity",
        "identity",
        "--expected-process-identity",
        "identity",
      ],
      [
        "--force",
        "--expected-pid",
        "123",
        "--expected-process-identity",
        "identity",
      ],
    ].map((args) => [args])
  )(
    "rejects invalid target arguments %j before reading project state",
    async (args) => {
      await stopCommand(args, {
        configDir: root,
        projectId: "fixture",
        invocation: "project",
        verbose: false,
        json: false,
        noColor: true,
      });
      expect(process.exitCode).toBe(2);
      expect(process.kill).not.toHaveBeenCalled();
      await assertRecordsPreserved();
    }
  );

  it("exposes typed outcomes through the CLI JSON contract without stale cleanup", async () => {
    const config: CliProjectConfig = {
      projectId: "fixture",
      slug: "fixture",
      projectDir: root,
      workspaceDir: root,
      tracker: { adapter: "file", bindingId: "fixture" },
    };
    await writeFile(
      join(root, "projects", "fixture", "project.json"),
      JSON.stringify(config)
    );
    contents[0] = contents[0]!.replace(
      `"pid":${target.pid}`,
      `"pid":${target.pid + 1}`
    );
    await writeFile(paths[0]!, contents[0]!);
    await stopCommand(
      [
        "--expected-pid",
        String(target.pid),
        "--expected-process-identity",
        target.processIdentity,
      ],
      {
        configDir: root,
        projectId: "fixture",
        invocation: "project",
        verbose: false,
        json: true,
        noColor: true,
      }
    );
    expect(process.stdout.write).toHaveBeenCalledWith(
      `${JSON.stringify({ outcome: "superseded_target", pid: target.pid })}\n`
    );
    expect(process.exitCode).toBe(1);
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });

  it("binds stop to the caller-selected canonical folder instead of a cached redirect", async () => {
    server = await startExpectedStopServer(context);
    const config: CliProjectConfig = {
      projectId: "fixture",
      slug: "fixture",
      projectDir: root,
      workspaceDir: root,
      tracker: { adapter: "file", bindingId: "fixture" },
    };
    await writeFile(
      join(root, "projects", "fixture", "project.json"),
      JSON.stringify(config)
    );
    const callerFolder = join(root, "different-project");
    await mkdir(callerFolder);
    await stopCommand(
      [
        "--expected-pid",
        String(target.pid),
        "--expected-process-identity",
        target.processIdentity,
      ],
      {
        configDir: root,
        projectId: "fixture",
        requestedProjectDir: callerFolder,
        invocation: "project",
        verbose: false,
        json: true,
        noColor: true,
      }
    );
    expect(process.stdout.write).toHaveBeenCalledWith(
      `${JSON.stringify({ outcome: "process_unverified", pid: target.pid })}\n`
    );
    expect(process.exitCode).toBe(1);
    expect(process.kill).not.toHaveBeenCalled();
    await assertRecordsPreserved();
  });
});

it("SL03 ignores a stale exit and filters invalid previous identity and reason", async () => {
  const instanceId = crypto.randomUUID();
  const save = async (id: string, reason: string) => {
    await writeFile(
      join(root, "start.json"),
      JSON.stringify({ version: 1, instanceId: id })
    );
    await writeFile(
      join(root, "last-exit.json"),
      JSON.stringify({ version: 1, instanceId, reason })
    );
  };
  const newer = crypto.randomUUID();
  await save(newer, "completed");
  expect(previousLifecycle(root)).toEqual({
    previousInstanceId: newer,
    previousExitReason: undefined,
  });
  await save(instanceId, "private text");
  expect(previousLifecycle(root).previousExitReason).toBeUndefined();
  await save("private text", "signal");
  expect(previousLifecycle(root).previousInstanceId).toBeUndefined();
});

it.each([
  { scenario: "normal stop", force: false, signaled: true },
  { scenario: "forced stop", force: true, signaled: true },
  { scenario: "crash", force: false, signaled: false },
])(
  "SL03 separates a failed preflight after a $scenario",
  async ({ force, signaled }) => {
    const instanceId = crypto.randomUUID();
    const time = (offset: number) =>
      new Date(Date.now() + offset).toISOString();
    const save = (file: string, record: object) =>
      writeFile(join(root, file), JSON.stringify({ version: 1, ...record }));
    await save("start.json", { instanceId, startedAt: time(-2000) });
    if (signaled) {
      await save("stop-intent.json", {
        target: { ...target, instanceId },
        force,
        requestedBy: "local-cli",
        requestedAt: time(-1000),
        signaledAt: time(-900),
      });
    }
    await save("last-exit.json", {
      reason: "fatal_startup",
      exitedAt: time(0),
    });
    expect(lifecycleStatus(root).lastExitReason).toBe("fatal_startup");
    expect(previousLifecycle(root)).toEqual({
      previousInstanceId: instanceId,
      previousExitReason: signaled ? "operator_stop" : undefined,
    });
  }
);
