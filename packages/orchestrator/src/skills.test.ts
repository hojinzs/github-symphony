import { execFile } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseWorkflowMarkdown } from "@gh-symphony/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  injectLayeredSkills,
  resolveRuntimeSkillsDirectory,
  resolveRuntimeSkillsDirectories,
} from "./skills.js";

const execFileAsync = promisify(execFile);
const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  );
});

async function createRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "orchestrator-skills-"));
  roots.push(root);
  return root;
}

async function writeSkill(root: string, name: string, content: string) {
  const path = join(root, name, "SKILL.md");
  await mkdir(join(root, name), { recursive: true });
  await writeFile(path, content, "utf8");
}

describe("layered runtime skills", () => {
  it("injects and excludes each default and named runtime kind once", async () => {
    const root = await createRoot();
    const repository = join(root, "repo");
    await execFileAsync("git", ["init", "-q", repository]);
    const workflow = parseWorkflowMarkdown(
      `---
tracker:
  kind: file
runtime:
  kind: claude-print
runtimes:
  other:
    kind: custom
    command: runner
  plan:
    kind: codex-app-server
  build:
    kind: codex-app-server
---
Prompt`,
      {}
    );
    const destinations = resolveRuntimeSkillsDirectories(repository, workflow);
    expect(destinations).toEqual([
      join(repository, ".claude", "skills"),
      join(repository, ".codex", "skills"),
    ]);
    await writeSkill(join(root, ".agent", "skills"), "shared", "project");
    await writeSkill(join(root, "global"), "shared", "global");
    for (let attempt = 0; attempt < 2; attempt++) {
      await injectLayeredSkills({
        repositoryDirectory: repository,
        projectDirectory: root,
        globalSkillsDirectory: join(root, "global"),
        destinations,
      });
    }
    for (const directory of destinations) {
      expect(
        await readFile(join(directory, "shared", "SKILL.md"), "utf8")
      ).toBe("project");
    }
    const rules = await readFile(
      join(repository, ".git", "info", "exclude"),
      "utf8"
    );
    expect(
      rules.split("\n").filter((line) => line.endsWith("/skills/shared"))
    ).toEqual([".claude/skills/shared", ".codex/skills/shared"]);
    const { stdout } = await execFileAsync("git", [
      "-C",
      repository,
      "status",
      "--porcelain",
    ]);
    expect(stdout).toBe("");
  });

  it.each([".agents", ".codex", "shared[1]", ".claude"])(
    "protects tracked skills and excludes injections in %s/skills",
    async (owner) => {
      const root = await createRoot();
      const repository = join(root, "repo");
      const git = (...args: string[]) =>
        execFileAsync("git", ["-C", repository, ...args]);
      await execFileAsync("git", ["init", "-q", repository]);
      const shared = join(repository, owner, "skills");
      await writeSkill(shared, "collision", "tracked");
      const destinations = [];
      for (const runtime of owner === ".claude"
        ? [owner]
        : [".codex", ".claude"]) {
        const directory = join(repository, runtime, "skills");
        destinations.push(directory);
        if (runtime !== owner) {
          await mkdir(join(repository, runtime));
          await symlink(`../${owner}/skills`, directory, "dir");
        }
      }
      await git("add", ".");
      await git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-qm",
        "seed"
      );
      const global = join(root, "global");
      await writeSkill(global, "collision", "replacement");
      await writeSkill(global, "injected", "new");
      await writeFile(
        join(shared, ".gh-symphony-injected-skills.json"),
        JSON.stringify(["collision"])
      );

      const exclude = join(repository, ".git", "info", "exclude");
      const prefix =
        owner === "shared[1]" ? "shared\\[1]/skills/" : owner + "/skills/";
      await writeFile(exclude, `# user\n${prefix}\n${prefix}private/\n`);
      await writeSkill(global, "tool*", "literal");
      await injectLayeredSkills({
        repositoryDirectory: repository,
        projectDirectory: root,
        globalSkillsDirectory: global,
        destinations,
      });

      expect(
        await readFile(join(shared, "collision", "SKILL.md"), "utf8")
      ).toBe("tracked");
      expect(await readFile(join(shared, "injected", "SKILL.md"), "utf8")).toBe(
        "new"
      );
      const rules = await readFile(exclude, "utf8");
      expect(rules).toContain(`# user\n${prefix}private/\n`);
      expect((await git("status", "--porcelain")).stdout).toBe("");
      await writeSkill(shared, "toolbox", "authored");
      await writeFile(join(shared, "collision", "notes.md"), "authored");
      await git("add", "-A");
      expect(
        (await git("diff", "--cached", "--name-only")).stdout.split("\n")
      ).toEqual([
        `${owner}/skills/collision/notes.md`,
        `${owner}/skills/toolbox/SKILL.md`,
        "",
      ]);
    }
  );

  it("rejects a skills link outside the checkout", async () => {
    const root = await createRoot();
    const repository = join(root, "repo");
    await execFileAsync("git", ["init", "-q", repository]);
    const directory = join(repository, ".codex", "skills");
    await mkdir(join(repository, ".codex"));
    const outside = join(root, "outside");
    await mkdir(outside);
    await symlink("../../outside", directory, "dir");
    await expect(
      injectLayeredSkills({
        repositoryDirectory: repository,
        projectDirectory: root,
        destinations: [directory],
      })
    ).rejects.toThrow(/inside the repository/);
  });

  it("rejects an external runtime parent before creating skills", async () => {
    const root = await createRoot();
    const repository = join(root, "repo");
    const outside = join(root, "outside");
    await mkdir(repository);
    await mkdir(outside);
    await symlink("../outside", join(repository, ".claude"), "dir");
    await expect(
      injectLayeredSkills({
        repositoryDirectory: repository,
        projectDirectory: root,
        destinations: [join(repository, ".claude", "skills")],
      })
    ).rejects.toThrow(/inside the repository/);
    expect(await readdir(outside)).toEqual([]);
  });

  it("stops before replacing a skill when Git cannot read the index", async () => {
    const root = await createRoot();
    const repository = join(root, "repo");
    await execFileAsync("git", ["init", "-q", repository]);
    const directory = join(repository, ".codex", "skills");
    await writeSkill(directory, "shared", "original");
    await writeSkill(join(root, "global"), "shared", "replacement");
    await writeFile(join(repository, ".git", "index"), "broken");
    await expect(
      injectLayeredSkills({
        repositoryDirectory: repository,
        projectDirectory: root,
        globalSkillsDirectory: join(root, "global"),
        destinations: [directory],
      })
    ).rejects.toThrow(/ls-files/);
    expect(await readFile(join(directory, "shared", "SKILL.md"), "utf8")).toBe(
      "original"
    );
  });

  it("copies global and project skills, with the project layer winning collisions", async () => {
    const root = await createRoot();
    const global = join(root, "global");
    const project = join(root, "project");
    const repository = join(root, "repository");
    await execFileAsync("git", ["init", "-q", repository]);
    await writeSkill(global, "global-only", "global");
    await writeSkill(global, "shared", "global version");
    await writeSkill(
      join(project, ".agent", "skills"),
      "project-only",
      "project"
    );
    await writeSkill(
      join(project, ".agent", "skills"),
      "shared",
      "project version"
    );

    await injectLayeredSkills({
      globalSkillsDirectory: global,
      projectDirectory: project,
      repositoryDirectory: repository,
      destinations: [join(repository, ".codex", "skills")],
    });

    expect(
      await readFile(
        join(repository, ".codex", "skills", "global-only", "SKILL.md"),
        "utf8"
      )
    ).toBe("global");
    expect(
      await readFile(
        join(repository, ".codex", "skills", "project-only", "SKILL.md"),
        "utf8"
      )
    ).toBe("project");
    expect(
      await readFile(
        join(repository, ".codex", "skills", "shared", "SKILL.md"),
        "utf8"
      )
    ).toBe("project version");
  });

  it("repopulates the destination on every attempt", async () => {
    const root = await createRoot();
    const global = join(root, "global");
    const project = join(root, "project");
    const repository = join(root, "repository");
    await execFileAsync("git", ["init", "-q", repository]);
    await writeSkill(global, "shared", "first");
    const input = {
      globalSkillsDirectory: global,
      projectDirectory: project,
      repositoryDirectory: repository,
      destinations: [join(repository, ".codex", "skills")],
    };
    await injectLayeredSkills(input);
    await writeSkill(global, "shared", "second");
    await injectLayeredSkills(input);

    expect(
      await readFile(
        join(repository, ".codex", "skills", "shared", "SKILL.md"),
        "utf8"
      )
    ).toBe("second");
  });

  it("uses cwd-native runtime skill directories", () => {
    expect(resolveRuntimeSkillsDirectory("/worktree", "codex app-server")).toBe(
      "/worktree/.codex/skills"
    );
    expect(resolveRuntimeSkillsDirectory("/worktree", "claude -p")).toBe(
      "/worktree/.claude/skills"
    );
    expect(
      resolveRuntimeSkillsDirectory(
        "/worktree",
        "/usr/local/bin/codex app-server"
      )
    ).toBe("/worktree/.codex/skills");
  });

  it.each(["upgrade", "tracked", "parallel", "legacy Git", "damaged peer"])(
    "keeps peer injections hidden across shared worktrees (%s)",
    async (scenario) => {
      const root = await createRoot();
      const seed = join(root, "seed");
      const git = async (cwd: string, ...args: string[]) =>
        (await execFileAsync("git", ["-C", cwd, ...args])).stdout;
      await execFileAsync("git", ["init", "-q", seed]);
      await git(
        seed,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
        "-qm",
        "seed"
      );
      const inputs = [];
      for (let i = 0; i < (scenario === "parallel" ? 8 : 2); i++) {
        const repositoryDirectory = join(root, "work tree " + i);
        await git(
          seed,
          "worktree",
          "add",
          "-q",
          "-b",
          "test-" + i,
          repositoryDirectory
        );
        const globalSkillsDirectory = join(root, "source-" + i);
        await writeSkill(
          globalSkillsDirectory,
          scenario === "tracked" ? "tool-0" : "tool-" + i,
          "private"
        );
        inputs.push({
          repositoryDirectory,
          globalSkillsDirectory,
          projectDirectory: root,
          destinations: [join(repositoryDirectory, ".codex", "skills")],
        });
      }
      if (scenario === "parallel") {
        await Promise.all(inputs.map(injectLayeredSkills));
      } else {
        const first = inputs[0]!;
        const second = inputs[1]!;
        await injectLayeredSkills(first);
        if (scenario === "upgrade") {
          await rm(first.globalSkillsDirectory, { recursive: true });
          await writeFile(join(seed, ".git/info/exclude"), ".codex/skills/\n");
        } else if (scenario === "legacy Git") {
          await writeFile(
            join(root, "git"),
            `#!/bin/sh
if [ "$3 $4 $5 $6" = "worktree list --porcelain -z" ]; then
  echo "error: unknown switch 'z'" >&2
  exit 129
fi
exec "${(await execFileAsync("which", ["git"])).stdout.trim()}" "$@"
`,
            { mode: 0o755 }
          );
          vi.stubEnv("PATH", root + ":" + process.env.PATH);
        } else if (scenario === "damaged peer") {
          await writeFile(
            join(first.destinations[0]!, ".gh-symphony-injected-skills.json"),
            "["
          );
          vi.spyOn(console, "warn").mockImplementation(() => {});
        } else {
          await writeSkill(second.destinations[0]!, "tool-0", "tracked");
          await git(second.repositoryDirectory, "add", "-f", ".");
          await git(
            second.repositoryDirectory,
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "commit",
            "-qm",
            "tracked"
          );
        }
        await injectLayeredSkills(second);
        if (scenario === "damaged peer") {
          expect(console.warn).toHaveBeenCalledWith(
            expect.stringContaining("work tree 0")
          );
        }
      }
      for (const input of inputs) {
        expect(await git(input.repositoryDirectory, "status", "--short")).toBe(
          ""
        );
        await writeSkill(input.destinations[0]!, "authored", "new");
        await git(input.repositoryDirectory, "add", "-A");
        expect(
          await git(
            input.repositoryDirectory,
            "diff",
            "--cached",
            "--name-only"
          )
        ).toBe(".codex/skills/authored/SKILL.md\n");
      }
    }
  );

  it("removes unchanged injected references when a skill becomes tracked", async () => {
    const root = await createRoot();
    const repositoryDirectory = join(root, "repo");
    await execFileAsync("git", ["init", "-q", repositoryDirectory]);
    const globalSkillsDirectory = join(root, "global");
    const destination = join(repositoryDirectory, ".codex", "skills");
    const input = {
      repositoryDirectory,
      globalSkillsDirectory,
      projectDirectory: root,
      destinations: [destination],
    };
    await writeSkill(globalSkillsDirectory, "tool", "private");
    await writeFile(
      join(globalSkillsDirectory, "tool", "edited.md"),
      "private"
    );
    await writeFile(join(globalSkillsDirectory, "tool", "ref.md"), "private");
    await injectLayeredSkills(input);
    await writeSkill(destination, "tool", "tracked");
    await execFileAsync("git", [
      "-C",
      repositoryDirectory,
      "add",
      "-f",
      ".codex/skills/tool/SKILL.md",
    ]);
    await writeFile(join(destination, "tool", "edited.md"), "edited");
    await writeFile(join(destination, "tool", "notes.md"), "authored");
    await injectLayeredSkills(input);
    expect((await readdir(join(destination, "tool"))).sort()).toEqual([
      "SKILL.md",
      "edited.md",
      "notes.md",
    ]);
  });

  it("excludes injected runtime skills from a linked worktree git status", async () => {
    const root = await createRoot();
    const bare = join(root, "cache.git");
    const seed = join(root, "seed");
    const worktree = join(root, "worktree");
    await execFileAsync("git", ["init", "-q", "-b", "main", seed]);
    await execFileAsync("git", [
      "-C",
      seed,
      "config",
      "user.email",
      "test@example.com",
    ]);
    await execFileAsync("git", [
      "-C",
      seed,
      "config",
      "user.name",
      "Test User",
    ]);
    await writeFile(join(seed, "README.md"), "seed", "utf8");
    await execFileAsync("git", ["-C", seed, "add", "README.md"]);
    await execFileAsync("git", ["-C", seed, "commit", "-qm", "seed"]);
    await execFileAsync("git", ["init", "-q", "--bare", bare]);
    await execFileAsync("git", ["-C", seed, "remote", "add", "origin", bare]);
    await execFileAsync("git", ["-C", seed, "push", "-q", "origin", "main"]);
    await execFileAsync("git", [
      "--git-dir",
      bare,
      "worktree",
      "add",
      "-q",
      worktree,
      "main",
    ]);
    const global = join(root, "global");
    await writeSkill(global, "injected", "skill");
    await injectLayeredSkills({
      repositoryDirectory: worktree,
      projectDirectory: root,
      globalSkillsDirectory: global,
      destinations: [join(worktree, ".codex", "skills")],
    });

    const { stdout } = await execFileAsync("git", [
      "-C",
      worktree,
      "status",
      "--short",
    ]);
    expect(stdout).toBe("");
  });

  it("preserves tracked runtime skills while refreshing injected skills", async () => {
    const root = await createRoot();
    const global = join(root, "global");
    const project = join(root, "project");
    const repository = join(root, "repository");
    await execFileAsync("git", ["init", "-q", repository]);
    await execFileAsync("git", [
      "-C",
      repository,
      "config",
      "user.email",
      "test@example.com",
    ]);
    await execFileAsync("git", [
      "-C",
      repository,
      "config",
      "user.name",
      "Test User",
    ]);
    await writeSkill(
      join(repository, ".codex", "skills"),
      "committed",
      "repository skill"
    );
    await execFileAsync("git", ["-C", repository, "add", "."]);
    await execFileAsync("git", ["-C", repository, "commit", "-qm", "skills"]);
    await writeSkill(global, "retired", "first");

    const input = {
      globalSkillsDirectory: global,
      projectDirectory: project,
      repositoryDirectory: repository,
      destinations: [join(repository, ".codex", "skills")],
    };
    await injectLayeredSkills(input);
    await rm(join(global, "retired"), { recursive: true });
    await writeSkill(global, "injected", "second");
    await injectLayeredSkills(input);

    await expect(
      readFile(
        join(repository, ".codex", "skills", "committed", "SKILL.md"),
        "utf8"
      )
    ).resolves.toBe("repository skill");
    await expect(
      readFile(
        join(repository, ".codex", "skills", "injected", "SKILL.md"),
        "utf8"
      )
    ).resolves.toBe("second");
    const { stdout } = await execFileAsync("git", [
      "-C",
      repository,
      "status",
      "--short",
    ]);
    expect(stdout).toBe("");
    await writeSkill(input.destinations[0]!, "retired", "authored");
    await expect(
      execFileAsync("git", ["-C", repository, "status", "--porcelain", "-uall"])
    ).resolves.toMatchObject({ stdout: "?? .codex/skills/retired/SKILL.md\n" });
  });
});
