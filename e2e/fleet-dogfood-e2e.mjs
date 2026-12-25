import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { projectObservationSchema } from "../packages/management-protocol/dist/index.js";

export async function dogfood({
  root,
  agentConfig,
  first,
  origin,
  request,
  child,
  run,
  stop,
  until,
  check,
  dataDir,
  restart,
}) {
  const get = (path) => request(origin, path);
  const page = await get("/environments");
  const created = await request(origin, "/environments", {
    method: "POST",
    headers: {
      Origin: origin,
      cookie: page.headers["set-cookie"][0].split(";")[0],
      "X-CSRF-Token": /data-csrf="([^"]+)"/.exec(page.body)[1],
    },
    body: { name: "Dogfood B" },
  });
  assert.equal(created.status, 201);
  const { connection, environmentId: second } = JSON.parse(created.body);
  const token = /id="enrollment-token"[^>]*>([^<]+)</.exec(connection)[1];
  const b = join(root, "b");
  mkdirSync(b, { mode: 0o700 });
  const other = join(b, "config.json");
  writeFileSync(
    other,
    JSON.stringify({
      ...JSON.parse(readFileSync(agentConfig, "utf8")),
      dataDirectory: b,
      projectConfigDir: join(b, "projects"),
    }),
    { mode: 0o600 }
  );
  const enrolled = child(
    [
      "agent",
      "enroll",
      "--server",
      origin,
      "--agent-config",
      other,
      "--token-stdin",
    ],
    { input: token + "\n" }
  );
  assert.ok(await until(() => enrolled.closed), "second enrollment deadline");
  assert.equal((await enrolled.done).code, 0);
  const shared = join(root, "shared");
  const extra = join(root, "extra");
  const invalid = join(root, "invalid");
  const issues = join(root, "issues.json");
  for (const folder of [shared, extra, invalid]) {
    mkdirSync(folder);
    if (folder === invalid) continue;
    mkdirSync(join(folder, "hooks"));
    writeFileSync(
      join(folder, "hooks/after_create.sh"),
      readFileSync(join(import.meta.dirname, "seed/hooks/after_create.sh")),
      { mode: 0o700 }
    );
    writeFileSync(
      join(folder, "WORKFLOW.md"),
      `---
tracker:
  kind: file
  provider:
    path: $GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH
    project_id: e2e-test
  active_states: [Ready]
polling:
  interval_ms: 1000
repository:
  slug: test-owner/test-repo
  clone_url: ${shared}
hooks:
  after_create: hooks/after_create.sh
workspace:
  root: ${join(root, "work")}
codex:
  command: codex
---
Dogfood
`
    );
  }
  // The seed hook clones only this temporary local repository.
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["add", "WORKFLOW.md"],
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "fixture",
    ],
  ])
    execFileSync("git", [
      "-C",
      shared,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgSign=false",
      ...args,
    ]);
  const [issue] = JSON.parse(
    readFileSync(join(import.meta.dirname, "fixtures/happy-path.json"), "utf8")
  );
  issue.repository.cloneUrl = shared;
  writeFileSync(issues, JSON.stringify([issue]));
  for (const [cfg, folder] of [
    [agentConfig, shared],
    [agentConfig, extra],
    [agentConfig, invalid],
    [other, shared],
  ]) {
    assert.equal(
      (await run(["agent", "project", "add", folder, "--agent-config", cfg]))
        .code,
      0
    );
  }
  const worker = join(import.meta.dirname, "stub-worker");
  const env = {
    SYMPHONY_ALLOW_WORKFLOW_HOOKS: "1",
    GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH: issues,
    SYMPHONY_WORKER_COMMAND:
      "env STUB_SCENARIO=slow node " +
      worker +
      (existsSync(worker + ".js") ? ".js" : ".ts"),
  };
  await restart();
  const agents = [agentConfig, other].map((cfg) =>
    child(["agent", "run", "--agent-config", cfg], { env })
  );
  function inventory() {
    const db = new DatabaseSync(join(dataDir, "fleet.sqlite"), {
      readOnly: true,
      timeout: 3000,
    });
    try {
      return db
        .prepare(
          "SELECT environment_id,observation FROM observed_projects WHERE published=1"
        )
        .all()
        .map((row) => ({
          env: row.environment_id,
          ...projectObservationSchema.parse(JSON.parse(row.observation)),
        }));
    } finally {
      db.close();
    }
  }
  async function command(id, operation, expected = "succeeded") {
    const path = "/projects/" + id + "/commands";
    const confirm = await get(path + "/" + operation);
    assert.equal(confirm.status, 200);
    const field = (name) =>
      new RegExp('name="' + name + '" value="([^"]*)"').exec(confirm.body)?.[1];
    const result = await request(origin, path, {
      method: "POST",
      headers: {
        Origin: origin,
        cookie: confirm.headers["set-cookie"][0].split(";")[0],
        "Content-Type": "application/x-www-form-urlencoded",
      },
      raw: new URLSearchParams({
        operation,
        csrf: field("csrf"),
        idempotencyKey: field("idempotencyKey"),
      }).toString(),
    });
    if (expected === "disabled")
      return (
        confirm.body.includes(" disabled aria-describedby") &&
        result.status === 409
      );
    assert.equal(result.status, 303);
    let html;
    assert.ok(
      await until(
        async () => {
          html = (await get(result.headers.location)).body;
          return html.includes(operation + " · " + expected);
        },
        expected === "failed" ? 85_000 : 30_000,
        250
      ),
      operation + " did not reach " + expected
    );
    return html;
  }
  try {
    assert.ok(await until(() => inventory().length === 4, 20000));
    const find = (id, folder = shared) =>
      inventory().find((p) => p.env === id && p.canonicalPath === folder);
    const a = find(first);
    const peer = find(second);
    check(
      "CP01 separate aggregate identities",
      a.localProjectId === peer.localProjectId &&
        a.projectId !== peer.projectId &&
        find(first, extra).validation.state === "valid"
    );
    check(
      "CP03 invalid start disabled",
      find(first, invalid).validation.state === "invalid" &&
        (await command(find(first, invalid).projectId, "start", "disabled"))
    );
    await command(a.projectId, "start");
    assert.ok(
      await until(() => find(first).process.state === "running", 20000)
    );
    const running = find(first).process;
    check(
      "CP05 active stub run",
      await until(
        () => find(first).runs.some((r) => r.status === "running"),
        20000
      )
    );
    const active = find(first).runs.find((r) => r.status === "running").runId;
    // The shared folder lock is visible to B, but B cannot claim its owner.
    check(
      "CP01 scoped start",
      await until(
        () =>
          find(second).process.state === "unknown" &&
          find(first, extra).process.state === "stopped"
      )
    );
    await restart();
    const after = new Date().toISOString();
    process.kill(running.pid, 0);
    check(
      "CP05 reconnect preserves process",
      await until(() => {
        const current = find(first);
        return (
          current.process.identity === running.identity &&
          current.runs.some(
            (r) => r.runId === active && r.status === "running"
          ) &&
          current.process.observedAt > after &&
          find(second).process.observedAt > after
        );
      }, 60000)
    );
    const cancel = await get("/projects/" + a.projectId + "/commands/stop");
    check(
      "CP04 inert stop confirmation",
      cancel.status === 200 &&
        cancel.body.includes("data-cancel") &&
        find(first).process.identity === running.identity
    );
    await command(a.projectId, "stop");
    check(
      "CP08 verified stop",
      await until(
        () =>
          find(first).process.state === "stopped" &&
          find(second).process.state === "stopped",
        20000
      )
    );
    // A declared hook is missing on the second project. The CLI must fail
    // non-interactively without rewriting local policy.
    unlinkSync(join(extra, "hooks/after_create.sh"));
    const policy = join(extra, "WORKFLOW.md");
    const original = readFileSync(policy, "utf8");
    const failed = await command(
      find(first, extra).projectId,
      "start",
      "failed"
    );
    check(
      "CP13 remediation preserves policy",
      failed.includes("project_invalid") &&
        readFileSync(policy, "utf8") === original &&
        find(first, extra).process.state === "stopped"
    );
  } finally {
    for (const agent of agents) await stop(agent, "SIGTERM");
    // Local stop can return on signal delivery. Wait for the daemon to
    // finish writing run evidence before the listener fixture removes root.
    for (const folder of [shared, extra]) {
      const lock = join(folder, ".gh-symphony-start.lock");
      if (!existsSync(lock)) continue;
      await run([
        "--config",
        join(root, "projects"),
        "project",
        "stop",
        "--project-dir",
        folder,
      ]);
      assert.ok(
        await until(() => !existsSync(lock), 20_000),
        "fixture project shutdown"
      );
    }
  }
}
