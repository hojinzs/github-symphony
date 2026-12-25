import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const REFRESH_WINDOW_MS = 48 * 60 * 60 * 1000;
const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readAuth(path: string): Promise<JsonObject | undefined> {
  let raw: string;
  try {
    // An atomic rename would sever a linked login and strand its rotated token.
    if ((await lstat(path)).isSymbolicLink()) {
      throw new Error(
        "Codex auth.json must not be a symlink. Set CODEX_HOME to the directory containing the original login."
      );
    }
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  // JSON syntax errors can include excerpts of the credential file.
  try {
    const auth: unknown = JSON.parse(raw);
    if (isObject(auth)) return auth;
  } catch {
    // Report only the path below.
  }
  throw new Error(`Invalid Codex credential file at ${path}`);
}

async function replaceAuth(path: string, auth: JsonObject): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(auth), { mode: 0o600, flag: "wx" });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

// Unverified JWT metadata is only a scheduling hint. Opaque tokens pass through.
function expiresAt(token: unknown): number | undefined {
  if (typeof token !== "string") return;
  const parts = token.split(".");
  if (parts.length !== 3) return;
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(parts[1]!, "base64url").toString()
    );
    if (
      isObject(claims) &&
      typeof claims.exp === "number" &&
      Number.isFinite(claims.exp)
    ) {
      return claims.exp * 1000;
    }
  } catch {
    return;
  }
}

function needsRefresh(auth: JsonObject): boolean {
  if (!isObject(auth.tokens)) return false;
  const expiry = expiresAt(auth.tokens.access_token);
  return expiry !== undefined && expiry - Date.now() < REFRESH_WINDOW_MS;
}

// SQLite's OS lock is released on process death. The empty file stays in
// place so waiters always lock the same inode, even after a crash.
async function withRefreshLock<T>(
  home: string,
  run: () => Promise<T>
): Promise<T> {
  const { DatabaseSync } = await import("node:sqlite");
  const lock = new DatabaseSync(join(home, ".symphony-auth-refresh.lock"));
  try {
    const deadline = Date.now() + 15000;
    while (true) {
      try {
        lock.exec("BEGIN IMMEDIATE");
        break;
      } catch (error) {
        if (
          (error as { errcode?: number }).errcode !== 5 ||
          Date.now() >= deadline
        )
          throw error;
        await delay(50);
      }
    }
    return await run();
  } finally {
    lock.close();
  }
}

async function refresh(auth: JsonObject): Promise<JsonObject> {
  const tokens = auth.tokens;
  if (
    !isObject(tokens) ||
    typeof tokens.refresh_token !== "string" ||
    !tokens.refresh_token
  ) {
    throw new Error("Missing Codex refresh credential");
  }
  const response = await fetch("https://auth.openai.com/oauth/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: CODEX_CLIENT_ID,
      refresh_token: tokens.refresh_token,
    }),
  });
  if (!response.ok) throw new Error("Codex refresh rejected");
  const data: unknown = await response.json();
  if (
    !isObject(data) ||
    typeof data.access_token !== "string" ||
    !data.access_token ||
    (expiresAt(data.access_token) ?? Infinity) <= Date.now()
  ) {
    throw new Error("Invalid Codex refresh response");
  }
  const updated: JsonObject = { ...tokens, access_token: data.access_token };
  for (const key of ["refresh_token", "id_token"] as const) {
    const value = data[key];
    if (typeof value === "string" && value) updated[key] = value;
  }
  return { ...auth, tokens: updated, last_refresh: new Date().toISOString() };
}

async function hostAuth(home: string): Promise<JsonObject | undefined> {
  const path = join(home, "auth.json");
  const initial = await readAuth(path);
  if (!initial || !needsRefresh(initial)) return initial;
  const login = `Run CODEX_HOME='${home.replaceAll("'", "'\\''")}' codex login`;
  let phase: string = "lock acquisition";
  try {
    return await withRefreshLock(home, async () => {
      const current = await readAuth(path);
      if (!current || !needsRefresh(current)) return current;
      phase = "provider request";
      const updated = await refresh(current);
      phase = "host write";
      await replaceAuth(path, updated);
      phase = "lock release";
      return updated;
    });
  } catch {
    // Never surface provider bodies, request errors or JSON parse details.
    const current = await readAuth(path);
    const expired =
      current &&
      isObject(current.tokens) &&
      (expiresAt(current.tokens.access_token) ?? Infinity) <= Date.now();
    const message =
      phase === "host write"
        ? `Codex host refresh succeeded but saving the login failed. ${login}`
        : expired
          ? `Codex access expired and host refresh failed. ${login}`
          : `Codex host refresh failed during ${phase}. Continuing with the existing login.`;
    if (expired) throw new Error(message);
    console.warn(message);
    return current;
  }
}

export async function stageCodexAuth(
  home: string,
  destination: string
): Promise<void> {
  if (!isAbsolute(home)) throw new Error("CODEX_HOME must be an absolute path");
  const directory = dirname(destination);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Never replace the source with a sanitized copy on a misconfigured run.
  if ((await lstat(directory)).isSymbolicLink()) {
    throw new Error("Codex child credential directory must not be a symlink");
  }
  const auth = await hostAuth(home);
  if (!auth || !Object.keys(auth).length) return;
  if (isObject(auth.tokens)) auth.tokens.refresh_token = "";
  if ((await realpath(directory)) === (await realpath(home)))
    throw new Error("Codex child and host homes must be separate");
  await replaceAuth(destination, auth);
}
