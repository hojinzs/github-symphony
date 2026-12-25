#!/usr/bin/env bash
# Run from the repository root. No network, publication or tag writes.
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export GITHUB_OUTPUT="$scratch/output" CALLS="$scratch/calls"
REAL_GIT=$(command -v git)
export REAL_GIT
export PATH="$scratch:$PATH"
cat > "$scratch/npm" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "$*" >> "$CALLS"
case "$3" in
  versions) test -n "$VERSIONS" && echo "$VERSIONS" ;;
  version)
    if (( $(wc -l < "$CALLS") <= DELAY )); then exit 1; fi
    echo "$LATEST"
    ;;
  *) exit 1 ;;
esac
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$scratch/sleep"
cat > "$scratch/git" <<'MOCK'
#!/usr/bin/env bash
# Keep existing local tags from affecting the simulated new release.
case "$1" in
  show-ref) test -n "${TAG_SHA:-}"; exit $? ;;
  rev-list) echo "$TAG_SHA"; exit 0 ;;
esac
exec "$REAL_GIT" "$@"
MOCK
cat > "$scratch/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$*" == "api --paginate repos/test/repo/actions/runs/123/jobs?filter=all" ]] || exit 1
echo '{"jobs":[{"run_attempt":3,"steps":[]},{"run_attempt":2,"steps":[{"name":"Publish CLI to npm","conclusion":"skipped"}]}]}'
[[ "$FIRST_PUBLISH" != unavailable ]] || exit 1
printf '{"jobs":[{"run_attempt":1,"steps":[{"name":"Publish CLI to npm","conclusion":"%s"}]}]}' "$FIRST_PUBLISH"
MOCK
chmod +x "$scratch/gh" "$scratch/git" "$scratch/npm" "$scratch/sleep"

GITHUB_SHA=$(git rev-parse HEAD)
LATEST=$(jq -r .version packages/cli/package.json)
export GITHUB_SHA LATEST DELAY=0 GITHUB_EVENT_NAME=push
export GITHUB_RUN_ATTEMPT=1 GITHUB_RUN_ID=123 GITHUB_REPOSITORY=test/repo
export RELEASE_SHA="$GITHUB_SHA"
script=scripts/release.sh

echo "New version selects artifacts"
VERSIONS='["0.0.0"]' bash "$script" plan
grep -Fx "version=$LATEST" "$GITHUB_OUTPUT"

echo "Published version skips artifacts"
: > "$GITHUB_OUTPUT"
VERSIONS="[\"$LATEST\"]" bash "$script" plan
test ! -s "$GITHUB_OUTPUT"

echo "Retry of a no-op push still skips artifacts"
GITHUB_RUN_ATTEMPT=3 FIRST_PUBLISH=skipped VERSIONS="[\"$LATEST\"]" bash "$script" plan
test ! -s "$GITHUB_OUTPUT"

echo "Retry after npm publication requires backfill even with a matching tag"
for tag_sha in "" "$GITHUB_SHA"; do
  if GITHUB_RUN_ATTEMPT=3 FIRST_PUBLISH=success TAG_SHA="$tag_sha" VERSIONS="[\"$LATEST\"]" \
    bash "$script" plan 2>"$scratch/error"; then exit 1; fi
  grep -F "backfill" "$scratch/error"
  test ! -s "$GITHUB_OUTPUT"
done

echo "Incomplete history cannot establish a no-op"
if GITHUB_RUN_ATTEMPT=3 FIRST_PUBLISH=unavailable VERSIONS="[\"$LATEST\"]" \
  bash "$script" plan 2>"$scratch/error"; then exit 1; fi
grep -F "backfill" "$scratch/error"

echo "Registry failure stops publication"
if VERSIONS='' bash "$script" plan; then exit 1; fi

echo "Backfill requires npm latest"
export GITHUB_EVENT_NAME=workflow_dispatch
if LATEST=0.0.0 bash "$script" plan; then exit 1; fi
TAG_SHA="$RELEASE_SHA" bash "$script" plan
grep -Fx "sha=$RELEASE_SHA" "$GITHUB_OUTPUT"

echo "Conflicting tag stops backfill"
if TAG_SHA=other bash "$script" plan; then exit 1; fi

echo "Delayed visibility beyond five minutes"
: > "$CALLS"
DELAY=20 bash "$script" wait
test "$(wc -l < "$CALLS")" -eq 22

echo "Missing artifacts fail verification"
export IMAGE=success SMOKE=success TAG=success RELEASE=success PUBLIC=success DIGEST=sha256:abc
bash "$script" verify
for step in IMAGE SMOKE TAG RELEASE PUBLIC; do
  if env "$step=skipped" bash "$script" verify; then exit 1; fi
done
if DIGEST='' bash "$script" verify; then exit 1; fi
