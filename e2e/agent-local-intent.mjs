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
  const runtime = join(root, "projects", id);
  const records = join(runtime, "lifecycle");
  await mkdir(records, { recursive: true });
  await writeFile(
    join(runtime, "project.json"),
    JSON.stringify({ projectDir: root, projectId: id })
  );
  const target = {
    instanceId: randomUUID(),
    pid: process.pid,
    processIdentity: null,
  };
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
} finally {
  await registry.close();
  await rm(root, { recursive: true, force: true });
}
