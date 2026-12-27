import {
  cp,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  resolveWorkflowRuntimeCommand,
  type WorkflowDefinition,
} from "@gh-symphony/core";

const execFileAsync = promisify(execFile);
const GLOBAL_SKILLS_DIRECTORY = join(homedir(), ".gh-symphony", "skills");
const PROJECT_SKILLS_DIRECTORY = join(".agent", "skills");
const INJECTED_SKILLS_MANIFEST = ".gh-symphony-injected-skills.json";

function containsRuntimeToken(command: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[\\s"'\\\`/\\\\])${escaped}(?=$|[\\s"'\\\`/\\\\])`
  ).test(command);
}

async function readInjectedSkillNames(destination: string): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(
      await readFile(join(destination, INJECTED_SKILLS_MANIFEST), "utf8")
    );
    return Array.isArray(parsed)
      ? parsed.filter((name): name is string => typeof name === "string")
      : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    return [];
  }
}

async function readSkillNames(source: string): Promise<string[]> {
  try {
    return (await readdir(source, { withFileTypes: true }))
      .filter((entry) => entry.name !== INJECTED_SKILLS_MANIFEST)
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

async function isTrackedPath(
  repositoryDirectory: string,
  path: string
): Promise<boolean> {
  const { stdout } = await execFileAsync(
    "git",
    [
      "-C",
      repositoryDirectory,
      "--literal-pathspecs",
      "ls-files",
      "-z",
      "--",
      path,
    ],
    { encoding: "utf8" }
  );
  return stdout.length > 0;
}

// Git rejects pathspecs through symlinks. Resolve both sides so aliases of
// the checkout itself (such as /var on macOS) also yield Git-relative paths.
async function skillDestinationPaths(
  repositoryDirectory: string,
  destinations: readonly string[]
): Promise<Set<string>> {
  const paths = new Set<string>();
  if (!destinations.length) return paths;
  const root = await realpath(repositoryDirectory);
  for (const directory of destinations) {
    await mkdir(directory, { recursive: true });
    const path = relative(root, await realpath(directory));
    if (
      !path ||
      /[\r\n]/.test(path) ||
      path === ".." ||
      path.startsWith(`..${sep}`) ||
      isAbsolute(path)
    ) {
      throw new Error(
        `Expected a single-line skills path inside the repository: ${directory}`
      );
    }
    paths.add(path);
  }
  return paths;
}

export function resolveRuntimeSkillsDirectory(
  repositoryDirectory: string,
  agentCommand: string
): string | null {
  if (
    containsRuntimeToken(agentCommand, "codex") ||
    containsRuntimeToken(agentCommand, "codex-app-server")
  ) {
    return join(repositoryDirectory, ".codex", "skills");
  }
  if (
    containsRuntimeToken(agentCommand, "claude") ||
    containsRuntimeToken(agentCommand, "claude-code") ||
    containsRuntimeToken(agentCommand, "claude-print")
  ) {
    return join(repositoryDirectory, ".claude", "skills");
  }
  return null;
}

export function resolveRuntimeSkillsDirectories(
  repositoryDirectory: string,
  workflow: Pick<WorkflowDefinition, "runtime" | "runtimeProfiles" | "codex">
): string[] {
  const profiles = Object.values(workflow.runtimeProfiles);
  if (!workflow.runtime || profiles.length === 0) {
    const destination = resolveRuntimeSkillsDirectory(
      repositoryDirectory,
      resolveWorkflowRuntimeCommand(workflow.runtime, workflow.codex)
    );
    return destination ? [destination] : [];
  }

  const kinds = new Set(
    [workflow.runtime, ...profiles].map((runtime) => runtime.kind)
  );
  const destinations: string[] = [];
  for (const kind of kinds) {
    const destination = resolveRuntimeSkillsDirectory(
      repositoryDirectory,
      kind
    );
    if (destination) destinations.push(destination);
  }
  return destinations;
}

type SkillSources = {
  projectDirectory: string;
  repositoryDirectory: string;
  globalSkillsDirectory?: string;
};

export async function injectLayeredSkills(
  input: SkillSources & { destinations: readonly string[] }
): Promise<void> {
  const paths = await skillDestinationPaths(
    input.repositoryDirectory,
    input.destinations
  );
  for (const path of paths) {
    await injectSkillsAt(input, join(input.repositoryDirectory, path));
  }
}

async function injectSkillsAt(
  input: SkillSources,
  destination: string
): Promise<void> {
  // Only remove entries written by a previous injection. Recreating the whole
  // runtime directory would delete repository-tracked skills from older setups.
  for (const name of await readInjectedSkillNames(destination)) {
    const target = join(destination, name);
    if (
      !(await isTrackedPath(
        input.repositoryDirectory,
        relative(input.repositoryDirectory, target)
      ))
    ) {
      await rm(target, { recursive: true, force: true });
    }
  }

  const injectedNames = new Set<string>();
  for (const source of [
    input.globalSkillsDirectory ?? GLOBAL_SKILLS_DIRECTORY,
    join(input.projectDirectory, PROJECT_SKILLS_DIRECTORY),
  ]) {
    for (const name of await readSkillNames(source)) {
      const target = join(destination, name);
      if (
        await isTrackedPath(
          input.repositoryDirectory,
          relative(input.repositoryDirectory, target)
        )
      ) {
        continue;
      }
      await rm(target, { recursive: true, force: true });
      await cp(join(source, name), target, {
        recursive: true,
        dereference: true,
        force: true,
      });
      injectedNames.add(name);
    }
  }
  await writeFile(
    join(destination, INJECTED_SKILLS_MANIFEST),
    JSON.stringify([...injectedNames].sort()),
    "utf8"
  );
}

export async function excludeRuntimeSkillsFromGit(
  repositoryDirectory: string,
  destinations: readonly string[]
): Promise<void> {
  if (!destinations.length) return;
  const { stdout } = await execFileAsync(
    "git",
    ["-C", repositoryDirectory, "rev-parse", "--git-path", "info/exclude"],
    { encoding: "utf8" }
  );
  const gitPath = stdout.trim();
  const excludePath = isAbsolute(gitPath)
    ? gitPath
    : resolve(repositoryDirectory, gitPath);
  let existing = "";
  try {
    existing = await readFile(excludePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const excluded = new Set(existing.split(/\r?\n/));
  const paths = await skillDestinationPaths(repositoryDirectory, destinations);
  const missing = [...paths]
    .map((directory) => {
      // The resolved directory name is literal, even in Git ignore syntax.
      const path = directory
        .split(sep)
        .join("/")
        .replace(/^[!#]|[\\*?[]/g, "\\$&");
      return path.includes("/") ? `${path}/` : `/${path}/`;
    })
    .filter((path) => !excluded.has(path));
  if (!missing.length) {
    return;
  }
  await mkdir(dirname(excludePath), { recursive: true });
  await writeFile(
    excludePath,
    `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`,
    "utf8"
  );
}
