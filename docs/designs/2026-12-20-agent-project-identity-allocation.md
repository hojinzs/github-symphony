# Authenticated agent project identity allocation (#1061)

Status: Implemented — review pending; host integration verified, Docker/native acceptance separate

Symphony Layers: Integration, Execution, Configuration, Coordination

## Ownership and compatibility

This repository-local fleet extension fills the C05/C06 boundary used by C13.
It does not change the upstream Symphony specification. Management is outside
upstream §2.2's core scheduler scope; no tracker-specific logic enters core.
`management-protocol` owns wire validation, `fleet-control-plane` owns allocation
and authentication, `management-agent` owns outbound transport, and `cli` composes
the production resolver. This document specifies proposed behavior, not an
already available endpoint.

## Wire contract

Add `POST /api/v1/agents/projects/identify` to the existing outbound agent API.
Authenticate with the enrolled agent's bearer credential, using the same trusted
HTTPS origin and redirect rejection as observation publication. The request is
an AgentEnvelope (`protocolVersion`, `environmentId`, `sessionId`, `requestId`)
plus `localProjectIds`. The response echoes that envelope and contains `projects`,
an array of ProjectIdentity records. Clients never choose project UUIDs.

Both arrays permit zero through `LIMITS.managedProjectsPerAgent` (100) entries.
Local IDs are opaque, nonblank strings, at most 4096 UTF-8 bytes, unique within
the request. Do not trim or normalize IDs into another project's identity.
Reject duplicate IDs, excess entries, malformed envelopes and foreign fields.
Apply the existing bounded HTTP body ceiling before JSON parsing. Validate
response cardinality, unique local IDs and UUIDs, environment, session and request
correlation; response ordering is not identity. Allocation transmits no paths.

## Session fencing and persistence

The fleet must authenticate the credential and current unexpired session, match
the request environment to that credential, then allocate in one synchronous
store transaction. Authentication must be inside that transaction, with no
await between authentication and writes. Reuse the existing C06 trusted
`identifyProjects` storage boundary; do not expose it directly as an HTTP route.
Allocation must not increment observation sequence, refresh session expiry or
mark a host online. Failures roll back the entire allocation batch.

Identity is scoped by enrolled environment, enrollment agent generation and
local project ID. Repeating allocation, reconnecting a session and restarting
the fleet preserve UUIDs for the same generation. Two enrolled environments
with equal local IDs receive different UUIDs. A superseded/expired session,
revoked credential or credential for another environment cannot allocate.
Re-enrollment must not adopt historical identities from the retired agent.
Preserve the allocator's bounded unpublished-mapping admission and transactional
rollback rather than allowing repeated calls to create an unbounded backlog.
Observation publication still independently verifies identities and capacity.

## Runtime composition and local authority

Compose `AgentRuntimePorts.resolveIdentities` using the active session and the
outbound client; no fixture UUID maps, locally generated server identities or
fallback endpoint guessing. Resolve each current canonical inventory before
publishing a nonempty observation. The empty first signal remains valid.
Cancellation and network errors must respect the foreground lifecycle. Reconnect
must use the replacement session rather than a captured obsolete session.

Allocation grants no local filesystem authority. The canonical registry remains
the allowlist for inventory, commands and reads. Preserve symlink deduplication,
retarget protection and removal behavior. A server identity cannot add a folder
or turn an unregistered path into a command target.

## Acceptance matrix and Epic #983 gate

| Test case                                                            | Required evidence                                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Two enrolled environments, same local ID                             | Distinct server UUIDs and independently scoped observations                          |
| Repeat, reconnect and fleet restart                                  | Stable UUID for the same enrollment generation                                       |
| Invalid/duplicate/foreign identities                                 | Fail closed; no partial writes or inventory publication                              |
| Expired/superseded session and revoked credential                    | Authentication failure before allocation; no liveness refresh                        |
| Empty, maximum, maximum plus one and cumulative unpublished capacity | Bounded admission and atomic rollback                                                |
| Clean installed CLI and actual fleet peer                            | Prepared registered folders published with allocated UUIDs; no injected resolver map |
| Local allowlist preservation                                         | Alias/removal/foreign-path checks still reject unauthorized targets                  |

Unit cases must include mutation evidence showing each new guard is exercised.
The installed-package black-box run must use actual enrollment, sessions,
allocation and observation services with a trusted HTTPS peer. Add its scenario
to AGENT_TEST.md and run it in Docker as well as recording any host evidence.

These results establish the registered-project integration part of Epic #983,
including CP-01/02/03/05. C13 setup and service smoke tests alone do not satisfy
that gate. Native macOS/systemd service lifecycle and multi-environment fleet
acceptance are separate evidence categories; container simulation cannot claim
native service isolation. Release evidence must list which categories ran and
which remain pending. No release gate is declared passed by this design.
