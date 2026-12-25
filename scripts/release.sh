#!/usr/bin/env bash
set -euo pipefail

package=@gh-symphony/cli
version=$(jq -er '.version' packages/cli/package.json)
tag="v$version"

case "$1" in
  plan)
    source_sha=$GITHUB_SHA
    case "$GITHUB_EVENT_NAME" in
      push)
        # Registry errors must never count as an unpublished version.
        versions=$(npm view "$package" versions --json --prefer-online)
        jq -e 'type == "array" and length > 0' <<<"$versions" >/dev/null
        if jq -e --arg v "$version" 'index($v) != null' <<<"$versions" >/dev/null; then
          echo "$package@$version already published"
          exit 0
        fi
        ;;
      workflow_dispatch)
        source_sha=$RELEASE_SHA
        [[ "$source_sha" =~ ^[0-9a-f]{40}$ ]] || exit 1
        git merge-base --is-ancestor "$source_sha" "$GITHUB_SHA"
        [[ "$(git show "$source_sha:packages/cli/package.json" | jq -er '.version')" == "$version" ]] || exit 1
        [[ "$(npm view "$package@latest" version --prefer-online)" == "$version" ]] || exit 1
        ;;
      *) exit 1 ;;
    esac

    if git show-ref --verify --quiet "refs/tags/$tag"; then
      if [[ "$(git rev-list -1 "$tag")" != "$source_sha" ]]; then
        echo "Refusing to replace $tag at a different commit" >&2
        exit 1
      fi
    fi
    {
      echo "version=$version"
      echo "sha=$source_sha"
      echo "short=${source_sha:0:7}"
    } >> "$GITHUB_OUTPUT"
    ;;
  wait)
    for attempt in {1..46}; do
      if [[ "$(npm view "$package@latest" version --prefer-online --fetch-retries=0)" == "$version" ]] &&
        [[ "$(npm view "$package@$version" version --prefer-online --fetch-retries=0)" == "$version" ]]; then
        exit 0
      fi
      echo "Waiting for $package@$version on npm ($attempt/46)"
      if (( attempt < 46 )); then sleep 20; fi
    done
    exit 1
    ;;
  verify)
    for result in "$IMAGE" "$SMOKE" "$TAG" "$RELEASE" "$PUBLIC"; do
      if [[ "$result" != success ]]; then
        echo "Incomplete release for $package@$version ($result)" >&2
        exit 1
      fi
    done
    test -n "$DIGEST"
    ;;
  *) exit 1 ;;
esac
