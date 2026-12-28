#!/usr/bin/env bash
# Run inside the isolated Compose image with --init to reap detached workers.
set -euo pipefail
git clone /e2e/repos/test-owner/test-repo /tmp/project
cd /tmp/project
git remote set-url origin test-owner/test-repo
sed -i 's/interval_ms: 5000/interval_ms: 1000/' WORKFLOW.md
export GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH=/tmp/issues.json
cp /app/e2e/fixtures/happy-path.json /tmp/issues.json
printf 'STUB_SCENARIO=stall\nSYMPHONY_ALLOW_WORKFLOW_HOOKS=1\n' >.env
chmod 600 .env
cli=(node /app/packages/cli/dist/index.js --config /tmp/config project)
"${cli[@]}" start > /tmp/daemon.log 2>&1 &
daemon=$!
trap 'kill "$daemon" 2>/dev/null || true; tail -20 /tmp/daemon.log' EXIT
for _ in {1..60}; do
  run=$(find /tmp/config -name run.json -print -quit 2>/dev/null || true)
  if [[ -n "$run" ]] && pid=$(jq -er '.processId' "$run"); then break; fi
  sleep 0.2
done
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
kill -STOP "$pid"
sed -i 's/"Ready"/"Review"/' /tmp/issues.json
for _ in {1..40}; do
  if jq -e '.status == "suppressed"' "$run" >/dev/null; then break; fi
  sleep 0.2
done
jq -e '.status == "suppressed"' "$run"
sed -i 's/"Review"/"Ready"/' /tmp/issues.json
sleep 2
kill -0 "$pid"
echo "reached: old worker still alive after reactivation"
test "$(find /tmp/config -name run.json | wc -l)" -eq 1
"${cli[@]}" status | grep -F "test-owner/test-repo#1 is waiting for the old worker"
for _ in {1..80}; do
  if ! kill -0 "$pid" 2>/dev/null && [[ $(find /tmp/config -name run.json | wc -l) -gt 1 ]]; then
    echo "PASS: frozen worker exited and dispatch resumed"
    exit 0
  fi
  sleep 0.2
done
exit 1
