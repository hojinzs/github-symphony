import { createHash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { writeFileAtomically } from "./durable-file.js";

const MINUTE = 60_000;
const CHECK_INTERVAL = 15 * MINUTE;
const CLOCK_GRACE = 5 * MINUTE;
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
      // Start the search before now so a delayed message can still refer
      // to the previous day. Codex omits seconds, so wait out the minute.
      const earliest = now - CLOCK_GRACE;
      const local = new Date(earliest);
      const hour =
        (Number(clock[1]) % 12) + (clock[3].toUpperCase() === "PM" ? 12 : 0);
      local.setHours(hour, Number(clock[2]), 0, 0);
      if (local.getTime() < earliest) local.setDate(local.getDate() + 1);
      return { reset: local.getTime() + MINUTE };
    }
    // Dated Codex messages also omit seconds. Structured resets are exact.
    const minuteOnly =
      detail.resetsAt == null && /\s\d{1,2}:\d{2}\s*(AM|PM)\s*$/i.test(date);
    const reset =
      typeof date === "number"
        ? date < 1e12
          ? date * 1000
          : date
        : Date.parse(date) + (minuteOnly ? MINUTE : 0);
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
  // The service constructs a new gate each poll.
  private static readonly warned = new Set<string>();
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
      const pause = JSON.parse(await readFile(this.path, "utf8"));
      if (
        !Number.isFinite(pause?.check) ||
        !Number.isFinite(new Date(pause.check).getTime()) ||
        (pause.reset !== null &&
          (!Number.isFinite(pause.reset) ||
            !Number.isFinite(new Date(pause.reset).getTime()))) ||
        !Array.isArray(pause.probes) ||
        !pause.probes.every((probe: unknown) => typeof probe === "string")
      )
        throw new Error("Invalid pause");
      UsagePause.warned.delete(this.path);
      return pause;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        UsagePause.warned.delete(this.path);
      } else if (!UsagePause.warned.has(this.path)) {
        UsagePause.warned.add(this.path);
        console.warn(
          `${new Date().toISOString()} [codex-usage] pause=ignored reason=unreadable_pause_file`
        );
      }
      return null;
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
    // The account is still limited despite the reported reset. Let one
    // worker check again soon instead of releasing every slot on each poll.
    const elapsed = reset !== null && reset <= now;
    if (elapsed) reset = null;
    const pause: Pause = {
      reset,
      check: now + (elapsed ? MINUTE : CHECK_INTERVAL),
      probes: [],
    };
    await this.locked(async () => {
      const previous = await this.read();
      await writeFileAtomically(this.path, JSON.stringify(pause));
      if (previous?.reset === reset) return;
      console.info(
        `${new Date(now).toISOString()} [codex-usage] pause=started reset=${reset === null ? "unknown" : new Date(reset).toISOString()}`
      );
    });
  }

  private async clear(reason: "reset" | "probe", now = Date.now()) {
    await rm(this.path, { force: true });
    console.info(
      `${new Date(now).toISOString()} [codex-usage] pause=ended reason=${reason}`
    );
  }

  private async active(now: number) {
    const pause = await this.read();
    if (!pause || pause.reset === null || now < pause.reset) return pause;
    // Another daemon may have replaced the pause before we acquired the lock.
    return this.locked(async () => {
      const current = await this.read();
      if (!current || current.reset === null || now < current.reset)
        return current;
      await this.clear("reset", now);
      return null;
    });
  }

  async warning(now: number): Promise<string[]> {
    const pause = await this.active(now);
    if (!pause) return [];
    const until = pause.reset
      ? " until " + new Date(pause.reset).toISOString()
      : " (reset unknown)";
    return [
      `Dispatch paused for Codex usage limit${until}. Next check at ${new Date(Math.min(pause.check, pause.reset ?? Infinity)).toISOString()}.`,
    ];
  }

  // Avoid polling the tracker every tick for retries that cannot run yet.
  async waiting(now: number): Promise<boolean> {
    const pause = await this.active(now);
    return !!pause && now < pause.check;
  }

  async allow(now: number, probe: string): Promise<boolean> {
    const pause = await this.active(now);
    if (!pause) return true;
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
        await this.clear("probe");
      }
    });
  }
}
