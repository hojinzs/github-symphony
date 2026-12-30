import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

export async function checkDashboard(dist, cwd) {
  const env = {
    HOME: cwd,
    PATH: process.env.PATH,
    GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH: join(cwd, "issues.json"),
  };
  writeFileSync(env.GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH, "[]");
  writeFileSync(
    join(cwd, "WORKFLOW.md"),
    `---
tracker:
  kind: file
  provider:
    path: $GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH
    project_id: dashboard-smoke
  active_states: [Ready]
repository:
  slug: test-owner/test-repo
---
Dashboard smoke test.
`
  );
  const args = [
    join(dist, "index.js"),
    "--config",
    join(cwd, "config"),
    "project",
    "start",
    "--project-dir",
    cwd,
  ];
  async function start(flag, check) {
    const child = spawn(process.execPath, [...args, "--once", flag, "0"], {
      cwd,
      env,
      timeout: 20000,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "inherit"],
    });
    const closed = once(child, "close");
    let output = "";
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        output += line + "\n";
        if (line.includes("One-shot tick completed")) {
          await check(output);
          return;
        }
      }
      throw new Error(`${flag} exited before completing the first tick`);
    } finally {
      child.kill("SIGINT");
      await closed;
    }
  }

  async function checkState(origin, token) {
    const state = await fetch(origin + "/api/v1/state", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(state.status, 200);
    assert.equal((await state.json()).repository.name, "test-repo");
  }

  await start("--web", async (output) => {
    const [, origin, token] =
      output.match(/Open (http:\/\/[^/]+)\/#token=([\w%.-]+)/) ?? [];
    assert.ok(origin && token, "Missing dashboard launch link");
    const page = await fetch(origin);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /^text\/html/);
    const html = await page.text();
    for (const [pattern, type] of [
      [/src="([^"]+\.js)"/g, "application/javascript"],
      [/href="([^"]+\.css)"/g, "text/css"],
    ]) {
      const assets = [...html.matchAll(pattern)];
      assert.ok(assets.length, `Missing ${type} reference`);
      for (const [, path] of assets) {
        const asset = await fetch(new URL(path, origin));
        assert.equal(asset.status, 200, path);
        assert.equal(asset.headers.get("content-type")?.split(";")[0], type);
        assert.ok((await asset.text()).length, path);
      }
    }
    await checkState(origin, decodeURIComponent(token));
    console.log(
      "Dashboard HTML, scripts, styles and authenticated project state passed."
    );
  });

  await start("--http", async (output) => {
    const origin = output.match(
      /HTTP status API listening on (http:\/\/\S+)/
    )?.[1];
    const token = output.match(/Bearer token: (\S+)/)?.[1];
    assert.ok(origin && token);
    await checkState(origin, token);
    assert.equal((await fetch(origin)).status, 404);
    console.log("API-only state and root passed.");
  });

  // Only remove files from the disposable installation.
  function expectMissing(file, message, extraArgs = []) {
    rmSync(join(dist, "client", file), { recursive: true });
    const missing = spawnSync(
      process.execPath,
      [...args, "--web", "0", ...extraArgs],
      {
        cwd,
        env,
        encoding: "utf8",
        timeout: 15000,
      }
    );
    assert.ok(missing.status, missing.stderr);
    assert.match(missing.stderr, message);
    assert.doesNotMatch(missing.stdout, /Open http/);
  }
  expectMissing("assets", /Web dashboard file assets\/.* is missing/);
  expectMissing("index.html", /Web dashboard index.html is missing/, [
    "--daemon",
  ]);
  console.log(
    "Missing assets and missing daemon dashboard startup errors passed."
  );
}
