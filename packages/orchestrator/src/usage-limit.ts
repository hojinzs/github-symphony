import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { writeFileAtomically } from "./durable-file.js";

const CHECK_INTERVAL = 15 * 60_000;
type Pause = { reset: number | null; check: number; probe: string | null };

export function usageLimit(
  error: string | null | undefined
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

  async pause(now: number, reset: number | null) {
    const pause: Pause = {
      reset: reset && reset > now ? reset : null,
      check: now + CHECK_INTERVAL,
      probe: null,
    };
    await writeFileAtomically(this.path, JSON.stringify(pause));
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

  async allow(now: number, probe: string): Promise<boolean> {
    const pause = await this.read();
    if (!pause || (pause.reset && now >= pause.reset)) return true;
    if (now < pause.check) return false;
    // One daemon can test for newly purchased credits. A crashed claimant
    // cannot block the next interval.
    const claim =
      this.path +
      "." +
      Math.floor((now - pause.check) / CHECK_INTERVAL) +
      "." +
      pause.check;
    try {
      await writeFile(claim, "", { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
    try {
      if ((await this.read())?.check !== pause.check) return false;
      await writeFileAtomically(
        this.path,
        JSON.stringify({ ...pause, check: now + CHECK_INTERVAL, probe })
      );
      return true;
    } finally {
      await rm(claim, { force: true });
    }
  }

  async succeeded(probe: string) {
    if ((await this.read())?.probe === probe) {
      await rm(this.path, { force: true });
    }
  }
}
