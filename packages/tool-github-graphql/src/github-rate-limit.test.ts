import { describe, expect, it } from "vitest";
import {
  GitHubGraphQLRateLimitPolicy,
  parseGitHubRetryAfterMs,
} from "./github-rate-limit.js";

describe("GitHub Retry-After deadlines", () => {
  const now = Date.UTC(2026, 7, 2);
  const hourMs = 3_600_000;

  it.each([
    ["billions of seconds", "1000000000"],
    ["millisecond overflow", "1" + "0".repeat(308)],
    ["numeric overflow", "9".repeat(400)],
    ["a distant HTTP date", "Fri, 31 Dec 9999 23:59:59 GMT"],
  ])("caps %s at one hour", (_, value) => {
    expect(parseGitHubRetryAfterMs(value, now)).toBe(hourMs);
  });

  it.each(["120", "Sun, 02 Aug 2026 00:02:00 GMT"])(
    "preserves a valid deferred retry for %s",
    async (value) => {
      const policy = new GitHubGraphQLRateLimitPolicy({ now: () => now });
      await expect(
        policy.execute("token", async () => ({
          ok: false,
          status: 429,
          details: "secondary rate limit",
          rateLimits: { remaining: 42 },
          retryAfterMs: parseGitHubRetryAfterMs(value, now),
          rateLimited: true,
        }))
      ).rejects.toMatchObject({
        retryAt: new Date(now + 120_000).toISOString(),
      });
    }
  );

  it("keeps a later primary reset even with an oversized header", async () => {
    const policy = new GitHubGraphQLRateLimitPolicy({ now: () => now });
    const resetAt = new Date(now + 2 * hourMs).toISOString();
    await expect(
      policy.execute("token", async () => ({
        ok: false,
        status: 403,
        details: "primary rate limit",
        rateLimits: { remaining: 0, resetAt },
        retryAfterMs: parseGitHubRetryAfterMs("1000000000", now),
        rateLimited: true,
      }))
    ).rejects.toMatchObject({ retryAt: resetAt });
  });
});
