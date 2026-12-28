import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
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
