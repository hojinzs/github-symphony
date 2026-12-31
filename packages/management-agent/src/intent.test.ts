import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { runForegroundAgent } from "./foreground.js";
import { LocalReadAdapter } from "./local-read.js";
import { AgentRegistry } from "./registry.js";

async function fixture(desired: "running" | "stopped") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "intent-")));
  const directory = join(root, "agent");
  const registry = await AgentRegistry.open(directory);
  const { localProjectId: id } = await registry.add(root);
  await registry.setDesired(id, desired, "agent-cli");
  const base = Date.now() - 180000;
  const time = (offset: number) => new Date(base + offset).toISOString();
  const target = {
    instanceId: randomUUID(),
    pid: process.pid,
    processIdentity: null,
  };
  const start = {
    version: 1,
    ...target,
    startCause: "operator",
    startedAt: time(1000),
    cliVersion: "fixture",
  };
  const stop = {
    version: 1,
    target,
    requestedAt: time(2000),
    requestedBy: "local-cli",
    force: false,
    signaledAt: time(2010),
  };
  const write = async (name: string, value: unknown, runtime = root) => {
    const lifecycle = join(runtime, "lifecycle");
    await mkdir(lifecycle, { recursive: true });
    await writeFile(join(lifecycle, name + ".json"), JSON.stringify(value));
  };
  // Seed a project supervised before the recorded actions.
  await registry.saveIdentity("https://control.example", {
    protocolVersion: 1,
    requestId: randomUUID(),
    environmentId: randomUUID(),
    agentId: randomUUID(),
    credential: "fixture",
  });
  const projects = registry.list();
  projects[0].supervision.desiredSetAt = time(0);
  const identity = registry.identity;
  await registry.close();
  await writeFile(
    join(directory, "registry.json"),
    JSON.stringify({ version: 2, projects, identity })
  );
  const owner = await AgentRegistry.open(directory);
  const reader = (r: AgentRegistry) =>
    new LocalReadAdapter(r, async () => ({
      projectDirectory: root,
      runtimeProjectId: id,
    }));
  let close: (() => Promise<void>) | undefined;
  return {
    directory,
    owner,
    reader,
    start,
    stop,
    write,
    observe: async (ms = 60000) => {
      close = await reader(owner).observeLifecycle(ms);
    },
    async cleanup() {
      await close?.();
      await owner.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

it("SL-03 watches for a local stop and journals it once", async ({
  onTestFinished,
}) => {
  const f = await fixture("running");
  onTestFinished(f.cleanup);
  await f.write("start", { ...f.start, startCause: "boot_recovery" });
  await f.observe();
  await f.write("stop-intent", f.stop);
  await vi.waitFor(() =>
    expect(f.owner.list()[0].supervision.desired).toBe("stopped")
  );
  expect(f.owner.localIntents()).toEqual([
    {
      operation: "stop",
      origin: "local-cli",
      localProjectId: f.owner.list()[0].localProjectId,
      requestedAt: f.stop.requestedAt,
    },
  ]);
});
it("SL-04 applies a missed stop before the first session even when confirmation was lost", async ({
  onTestFinished,
}) => {
  const f = await fixture("running");
  onTestFinished(f.cleanup);
  await f.write("start", f.start);
  await f.write("stop-intent", { ...f.stop, signaledAt: undefined });
  await f.write("last-exit", {
    version: 1,
    instanceId: f.start.instanceId,
    reason: "operator_stop",
    exitedAt: f.stop.signaledAt,
  });
  await f.owner.close();
  const controller = new AbortController();
  let desired: string | undefined;
  let owner: AgentRegistry;
  await runForegroundAgent({
    directory: f.directory,
    agentVersion: "test",
    signal: controller.signal,
    observeLifecycle: async (registry) => {
      owner = registry;
      return f.reader(registry).observeLifecycle();
    },
    snapshot: async () => [],
    client: () => {
      desired = owner?.list()[0].supervision.desired;
      controller.abort();
      throw new Error("offline");
    },
  });
  expect(desired).toBe("stopped");
});
it("SL-09 polling finds a new lifecycle directory and applies only operator starts", async ({
  onTestFinished,
}) => {
  const f = await fixture("stopped");
  onTestFinished(f.cleanup);
  await f.observe(20);
  await f.write("start", f.start);
  await vi.waitFor(() =>
    expect(f.owner.list()[0].supervision).toMatchObject({
      desired: "running",
      desiredSetBy: "local-cli",
      desiredSetAt: f.start.startedAt,
    })
  );
});
it("rejects malformed, stale and agent stops and ignores recovery starts", async ({
  onTestFinished,
}) => {
  const f = await fixture("running");
  onTestFinished(f.cleanup);
  await f.write("start", { ...f.start, startCause: "crash_recovery" });
  for (const patch of [
    { force: "false" },
    { target: { ...f.stop.target, instanceId: randomUUID() } },
    { requestedBy: "agent", commandId: randomUUID() },
    { signaledAt: undefined },
  ]) {
    await f.write("stop-intent", { ...f.stop, ...patch });
    const close = await f.reader(f.owner).observeLifecycle();
    await close();
    expect(f.owner.localIntents()).toEqual([]);
  }
});

it("does not replay an operator start through unusable stop evidence", async ({
  onTestFinished,
}) => {
  const f = await fixture("stopped");
  onTestFinished(f.cleanup);
  await f.write("start", f.start);
  for (const stop of [
    { ...f.stop, signaledAt: undefined },
    {},
    "x".repeat(17000),
  ]) {
    await f.write("stop-intent", stop);
    const close = await f.reader(f.owner).observeLifecycle();
    await close();
    expect(f.owner.localIntents()).toEqual([]);
  }
});

it("orders a matching stop after its start across a backward clock step", async ({
  onTestFinished,
}) => {
  const f = await fixture("running");
  onTestFinished(f.cleanup);
  await f.write("start", f.start);
  await f.observe();
  const requestedAt = new Date(
    Date.parse(f.start.startedAt) - 50
  ).toISOString();
  await f.write("stop-intent", {
    ...f.stop,
    requestedAt,
    signaledAt: requestedAt,
  });
  await vi.waitFor(() =>
    expect(f.owner.list()[0].supervision.desired).toBe("stopped")
  );
  expect(f.owner.localIntents().at(-1)?.requestedAt).toBe(requestedAt);
});

it.for(["agent-cli", "control-plane", "local-cli"] as const)(
  "reconciles an older local stop against a future %s start",
  async (by, { onTestFinished }) => {
    const f = await fixture("running");
    onTestFinished(f.cleanup);
    const at = new Date(Date.now() + 60000).toISOString();
    await f.owner.setDesired(
      f.owner.list()[0].localProjectId,
      "running",
      by,
      at
    );
    await f.write("start", f.start);
    await f.write("stop-intent", f.stop);
    await f.observe();
    expect(f.owner.list()[0].supervision).toMatchObject(
      by === "local-cli"
        ? { desired: "stopped", desiredSetBy: by }
        : { desired: "running", desiredSetBy: by, desiredSetAt: at }
    );
  }
);

it("selects the newer local stop across two runtime caches for one folder", async ({
  onTestFinished,
}) => {
  const f = await fixture("running");
  onTestFinished(f.cleanup);
  const canonical = join(f.directory, "canonical");
  const alias = join(f.directory, "alias");
  await f.write("start", f.start, canonical);
  const instanceId = randomUUID();
  await f.write(
    "start",
    { ...f.start, instanceId, startCause: "boot_recovery" },
    alias
  );
  await f.write(
    "stop-intent",
    {
      ...f.stop,
      target: { ...f.stop.target, instanceId },
    },
    alias
  );
  const reader = new LocalReadAdapter(
    f.owner,
    async () => null,
    async () => [canonical, alias]
  );
  const close = await reader.observeLifecycle();
  await close();
  expect(f.owner.list()[0].supervision.desired).toBe("stopped");
  expect(f.owner.localIntents().map((entry) => entry.operation)).toEqual([
    "stop",
  ]);
});
