import assert from "node:assert/strict";
import { githubProjectTrackerAdapter } from "../packages/tracker-github/dist/index.js";
import { TrackerRateLimitError } from "../packages/core/dist/index.js";

const project = {
  projectId: "tenant-1",
  repository: { owner: "acme", name: "platform" },
  tracker: {
    adapter: "github-project",
    bindingId: "project-123",
    settings: { projectId: "project-123" },
  },
};

const now = Math.floor(Date.now() / 1000);
for (const [reset, delay] of [
  [now + 3600, 3600],
  [now + 730 * 86400, 3900],
  [now * 1000, 3900],
  ["9999999999999999", null],
]) {
  await assert.rejects(
    githubProjectTrackerAdapter.fetchIssueStatesByIds(project, ["issue-1"], {
      token: `fixture-${reset}`,
      fetchImpl: async () =>
        new Response("API rate limit exceeded", {
          status: 403,
          headers: {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(reset),
          },
        }),
    }),
    (error) => {
      assert.ok(error instanceof TrackerRateLimitError);
      if (delay === null) {
        assert.equal(error.retryAt, null);
      } else {
        const due = Date.parse(error.retryAt);
        assert.ok(due >= (now + delay) * 1000);
        assert.ok(due <= Date.now() + delay * 1000);
      }
      console.log("PASS", reset, error.retryAt);
      return true;
    }
  );
}
