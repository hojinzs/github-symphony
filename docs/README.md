# docs/

Document placement rules and index. When adding a new document, place it
according to the categories below. All internal documents are written in
English.

## Placement rules

| Location         | Nature                                                                           | Rules                                                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/` root     | **Living documents** — hold the truth of current behavior, updated continuously  | No date prefix. When code changes, the document must change with it                                                                                                                                               |
| `docs/adr/`      | **Decision records** — why it was done this way                                  | `YYYY-MM-DD_slug.md`. Not edited after the decision; to reverse one, supersede it with a new ADR                                                                                                                  |
| `docs/designs/`  | **Pre-implementation designs and plans** — what to build and how (point-in-time) | `YYYY-MM-DD-slug.md`. The header must carry `Status` (Draft → Approved → Shipped/Abandoned) and `Symphony Layers` (list the layers involved). After shipping, update only the Status and keep the body as history |
| `docs/reports/`  | **Point-in-time analysis** — audits, feasibility studies, RCAs                   | `YYYY-MM-DD-slug.md`. A snapshot of when it was written. The body is not kept current; follow-ups link only from the header status line                                                                           |
| `docs/examples/` | Example files for users                                                          | Keep consistent with actual behavior                                                                                                                                                                              |

`Symphony Layers` follows the six-layer classification defined by `AGENTS.md`
(Policy / Configuration / Coordination / Execution / Integration /
Observability). Designs usually span multiple layers, so they are tagged via
header metadata rather than directories.

## Living documents

- [release.md](release.md) — CLI releases, artifact backfill and public GHCR verification
- [control-plane.md](control-plane.md) — install, connect and recover a private fleet on Linux and macOS
- [symphony-spec.md](symphony-spec.md) — upstream Symphony spec, synced verbatim from [openai/symphony `SPEC.md`](https://github.com/openai/symphony/blob/main/SPEC.md) @ `8001b52` (2026-08-12). **Read-only, never modify** — resync only via a dedicated PR
- [architecture.md](architecture.md) — maps spec components (§3.1) and layers (§3.2) to packages. Organized as per-layer slices; PRs that move code across layers/packages update the matching slice
- [configuration.md](configuration.md) — configuration and environment variable reference (env loading order, standalone projects, skill layering)
- [Shared CLI command tree](../README.md#shared-cli-command-tree) — package installation, help/version and local project versus host agent versus fleet compatibility
- [CLI operator reference](../packages/cli/README.md#shared-cli-command-tree) — matching command tree, prepared-folder registration and current management limits; [host agent recovery](../packages/cli/README.md#host-management-agent-c13)

Architecture documentation scoped to a single package lives in that package's
`README.md` (for example [packages/control-plane/README.md](../packages/control-plane/README.md)).

## trackers/

Provider-specific compact adapter profiles and host-side agent-tool contracts:

- [GitHub Project](trackers/github-project.md) — configuration, normalization, and `github_graphql`
- [GitHub tool](trackers/github.md) — standalone `github_graphql` tool contract
- [Linear](trackers/linear.md) — configuration, normalization, and `linear_graphql`
- [File](trackers/file.md) — local/Docker E2E fixture adapter profile

## designs/

| Document                                                                                                                     | Layers                                                                     | Status                                                    |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------- |
| [2026-05-10-cli-restructure-design.md](designs/2026-05-10-cli-restructure-design.md)                                         | Coordination, Configuration                                                | Shipped                                                   |
| [2026-05-10-cli-restructure-issues.md](designs/2026-05-10-cli-restructure-issues.md)                                         | Coordination, Configuration                                                | Completed (plan)                                          |
| [2026-07-06-github-project-repo-dispatch-filter-design.md](designs/2026-07-06-github-project-repo-dispatch-filter-design.md) | Integration, Coordination, Observability                                   | Shipped (PR #435)                                         |
| [2026-08-11-standalone-project-model-design.md](designs/2026-08-11-standalone-project-model-design.md)                       | Policy, Configuration, Coordination, Execution, Observability              | Shipped                                                   |
| [2026-08-11-agent-bootstrap-plugin-pm-steward-design.md](designs/2026-08-11-agent-bootstrap-plugin-pm-steward-design.md)     | Policy, Configuration, Coordination, Observability                         | Draft                                                     |
| [2026-08-11-standalone-project-model-issues.md](designs/2026-08-11-standalone-project-model-issues.md)                       | (plan)                                                                     | Active                                                    |
| [2026-09-14-orchestrator-extraction-scope.md](designs/2026-09-14-orchestrator-extraction-scope.md)                           | Configuration, Coordination, Execution, Integration, Observability         | Shipped (PR #973)                                         |
| [2026-10-04-otlp-export-design.md](designs/2026-10-04-otlp-export-design.md)                                                 | Configuration, Observability, Coordination, Execution, Integration, Policy | Shipped (#998 release record)                             |
| [2026-10-04-otlp-export-dogfood-plan.md](designs/2026-10-04-otlp-export-dogfood-plan.md)                                     | Configuration, Observability, Coordination, Execution, Integration, Policy | Shipped (#998 release record)                             |
| [2026-10-04-control-plane-management-agents-design.md](designs/2026-10-04-control-plane-management-agents-design.md)         | Configuration, Coordination, Execution, Integration, Observability         | Approved (#984 / PR #982)                                 |
| [2026-10-05-ohmysymphony-c22-redesign-plan.md](designs/2026-10-05-ohmysymphony-c22-redesign-plan.md)                         | Configuration, Integration, Observability                                  | Approved — Graphite delivery plan                         |
| [2026-10-05-ohmysymphony-c22-design-handoff.md](designs/2026-10-05-ohmysymphony-c22-design-handoff.md)                       | Configuration, Integration, Observability                                  | Approved — Graphite full-system design                    |
| [2026-10-05-ohmysymphony-theme-directions.md](designs/2026-10-05-ohmysymphony-theme-directions.md)                           | Configuration, Integration, Observability                                  | A / Graphite full-system design approved                  |
| [2026-10-06-ohmysymphony-c14-interaction-contracts.md](designs/2026-10-06-ohmysymphony-c14-interaction-contracts.md)         | Configuration, Integration, Observability                                  | C14 interaction contract; human/browser review pending    |
| [2026-10-06-ohmysymphony-c14-prototype-evidence.md](designs/2026-10-06-ohmysymphony-c14-prototype-evidence.md)               | Configuration, Integration, Observability                                  | C14 prototype/model evidence; human/runtime gates pending |
| [2026-10-06-fleet-control-plane-c04-plan.md](designs/2026-10-06-fleet-control-plane-c04-plan.md)                             | Configuration, Integration, Observability                                  | Implemented, pending review (#1008)                       |
| [2026-10-11-supervised-project-lifecycle-design.md](designs/2026-10-11-supervised-project-lifecycle-design.md)               | Configuration, Coordination, Integration, Observability, Execution         | Draft                                                     |
| [2026-10-11-supervised-project-lifecycle-issues.md](designs/2026-10-11-supervised-project-lifecycle-issues.md)               | Configuration, Coordination, Integration, Observability, Execution         | Draft (plan; no issues created)                           |
| [2026-10-12-macos-agent-service-c12-plan.md](designs/2026-10-12-macos-agent-service-c12-plan.md)                             | Configuration, Execution, Integration                                      | Implemented, pending review (#1016)                       |

C11 Linux implementation: [user-service packaging plan](designs/2026-10-12-linux-agent-c11-plan.md) — Configuration, Execution, Integration; Implemented, native acceptance pending (#1015).

## reports/

| Document                                                                                                             | Status                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [2026-09-05-maintainability-and-reliability-review.md](reports/2026-09-05-maintainability-and-reliability-review.md) | Resolved — [Epic #890](https://github.com/hojinzs/github-symphony/issues/890); [final review](reports/2026-10-04-epic-890-final-review.md)                  |
| [2026-05-04-single-repo-orchestrator-feasibility.md](reports/2026-05-04-single-repo-orchestrator-feasibility.md)     | Concluded — promoted to an ADR                                                                                                                              |
| [2026-06-25-spec-gap-analysis.md](reports/2026-06-25-spec-gap-analysis.md)                                           | Retired — living-map upkeep stopped, final snapshot                                                                                                         |
| [2026-07-06-risk-audit-report.md](reports/2026-07-06-risk-audit-report.md)                                           | Awaiting review (issues not filed)                                                                                                                          |
| [2026-07-19-github-api-rate-limit-audit.md](reports/2026-07-19-github-api-rate-limit-audit.md)                       | Partially implemented (R1.5 shipped)                                                                                                                        |
| [2026-08-28-upstream-spec-drift-research.md](reports/2026-08-28-upstream-spec-drift-research.md)                     | Complete (Epic #651 scope) — see its documented carve-outs; C1–C13/D1–D8 follow-up shipped in [#675](https://github.com/hojinzs/github-symphony/issues/675) |

- [2026-10-19-otlp-release-acceptance.md](reports/2026-10-19-otlp-release-acceptance.md) — #1084 native macOS and independent Linux series, revised median policy, historical supersession, raw-offer limitation and retained diagnostics; activation approved, runtime default unchanged.

- [2026-10-17-otlp-startup-variance.md](reports/2026-10-17-otlp-startup-variance.md) — #1055 artifact-controlled macOS repeatability, retained failures and separate Linux evidence; activation acceptance remains unresolved.

Final reliability review evidence:

- [2026-09-14-run-history-polling-cost.md](reports/2026-09-14-run-history-polling-cost.md) — baseline and shipped #896 optimization measurements
- [2026-10-04-epic-890-final-review.md](reports/2026-10-04-epic-890-final-review.md) — completion evidence, approved scope changes, and fresh validation

OTLP export release evidence ([Epic #794](https://github.com/hojinzs/github-symphony/issues/794)):

- [2026-10-18-otlp-ot15-dogfood-evidence.md](reports/2026-10-18-otlp-ot15-dogfood-evidence.md) — OT-15 supervised dogfood delivery proof and parent exclusion (OT-14 Collector evidence: [#997](https://github.com/hojinzs/github-symphony/issues/997) / [PR #1059](https://github.com/hojinzs/github-symphony/pull/1059))

## adr/

See the [adr/](adr/) directory for the ADR list. When a newer decision replaces
an older one, they are linked via the `Supersedes` header.

OTLP closeout: [accepted ADR](adr/2026-10-19_workflow-owned-otlp-export.md) and
[first-release verification](reports/2026-10-19-otlp-release-verification.md).
