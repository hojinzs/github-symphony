#!/usr/bin/env bash
# Run inside the Compose image. Each one-shot tick uses a fresh daemon.
set -euo pipefail
git clone /e2e/repos/test-owner/test-repo /tmp/project
cd /tmp/project
git remote set-url origin test-owner/test-repo
sed -i 's/max_concurrent_agents: 2/max_concurrent_agents: 1/' WORKFLOW.md
export GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH=/tmp/issues.json
cp /app/e2e/fixtures/happy-path.json /tmp/issues.json
printf 'STUB_SCENARIO=stall\nSYMPHONY_ALLOW_WORKFLOW_HOOKS=1\n' >.env
chmod 600 .env
tick=(node /app/packages/cli/dist/index.js --config /tmp/config project start --once)
"${tick[@]}"
run=$(find /tmp/config -name run.json -print -quit)
queue=$(find /tmp/config -name issues.json -print -quit)
jq -e '.[0].state == "running"' "$queue"

# Model the persisted success just before the corresponding queue write.
jq '.status = "succeeded" | .runPhase = "succeeded" | .processId = null |
    .completedAt = .updatedAt' "$run" > /tmp/completed
cp /tmp/completed "$run"
jq '[.[0] + {state:"Done"}, .[0] + {id:"next", identifier:"test-owner/test-repo#2",
    number:2, tracker:(.[0].tracker + {itemId:"next"})}]' /app/e2e/fixtures/happy-path.json >/tmp/issues.json

for restart in 1 2; do
  "${tick[@]}"
  echo "Restart $restart: checking the released slot and unique dispatch"
  jq -e 'any(.[]; .issueId == "issue-happy-1" and .state == "released" and .currentRunId == null)
    and any(.[]; .issueId == "next" and .state == "running")' "$queue"
  # --once stops the second worker on exit, so it can resume on restart.
  find /tmp/config -name run.json -exec cat {} \; | jq -se '
    ([.[] | select(.issueId == "issue-happy-1")] | length == 1 and .[0].status == "succeeded")
    and any(.[]; .issueId == "next")'
done
