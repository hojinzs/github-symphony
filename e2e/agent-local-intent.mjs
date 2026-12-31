// Run with node --input-type=module from the built repository root.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile, rm, realpath } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentRegistry,
  createLocalReadAdapter,
} from "./packages/cli/dist/management-local.js";

const root = await realpath(await mkdtemp(join(tmpdir(), "agent-intent-")));
const registry = await AgentRegistry.open(join(root, "agent"));
try {
  const { localProjectId: id } = await registry.add(root);
  await registry.setDesired(id, "running", "agent-cli");
  const canonical = join(root, "projects", id);
  await mkdir(join(canonical, "lifecycle"), { recursive: true });
  await writeFile(
    join(canonical, "project.json"),
    JSON.stringify({ projectDir: root, projectId: id })
  );
  const runtime = join(root, "projects", "zz-alias");
  const records = join(runtime, "lifecycle");
  await mkdir(records, { recursive: true });
  await writeFile(
    join(runtime, "project.json"),
    JSON.stringify({ projectDir: root, projectId: "zz-alias" })
  );
  const target = {
    instanceId: randomUUID(),
    pid: process.pid,
    processIdentity: null,
  };
  await delay(5);
  const startedAt = new Date().toISOString();
  await writeFile(
    join(records, "start.json"),
    JSON.stringify({
      ...target,
      version: 1,
      startedAt,
      startCause: "boot_recovery",
      cliVersion: "fixture",
    })
  );
  await writeFile(
    join(canonical, "lifecycle", "start.json"),
    JSON.stringify({
      ...target,
      instanceId: randomUUID(),
      version: 1,
      startedAt,
      startCause: "operator",
      cliVersion: "fixture",
    })
  );
  await delay(2); // Ensure a distinct millisecond from the initial agent decision.
  const requestedAt = new Date().toISOString();
  await writeFile(
    join(records, "stop-intent.json"),
    JSON.stringify({
      version: 1,
      requestedAt,
      signaledAt: requestedAt,
      requestedBy: "local-cli",
      target,
      force: true,
    })
  );
  const close = await createLocalReadAdapter(registry, root).observeLifecycle();
  await close();
  console.log("REACHED local stop and journal");
  assert.deepEqual(
    [
      registry.list()[0].supervision.desired,
      registry.localIntents().map((entry) => entry.origin),
    ],
    ["stopped", ["local-cli"]]
  );
  console.log("PASS local stop and journal");

  // A newer alias start must also be observed without waiting for the poll.
  const unwatch = await createLocalReadAdapter(registry, root).observeLifecycle(
    60000
  );
  try {
    await delay(5);
    await writeFile(
      join(records, "start.json"),
      JSON.stringify({
        ...target,
        instanceId: randomUUID(),
        version: 1,
        startedAt: new Date().toISOString(),
        startCause: "operator",
        cliVersion: "fixture",
      })
    );
    for (
      let i = 0;
      i < 100 && registry.list()[0].supervision.desired !== "running";
      i++
    )
      await delay(20);
    console.log("REACHED alias watch");
    assert.deepEqual(
      registry.localIntents().map((entry) => entry.operation),
      ["stop", "start"]
    );
    console.log("PASS alias watch");
  } finally {
    await unwatch();
  }
} finally {
  await registry.close();
  await rm(root, { recursive: true, force: true });
}
