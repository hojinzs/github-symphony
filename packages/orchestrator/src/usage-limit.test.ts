import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { UsagePause, usageLimit } from "./usage-limit.js";

it("uses the reported local reset and ignores ordinary turn failures", async () => {
  const reset = new Date(2026, 11, 27, 11, 24).getTime();
  const error = {
    codexErrorInfo: "usageLimitExceeded",
    message: "try again at Dec 27th, 2026 11:24 AM.",
  };
  expect(usageLimit(JSON.stringify({ error, willRetry: false }))).toEqual({
    reset,
  });
  expect(
    usageLimit(JSON.stringify({ ...error, codexErrorInfo: "other" }))
  ).toBeNull();
  expect(
    usageLimit(JSON.stringify({ ...error, resetsAt: reset / 1000 }))
  ).toEqual({ reset });
  const pause = new UsagePause(await mkdtemp(join(tmpdir(), "reset-")));
  await pause.pause(reset - 1000, reset);
  expect(await pause.allow(reset - 1, "other")).toBe(false);
  expect(await pause.allow(reset, "retry")).toBe(true);
  expect(await pause.warning(reset)).toEqual([]);
});

it("shares one periodic probe per login and resumes on early success", async () => {
  const root = await mkdtemp(join(tmpdir(), "probe-"));
  const a = new UsagePause(root, "one");
  const b = new UsagePause(root, "one");
  const now = Date.now();
  const interval = 15 * 60000;
  await a.pause(now, null);
  expect(await new UsagePause(root, "two").allow(now, "other")).toBe(true);
  expect(await b.allow(now + interval - 1, "b")).toBe(false);
  const checks = await Promise.all([
    a.allow(now + interval, "a"),
    b.allow(now + interval, "b"),
  ]);
  expect(checks.filter(Boolean)).toHaveLength(1);
  await b.pause(now + interval, now + 10 * interval);
  expect(await a.allow(now + 2 * interval, "early")).toBe(true);
  await b.succeeded("unrelated");
  expect(await b.allow(now + 2 * interval, "b")).toBe(false);
  await a.succeeded("early");
  expect(await b.allow(now + 2 * interval, "b")).toBe(true);
});

it("resolves time-only Codex messages to the next local minute indicated", () => {
  const now = new Date(2026, 11, 27, 10, 30).getTime();
  const reset = (time: string) =>
    usageLimit(
      JSON.stringify({
        codexErrorInfo: "usageLimitExceeded",
        message: `You've hit your usage limit. Please try again at ${time}.`,
      }),
      now
    )?.reset;
  expect(reset("11:24 AM")).toBe(new Date(2026, 11, 27, 11, 24).getTime());
  expect(reset("12:01 PM")).toBe(new Date(2026, 11, 27, 12, 1).getTime());
  expect(reset("12:01 AM")).toBe(new Date(2026, 11, 28, 0, 1).getTime());
});

it("accepts a slow successful check after another daemon starts a later check", async () => {
  const root = await mkdtemp(join(tmpdir(), "slow-"));
  const a = new UsagePause(root);
  const b = new UsagePause(root);
  const minute = 60_000;
  await a.pause(0, null);
  expect(await a.allow(15 * minute, "slow")).toBe(true);
  expect(await b.allow(30 * minute, "later")).toBe(true);
  await a.succeeded("slow");
  expect(await b.warning(40 * minute)).toEqual([]);
  await a.pause(41 * minute, null);
  await b.succeeded("later");
  expect(await a.allow(42 * minute, "fresh")).toBe(false);
});

it("rechecks probe membership when a replacement pause wins the lock", async () => {
  const root = await mkdtemp(join(tmpdir(), "replacement-"));
  const a = new UsagePause(root);
  const b = new UsagePause(root);
  const now = 15 * 60_000;
  await a.pause(0, null);
  expect(await a.allow(now, "old")).toBe(true);

  // Interleave a new failure after the optimistic read but before cleanup.
  const reader = a as unknown as { read(): Promise<unknown> };
  const read = reader.read.bind(a);
  vi.spyOn(reader, "read").mockImplementationOnce(async () => {
    const stale = await read();
    await b.pause(now, now + 60_000);
    return stale;
  });
  await a.succeeded("old");
  expect(await b.allow(now, "fresh")).toBe(false);
});
