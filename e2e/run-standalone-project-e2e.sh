#!/usr/bin/env bash
set -euo pipefail

# Dispatch two folder-addressed projects once against the same local seed
# repository.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/e2e/lib/compose-project.sh"
configure_e2e_compose_project "$ROOT_DIR"
COMPOSE=(docker compose --project-name "$COMPOSE_PROJECT_NAME" -f docker-compose.e2e.yml)

cleanup() {
  "${COMPOSE[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
  remove_e2e_compose_image
}

assert_docker_runtime_is_available
assert_e2e_project_is_available docker-compose.e2e.yml
trap cleanup EXIT

"${COMPOSE[@]}" build symphony-e2e >/dev/null
"${COMPOSE[@]}" run --rm --no-deps --entrypoint bash symphony-e2e -lc '
set -euo pipefail

export HOME=/tmp/standalone-home
export CODEX_HOME=/tmp/daemon-codex
export E2E_PROCESS_EXPORT_AUTH=process-export-canary
CONFIG_DIR=/tmp/standalone-config
PROJECT_ROOT=/tmp/standalone-projects
FIXTURE=/tmp/standalone-issues.json

mkdir -p "$HOME"
(
  cd "$HOME"
  doctor_status=0
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" --json doctor > first-run.json || doctor_status=$?
  # This image lacks GitHub authentication. Only machine checks should run.
  test "$doctor_status" -eq 1
  jq -e ".nextStep == \"setup\" and
    ([.checks[].id] | sort) == [\"gh_authentication\", \"gh_installation\", \"gh_scopes\", \"git_installation\", \"node_runtime\"]" first-run.json
  echo "First-run doctor suggested setup and checked only machine prerequisites"
)

(
  cd "$(mktemp -d)"
  init=(node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" workflow init
    --non-interactive --tracker linear --linear-project-slug symphony-0c79b11b75ea)
  "${init[@]}"
  grep -q symphony-0c79b11b75ea WORKFLOW.md
  echo "Hand-edited policy" >> WORKFLOW.md
  cp WORKFLOW.md original
  result=0
  "${init[@]}" 2>error.log || result=$?
  cmp original WORKFLOW.md
  test "$result" -eq 1
  grep -q "Refusing to overwrite" error.log
  echo "Direct init created a workflow and preserved hand edits"

  mkdir shim
  cat > shim/claude <<\EOF
#!/bin/sh
set -eu
test "$1" = --version
test "$MISE_DATA_DIR" = "$PWD/data"
test "$MISE_CONFIG_DIR" = "$PWD/config"
test "$ASDF_CLAUDE_VERSION" = 1.2.3
test -z "${GH_SYMPHONY_HTTP_TOKEN+x}${ANTHROPIC_API_KEY+x}"
echo "claude 1.2.3"
EOF
  chmod +x shim/claude
  PATH="$PWD/shim:$PATH" MISE_DATA_DIR="$PWD/data" MISE_CONFIG_DIR="$PWD/config" \
    ASDF_CLAUDE_VERSION=1.2.3 GH_SYMPHONY_HTTP_TOKEN=operator ANTHROPIC_API_KEY=secret \
    "${init[@]}" --runtime claude-print --output claude.md
  grep -q "kind: claude-print" claude.md
  echo "Claude init passed shim settings and excluded credentials"
)

write_project() {
  project_dir=$1
  label=$2
  mkdir -p "$project_dir/hooks" "$project_dir/.agent/skills/$label"
  cp /e2e/seed/hooks/after_create.sh "$project_dir/hooks/after_create.sh"
  chmod +x "$project_dir/hooks/after_create.sh"
  cat > "$project_dir/WORKFLOW.md" <<EOF
---
tracker:
  kind: file
  provider:
    path: \$GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH
    project_id: standalone-e2e
    pickup_labels:
      include:
        - $label
      exclude:
        - $(test "$label" = alpha && printf beta || printf alpha)
  active_states:
    - Ready
    - In progress
hooks:
  after_create: hooks/after_create.sh
agent:
  max_concurrent_agents: 1
  max_turns: 1
observability:
  otlp:
    enabled: false
    endpoint: http://localhost:4318
    headers:
      Authorization: \$E2E_PROJECT_EXPORT_AUTH
      X-Process: \$E2E_PROCESS_EXPORT_AUTH
$(if [ "$label" = beta ]; then
  printf "%s\n" "runtime:" "  kind: codex-app-server" "runtimes:" "  review:" "    kind: claude-print"
else
  printf "%s\n" "codex:" "  command: codex"
fi)
repository:
  slug: test-owner/test-repo
  clone_url: file:///e2e/repos/test-owner/test-repo
workspace:
  root: .runtime/workspaces
---
Standalone E2E project.
EOF
  printf "{\"mcpServers\":{\"%s\":{\"command\":\"node\",\"args\":[\"-e\",\"process.exit(0)\"]}}}\n" "$label" > "$project_dir/.mcp.json"
  printf "STUB_SCENARIO=happy\nSYMPHONY_ALLOW_WORKFLOW_HOOKS=1\nSTUB_EXPECT_OTLP_ISOLATION=1\nE2E_PROJECT_EXPORT_AUTH=project-export-canary\nOTEL_EXPORTER_OTLP_HEADERS=x=reserved-canary\n" > "$project_dir/.env"
  if [ "$label" = beta ]; then
    echo "CODEX_HOME=/tmp/project-codex" >> "$project_dir/.env"
  else
    echo "CODEX_HOME=" >> "$project_dir/.env"
  fi
  chmod 600 "$project_dir/.env"
  printf "%s\n" "---" "name: $label" "---" "$label skill" > "$project_dir/.agent/skills/$label/SKILL.md"
}

write_project "$PROJECT_ROOT/project-alpha" alpha
write_project "$PROJECT_ROOT/project-beta" beta
write_project "$PROJECT_ROOT/project-broken" broken
rm "$PROJECT_ROOT/project-broken/hooks/after_create.sh"

# A regular-file project workflow that once matched the repository must expose
# both revisions and warn after the committed repository policy advances.
policy_project="$PROJECT_ROOT/project-stale-policy"
mkdir -p "$policy_project/hooks"
cp /e2e/repos/test-owner/test-repo/WORKFLOW.md "$policy_project/WORKFLOW.md"
cp /e2e/seed/hooks/after_create.sh "$policy_project/hooks/after_create.sh"
chmod +x "$policy_project/hooks/after_create.sh"
printf "STUB_SCENARIO=happy\nSYMPHONY_ALLOW_WORKFLOW_HOOKS=1\n" > "$policy_project/.env"
printf "\n# newer committed policy\n" >> /e2e/repos/test-owner/test-repo/WORKFLOW.md
git -C /e2e/repos/test-owner/test-repo add WORKFLOW.md
git -C /e2e/repos/test-owner/test-repo commit -m "Update committed workflow policy" >/dev/null
git -C /e2e/repos/test-owner/test-repo config uploadpack.allowFilter true
printf "[]\n" > "$FIXTURE"

# TC-26 also checks the audited CLI production composition. One empty enabled
# tick must succeed and release the project lock before credential isolation tests.
sed -i "s/enabled: false/enabled: true/" "$PROJECT_ROOT/project-beta/WORKFLOW.md"
set +e
(cd "$PROJECT_ROOT/project-beta" &&
  GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  timeout 20s node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-otlp-gate" project start --once \
    > /tmp/otlp-production-gate.log 2>&1)
gate_status=$?
set -e
echo "reached: production capability exit assertions"
test "$gate_status" -eq 0
node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-otlp-gate" --json project status \
  --project-dir "$PROJECT_ROOT/project-beta" > /tmp/otlp-production-status.json
jq -e ".telemetry.enabled == true and .telemetry.applied.enabled == true and .lastError == null" /tmp/otlp-production-status.json >/dev/null
echo "reached: idle runtime slots and model totals"
jq -e ".runtimeSlots.review.running == 0 and .runtimeSlots.default.running == 0 and .tokenTotalsByModel == {}" /tmp/otlp-production-status.json >/dev/null
gate_lock=$(find "$CONFIG_DIR-otlp-gate" -name .lock -type f -print)
test -z "$gate_lock"
sed -i "s/enabled: true/enabled: false/" "$PROJECT_ROOT/project-beta/WORKFLOW.md"

(cd "$policy_project" && \
  GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" project start --once)
node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" --json project status \
  --project-dir "$policy_project" > /tmp/stale-policy-status.json
if ! jq -e "
  .workflow.source.relationship == \"stale-copy\" and
  (.workflow.source.contentRevision | test(\"^sha256:[0-9a-f]{12}$\")) and
  (.workflow.source.repositoryRevision | test(\"^sha256:[0-9a-f]{12}$\")) and
  .workflow.source.contentRevision != .workflow.source.repositoryRevision and
  (.warnings | any(contains(\"diverged copy\")))
" /tmp/stale-policy-status.json >/dev/null; then
  echo "stale-policy status did not report the expected diverged workflow copy" >&2
  cat /tmp/stale-policy-status.json >&2
  exit 1
fi
set +e
GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" --json doctor \
    --project-dir "$policy_project" > /tmp/stale-policy-doctor.json
doctor_status=$?
set -e
if [ "$doctor_status" -ne 1 ]; then
  echo "stale-policy doctor unexpectedly exited with status $doctor_status (expected 1 from gh_installation, gh_authentication, gh_scopes, and workspace_root checks)" >&2
  cat /tmp/stale-policy-doctor.json >&2
  exit 1
fi
if ! jq -e "
  .checks | any(
    .id == \"workflow_source_identity\" and
    .status == \"warn\" and
    .details.relationship == \"stale-copy\" and
    .details.contentRevision != .details.repositoryRevision
  )
" /tmp/stale-policy-doctor.json >/dev/null; then
  echo "stale-policy doctor did not report the expected workflow identity warning" >&2
  cat /tmp/stale-policy-doctor.json >&2
  exit 1
fi

# Recover a lost cache using the exact command reported in manual mode.
(
  cd "$policy_project"
  export GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE"
  printf "\nKeep this custom policy.\n" >> WORKFLOW.md
  cp WORKFLOW.md /tmp/custom-policy.md
  cache=$(find "$CONFIG_DIR/projects" -name project.json -type f)
  rm "$cache"
  result=0
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" --json doctor --fix > /tmp/recovery.json || result=$?
  test "$result" -eq 1
  command=$(jq -er ".remediation.steps[] | select(.checkId == \"managed_project\") | .command" /tmp/recovery.json)
  echo "Checking lost cache recovery: $command"
  test "$command" = "gh-symphony --config $CONFIG_DIR project start --once"
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" project start --once
  test -s "$cache"
  cmp WORKFLOW.md /tmp/custom-policy.md
  echo "Recovered project.json and preserved custom policy"
)

if (cd "$PROJECT_ROOT/project-broken" && \
  GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" project start \
    > /tmp/project-broken.log 2>&1); then
  echo "missing hook unexpectedly passed project start" >&2
  exit 1
fi
grep -q "Project configuration fault" /tmp/project-broken.log
grep -q "$PROJECT_ROOT/project-broken/hooks/after_create.sh" /tmp/project-broken.log
broken_id=$(node -e "const {createHash}=require(\"crypto\");const d=\"$PROJECT_ROOT/project-broken\";console.log(\"project-broken-\"+createHash(\"sha256\").update(d).digest(\"hex\").slice(0,8))")
# SL01: startup records must identify the process that actually owns the locks.
start_file=$(echo "$CONFIG_DIR-otlp-gate"/projects/*/lifecycle/start.json)
cp "$start_file" /tmp/foreground-start.json
# SL03: capture only the restarted daemon OTLP logs.
sed -i "s/enabled: false/enabled: true/" "$PROJECT_ROOT/project-beta/WORKFLOW.md"
node <<EOF &
const fs = require("node:fs");
require("node:http").createServer(async (req, res) => {
  for await (const chunk of req) {
    if (req.url === "/v1/logs") fs.appendFileSync("/tmp/sl03.logs", chunk);
  }
  res.writeHead(200, {"Content-Type": "application/x-protobuf"});
  res.end();
}).listen(4318, () => fs.writeFileSync("/tmp/sl03.ready", ""));
EOF
receiver=$!
for attempt in {1..100}; do
  if test -f /tmp/sl03.ready; then break; fi
  sleep 0.1
done
test -f /tmp/sl03.ready
(cd "$PROJECT_ROOT/project-beta" &&
  GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-otlp-gate" project start --daemon --start-cause boot_recovery)
daemon_pid=$(jq .pid "$CONFIG_DIR-otlp-gate"/projects/*/daemon.pid)
echo "reached: SL01 lifecycle assertions"
jq -en --argjson pid "$daemon_pid" --slurpfile foreground /tmp/foreground-start.json \
  --slurpfile daemon "$start_file" --slurpfile failure "$CONFIG_DIR/projects/$broken_id/lifecycle/last-exit.json" "
  \$foreground[0].startCause == \"operator\" and
  \$daemon[0].startCause == \"boot_recovery\" and
  \$daemon[0].pid == \$pid and
  (\$daemon[0].instanceId | length) == 36 and
  \$daemon[0].instanceId != \$foreground[0].instanceId and
  \$failure[0].reason == \"fatal_startup\" and
  (\$failure[0] | has(\"instanceId\") | not) and
  \$failure[0].diagnostic.code == \"workflow_validation_error\""
# Kill the stopper after writing intent, immediately before the forced signal.
lifecycle=$(dirname "$start_file")
cat >/tmp/crash-stopper.cjs <<EOF
const kill = process.kill;
process.kill = (pid, signal) => {
  if (signal === "SIGKILL") process.exit(77);
  return kill(pid, signal);
};
EOF
crash_status=0
node --require /tmp/crash-stopper.cjs /app/packages/cli/dist/index.js --config "$CONFIG_DIR-otlp-gate" project stop --force --project-dir "$PROJECT_ROOT/project-beta" || crash_status=$?
test "$crash_status" = 77
kill -0 "$daemon_pid"
echo "reached: SL02 interrupted force stop"
jq -e ".force and (has(\"signaledAt\") | not)" "$lifecycle/stop-intent.json"
node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-otlp-gate" project stop --project-dir "$PROJECT_ROOT/project-beta"
for attempt in {1..100}; do
  if jq -e ".instanceId == \"$(jq -r .instanceId "$start_file")\"" "$lifecycle/last-exit.json" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
echo "reached: SL02 lifecycle assertions"
jq -en --slurpfile start "$start_file" --slurpfile intent "$lifecycle/stop-intent.json" --slurpfile exit "$lifecycle/last-exit.json" "
  \$intent[0].target.instanceId == \$start[0].instanceId and
  \$intent[0].requestedBy == \"local-cli\" and
  (\$intent[0].signaledAt | type) == \"string\" and
  \$exit[0].instanceId == \$start[0].instanceId and
  \$exit[0].reason == \"operator_stop\" and \$exit[0].signal == \"SIGTERM\""
echo "reached: SL03 restart and stop export"
for attempt in {1..100}; do
  if grep -aFq symphony.orchestrator.stopping /tmp/sl03.logs 2>/dev/null; then break; fi
  sleep 0.1
done
kill "$receiver"
for value in symphony.orchestrator.started boot_recovery completed "$(jq -r .instanceId /tmp/foreground-start.json)" \
  "$(jq -r .instanceId "$start_file")" symphony.orchestrator.stopping operator_stop local-cli; do
  grep -aFq "$value" /tmp/sl03.logs || { echo "missing SL03 value: $value" >&2; exit 1; }
done
sed -i "s/enabled: true/enabled: false/" "$PROJECT_ROOT/project-beta/WORKFLOW.md"
rm -rf "$CONFIG_DIR/projects/$broken_id"

cat > "$FIXTURE" <<EOF
[
  {"id":"standalone-alpha","identifier":"test-owner/test-repo#101","number":101,"title":"alpha","description":null,"priority":null,"state":"Ready","branchName":null,"url":null,"labels":["alpha"],"blockedBy":[],"createdAt":null,"updatedAt":null,"repository":{"owner":"test-owner","name":"test-repo","cloneUrl":"file:///e2e/repos/test-owner/test-repo"},"tracker":{"adapter":"file","bindingId":"standalone-e2e","itemId":"standalone-alpha"},"metadata":{}},
  {"id":"standalone-slow","identifier":"test-owner/test-repo#103","number":103,"title":"alpha","description":null,"priority":null,"state":"Ready","branchName":null,"url":null,"labels":["alpha"],"blockedBy":[],"createdAt":null,"updatedAt":null,"repository":{"owner":"test-owner","name":"test-repo","cloneUrl":"file:///e2e/repos/test-owner/test-repo"},"tracker":{"adapter":"file","bindingId":"standalone-e2e","itemId":"standalone-slow"},"metadata":{}},
  {"id":"standalone-beta","identifier":"test-owner/test-repo#102","number":102,"title":"beta","description":null,"priority":null,"state":"Ready","branchName":null,"url":null,"labels":["beta"],"blockedBy":[],"createdAt":null,"updatedAt":null,"repository":{"owner":"test-owner","name":"test-repo","cloneUrl":"file:///e2e/repos/test-owner/test-repo"},"tracker":{"adapter":"file","bindingId":"standalone-e2e","itemId":"standalone-beta"},"metadata":{}}
]
EOF

# Two eligible issues and two global slots, but just one default runtime slot.
capped="$PROJECT_ROOT/project-capped"
write_project "$capped" alpha
cp "$FIXTURE" /tmp/capped.json
sed -i "/^agent:/i runtime:\\n  kind: codex-app-server" "$capped/WORKFLOW.md"
sed -i "s/max_concurrent_agents: 1/max_concurrent_agents: 2\\n  max_concurrent_agents_by_runtime:\\n    default: 1/" "$capped/WORKFLOW.md"
(cd "$capped" && GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH=/tmp/capped.json \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-cap" project start --once)
echo "reached: runtime cap holds the second candidate without claiming it"
jq -e "[.[] | select(.state == \"unclaimed\" and .holdReason == \"runtime_concurrency_limit\" and .currentRunId == null)] | length == 1" "$CONFIG_DIR-cap"/projects/*/issues.json
test "$(find "$CONFIG_DIR-cap" -name worker.log | wc -l)" -eq 1

# Stop a continuation inside before_run, then restart with the same files.
retry="$PROJECT_ROOT/project-retry"
write_project "$retry" alpha
jq ".[0:1]" "$FIXTURE" > /tmp/retry-issues.json
sed -i "s/STUB_SCENARIO=happy/STUB_SCENARIO=retry-attempt/" "$retry/.env"
sed -i "/^agent:/i polling:\\n  interval_ms: 1000" "$retry/WORKFLOW.md"
sed -i "/^hooks:/a\  before_run: $retry/hooks/retry.sh" "$retry/WORKFLOW.md"
echo "retry_attempt={{attempt}}." >> "$retry/WORKFLOW.md"
cat > "$retry/hooks/retry.sh" <<\EOF
#!/bin/bash
if ! test -f /tmp/first-preparation; then
  touch /tmp/first-preparation
  sleep 5
  exit 0
fi
if test -f /tmp/retry-first && ! test -f /tmp/retry-stopped; then
  touch /tmp/retry-stopped
  sleep 5
fi
touch /tmp/retry-first
EOF
chmod +x "$retry/hooks/retry.sh"
start_retry() {
  (cd "$retry" && unset STUB_SCENARIO && exec env GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH=/tmp/retry-issues.json \
    node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-retry" project start >> /tmp/retry.log 2>&1) &
  retry_pid=$!
}
# Kill the daemon before the first worker, then replay the 3.0.3 queue.
start_retry
for _ in $(seq 1 40); do
  test -f /tmp/first-preparation && break
  sleep 1
done
test -f /tmp/first-preparation || { cat /tmp/retry.log; exit 1; }
kill -KILL "$retry_pid"
wait "$retry_pid" || true
test "$(find "$CONFIG_DIR-retry" -name worker.log | wc -l)" -eq 0
workspace=$(find "$CONFIG_DIR-retry/projects" -name workspace.json -print -quit)
test -n "$workspace"
jq "[{issueId: .issueSubjectId, identifier: .issueIdentifier, workspaceKey,
  state: \"claimed\", currentRunId: null, retryEntry: null, failureRetryCount: 0, updatedAt}]" \
  "$workspace" > "$(dirname "$(dirname "$workspace")")/issues.json"
echo "reached: restarting a legacy first-run claim"
start_retry
for _ in $(seq 1 40); do
  test -f /tmp/retry-stopped && break
  sleep 1
done
test -f /tmp/retry-stopped || { cat /tmp/retry.log; exit 1; }
kill -KILL "$retry_pid"
wait "$retry_pid" || true
echo "reached: exactly one worker after first-run recovery"
test "$(find "$CONFIG_DIR-retry" -name worker.log | wc -l)" -eq 1
# Replay the same queue with the exhausted run already committed.
cp -R "$CONFIG_DIR-retry" "$CONFIG_DIR-exhausted"
exhausted=$(find "$CONFIG_DIR-exhausted/projects" -name run.json -print -quit)
jq ".status = \"suppressed\" | .nextRetryAt = null | .retryKind = null |
  .lastError = \"Run suppressed: max_failure_retries_exceeded. failureRetryCount=10. maxFailureRetries=10.\"" \
  "$exhausted" > /tmp/exhausted.json
mv /tmp/exhausted.json "$exhausted"
(cd "$retry" && unset STUB_SCENARIO && GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH=/tmp/retry-issues.json \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-exhausted" project start --once)
echo "reached: exhausted retry released without another worker"
jq -e "length == 1 and .[0].state == \"released\" and .[0].currentRunId == null and
  .[0].retryEntry == null and .[0].failureRetryCount == 10" "$CONFIG_DIR-exhausted"/projects/*/issues.json
test "$(find "$CONFIG_DIR-exhausted" -name worker.log | wc -l)" -eq 1


# Stop the continuation after startup, then let the same attempt finish.
sed -i "s/STUB_SCENARIO=retry-attempt/STUB_SCENARIO=stall/" "$retry/.env"
start_retry
for _ in $(seq 1 40); do
  test "$(grep -l "status=running" "$CONFIG_DIR-retry"/projects/*/runs/*/worker.log | wc -l)" -eq 2 && break
  sleep 1
done
test "$(grep -l "status=running" "$CONFIG_DIR-retry"/projects/*/runs/*/worker.log | wc -l)" -eq 2
node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-retry" project stop --project-dir "$retry"
wait "$retry_pid"
echo "reached: stalled worker received the operator stop"
grep -F "received SIGTERM, shutting down gracefully" "$CONFIG_DIR-retry"/projects/*/runs/*/worker.log
echo "reached: operator stop preserves continuation attempt"
jq -se "[.[] | select(.status == \"retrying\" and .attempt == 1)] | length == 1" "$CONFIG_DIR-retry"/projects/*/runs/*/run.json
sed -i "s/STUB_SCENARIO=stall/STUB_SCENARIO=retry-attempt/" "$retry/.env"
start_retry
for _ in $(seq 1 40); do
  jq -e ".[0].state == \"Done\"" /tmp/retry-issues.json >/dev/null && break
  sleep 1
done
cat /tmp/retry.log
echo "reached: interrupted retry completion, worker count and failure budget"
jq -e ".[0].state == \"Done\"" /tmp/retry-issues.json
test "$(find "$CONFIG_DIR-retry" -name worker.log | wc -l)" -eq 3
jq -e "length == 1 and .[0].failureRetryCount == 0" "$CONFIG_DIR-retry"/projects/*/issues.json
kill "$retry_pid"

# Two Ready issues, one slot. Preserve dirty work across an account pause.
limited="$PROJECT_ROOT/project-limited"
write_project "$limited" alpha
sed -i "s/STUB_SCENARIO=happy/STUB_SCENARIO=usage-limit/" "$limited/.env"
sed -i "/^agent:/i polling:\\n  interval_ms: 1000" "$limited/WORKFLOW.md"
(cd "$limited" && unset STUB_SCENARIO && exec env GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-limit" project start > /tmp/limited.log 2>&1) &
limited_pid=$!
for _ in $(seq 1 40); do
  test -f "$CONFIG_DIR-limit"/projects/*/issues.json &&
    node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-limit" project status --project-dir "$limited" > /tmp/limited-status &&
    grep -q "Dispatch paused for Codex usage limit until" /tmp/limited-status && break
  sleep 1
done
cat /tmp/limited-status /tmp/limited.log
grep -q "Dispatch paused for Codex usage limit until" /tmp/limited-status
echo "reached: account pause, no second worker or failure charge"
test "$(find "$CONFIG_DIR-limit" -name worker.log | wc -l)" -eq 1
jq -e "length == 1 and .[0].failureRetryCount == 0 and .[0].state == \"retry_queued\"" "$CONFIG_DIR-limit"/projects/*/issues.json
for _ in $(seq 1 90); do
  test -f /tmp/usage-resumed && break
  sleep 1
done
test -f /tmp/usage-resumed || { cat /tmp/limited.log; exit 1; }
grep -Eq "pause=started reset=[0-9]{4}-" /tmp/limited.log
grep -q "pause=ended reason=reset" /tmp/limited.log
echo "reached: pause start and reset logged, interrupted issue resumed with unpublished work"
kill "$limited_pid"

# Hold the second alpha dispatch beyond a single lease deadline. Require
# the first worker to start its turn before the hook can finish.
sed -i "s/max_concurrent_agents: 1/max_concurrent_agents: 2/" "$PROJECT_ROOT/project-alpha/WORKFLOW.md"
echo STUB_EXPECT_FIRST_LEASE=1 >> "$PROJECT_ROOT/project-alpha/.env"
cat >> "$PROJECT_ROOT/project-alpha/hooks/after_create.sh" <<\EOF
if [[ "$SYMPHONY_ASSIGNED_BRANCH" == *-103 ]]; then
  touch /tmp/slow-hook-started
  sleep 7
  if test -f /tmp/first-turn-running; then touch /tmp/lease-before-hook-finished; fi
fi
EOF

# Seed project alpha with a persisted, clean checkout on another issue branch.
# Dispatch must preserve this committed work and start the real worker
# from the stable recovery workspace on the assigned branch for issue #101.
alpha_id=$(node -e "const {createHash}=require(\"crypto\");const d=\"$PROJECT_ROOT/project-alpha\";console.log(\"project-alpha-\"+createHash(\"sha256\").update(d).digest(\"hex\").slice(0,8))")
beta_id=$(node -e "const {createHash}=require(\"crypto\");const d=\"$PROJECT_ROOT/project-beta\";console.log(\"project-beta-\"+createHash(\"sha256\").update(d).digest(\"hex\").slice(0,8))")
alpha_workspace_key=$(node --input-type=module -e "import { deriveIssueWorkspaceKey } from \"/app/packages/core/dist/index.js\"; console.log(deriveIssueWorkspaceKey({ adapter: \"file\", issueSubjectId: \"standalone-alpha\" }, \"test-owner/test-repo#101\"));")
alpha_workspace="$PROJECT_ROOT/project-alpha/.runtime/workspaces/$alpha_workspace_key"
alpha_original_repo="$alpha_workspace/repository"
mkdir -p "$alpha_workspace" "$CONFIG_DIR/projects/$alpha_id/$alpha_workspace_key"
git clone /e2e/repos/test-owner/test-repo "$alpha_original_repo" >/dev/null
git -C "$alpha_original_repo" config user.email "e2e@test.local"
git -C "$alpha_original_repo" config user.name "E2E Test"
git -C "$alpha_original_repo" switch -c fix/2-foreign
printf "foreign issue committed work\n" > "$alpha_original_repo/foreign-issue.txt"
git -C "$alpha_original_repo" add foreign-issue.txt
git -C "$alpha_original_repo" commit -m "fix: preserve foreign issue work" >/dev/null
alpha_foreign_head=$(git -C "$alpha_original_repo" rev-parse HEAD)
cat > "$CONFIG_DIR/projects/$alpha_id/$alpha_workspace_key/workspace.json" <<EOF
{"workspaceKey":"$alpha_workspace_key","projectId":"$alpha_id","adapter":"file","issueSubjectId":"standalone-alpha","issueIdentifier":"test-owner/test-repo#101","workspacePath":"$alpha_workspace","repositoryPath":"$alpha_original_repo","status":"active","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","lastError":null}
EOF

# A persisted convergence with no tracker change must explain the idle tick.
lock_dir="$CONFIG_DIR-lock/projects/$beta_id/runs/locked"
mkdir -p "$lock_dir"
stamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)
jq -e --arg project "$beta_id" --arg stamp "$stamp" "
  .[] | select(.id == \"standalone-beta\") |
  {runId:\"locked\", projectId:\$project, issueId:.id,
    issueSubjectId:.id, issueIdentifier:.identifier, issueState:.state,
    repository, status:\"failed\", createdAt:\$stamp, updatedAt:\$stamp,
    completedAt:\$stamp, runtimeSession:{exitClassification:\"convergence-detected\"}}
" "$FIXTURE" > "$lock_dir/run.json"
(cd "$PROJECT_ROOT/project-beta" &&
  GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-lock" project start --once)
node /app/packages/cli/dist/index.js --config "$CONFIG_DIR-lock" project status \
  --project-dir "$PROJECT_ROOT/project-beta" > /tmp/locked-status.txt
echo "reached: convergence lock status assertion"
cat /tmp/locked-status.txt
grep -qi "test-owner/test-repo#102.*convergence lock.*change the tracker state" /tmp/locked-status.txt

# Both projects run at once against one repository, addressed only by their
# folder: no registration step, no shared active-project state.
run_pids=""
for project in project-alpha project-beta; do
  (cd "$PROJECT_ROOT/$project" && \
    exec env GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
    node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" project start \
      > "/tmp/$project.log" 2>&1) &
  run_pids="$run_pids $!"
done
for _ in $(seq 1 40); do
  if test -f "$CONFIG_DIR/projects/$alpha_id/project.json" &&
     test -f "$CONFIG_DIR/projects/$beta_id/project.json"; then
    break
  fi
  sleep 1
done
if ! test -f "$CONFIG_DIR/projects/$alpha_id/project.json" ||
   ! test -f "$CONFIG_DIR/projects/$beta_id/project.json"; then
  echo "standalone projects did not both register within 40 seconds" >&2
  cat /tmp/project-alpha.log /tmp/project-beta.log >&2 || true
  exit 1
fi

# A second runtime root must not start another orchestrator for the same
# canonical project folder while the first owner is live.
for _ in $(seq 1 20); do
  test -f "$CONFIG_DIR/projects/$alpha_id/.lock" && break
  sleep 1
done
test -f "$CONFIG_DIR/projects/$alpha_id/.lock"
set +e
(cd "$PROJECT_ROOT/project-alpha" && \
  TMPDIR=/tmp/alternate-tmp \
  GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH="$FIXTURE" \
  node /app/packages/cli/dist/index.js --config /tmp/alternate-runtime project start --once \
    > /tmp/duplicate-project.log 2>&1)
duplicate_status=$?
set -e
test "$duplicate_status" -ne 0
grep -q "is already running" /tmp/duplicate-project.log

for _ in $(seq 1 60); do
  completed_logs=$(find "$CONFIG_DIR/projects" -path "*/runs/*/worker.log" -type f -exec grep -l "\\[stub-worker\\] status=completed" {} + 2>/dev/null | wc -l | tr -d " " || true)
  test "$completed_logs" = 3 && break
  sleep 1
done
if [ "${completed_logs:-0}" != 3 ]; then
  cat /tmp/project-alpha.log /tmp/project-beta.log >&2 || true
  for log in $(find "$CONFIG_DIR/projects" -path "*/runs/*/worker.log" -type f); do
    echo "--- $log" >&2
    cat "$log" >&2
  done
  exit 1
fi
if ! test -f /tmp/lease-before-hook-finished; then
  echo "first turn did not run during the slow workspace hook" >&2
  exit 1
fi
echo "tracker transition, read and first turn ran during the slow workspace hook"
for project in project-alpha project-beta; do
  label=${project#project-}
  issue=101
  if [ "$label" = beta ]; then issue=102; fi
  project_id="$alpha_id"
  if [ "$label" = beta ]; then project_id="$beta_id"; fi
  # Standalone workspaces live under the workspace.root of the project folder,
  # not under the runtime state directory (spec 9.1).
  test -z "$(find "$CONFIG_DIR/projects/$project_id" -path "*/repository" -type d)"
  if [ "$label" = alpha ]; then
    repo="$PROJECT_ROOT/project-alpha/.runtime/workspaces/$alpha_workspace_key-recovery/repository"
  else
    repo=$(find "$PROJECT_ROOT/$project/.runtime/workspaces" -path "*/repository" -type d | head -1)
  fi
  test -d "$repo/.git"
  test -f "$repo/.codex/skills/$label/SKILL.md"
  echo "Checking runtime skill directories and Git status for $label"
  if [ "$label" = beta ]; then
    test -f "$repo/.claude/skills/$label/SKILL.md"
  else
    test ! -d "$repo/.claude/skills"
  fi
  test -z "$(git -C "$repo" status --porcelain)"
  echo "Checking skill staging for $label"
  authored=.codex/skills/authored/SKILL.md
  mkdir -p "$repo/.codex/skills/authored"
  echo authored > "$repo/$authored"
  git -C "$repo" add -A
  test "$(git -C "$repo" diff --cached --name-only)" = "$authored"
  git -C "$repo" rm -qf "$authored"
  branch=$(git -C "$repo" branch --show-current)
  expected="symphony/$project/test-owner-test-repo-$issue"
  test "$branch" = "$expected"
  logs=$(find "$CONFIG_DIR/projects/$project_id" -path "*/runs/*/worker.log" -type f -print)
  test -n "$logs"
  expected_home=daemon
  if [ "$label" = beta ]; then expected_home=project; fi
  echo "Checking CODEX_HOME for $label"
  grep -q "codex_home=$expected_home" $logs
  grep -q "\\[stub-worker\\] otlp_credentials=isolated" $logs
  grep -q "\\[stub-worker\\] mcp_servers=$label" $logs
  grep -q "\\[stub-worker\\] status=completed" $logs
done
alpha_repo="$PROJECT_ROOT/project-alpha/.runtime/workspaces/$alpha_workspace_key-recovery/repository"
beta_repo=$(find "$PROJECT_ROOT/project-beta/.runtime/workspaces" -path "*/repository" -type d | head -1)
alpha_branch=$(git -C "$alpha_repo" branch --show-current)
beta_branch=$(git -C "$beta_repo" branch --show-current)
test "$alpha_branch" != "$beta_branch"

# Exercise the host-owned publication shape against the repository populated by
# the installed after_create hook. The host fetches the committed worker branch
# from the workspace, then must be able to read the newly published blob.
git -C "$beta_repo" config user.email "e2e@test.local"
git -C "$beta_repo" config user.name "E2E Test"
printf "published from hook-created workspace\n" > "$beta_repo/host-publish.txt"
git -C "$beta_repo" add host-publish.txt
git -C "$beta_repo" commit -m "test: publish worker branch" >/dev/null
host_repo=/tmp/standalone-host.git
git init --bare "$host_repo" >/dev/null
git -C "$host_repo" fetch --no-tags "$beta_repo" \
  "refs/heads/$beta_branch:refs/heads/$beta_branch"
test "$(git -C "$host_repo" show "$beta_branch:host-publish.txt")" = \
  "published from hook-created workspace"
test -z "$(git -C "$beta_repo" config --get remote.origin.promisor || true)"
test -z "$(git -C "$beta_repo" config --get remote.origin.partialclonefilter || true)"
test -z "$(git -C "$beta_repo" rev-list --objects --missing=print --all | grep "^?" || true)"

# Keep the fixture mutation-sensitive: the policy setup above supersedes the
# original WORKFLOW.md blob. A blob-filtered workspace therefore lacks an
# object needed to serve its branch, and a host-equivalent fetch must fail with
# the production lazy-fetch/bad-pack signature instead of silently passing.
unsafe_repo=/tmp/unsafe-promisor-workspace
git clone --filter=blob:none file:///e2e/repos/test-owner/test-repo \
  "$unsafe_repo" >/dev/null
git -C "$unsafe_repo" checkout -B unsafe-publish origin/main >/dev/null
git -C "$unsafe_repo" config user.email "e2e@test.local"
git -C "$unsafe_repo" config user.name "E2E Test"
printf "unsafe publish\n" > "$unsafe_repo/unsafe-publish.txt"
git -C "$unsafe_repo" add unsafe-publish.txt
git -C "$unsafe_repo" commit -m "test: expose missing promisor blob" >/dev/null
unsafe_host=/tmp/unsafe-host.git
git init --bare "$unsafe_host" >/dev/null
if git -C "$unsafe_host" fetch --no-tags "$unsafe_repo" \
  refs/heads/unsafe-publish:refs/heads/unsafe-publish \
  > /tmp/unsafe-publish.log 2>&1; then
  echo "promisor workspace unexpectedly served the worker branch" >&2
  exit 1
fi
grep -Eq "lazy fetching disabled|bad pack header" /tmp/unsafe-publish.log
if git -C "$unsafe_host" cat-file -e \
  refs/heads/unsafe-publish:unsafe-publish.txt 2>/dev/null; then
  echo "unsafe host unexpectedly contains the unpublished worker blob" >&2
  exit 1
fi

test "$(git -C "$alpha_original_repo" branch --show-current)" = "fix/2-foreign"
test "$(git -C "$alpha_original_repo" rev-parse HEAD)" = "$alpha_foreign_head"
test "$(cat "$alpha_original_repo/foreign-issue.txt")" = "foreign issue committed work"
test -z "$(git -C "$alpha_original_repo" status --porcelain)"
alpha_logs=$(find "$CONFIG_DIR/projects/$alpha_id" -path "*/runs/*/worker.log" -type f -print)
test -n "$alpha_logs"
if grep -q "Issue identity preflight failed" $alpha_logs; then
  echo "alpha worker hit the issue identity preflight failure" >&2
  cat $alpha_logs >&2
  exit 1
fi
for pid in $run_pids; do kill "$pid" 2>/dev/null || true; done
for pid in $run_pids; do wait "$pid" || true; done

# Replay startup after losing the worker before its exit push. The beta
# worker confirmed Done mid-turn, so reconciliation skips its redundant push.
beta_run=$(find "$CONFIG_DIR/projects/$beta_id/runs" -name run.json | head -1)
jq --arg stamp "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "
  .status = \"running\" | .runPhase = \"streaming_turn\" |
  .issueState = \"Done\" | .trackerProgressConfirmedState = \"Done\" |
  .trackerProgressConfirmedAt = \$stamp | .completedAt = null
" "$beta_run" > /tmp/interrupted.json
mv /tmp/interrupted.json "$beta_run"
jq "map(select(.id == \"standalone-beta\") | .state = \"Done\")" "$FIXTURE" > /tmp/done.json
restart_beta() {
  (cd "$PROJECT_ROOT/project-beta" &&
    GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH=/tmp/done.json \
    node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" project start --once)
}
beta_head=$(git -C "$beta_repo" rev-parse HEAD)
restart_beta > /tmp/restart.log 2>&1 || { cat /tmp/restart.log; exit 1; }
cat /tmp/restart.log
echo "reached: check retention of pre-push commit on Done"
test -d "$beta_repo/.git"
test "$(git -C "$beta_repo" rev-parse HEAD)" = "$beta_head"
grep -q "workspace-cleanup-deferred.*reason=git_unpublished_commits" /tmp/restart.log
node /app/packages/cli/dist/index.js --config "$CONFIG_DIR" project status \
  --project-dir "$PROJECT_ROOT/project-beta" > /tmp/deferred-status.txt
echo "reached: deferred cleanup status assertion"
cat /tmp/deferred-status.txt
grep -q "test-owner/test-repo#102.*cleanup deferred.*git_unpublished_commits" /tmp/deferred-status.txt
# Exercise the real worker exit push without a lease server. The turn fails,
# but the final heartbeat must identify the commit that reached the remote.
probe=$(mktemp -d)
git init -q -b main "$probe/repo"
git init -q --bare "$probe/remote.git"
git -C "$probe/repo" -c user.name=Test -c user.email=test@example.org commit -q --allow-empty -m work
cat > "$probe/WORKFLOW.md" <<EOF
---
tracker:
  kind: file
  active_states: [Ready]
  terminal_states: [Done]
runtime:
  kind: custom
  command: /usr/bin/true
---
smoke
EOF
env -i PATH="$PATH" HOME="$probe" WORKING_DIRECTORY="$probe/repo" \
  WORKSPACE_RUNTIME_DIR="$probe/runtime" SYMPHONY_WORKFLOW_PATH="$probe/WORKFLOW.md" \
  SYMPHONY_RUN_ID=heartbeat SYMPHONY_ISSUE_ID=standalone-beta \
  SYMPHONY_ISSUE_IDENTIFIER=test-owner/test-repo#102 SYMPHONY_TRACKER_ADAPTER=file \
  SYMPHONY_ASSIGNED_BRANCH=main TARGET_REPOSITORY_CLONE_URL="$probe/remote.git" \
  SYMPHONY_RUNTIME_PROFILE=default SYMPHONY_MAX_TURNS=1 SYMPHONY_RENDERED_PROMPT=smoke \
  node /app/packages/worker/dist/index.js 2> "$probe/events" || test "$?" = 1
published=$(git -C "$probe/remote.git" rev-parse refs/heads/main)
echo "reached: check published SHA in real worker heartbeat"
jq -Rne --arg sha "$published" \
  "[inputs | fromjson? | select(.type == \"heartbeat\")][-1] |
   .gitSyncSucceeded and .gitSyncHead == \$sha" "$probe/events"
echo "standalone-project Docker E2E passed"
'
