import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { captureTurnWorkspaceSnapshot } from "./convergence-detection.js";
import { runWorkerIdentityPreflight } from "./identity-preflight.js";

let cwd: string;

function git(...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "worker-workspace-git-"));
  git("init", "-b", "main");
  await writeFile(join(cwd, "tracked"), "original");
  git("add", "tracked");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--no-gpg-sign",
    "-m",
    "initial"
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(cwd, { recursive: true, force: true });
});

it("keeps worker secrets out of clean filters and skips fsmonitor during snapshots", async () => {
  const filter = join(cwd, ".git", "filter-result");
  const monitor = join(cwd, ".git", "monitor-result");
  await writeFile(join(cwd, ".gitattributes"), "tracked filter=probe\n");
  git(
    "config",
    "filter.probe.clean",
    'echo "${WORKER_TEST_SECRET-unset}" > .git/filter-result; cat'
  );
  await writeFile(
    join(cwd, ".git", "monitor"),
    '#!/bin/sh\necho "${WORKER_TEST_SECRET-unset}" > .git/monitor-result\necho token\n',
    { mode: 0o755 }
  );
  git("config", "core.fsmonitor", ".git/monitor");
  // Same size with a different mtime forces Git to compare filtered content.
  await writeFile(join(cwd, "tracked"), "modified");
  await utimes(join(cwd, "tracked"), 1, 1);
  vi.stubEnv("WORKER_TEST_SECRET", "dummy");

  expect(captureTurnWorkspaceSnapshot(cwd).changedFiles).toContain(
    " M tracked"
  );
  expect(await readFile(filter, "utf8")).toBe("unset\n");
  expect(existsSync(monitor)).toBe(false);
});

it("reads HEAD and checks identity in the workspace despite inherited Git overrides", async () => {
  git("remote", "add", "origin", "https://example.org/other/repo.git");
  const head = git("rev-parse", "HEAD");
  vi.stubEnv("GIT_DIR", join(cwd, "missing"));
  expect.soft(captureTurnWorkspaceSnapshot(cwd).headSha).toBe(head);
  expect(
    await runWorkerIdentityPreflight({
      WORKING_DIRECTORY: cwd,
      TARGET_REPOSITORY_URL: "https://example.org/expected/repo",
    })
  ).toMatchObject({ ok: false, reason: expect.stringContaining("other/repo") });
});
