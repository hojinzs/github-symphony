import { createHash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { writeFileAtomically } from "./durable-file.js";

const CHECK_INTERVAL = 15 * 60_000;
type Pause = { reset: number | null; check: number; probes: string[] };

export function usageLimit(
  error: string | null | undefined,
  now = Date.now()
): { reset: number | null } | null {
  if (!error?.startsWith("{")) return null;
  try {
    const params = JSON.parse(error);
    const detail = params.error ?? params;
    if (detail.codexErrorInfo !== "usageLimitExceeded") return null;
    const date =
      detail.resetsAt ??
      /try again at ([^.\n]+)/i
        .exec(detail.message)?.[1]
        ?.replace(/(\d)(st|nd|rd|th)\b/i, "$1");
    const clock = /^(1[0-2]|0?[1-9]):([0-5]\d)\s*(AM|PM)$/i.exec(
      date?.toString().trim()
    );
    if (clock) {
      const local = new Date(now);
      const hour =
        (Number(clock[1]) % 12) + (clock[3].toUpperCase() === "PM" ? 12 : 0);
      local.setHours(hour, Number(clock[2]), 0, 0);
      if (local.getTime() <= now) local.setDate(local.getDate() + 1);
      return { reset: local.getTime() };
    }
    const reset =
      typeof date === "number"
        ? date < 1e12
          ? date * 1000
          : date
        : Date.parse(date);
    return {
      reset:
        Number.isFinite(reset) && Number.isFinite(new Date(reset).getTime())
          ? reset
          : null,
    };
  } catch {
    return null;
  }
}

// Project daemons are separate processes. Share only timing and probe identity
// under the config root, keyed by the daemon login directory, never credentials.
export class UsagePause {
  private readonly path: string;
  constructor(root: string, home?: string, apiKey?: string) {
    const account = createHash("sha256")
      .update(
        apiKey ? "key:" + apiKey : resolve(home || join(homedir(), ".codex"))
      )
      .digest("hex");
    this.path = join(root, "usage-limits", account);
  }

  private async read(): Promise<Pause | null> {
    try {
      return JSON.parse(await readFile(this.path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  // Like Codex auth refresh, use an OS-backed SQLite lock that a crash
  // releases. Keep the lock inode stable across atomic JSON replacements.
  private async locked<T>(update: () => Promise<T>): Promise<T> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const { DatabaseSync } = await import("node:sqlite");
    const lock = new DatabaseSync(this.path + ".lock");
    try {
      const deadline = Date.now() + 15000;
      for (;;) {
        try {
          lock.exec("BEGIN IMMEDIATE");
          break;
        } catch (error) {
          if (
            (error as { errcode?: number }).errcode !== 5 ||
            Date.now() >= deadline
          )
            throw error;
          await delay(25);
        }
      }
      return await update();
    } finally {
      lock.close();
    }
  }

  async pause(now: number, reset: number | null) {
    const pause: Pause = {
      reset: reset && reset > now ? reset : null,
      check: now + CHECK_INTERVAL,
      probes: [],
    };
    await this.locked(() =>
      writeFileAtomically(this.path, JSON.stringify(pause))
    );
  }

  async warning(now: number): Promise<string[]> {
    const pause = await this.read();
    if (!pause || (pause.reset && now >= pause.reset)) return [];
    const until = pause.reset
      ? " until " + new Date(pause.reset).toISOString()
      : " (reset unknown)";
    return [
      `Dispatch paused for Codex usage limit${until}. Next check at ${new Date(Math.min(pause.check, pause.reset ?? Infinity)).toISOString()}.`,
    ];
  }

  // Avoid polling the tracker every tick for retries that cannot run yet.
  async waiting(now: number): Promise<boolean> {
    const pause = await this.read();
    return !!pause && now < Math.min(pause.check, pause.reset ?? Infinity);
  }

  async allow(now: number, probe: string): Promise<boolean> {
    const pause = await this.read();
    if (!pause || (pause.reset && now >= pause.reset)) return true;
    if (now < pause.check) return false;
    return this.locked(async () => {
      const current = await this.read();
      if (!current || (current.reset && now >= current.reset)) return true;
      if (now < current.check) return false;
      // A previous check may still be running. Any check in this pause
      // can prove recovery, until the next usage error resets membership.
      const probes = new Set(current.probes);
      probes.add(probe);
      await writeFileAtomically(
        this.path,
        JSON.stringify({
          ...current,
          check: now + CHECK_INTERVAL,
          probes: [...probes],
        })
      );
      return true;
    });
  }

  async succeeded(probe: string) {
    if (!(await this.read())?.probes?.includes(probe)) return;
    await this.locked(async () => {
      if ((await this.read())?.probes?.includes(probe)) {
        await rm(this.path, { force: true });
      }
    });
  }
}
