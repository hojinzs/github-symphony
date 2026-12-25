import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stageCodexAuth } from "./auth.js";
import { createCodexRuntimeAdapter } from "./runtime.js";

vi.mock("node:fs/promises", { spy: true });

let home: string;
let source: string;
let destination: string;
const request = vi.fn<typeof fetch>();
const warn = vi.fn();

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "codex-refresh-"));
  source = join(home, "auth.json");
  destination = join(home, "child", "auth.json");
  vi.stubGlobal("fetch", request.mockReset());
  vi.spyOn(console, "warn").mockImplementation(warn.mockReset());
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

function jwt(hours: number) {
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  return `header.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.signature`;
}

async function seed(hours: number) {
  const tokens = {
    access_token: jwt(hours),
    refresh_token: "fixture",
    id_token: "identity",
    account_id: "account",
  };
  await writeFile(source, JSON.stringify({ tokens, auth_mode: "chatgpt" }));
  return tokens;
}

it("skips refresh outside the 48 hour window", async () => {
  await seed(49);
  await stageCodexAuth(home, destination);
  expect(request.mock.calls.length).toBe(0);
});

it("locks across processes, rechecks expiry and atomically rotates once", async () => {
  await seed(47);
  const before = await stat(source);
  const access = jwt(240);
  let busy = false;
  request.mockImplementation(async () => {
    // A second process must be unable to write during the network call.
    busy =
      execFileSync(
        process.execPath,
        [
          "-e",
          `
      const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]);
      try { db.exec("BEGIN IMMEDIATE"); }
      catch(e) { if (e.errcode === 5) process.stdout.write("busy"); }
    `,
          join(home, ".symphony-auth-refresh.lock"),
        ],
        { encoding: "utf8", env: { NODE_NO_WARNINGS: "1" } }
      ) === "busy";
    return Response.json({
      access_token: access,
      refresh_token: "rotated",
      id_token: "new-id",
    });
  });
  const second = join(home, "other", "auth.json");
  await Promise.all(
    [destination, second].map((path) => stageCodexAuth(home, path))
  );
  expect(busy).toBe(true);
  expect(request.mock.calls.length).toBe(1);
  const after = await stat(source);
  expect(after.ino).not.toBe(before.ino);
  expect(after.mode & 0o777).toBe(0o600);
  const host = JSON.parse(await readFile(source, "utf8"));
  expect(
    host.tokens.refresh_token === "rotated" && host.tokens.id_token === "new-id"
  ).toBe(true);
  expect(host.last_refresh).toBeTruthy();
  for (const path of [destination, second]) {
    const child = JSON.parse(await readFile(path, "utf8"));
    expect(
      child.tokens.access_token === access && child.tokens.refresh_token === ""
    ).toBe(true);
    expect(child.tokens.account_id).toBe("account");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  }
});

it("warns without credential details and stages a still-valid login", async () => {
  const tokens = await seed(1);
  request.mockRejectedValue(new Error(JSON.stringify(tokens)));
  await stageCodexAuth(home, destination);
  expect(warn.mock.calls.length).toBe(1);
  expect(
    Object.values(tokens).some((value) =>
      JSON.stringify(warn.mock.calls).includes(value)
    )
  ).toBe(false);
  const staged = JSON.parse(await readFile(destination, "utf8"));
  expect(
    staged.tokens.access_token === tokens.access_token &&
      staged.tokens.refresh_token === ""
  ).toBe(true);
});

it("reports dedicated login recovery on expiry and leaves no prepared plan", async () => {
  const tokens = await seed(-1);
  request.mockRejectedValue(new Error(JSON.stringify(tokens)));
  const adapter = createCodexRuntimeAdapter({
    workingDirectory: home,
    projectId: "expiry",
    extraEnv: { HOME: home, CODEX_HOME: home },
  });
  const message = await adapter.prepare().then(
    () => "",
    (error: Error) => error.message
  );
  expect(
    message ===
      `Codex access expired and host refresh failed. Run CODEX_HOME='${home}' codex login`
  ).toBe(true);
  expect(adapter.getPreparedPlan() === null).toBe(true);
});

it("bypasses host auth entirely for an API key", async () => {
  await seed(-1);
  const adapter = createCodexRuntimeAdapter({
    workingDirectory: home,
    projectId: "api",
    extraEnv: { HOME: home, CODEX_HOME: home },
    agentEnv: { OPENAI_API_KEY: "fixture-key" },
  });
  await adapter.prepare();
  expect(request.mock.calls.length).toBe(0);
  await expect(
    stat(join(adapter.getPreparedPlan()!.env.CODEX_HOME!, "auth.json"))
  ).rejects.toMatchObject({ code: "ENOENT" });
});

it("refuses to sanitize the host file in place", async () => {
  await seed(72);
  await expect(stageCodexAuth(home, source)).rejects.toThrow(
    "must be separate"
  );
});

it("suppresses credential excerpts from malformed JSON", async () => {
  await writeFile(source, '{"tokens":invalid-credential}');
  const message = await stageCodexAuth(home, destination).catch(
    (error: Error) => error.message
  );
  expect(message === `Invalid Codex credential file at ${source}`).toBe(true);
});

it("uses the default login for empty runtime and daemon homes", async () => {
  vi.stubEnv("CODEX_HOME", "");
  await fs.mkdir(join(home, ".codex"));
  source = join(home, ".codex", "auth.json");
  await seed(72);
  const adapter = createCodexRuntimeAdapter({
    workingDirectory: home,
    projectId: "empty",
    extraEnv: { HOME: home, CODEX_HOME: "" },
  });
  await adapter.prepare();
  await stat(join(adapter.getPreparedPlan()!.env.CODEX_HOME!, "auth.json"));
});

it("rejects relative Codex homes before reading credentials", async () => {
  await expect(stageCodexAuth("relative", destination)).rejects.toThrow(
    "CODEX_HOME must be an absolute path"
  );
});

it("refuses symlinked credentials before rotating the target", async () => {
  await seed(1);
  const alias = join(home, "alias");
  await fs.mkdir(alias);
  const link = join(alias, "auth.json");
  await fs.symlink(source, link);
  await expect(stageCodexAuth(alias, destination)).rejects.toThrow("symlink");
  expect(request.mock.calls.length).toBe(0);
  expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
});

it("warns to log in again when a rotated login cannot be saved", async () => {
  const tokens = await seed(1);
  request.mockResolvedValue(
    Response.json({ access_token: jwt(240), refresh_token: "rotated" })
  );
  vi.mocked(fs.rename).mockRejectedValueOnce(new Error(JSON.stringify(tokens)));
  await stageCodexAuth(home, destination);
  expect(
    warn.mock.calls[0]?.[0] ===
      `Codex host refresh succeeded but saving the login failed. Run CODEX_HOME='${home}' codex login`
  ).toBe(true);
  const child = JSON.parse(await readFile(destination, "utf8"));
  expect(
    child.tokens.access_token === tokens.access_token &&
      child.tokens.refresh_token === ""
  ).toBe(true);
});
