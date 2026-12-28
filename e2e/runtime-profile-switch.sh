#!/usr/bin/env bash
# Runs inside the disposable E2E image.
set -euo pipefail
cd /tmp
# Satisfy the offline Claude preflight's local auth probe.
printf '#!/bin/bash\n[[ $* == "auth status" ]]\n' > gh
chmod +x gh
export SYMPHONY_WORKER_COMMAND="env PATH=/tmp:/usr/local/bin:/usr/bin:/bin node /app/packages/worker/dist/index.js"
export SYMPHONY_ALLOW_WORKFLOW_HOOKS=1
mkdir -p hooks .agent/skills/switch
cp /e2e/seed/hooks/after_create.sh hooks/
echo "Switch test" > .agent/skills/switch/SKILL.md
cat > WORKFLOW.md <<'EOF'
---
tracker:
  kind: file
  provider:
    path: /tmp/issues.json
    project_id: e2e-test
  active_states: [Ready, In progress]
  terminal_states: [Done]
polling:
  interval_ms: 1000
repository:
  slug: test-owner/test-repo
  clone_url: file:///e2e/repos/test-owner/test-repo
hooks:
  after_create: hooks/after_create.sh
workspace:
  root: /tmp/workspaces
runtime:
  kind: codex-app-server
  command: codex app-server
  model: main-model
runtimes:
  plan:
    kind: claude-print
    command: /tmp/claude
    model: planning-model
agent:
  max_turns: 3
  max_concurrent_agents: 2
  runtime_by_state:
    Ready: plan
  max_concurrent_agents_by_runtime:
    default: 1
---
{{issue.identifier}} runtime={{runtime.profile}}/{{runtime.kind}}/{{runtime.model}}
EOF

# Each peer blocks inside a turn until the driver updates the tracker.
cat > claude <<'EOF'
#!/bin/bash
set -eu
if [[ $1 == --version ]]; then echo "Claude stub"; exit; fi
read -r prompt
echo "$prompt" > /tmp/plan.prompt
pwd > /tmp/plan.repo
until test -f /tmp/finish-plan; do sleep 0.1; done
echo '{"type":"result","subtype":"success","session_id":"plan-session","result":"done"}'
EOF
cat > codex <<'EOF'
#!/usr/bin/env node
const fs = require("node:fs");
const lines = require("node:readline").createInterface({input:process.stdin});
lines.on("line", line => {
  const {id, method} = JSON.parse(line);
  const reply = result => console.log(JSON.stringify({jsonrpc:"2.0", id, result}));
  if (method === "initialize") reply({serverInfo:{name:"stub",version:"1"}});
  if (method === "thread/start") reply({thread:{id:"thread"}});
  if (method === "turn/start") {
    reply({turn:{id:"turn"}});
    const marker = "/tmp/" + process.env.SYMPHONY_ISSUE_ID + ".codex";
    fs.writeFileSync(marker + ".tmp", process.cwd());
    fs.renameSync(marker + ".tmp", marker);
  }
});
EOF
chmod +x claude codex hooks/after_create.sh
jq '.[0] | .repository.cloneUrl = "file:///e2e/repos/test-owner/test-repo" |
  [(.id = "switch" | .tracker.itemId = .id),
   (.id = "holder" | .tracker.itemId = .id | .number = 2 |
    .identifier = "test-owner/test-repo#2" | .state = "In progress")]' \
  /app/e2e/fixtures/happy-path.json > issues.json

node /app/packages/cli/dist/index.js --config /tmp/config project start > daemon.log 2>&1 &
daemon=$!
cleanup() {
  if (( $? )); then
    tail -40 daemon.log
    for file in config/projects/*/{issues.json,runs/*/{run.json,worker.log}}; do
      test ! -f "$file" || tail -30 "$file"
    done
  fi
  kill "$daemon" || true
}
trap cleanup EXIT

wait_for() {
  for _ in {1..120}; do
    if "$@" >/dev/null 2>&1; then return; fi
    kill -0 "$daemon"
    sleep 0.25
  done
  echo "Timed out waiting for $*"
  return 1
}
move_issue() {
  jq --arg id "$1" --arg state "$2" '(.[] | select(.id == $id)).state = $state' issues.json > next.json
  mv next.json issues.json
}
clean_workspace() {
  echo "Checking injected skills and Git status in $1"
  for kind in claude codex; do
    local skill=".$kind/skills/switch/SKILL.md"
    test -f "$1/$skill"
    git -C "$1" check-ignore "$skill"
  done
  local status
  status=$(git -C "$1" status --porcelain)
  test -z "$status"
}
echo "Waiting for concurrent Claude and Codex turns"
wait_for test -s holder.codex
wait_for test -s plan.repo
grep -qF 'runtime=plan/claude-print/planning-model' plan.prompt
clean_workspace "$(cat plan.repo)"
move_issue switch "In progress"
touch finish-plan
wait_for jq -e 'any(.[]; .issueId == "switch" and .state == "retry_queued" and
  .holdReason == "runtime_concurrency_limit")' config/projects/*/issues.json
echo "Checking clean profile exit and blocked continuation"
jq -es 'map(select(.issueId == "switch")) | length == 1 and
  .[0].runtimeProfile == "plan" and .[0].retryKind == "continuation" and
  .[0].runtimeSession.exitClassification == "runtime_profile_changed"' config/projects/*/runs/*/run.json
test ! -e switch.codex

# Terminal reconciliation releases the only Codex slot.
move_issue holder Done
wait_for test -s switch.codex
echo "Checking resumed dispatch on the default Codex profile"
jq -es 'map(select(.issueId == "switch")) | length == 2 and
  any(.[]; .runtimeProfile == "default" and .runtimeKind == "codex-app-server" and .model == "main-model")' \
  config/projects/*/runs/*/run.json
test "$(cat plan.repo)" = "$(cat switch.codex)"
clean_workspace "$(cat switch.codex)"
echo "TC-39 passed"
