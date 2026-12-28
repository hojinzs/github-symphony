# TC-13: Standalone project model Docker E2E

## Setup

`pnpm e2e:standalone-project` creates `project-alpha` and `project-beta`, which reference the same
local seed repository in a one-shot container. Each folder contains
`WORKFLOW.md`, `hooks/after_create.sh`, `.mcp.json`, `.env`, and `.agent/skills/<name>/SKILL.md`.

## Steps

1. Prepare two file-tracker issues whose label mappings are disjoint.
2. Start both projects at once by running `gh-symphony project start` from inside each
   project folder — no registration step and no shared active-project state.
3. Inspect the hook-populated clone, workspace location, branch, MCP/skill injection, `git status`,
   and worker log.
4. Assert the beta hook-created workspace is a complete, non-promisor clone,
   commit a worker blob there, and fetch its branch into an external bare host
   repository.
5. Repeat the host fetch from a blob-filtered control workspace that lacks the
   superseded policy blob.

## Expected

- Each project hook clones directly into its own issue workspace; no shared repository cache is created.
- Project alpha recovers a persisted clean `fix/2-foreign` checkout into the stable issue #101 recovery workspace before the real worker identity preflight, while preserving the original foreign commit and file.
- From the same combined fixture, each dispatches only the issue with its own label and
  runs on distinct branches:
  `symphony/project-alpha/test-owner-test-repo-101` and
  `symphony/project-beta/test-owner-test-repo-102`.
- Issue workspaces are created under each project folder's `workspace.root`
  (`.runtime/workspaces`), not inside the runtime state directory.
- After project skill injection, `git status --porcelain` is empty and `git add -A` stages only a newly authored skill. The workers compose the
  project MCP server, and both workers record `status=completed`.
- The external host repository reads the committed worker blob from the fetched
  beta branch.
- The filtered-clone control fetch fails with the `lazy fetching disabled` or
  `bad pack header` signature, and its destination ref is not readable.

## Cleanup

The `/tmp` runtime and workspaces are removed when the one-shot container exits.

### Runtime capacity

Start a project once with two Ready issues, two global slots and one slot for
the default runtime. Verify that only one worker starts and the other issue
remains unclaimed with `holdReason: runtime_concurrency_limit` and no run ID.
