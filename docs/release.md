# CLI releases

The Release workflow runs on `main`. Changesets opens a version PR when changesets
are pending. Otherwise the workflow checks npm's version list. An existing CLI
version ends the run successfully without publishing. A registry error fails the
run. A new version is published with public access and provenance.

The workflow polls npm every 20 seconds for up to 15 minutes of retry delays.
Both the exact version and `latest` must resolve to the CLI version before the
image build. It pushes `latest`, the version without a prefix, and `sha-<7 hex>`
to GHCR, runs the container smoke tests, pushes `v<version>`, and creates a
GitHub Release with generated notes. The final checks require successful steps,
an image digest and anonymous access to the expected CLI version.

## Re-running a push

If the version is already on npm, **Re-run failed jobs** checks the publish
step across earlier attempts of the same run. If every recorded publish was
skipped, the push still succeeds without publishing. If publication ran or
the workflow cannot confirm it was skipped, the retry fails. This applies even
when the tag and GitHub Release exist because anonymous access may have failed.

Use the backfill below to recover a partial release. A push retry never rebuilds
an already published version, so an old run cannot roll back the latest image.

## Backfill the current release

Use this after a partial release, including a timeout after npm accepted a publish.
A normal push skips an already published version.

1. Compare `npm view @gh-symphony/cli@latest version` with the version in
   `packages/cli/package.json` on `main`. Wait for registry processing if needed.
2. Copy the full commit SHA from the original successful npm publish run.
   For 3.0.2 the version commit is `b85a180dce4cc57a7db65ccb364dfb1f62e2f853`.
   Verify the source against the run before dispatch. Later commits may carry
   the same package version.
3. Under **Actions → Release → Run workflow**, select **main** and enter that
   SHA as `release_sha`. Manual runs skip Changesets and npm publication.
   The commit must be on main's history and carry the current npm latest version.
   A conflicting tag stops the run before the image push.
4. Check the three image tags, the git tag target and the published Release.
   Repeating the dispatch rebuilds the image using the current workflow and
   Dockerfile with the pinned npm package. It preserves a matching tag and
   existing Release. A draft Release must be reviewed before publication.

## Confirm public access

After the first push, open **Packages → github-symphony → Package settings**
and check package visibility. If private, a package administrator can use
**Change visibility → Public** after confirming the image is intended for public
distribution. Public visibility is permanent. If the anonymous check failed,
re-run the backfill with the same SHA after changing visibility.

Verify without Docker credentials on a clean machine or with an empty config.

```sh
export DOCKER_CONFIG="$(mktemp -d)"
docker pull ghcr.io/hojinzs/github-symphony:latest
docker run --rm ghcr.io/hojinzs/github-symphony:latest gh-symphony --version
npm view @gh-symphony/cli@latest version
```

The container must print `gh-symphony v<version>` with the npm version shown
by the last command.
