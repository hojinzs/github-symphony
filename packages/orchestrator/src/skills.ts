import {
  chmod,
  cp,
  lstat,
  stat,
  rename,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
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
    const manifest = join(destination, INJECTED_SKILLS_MANIFEST);
    if (!(await lstat(manifest)).isFile())
      throw new Error("Expected a regular skill manifest");
    const parsed: unknown = JSON.parse(await readFile(manifest, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("Invalid skill manifest");
    for (const name of parsed) {
      if (typeof name !== "string")
        throw new Error("Invalid skill manifest entry");
      validateSkillName(name);
    }
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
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

async function optionalStat(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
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
  // Only create a missing component after validating its real parent.
  async function ensureDirectory(directory: string): Promise<string> {
    let resolved: string;
    try {
      resolved = await realpath(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = await ensureDirectory(dirname(directory));
      resolved = join(parent, basename(directory));
      if (await optionalStat(resolved)) {
        throw new Error(`Cannot resolve skills directory link: ${resolved}`);
      }
      await mkdir(resolved);
    }
    const path = relative(root, resolved);
    if (
      path === ".." ||
      path.startsWith(`..${sep}`) ||
      isAbsolute(path) ||
      /[\r\n]/.test(path)
    ) {
      throw new Error(
        `Expected a single-line skills path inside the repository: ${directory}`
      );
    }
    return resolved;
  }

  for (const directory of destinations) {
    const path = relative(root, await ensureDirectory(directory));
    if (!path) {
      throw new Error(
        `Expected a skills path inside the repository: ${directory}`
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
  if (!paths.size) return;
  const sources = new Map<string, string>();
  for (const source of [
    input.globalSkillsDirectory ?? GLOBAL_SKILLS_DIRECTORY,
    join(input.projectDirectory, PROJECT_SKILLS_DIRECTORY),
  ]) {
    for (const name of await readSkillNames(source)) {
      validateSkillName(name);
      sources.set(name, join(source, name));
    }
  }

  const injections = new Map<string, string[]>();
  const root = input.repositoryDirectory;
  for (const path of paths) {
    const previous = new Set(await readInjectedSkillNames(join(root, path)));
    const names: string[] = [];
    for (const name of new Set([...previous, ...sources.keys()])) {
      const target = join(path, name);
      const source = sources.get(name);
      if (await isTrackedPath(root, target)) {
        if (previous.has(name) && source)
          await removeInjectedReferences(root, target, source);
        continue;
      }
      await rm(join(root, target), { recursive: true, force: true });
      if (source) names.push(name);
    }
    injections.set(path, names.sort());
  }

  // Publish ownership and Git rules before any private content is copied.
  await excludeRuntimeSkillsFromGit(root, injections);
  for (const [path, names] of injections) {
    for (const name of names) {
      await cp(sources.get(name)!, join(root, path, name), {
        recursive: true,
        dereference: true,
        force: true,
      });
    }
  }
}

function validateSkillName(name: string) {
  if (
    !name ||
    name === "." ||
    name === ".." ||
    basename(name) !== name ||
    /[\r\n\0]/.test(name)
  ) {
    throw new Error("Expected a single-line skill name");
  }
}

// Older manifests only identify the directory. Preserve authored additions
// and edits when a branch starts tracking part of a previously injected skill.
async function removeInjectedReferences(
  root: string,
  target: string,
  source: string
) {
  const { stdout } = await execFileAsync("git", [
    "-C",
    root,
    "--literal-pathspecs",
    "ls-files",
    "--others",
    "-z",
    "--",
    target,
  ]);
  for (const path of stdout.split("\0").filter(Boolean)) {
    const file = join(root, path);
    const original = join(source, relative(target, path));
    try {
      if (
        (await lstat(file)).isFile() &&
        (await stat(original)).isFile() &&
        (await readFile(file)).equals(await readFile(original))
      ) {
        await rm(file);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

function escapeGitPattern(value: string): string {
  return value.replace(/^[!#]|[\\*?[]| (?= *$)/g, "\\$&");
}

async function excludeRuntimeSkillsFromGit(
  repositoryDirectory: string,
  injections: ReadonlyMap<string, string[]>
): Promise<void> {
  const { stdout } = await execFileAsync(
    "git",
    ["-C", repositoryDirectory, "rev-parse", "--git-path", "info/exclude"],
    { encoding: "utf8" }
  );
  const gitPath = stdout.trim();
  const excludePath = isAbsolute(gitPath)
    ? gitPath
    : resolve(repositoryDirectory, gitPath);
  await mkdir(dirname(excludePath), { recursive: true });
  const lock = excludePath + ".lock";
  for (let attempt = 0; ; attempt++) {
    try {
      await writeFile(lock, "", { flag: "wx", mode: 0o600 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (attempt >= 200) {
        throw new Error(
          `Timed out waiting for ${lock}. Remove it only after confirming no process is updating exclusions.`
        );
      }
      await delay(25);
    }
  }
  try {
    const root = await realpath(repositoryDirectory);
    const shared = await sharedInjections(root, injections);
    const updated = await updatedExclusions(excludePath, shared);
    for (const [directory, names] of injections) {
      await writeFile(
        join(root, directory, INJECTED_SKILLS_MANIFEST),
        JSON.stringify(names),
        "utf8"
      );
    }
    if (updated !== undefined) {
      await writeFile(lock, updated, "utf8");
      const previous = await optionalStat(excludePath);
      if (previous?.isFile()) await chmod(lock, previous.mode & 0o777);
      await rename(lock, excludePath);
      return;
    }
  } catch (error) {
    await rm(lock, { force: true });
    throw error;
  }
  await rm(lock, { force: true });
}

// A linked worktree has its own index but shares info/exclude. Read its
// manifest under the same lock that protects the replacement rules.
async function sharedInjections(
  root: string,
  injections: ReadonlyMap<string, string[]>
) {
  const args = ["-C", root, "worktree", "list", "--porcelain"];
  let separator = "\0";
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("git", [...args, "-z"]));
  } catch (error) {
    // Git before 2.36 reports a usage error for -z.
    if ((error as { code?: number }).code !== 129) throw error;
    separator = "\n";
    ({ stdout } = await execFileAsync("git", args));
  }
  const preserve = new Set<string>();
  const shared = new Map(
    [...injections].map(([path, names]) => [path, new Set(names)])
  );
  for (const record of stdout.split(separator + separator)) {
    const [header, ...flags] = record.split(separator);
    if (!header?.startsWith("worktree ") || flags.includes("bare")) continue;
    const peer = header.slice("worktree ".length);
    if (peer === root) continue;
    for (const [directory, names] of shared) {
      const destination = join(peer, directory);
      try {
        // Rules are keyed by real Git paths. A symlink here belongs to
        // another path and may point outside this peer altogether.
        if ((await realpath(destination)) !== destination) continue;
        for (const name of await readInjectedSkillNames(destination))
          names.add(name);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        preserve.add(directory);
        console.warn(
          `Keeping existing skill exclusions for ${destination}: ${String(error)}`
        );
      }
    }
  }
  return { injections: shared, preserve };
}

async function updatedExclusions(
  excludePath: string,
  { injections, preserve }: Awaited<ReturnType<typeof sharedInjections>>
): Promise<string | undefined> {
  let existing = "";
  try {
    existing = await readFile(excludePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const lines = existing.split(/(?<=\n)/);
  for (const [directory, names] of injections) {
    const path = escapeGitPattern(directory.split(sep).join("/"));
    const prefix = path.includes("/") ? `${path}/` : `/${path}/`;
    // Older versions wrote this exact unmarked directory rule. Mark the
    // replacement so retiring a skill never removes a user's own rule.
    const marker = `# gh-symphony injected skills: ${prefix}`;
    const rules = new Set(
      [INJECTED_SKILLS_MANIFEST, ...[...names].sort()].map(
        (name) => `${prefix}${escapeGitPattern(name)}`
      )
    );
    const start = lines.findIndex((line) => line.trimEnd() === marker);
    if (start >= 0) {
      const end = lines.findIndex(
        (line, index) =>
          index > start &&
          (line.trimEnd() === "# end gh-symphony injected skills" ||
            line.startsWith("# gh-symphony injected skills: "))
      );
      if (
        end < 0 ||
        lines[end]!.trimEnd() !== "# end gh-symphony injected skills"
      ) {
        throw new Error(`Missing end marker for ${marker} in ${excludePath}`);
      }
      // A damaged peer may still own any name in the previous block.
      if (preserve.has(directory)) {
        for (const line of lines.slice(start + 1, end))
          rules.add(line.replace(/\r?\n$/, ""));
      }
      lines.splice(start, end - start + 1);
    } else {
      const legacy = lines.findIndex(
        (line) => line.replace(/\r?\n$/, "") === prefix
      );
      if (legacy >= 0) {
        // Defer migration until the next complete scan can replace this rule.
        if (preserve.has(directory)) continue;
        lines.splice(legacy, 1);
      }
    }
    if (lines.length && !lines.at(-1)?.endsWith("\n")) lines.push("\n");
    lines.push(
      `${marker}\n`,
      ...[...rules].map((rule) => rule + "\n"),
      "# end gh-symphony injected skills\n"
    );
  }
  const updated = lines.join("");
  return updated === existing ? undefined : updated;
}
