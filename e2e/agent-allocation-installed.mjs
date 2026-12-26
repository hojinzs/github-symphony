/** Clean production install against the actual C23 HTTPS fleet listener. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const scratch = mkdtempSync(join(tmpdir(), "agent-allocation-installed-"));
try {
  const packed = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--pack-destination", scratch], {
      cwd: resolve("packages/cli"),
      encoding: "utf8",
    })
  );
  writeFileSync(join(scratch, "package.json"), '{"private":true}');
  execFileSync(
    "npm",
    [
      "install",
      "--prefix",
      scratch,
      "--omit=dev",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      join(scratch, packed[0].filename),
    ],
    { stdio: "inherit" }
  );
  execFileSync(process.execPath, [resolve("e2e/fleet-listener-e2e.mjs")], {
    stdio: "inherit",
    env: {
      ...process.env,
      C1061_ALLOCATION: process.env.C21_DOGFOOD === "1" ? "0" : "1",
      C23_CLI: join(scratch, "node_modules/@gh-symphony/cli/dist/index.js"),
    },
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
