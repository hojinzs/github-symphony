import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderDashboard } from "./renderer.js";
import { stripAnsi } from "../ansi.js";
import type { ProjectStatusSnapshot } from "@gh-symphony/core";

const fixturesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "__tests__/fixtures"
);

function loadFixture(name: string): ProjectStatusSnapshot {
  const raw = readFileSync(join(fixturesDir, `${name}.snapshot.json`), "utf8");
  return JSON.parse(raw) as ProjectStatusSnapshot;
}

function loadMultiProjectFixture(): ProjectStatusSnapshot[] {
  const raw = readFileSync(
    join(fixturesDir, "multi-project.snapshot.json"),
    "utf8"
  );
  return JSON.parse(raw) as ProjectStatusSnapshot[];
}

const NOW = new Date("2026-03-13T05:00:00Z").getTime();

describe("renderDashboard", () => {
  it("renders idle fixture without crashing and shows agent count", () => {
    const snapshot = loadFixture("idle");
    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });
    expect(output).toContain("gh-symphony");
    expect(output).toContain("Agents");
  });

  it("renders the applied workflow revision when available", () => {
    const snapshot = loadFixture("idle");
    snapshot.workflow = {
      revision: "sha256:123456789abc",
      loadedAt: "2026-03-13T05:00:00Z",
      isValid: true,
      usedLastKnownGood: false,
      source: {
        path: "/projects/acme/WORKFLOW.md",
        relationship: "stale-copy",
        contentRevision: "sha256:aaaaaaaaaaaa",
        repositoryPath: "/repos/acme/WORKFLOW.md",
        repositoryRef: "main",
        repositoryCommit: "1111111111111111111111111111111111111111",
        repositoryRevision: "sha256:bbbbbbbbbbbb",
        matchedRepositoryCommit: "0000000000000000000000000000000000000000",
      },
    };

    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });

    expect(output).toContain("Workflow");
    expect(output).toContain("sha256:123456789abc");
    expect(output).toContain("Workflow Source");
    expect(output).toContain("stale-copy");
    expect(output).toContain("Repository Policy");
    expect(output).toContain("sha256:bbbbbbbbbbbb");
  });

  it("renders stopped daemon health and restart guidance", () => {
    const snapshot = loadFixture("idle");
    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
      runtimeStatus: {
        daemonRunning: false,
        lastTickLabel: "22d ago",
        lastTickStale: false,
      },
    });

    expect(output).toContain("● Health  stopped");
    expect(output).toContain(
      "daemon not running — run 'gh-symphony project start --project-dir <path>'"
    );
    expect(output).toContain(`Last known state: ${snapshot.health}`);
  });

  it("annotates stale last ticks while the daemon is live", () => {
    const snapshot = loadFixture("idle");
    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
      runtimeStatus: {
        daemonRunning: true,
        lastTickLabel: "2m ago",
        lastTickStale: true,
      },
    });

    expect(output).toContain(`Health  ${snapshot.health}`);
    expect(output).toContain("Last tick  2m ago (stale)");
  });

  it("renders busy fixture with column headers", () => {
    const snapshot = loadFixture("busy");
    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });
    expect(output).toContain("ID");
    expect(output).toContain("STATUS");
    expect(output).toContain("PID");
    expect(output).toContain("AGE/TURN");
    expect(output).toContain("TOKENS");
    expect(output).toContain("SESSION");
    expect(output).toContain("EVENT");
  });

  it("renders the opaque project-environment digest for an active run", () => {
    const snapshot = loadFixture("busy");
    snapshot.activeRuns[0] = {
      ...snapshot.activeRuns[0],
      environmentDigest:
        "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    };

    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });

    expect(output).toContain(
      "Project environment: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    );
  });

  it("wraps the complete project-environment digest in a narrow terminal", () => {
    const snapshot = loadFixture("busy");
    const digest =
      "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    snapshot.activeRuns[0] = {
      ...snapshot.activeRuns[0],
      environmentDigest: digest,
    };

    const output = renderDashboard([snapshot], {
      terminalWidth: 80,
      noColor: true,
      now: NOW,
    });
    const lines = output.split("\n");
    const digestStart = lines.findIndex((line) =>
      line.includes("Project environment:")
    );
    const renderedDigest = lines
      .slice(digestStart, digestStart + 2)
      .join("")
      .replace(/\s+/g, " ")
      .replace(" Project environment: ", "")
      .replaceAll(" ", "");

    expect(renderedDigest).toBe(digest);
  });

  it("omits the project-environment line when an active run has no digest", () => {
    const snapshot = loadFixture("busy");
    snapshot.activeRuns[0] = {
      ...snapshot.activeRuns[0],
      environmentDigest: null,
    };

    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });

    expect(output).not.toContain("Project environment:");
  });

  it("noColor=true produces no ANSI escape sequences", () => {
    const snapshot = loadFixture("busy");
    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });
    expect(output).not.toContain("\x1b[");
  });

  it("renders within terminal width when terminalWidth=80", () => {
    const snapshot = loadFixture("busy");
    const output = renderDashboard([snapshot], {
      terminalWidth: 80,
      noColor: true,
      now: NOW,
    });
    const lines = output.split("\n");
    for (const line of lines) {
      const visible = stripAnsi(line);
      expect(visible.length).toBeLessThanOrEqual(80);
    }
  });

  it("identifies the tracker rate limit in the dashboard queue", () => {
    const snapshot = loadFixture("backoff");
    snapshot.retryQueue[0]!.trackerRateLimited = true;
    expect(
      renderDashboard([snapshot], {
        terminalWidth: 115,
        noColor: true,
        now: NOW,
      })
    ).toContain("tracker rate limit");
  });

  it("renders backoff queue with retry symbol", () => {
    const snapshot = loadFixture("backoff");
    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });
    expect(output).toContain("Backoff Queue");
    expect(output).toContain("\u21BB");
  });

  it("renders multi-project fixture with multiple sections", () => {
    const snapshots = loadMultiProjectFixture();
    const output = renderDashboard(snapshots, {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });
    expect(output).toContain("gh-symphony");
    const lines = output.split("\n");
    const sectionLines = lines.filter(
      (l) => l.includes("\u2500\u2500") && !l.includes("Backoff")
    );
    expect(sectionLines.length).toBeGreaterThanOrEqual(2);
  });

  it("prefers issueState over executionPhase in the STATUS column", () => {
    const snapshot = loadFixture("busy");
    snapshot.activeRuns[0] = {
      ...snapshot.activeRuns[0],
      issueState: "In Progress",
      executionPhase: "implementation",
    };

    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });

    expect(output).toContain("In Progress");
    expect(output).not.toContain("implementation ");
  });

  it("renders token usage as delta over cumulative total", () => {
    const snapshot = loadFixture("busy");
    snapshot.activeRuns[0] = {
      ...snapshot.activeRuns[0],
      tokenUsage: {
        ...snapshot.activeRuns[0]!.tokenUsage!,
        totalTokens: 3200,
        cumulativeTotalTokens: 15650,
      },
    };

    const output = renderDashboard([snapshot], {
      terminalWidth: 115,
      noColor: true,
      now: NOW,
    });

    expect(output).toContain("3,200 / 15,650");
  });
});
