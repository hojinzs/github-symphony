import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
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
