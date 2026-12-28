import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { profileFingerprint } from "./profile-progress.js";

it.each(["tracked", "untracked", "other branch"])(
  "detects progress with unchanged status and HEAD: %s",
  async (kind) => {
    const cwd = await mkdtemp(join(tmpdir(), "profile-progress-"));
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args],
        { cwd, encoding: "utf8" }
      ).trim();
    try {
      git("init", "-b", "main");
      await writeFile(join(cwd, "tracked"), "init");
      git("add", "tracked");
      git("commit", "-m", "base");
      const file = join(cwd, kind);
      if (kind !== "other branch") await writeFile(file, "before");
      const before = profileFingerprint(cwd);
      expect(before).toBeTruthy();
      expect(profileFingerprint(cwd)).toBe(before);
      if (kind === "other branch") {
        const commit = git(
          "commit-tree",
          "HEAD^{tree}",
          "-p",
          "HEAD",
          "-m",
          "work"
        );
        git("update-ref", "refs/heads/work", commit);
      } else await writeFile(file, "after!");
      expect(profileFingerprint(cwd)).not.toBe(before);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
);

it.each(["nested repo", "submodule"])(
  "detects repeated changes inside a %s",
  async (kind) => {
    const cwd = await mkdtemp(join(tmpdir(), "profile-nested-"));
    const inner = join(cwd, "inner project");
    const git = (root: string, ...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args],
        { cwd: root, stdio: "ignore" }
      );
    try {
      git(cwd, "init");
      git(cwd, "init", inner);
      const file = join(inner, "file");
      await writeFile(file, "base");
      git(inner, "add", ".");
      git(inner, "commit", "-m", "base");
      if (kind === "submodule") {
        git(cwd, "add", "inner project");
        git(cwd, "commit", "-m", "gitlink");
        await writeFile(file, "edit");
      }
      const before = profileFingerprint(cwd);
      expect(before).toBeTruthy();
      expect(profileFingerprint(cwd)).toBe(before);
      if (kind === "submodule") await writeFile(file, "more");
      else git(inner, "commit", "--allow-empty", "-m", "progress");
      const after = profileFingerprint(cwd);
      expect(after).toBeTruthy();
      expect(after).not.toBe(before);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
);

vi.mock(import("node:child_process"), async (original) => {
  const actual = await original();
  return { ...actual, execFileSync: vi.fn(actual.execFileSync) };
});

it("isolates and bounds Git inspections and treats timeouts as unknown", () => {
  vi.stubEnv("GITHUB_TOKEN", "test-secret");
  vi.stubEnv("SYMPHONY_ORCHESTRATOR_TOKEN", "test-secret");
  const git = vi
    .mocked(execFileSync)
    .mockClear()
    .mockImplementationOnce(() => {
      throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
    });
  try {
    expect(profileFingerprint(".")).toBeNull();
    const [, args, options] = git.mock.calls[0]!;
    expect(args).toEqual(
      expect.arrayContaining([
        "-c",
        "core.fsmonitor=false",
        "--no-optional-locks",
      ])
    );
    expect(options?.timeout).toBeGreaterThan(0);
    expect(options?.timeout).toBeLessThanOrEqual(10_000);
    expect(options?.env).toBeDefined();
    expect(options?.env).not.toHaveProperty("GITHUB_TOKEN");
    expect(options?.env).not.toHaveProperty("SYMPHONY_ORCHESTRATOR_TOKEN");
  } finally {
    git.mockRestore();
    vi.unstubAllEnvs();
  }
});
