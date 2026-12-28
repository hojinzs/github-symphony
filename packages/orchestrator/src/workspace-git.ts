import { execFile } from "node:child_process";
import { devNull, tmpdir } from "node:os";
import { promisify } from "node:util";
import { buildWorkspaceGitEnvironment } from "@gh-symphony/worker/git-transport";

const execFileAsync = promisify(execFile);

// A checkout can still define arbitrary clean filters, even with hooks disabled.
export function workspaceGitEnvironment() {
  return buildWorkspaceGitEnvironment(process.env, tmpdir());
}

export function workspaceGitArgs(args: string[]) {
  return [
    "-c",
    "core.fsmonitor=false",
    "-c",
    `core.hooksPath=${devNull}`,
    ...args,
  ];
}

export function execWorkspaceGit(args: string[], maxBuffer = 1024 * 1024) {
  return execFileAsync("git", workspaceGitArgs(args), {
    env: workspaceGitEnvironment(),
    encoding: "utf8",
    maxBuffer,
  });
}
