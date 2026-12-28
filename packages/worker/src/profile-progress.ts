import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  lstatSync,
  openSync,
  readlinkSync,
  readSync,
} from "node:fs";
import { join } from "node:path";

// Compare only at run boundaries, before the host publishes the branch.
// Keep file contents and ref names out of the worker channel.
export function profileFingerprint(cwd: string): string | null {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 16 * 1024 * 1024,
    });
  try {
    const hash = createHash("sha256");
    hash.update(
      git(
        "for-each-ref",
        "--format=%(refname) %(objectname)",
        "refs/heads",
        "refs/remotes"
      )
    );
    hash.update(
      git("status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all")
    );
    // Porcelain includes HEAD and index object IDs, but no worktree contents.
    const paths = git(
      "ls-files",
      "-z",
      "--modified",
      "--others",
      "--exclude-standard"
    )
      .toString()
      .split("\0");
    const buffer = Buffer.allocUnsafe(65536);
    for (const path of paths) {
      if (!path) continue;
      const file = join(cwd, path);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      hash.update(JSON.stringify([path, stat?.size]));
      if (stat?.isSymbolicLink()) hash.update(readlinkSync(file));
      if (!stat?.isFile()) continue;
      const fd = openSync(file, "r");
      try {
        let bytes;
        while ((bytes = readSync(fd, buffer)) > 0)
          hash.update(buffer.subarray(0, bytes));
      } finally {
        closeSync(fd);
      }
    }
    return hash.digest("hex");
  } catch {
    // Missing evidence must not cause suppression.
    return null;
  }
}
