#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/e2e/lib/compose-project.sh"
configure_e2e_compose_project "$ROOT_DIR"
assert_docker_runtime_is_available
trap remove_e2e_compose_image EXIT

docker compose -f docker-compose.e2e.yml build symphony-e2e
docker run --rm -i --network none --tmpfs /e2e/work:mode=1777 \
  --entrypoint node "$SYMPHONY_E2E_IMAGE" --input-type=module - <<'JS'
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const cwd = "/e2e/work";
writeFileSync(cwd + "/WORKFLOW.md", `---
tracker:
  kind: github-project
  active_states: [Ready, Land]
runtime:
  kind: custom
  command: node
runtimes:
  ship:
    kind: custom
    command: absent-runtime
    model: small
agent:
  runtime_by_state:
    Land: ship
  max_concurrent_agents_by_runtime:
    ship: 1
---
Prompt
`);
for (const args of [["workflow", "validate"], ["doctor"]]) {
  const result = spawnSync(process.execPath,
    ["/app/packages/cli/dist/index.js", ...args, "--json"], {cwd, encoding: "utf8"});
  const report = JSON.parse(result.stdout);
  const checks = args[0] === "doctor" ? report.checks : report.checks.runtimes;
  const binaries = checks.filter(check => check.id === "runtime_command")
    .map(check => [check.details.profile, check.status]);
  const doctor = args[0] === "doctor";
  console.log(args.join(" "), binaries, "exit", result.status);
  assert.deepEqual(binaries, [["default", "pass"], ["ship", doctor ? "fail" : "warn"]]);
  assert.equal(report.ok, !doctor);
  assert.equal(result.status, doctor ? 1 : 0);
}
const explain = spawnSync(process.execPath,
  ["/app/packages/cli/dist/index.js", "repo", "explain", "--json"], {cwd, encoding: "utf8"});
assert.equal(explain.status, 0, explain.stderr);
const { states } = JSON.parse(explain.stdout);
console.log("repo explain", states);
assert.deepEqual(states, [
  {state: "Ready", profile: "default", kind: "custom", model: null, limit: null},
  {state: "Land", profile: "ship", kind: "custom", model: "small", limit: 1},
]);
JS

# Exercise the production worker and both runtime adapters against local peers.
docker run --rm --init -i --network none --entrypoint bash "$SYMPHONY_E2E_IMAGE" \
  < "$ROOT_DIR/e2e/runtime-profile-switch.sh" |
  awk '{ print } $0 == "TC-39 passed" { passed = 1 } END { exit !passed }'
