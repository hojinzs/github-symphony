# Contributing

## Ground rules

- Open an issue or discussion before making large architectural changes.
- Keep changes scoped. Separate refactors from feature work when possible.
- Prefer additive changes over silent behavioral rewrites.
- Keep design decisions reviewable. Use `docs/adr/` for architecture decision records when a change needs a durable rationale.
- Place documents by kind (see [docs/README.md](docs/README.md)): `docs/adr/` for decisions, `docs/designs/` for pre-implementation design specs and plans, `docs/reports/` for point-in-time audits and investigations. Living reference docs stay at the `docs/` root without a date prefix; dated documents use `YYYY-MM-DD-slug.md`.
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development workflow

1. Create a branch from `main`.
2. Implement the change against the linked issue or agreed scope.
3. Run the required checks:
   ```bash
   pnpm lint
   pnpm test
   pnpm typecheck
   pnpm build
   ```
4. Run the formatting gate:
   ```bash
   pnpm format
   ```
   Use `pnpm format:write` only when you need Prettier to rewrite files locally.
5. If the PR changes published CLI behavior, including bundled packages or generated templates, add a Changeset in `.changeset/*.md` for `@gh-symphony/cli` only. Run `pnpm changeset` to create it.
   - Use the highest issue label (`changeset:major` > `changeset:minor` > `changeset:patch`). Without a changeset label, use `patch` and flag any likely minor or major impact in the PR.
   - If published behavior is unchanged (for example, docs, tests or CI only), skip the Changeset and explain why in the PR.
6. Document operational or self-hosting impact when it changes deployment behavior.
7. Open a pull request.

## Pull request expectations

- Explain the user-visible behavior change and any operational impact.
- Link the related issue. Link an ADR when the change adds or updates a design decision.
- Include screenshots or terminal output when changing UX or deployment flows.
- Include the required Changeset or explain why published CLI behavior is unchanged.
- Call out follow-up work explicitly instead of leaving hidden gaps.

## Code style

- TypeScript is `strict`; do not weaken compiler settings to land a change.
- Add tests for new worker logic, provisioning logic, and API behavior.
- Keep Docker and GitHub integration code auditable. Favor explicit env vars and small helper functions.

## Security

- Never commit real GitHub tokens, private keys, `.env` files, or generated installation tokens.
- Treat `docker.sock` access as privileged. Self-hosting docs assume a trusted operator.
- Report suspected vulnerabilities privately through the process in [SECURITY.md](SECURITY.md).
