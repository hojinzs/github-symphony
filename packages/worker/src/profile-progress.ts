import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  lstatSync,
  openSync,
  readlinkSync,
  readSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildWorkspaceGitEnvironment,
  inspectionTimeoutMs,
} from "./git-transport.js";

// Compare only at run boundaries, before the host publishes the branch.
// Keep file contents and ref names out of the worker channel.
export function profileFingerprint(cwd: string): string | null {
  const env = buildWorkspaceGitEnvironment(process.env, tmpdir());
  const deadline = Date.now() + inspectionTimeoutMs;
  const hash = createHash("sha256");

  function remainingMs() {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Profile comparison timed out");
    return remaining;
  }

  function inspect(cwd: string) {
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "core.fsmonitor=false", "--no-optional-locks", ...args],
        {
          cwd,
          env,
          timeout: remainingMs(),
          killSignal: "SIGKILL",
          stdio: ["ignore", "pipe", "ignore"],
          maxBuffer: 16 * 1024 * 1024,
        }
      );
    hash.update(
      git(
        "for-each-ref",
        "--format=%(refname) %(objectname)",
        "refs/heads",
        "refs/remotes"
      )
    );
    const status = git(
      "status",
      "--porcelain=v2",
      "--branch",
      "-z",
      "--untracked-files=all",
      "--ignore-submodules=none"
    );
    hash.update(status);
    // Dirty gitlinks may be absent from ls-files --modified. Porcelain v2
    // records only dirty bits, so inspect their contents separately.
    const nested = new Set<string>();
    const records = status.toString().split("\0");
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!;
      if (/^[12] .. S/.test(record)) {
        // Ordinary records have eight fields before the path, renames nine.
        nested.add(
          record
            .split(" ")
            .slice(record.startsWith("2 ") ? 9 : 8)
            .join(" ")
        );
      }
      if (record.startsWith("2 ")) i++; // original path
    }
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
      if (stat?.isDirectory()) {
        nested.add(path.replace(/\/$/, ""));
        continue;
      }
      hash.update(JSON.stringify([path, stat?.size]));
      if (stat?.isSymbolicLink()) hash.update(readlinkSync(file));
      if (!stat?.isFile()) continue;
      const fd = openSync(file, "r");
      try {
        let bytes;
        while ((bytes = readSync(fd, buffer)) > 0) {
          remainingMs();
          hash.update(buffer.subarray(0, bytes));
        }
      } finally {
        closeSync(fd);
      }
    }
    for (const path of nested) {
      const root = join(cwd, path);
      // Never let Git discover the parent repository and recurse into it.
      if (
        !path ||
        !lstatSync(root).isDirectory() ||
        !lstatSync(join(root, ".git"), { throwIfNoEntry: false })
      ) {
        throw new Error("Cannot inspect nested repository");
      }
      hash.update(JSON.stringify(path));
      inspect(root);
    }
  }

  try {
    inspect(cwd);
    return hash.digest("hex");
  } catch {
    // Missing evidence must not cause suppression.
    return null;
  }
}
