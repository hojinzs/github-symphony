#!/usr/bin/env bash
# Use --init except for ORPHAN_AGENT=zombie, which needs a non-reaping PID 1.
set -euo pipefail
git clone /e2e/repos/test-owner/test-repo /tmp/project
cd /tmp/project
git remote set-url origin test-owner/test-repo
sed -i 's/interval_ms: 5000/interval_ms: 1000/' WORKFLOW.md
export GH_SYMPHONY_FILE_TRACKER_ISSUES_PATH=/tmp/issues.json
cp /app/e2e/fixtures/happy-path.json /tmp/issues.json
printf 'STUB_SCENARIO=stall\nSYMPHONY_ALLOW_WORKFLOW_HOOKS=1\n' >.env
chmod 600 .env
# The production runtime lacks procps. Hide it in this fixture too.
mkdir /tmp/bin
printf '#!/bin/sh\nexit 1\n' >/tmp/bin/ps
chmod +x /tmp/bin/ps
export PATH="/tmp/bin:$PATH"
if [[ ${ORPHAN_AGENT:-0} != 0 ]]; then
  cat >/tmp/worker.sh <<'WORKER'
#!/bin/bash
(
  trap '' TERM
  echo "$BASHPID" > /tmp/agent.pid
  exec sleep 120
) &
wait
WORKER
  export SYMPHONY_WORKER_COMMAND="bash /tmp/worker.sh"
fi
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
echo "reached: checking Linux worker identity without ps"
jq -e '.processIdentity | startswith("linux:")' "$run"
if [[ ${ORPHAN_AGENT:-0} != 0 ]]; then
  for _ in {1..40}; do
    [[ -s /tmp/agent.pid ]] && break
    sleep 0.1
  done
  leader=$pid
  pid=$(cat /tmp/agent.pid)
else
  kill -STOP "$pid"
fi
if [[ ${ORPHAN_AGENT:-0} == downtime ]]; then
  for _ in {1..60}; do
    if jq -e --argjson pid "$pid" 'any(.workerGroupMembers[]?; .pid == $pid)' "$run" >/dev/null; then break; fi
    sleep 0.2
  done
  echo "reached: checking child identity before daemon loss"
  jq -e --argjson pid "$pid" 'any(.workerGroupMembers[]?; .pid == $pid)' "$run"
  kill -KILL "$daemon"
  wait "$daemon" || true
  kill -KILL "$leader"
  for _ in {1..40}; do
    if ! kill -0 "$leader" 2>/dev/null; then break; fi
    sleep 0.1
  done
  if kill -0 "$leader" 2>/dev/null; then exit 1; fi
  "${cli[@]}" start >> /tmp/daemon.log 2>&1 &
  daemon=$!
  for _ in {1..60}; do
    if jq -e '.workerStop.requestedAt' "$run" >/dev/null; then break; fi
    sleep 0.2
  done
  echo "reached: checking stop after daemon restart"
  jq -e '.workerStop.requestedAt' "$run"
else
  sed -i 's/"Ready"/"Review"/' /tmp/issues.json
  for _ in {1..40}; do
    if jq -e '.status == "suppressed"' "$run" >/dev/null; then break; fi
    sleep 0.2
  done
  jq -e '.status == "suppressed"' "$run"
  sed -i 's/"Review"/"Ready"/' /tmp/issues.json
fi
sleep 2
if [[ ${ORPHAN_AGENT:-0} != 0 ]]; then
  echo "reached: checking leader exit before group escalation"
  if kill -0 "$leader" 2>/dev/null; then exit 1; fi
fi
kill -0 "$pid"
echo "reached: old worker still alive after reactivation"
test "$(find /tmp/config -name run.json | wc -l)" -eq 1
workspace=$(jq -er .workingDirectory "$run")
hint="test-owner/test-repo#1 is waiting for the old worker process group ${leader:-$pid} to exit. Workspace: $workspace. Inspect it with pgrep -l -g ${leader:-$pid}. Only if all processes belong to this issue, run kill -- -${leader:-$pid}. If they ignore SIGTERM, verify again before using kill -KILL -- -${leader:-$pid}."
echo "reached: checking group and workspace in text and JSON"
"${cli[@]}" status | grep -F -- "$hint"
"${cli[@]}" status --json | jq -e --arg hint "$hint" '.warnings | index($hint) != null'
for _ in {1..80}; do
  if [[ ${ORPHAN_AGENT:-0} == zombie ]]; then
    if awk -v group="$leader" '$3 == "Z" && $5 == group { found=1 } END { exit !found }' "/proc/$pid/stat"; then
      echo "reached: unreaped zombie $pid in group $leader"
      if find /tmp/config -name run.json ! -path "$run" -exec jq -e '.processId > 0 and .issueIdentifier == "test-owner/test-repo#1"' {} \; | grep -q true; then
        echo "PASS: dispatch resumed with a zombie in the old group"
        exit 0
      fi
    fi
  elif ! kill -0 "$pid" 2>/dev/null && [[ $(find /tmp/config -name run.json | wc -l) -gt 1 ]]; then
    echo "PASS: worker group exited and dispatch resumed"
    exit 0
  fi
  sleep 0.2
done
exit 1
