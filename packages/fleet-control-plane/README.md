# Fleet Control Plane services

Internal repository extension for #1008 (C04, Epic #983), separate from the
per-project `@gh-symphony/control-plane` HTTP server. Requires Node.js 24 on
Linux/macOS. C23 (#1089) supplies the production listener and foreground lifecycle
through the shared `gh-symphony control-plane run --config <file>` command.

## Configuration and storage

`resolveFleetConfig({ dataDir, publicOrigin, bindAddress? })` validates an absolute
data directory and an HTTPS UI origin. The default bind address is `127.0.0.1`;
remote private-network binding requires an explicit address. The consuming
server owns TLS or a trusted HTTPS reverse proxy.

`openFleetStore(dataDir)` opens `fleet.sqlite`, enables foreign keys and a bounded
busy timeout, and transactionally applies versioned migrations. New directories
and the database have modes 0700 and 0600. Existing paths must be owned by the
service's Unix user with those modes; symlinks, hardlinked files and unsafe
sidecars are rejected. Use a realpath-resolved absolute path: every parent must be free of symlinks.
Resolve macOS `/var` or `/tmp` and symlinked Linux `/home` paths before choosing
the data directory. Do not store fleet state in
project folders or use a shared filesystem.

Close the store when the service stops. Back up after closing it or use a
SQLite-consistent snapshot; do not copy only an active database while ignoring
its journal. Backup metadata includes credential verifiers, never recoverable
remote workspaces.

## Enrollment and peer ownership

`createEnrollmentService(store, options)` implements the C01 environment creation,
list, regeneration, enrollment exchange and revocation method shapes. Environment
names are trimmed and limited to 256 UTF-8 bytes. Tokens and credentials use
256-bit random secrets; only SHA-256 verifiers are stored. Tokens expire after
ten minutes, including at the exact deadline. Exchange consumes a token, stores
the agent identity and writes its audit event in one immediate transaction.
The same request ID cannot recover or reuse a consumed token.

Pending records survive reopen without returning a token again. Regeneration
fences all previous tokens while preserving environment ID. An enrolled identity
must be explicitly revoked before replacement. Replacement creates a new agent
ID and clears old contact state; exchange alone remains awaiting first signal.

The required `invalidateManagementAccess(database, environmentId)` option is a
synchronous peer-owned database hook returning `undefined`. It must fence the
session owner's records and expire unclaimed commands on the supplied connection,
inside C04's revocation transaction. It may also fence projection identities
owned by that peer. It must not perform asynchronous work, commit separately,
call external services or stop orchestrators. A hook failure rolls back
credential deletion, environment state, audit and all peer writes together.
The implementation is required even when the peer has no records; this prevents
a consuming service from accidentally omitting its revocation contract.

`authenticate(identity)` rejects credentials for another environment/agent,
revoked credentials and malformed stored verifiers. The observation owner calls
`recordAuthenticatedSignal(identityWithSessionId, verifySession)` to change
connection state. That method rechecks the credential inside a transaction and
requires the supplied session-owner verifier to confirm the exclusive current
session. Zero projects are valid; enrollment is independent of project readiness.

Successful create/regenerate/revoke operations durably audit `local-owner`;
operator audit request IDs are NULL because these methods have no request identity.
Exchange audits the new agent identity and the supplied enrollment request ID. Audits contain no raw
tokens or credentials and commit with the mutation. These library methods are a
trusted server boundary: consuming browser routes must resolve their actor with
`createBrowserSecurity` before invoking them. `startFleetServer` supplies this boundary in production.

## Browser access boundary

`createBrowserSecurity(config, options?)` requires a canonical HTTPS origin.
`issueSession()` creates an ephemeral session and CSRF token. Its `__Host-` cookie
uses Secure, HttpOnly, SameSite=Strict and Path=/, without Domain. Mutating
POST/PUT/PATCH/DELETE requests require the exact configured Origin, exactly one
session cookie, and that session's CSRF token. Missing, duplicate, foreign,
expired or revoked values fail closed. GET/HEAD resolves the private listener's
local-owner read boundary; the consumer must keep that listener private.

Defaults are eight hours and 256 sessions. Typed options allow lifetimes from
one second through nineteen days and registry sizes from 1 through 10,000. Sessions
are bounded in memory and disappear on restart; SQLite enrollment survives.
At capacity, issuing a session evicts the oldest live session, whose next request
fails as unauthenticated. Repeated issuance by anyone with listener access can
invalidate the operator session; consumers should control or rate-limit issuance.
The consumer owns TLS, no-store responses, no permissive CORS and routing agent
credentials separately. Forwarded headers do not override Origin validation.

## Verification

`pnpm --filter @gh-symphony/fleet-control-plane test` exercises real SQLite files,
private modes and ownership, unsafe paths, reopen durability, migration rollback
and future-schema rejection. Enrollment tests use C01 schemas, independently
owned peer session/command fixture tables, audit fault injection and simultaneous
SQLite connections on worker threads running actual compiled sources. See the
[C04 implementation plan](../../docs/designs/2026-10-06-fleet-control-plane-c04-plan.md)
for the delivery boundary. Browser tests cover cookie attributes, exact origins,
CSRF/session binding, expiry, revocation and bounded capacity.

After `pnpm build`, run `node e2e/fleet-enrollment-e2e.mjs` and
`node e2e/fleet-enrollment-mutations.mjs` for real HTTPS/SQLite process-restart
checks and eight forbidden-condition probes. `./e2e/run-fleet-enrollment-e2e.sh`
runs both in Linux Docker. The independent HTTP/session/command fixture is test
infrastructure, not a shipped fleet server. These checks do not validate native
service isolation or management of actual orchestrator processes.

## C05 exclusive sessions and authenticated first signal

Migration 3 adds `agent_sessions` to the same SQLite connection, after C07's
lifecycle command migration 2. Existing version-2 databases upgrade without
changing command records; version-2 binaries reject a version-3 database. Construct
`createSessionService(store, enrollment, { receiveObservation, now? })` with the
same C04 store/enrollment connection. Session negotiation authenticates the
environment/agent credential, validates v1, and atomically rejects another live
session. A session expires after 30 seconds without observations; a replacement
gets a new opaque UUID and resets sequence. Host/version metadata is projected
through environment listing. Negotiation alone stays awaiting first signal
(or offline for previously connected environments).

`observe(identity, request)` calls C04's authenticated-signal transaction.
Current session ownership is required even for zero projects. Freshness and
expiry use server receipt time, never agent clocks. Increasing sequence invokes
the required synchronous `receiveObservation(database, request)` sibling projection
hook; duplicate/older sequences acknowledge contact without replacing inventory.
Projection failure or an asynchronous/non-undefined hook rolls back sequence,
session renewal and connection state together.

Call `authenticateSession` before poll/claim/result work. Poll does not renew
heartbeat freshness. Call `expire()` on the consuming fleet liveness tick and
`recoverAfterRestart()` once before serving requests after process restart;
persisted sessions are fenced. Previously observed environments become offline
until a new authenticated observation; environments that have never sent a signal
remain awaiting-signal through both expiry and restart. Enrollment/credentials
survive this recovery.

C04's revocation hook must compose `sessions.invalidate(database, environmentId)`
with the command/projection owners' invalidation on that same transaction.
Session invalidation makes no local process calls. TLS listener routing and the
atomic inventory/query projection remain sibling-owned. Tests use real C04
enrollment, migrations and SQLite plus an independent typed projection table.
A composition regression wires the actual session verifier into C07 claims and
ownership transfer, covering expired/replaced sessions and revoked credentials.

## Lifecycle command ledger (C07)

`createCommandService(store, { peers, now? })` implements trusted library APIs
for `submitCommand`, `getCommand`, `listCommands`, `closeUnresolved`, agent
`claim` and `publishResult`. HTTP routing remains consumer-owned; browser
mutations require local-owner resolution and CSRF checks before calling them.
Agent methods take an authenticated credential identity separately from the
validated C01 envelope.

`CommandPeers.resolveTarget(database, projectId)` synchronously reads the
peer-owned project/session projection on the supplied transaction connection.
It returns stable project/environment/local identities, enrolled agent/current
session and managed/online/valid/supported flags. Missing projects are rejected.
`verifyAgent(database, identity)` must check both the C04 enrollment credential
and the exclusive current session. Never implement it as an unconditional
success or only a session-ID comparison. Both hooks must be synchronous and
must not open a nested transaction or perform network work.

Actor/key deduplication happens before availability checks. A replay returns the
original acceptance receipt (command ID and `accepted`), even if the durable
command has since completed; `getCommand` supplies its current outcome.
Different project/operation reuse conflicts. Fresh submissions reject offline,
unmanaged, unsupported and revoked targets, outstanding project work
and more than four active/unresolved commands per environment. Workflow validity
is required only for start (CP-03, C07 #1011). Stop remains eligible for an invalid
workflow; the local adapter still verifies process ownership, expected target,
exit and released locks before reporting success.

Schema v2 enforces one outstanding command per project, including unresolved
unknown records. A first claim and the 30-second expiry race in one immediate
transaction. At the exact deadline, expiry commits before a claim conflict is
returned. Same-owner replay preserves original ownership and claim time; after
60 seconds without a result, executing becomes unknown. Accepted records only
expire, including removal or revocation. Terminal/unknown replay conveys no new
execution permission; agent-owned journal effect markers remain required.

`recover()` sweeps expired accepted and overdue executing records. The hosting
service must call it on startup and periodically, and mark its peer-owned
environments offline on restart. Reads/claims also check relevant deadlines.
`transferOwnership(identity, commandId)` accepts only the same enrolled agent's
current authenticated session. It preserves original claim time, fences the old
session and changes executing to unknown for reconciliation only. Terminal
results may transfer ownership for acknowledgment after a lost response.
It never invokes a local operation or promises exactly-once effects.

Agent results reconcile executing/unknown records and identical terminal replay
is acknowledged without rewriting evidence or first completion time. Agent
`observedAt` is evidence only and may precede the claim or be in the future due
to clock skew; terminal `completedAt` uses the Control Plane receipt time.
Results cannot conflict with a terminal outcome or rewrite an explicitly closed
unknown. Closure requires acknowledgment and a bounded nonempty reason;
it atomically audits local-owner/time/reason while preserving unknown state.
A fresh command gets a new identity and fresh target checks.

Call `invalidateEnvironment(database, environmentId)` inside C04's
`invalidateManagementAccess` callback on the same connection/transaction; it
expires unclaimed commands and writes audits with revocation. Combine it with
peer session invalidation. `invalidateProject(projectId)` expires unclaimed
removed-project work. Claimed work remains recoverable.

`prune()` applies the protocol default 90-day retention to completed, expired
or explicitly closed unknown records. A late reconciled result is retained for
at least 90 days after its receipt audit, even when its observation is older.
Unresolved command records and their
audits remain fenced and retained. History is newest-first with bounded pages
and project-bound command-ID cursors. Pruned cursors are rejected explicitly.
C07 remains a service library; the production listener and CLI are assembled by
the separate C23 `/runtime` entry described below.

The [C07 implementation plan](../../docs/designs/2026-10-09-control-plane-c07-plan.md)
records the package boundaries. After `pnpm build`, run
`node e2e/fleet-commands-e2e.mjs` and
`node e2e/fleet-commands-mutations.mjs`, or
`./e2e/run-fleet-commands-e2e.sh` for isolated Linux Docker.
[TC-29](../../e2e/scenarios/29-fleet-command-recovery.md) distinguishes
ledger/journal-fixture integration evidence from native OS lifecycle validation.

## C06 cached observations and atomic inventory

`createObservationService(store, { invalidateProject, now? })` owns migration 4:
server-issued UUIDs uniquely bind `(environmentId, localProjectId)`, completed
inventory membership, bounded in-flight page identity sets, and latest project
observations. Wire identities must be allocated with `identifyProjects` by trusted
authenticated composition before upload. Production identity negotiation and HTTP
route assembly remain typed consumer boundaries; this library does not expose an
unauthenticated allocation route.

Pass `receiveObservation` directly to the C05 session service on the same store.
The callback requires an active shared transaction; sequence, authenticated
receipt and projection commit or roll back together. Page zero begins a revision;
remaining page indexes may arrive in any order. Page count, identities, duplicate
pages and the 100-project aggregate limit are validated across pages. Only a
complete revision changes managed membership. Existing project status can advance
before completion; newly discovered projects appear after completion. Removed
projects retain last-known data marked unmanaged. The required synchronous
`invalidateProject(database, projectId)` peer expires unclaimed lifecycle commands
on removal or reported folder loss without stopping any process.

`listProjects` defaults to 25 rows (maximum 100) and uses project UUID keyset
paging, with cursors scoped to environment/process/connection filters. Invalid
cursors and filter changes return `cursor_reset`; invalid limits are rejected.
`getProject` adds receipt freshness, snapshot staleness and advisory scope
warnings to the protocol aggregate shape. `summary` counts only managed, fresh
running observations; offline/removed historical running processes are excluded.
Queries compute timeout freshness even before session-expiry maintenance runs.
Restart recovery belongs to C05 and preserves cached project state as stale.

Missing snapshots retain the last successful snapshot and its original timestamp,
with an explicit stale diagnostic. Missing snapshots and empty run summaries never
imply a stopped process. Normalized reported tracker metadata compares adapter,
binding and repository plus sorted/deduplicated state and label sets across
environments. Missing, stale or failed scope observations produce `unverified`
warnings, as do differing state/label filters on the same adapter/binding/repository.
Different adapter, binding or repository identities produce no warning; identical
known scopes produce `identical` warnings. This does not
reimplement provider eligibility, prevent starts, or provide global scheduling.

`observations.test.ts` composes real C04 enrollment/C05 sessions with SQLite and
typed independent project observations for CP-01/03/05/10/14/17/21. The management
plane remains a repository-local extension; `docs/symphony-spec.md` is unchanged.

The query projection fields are validated by the additive v1 aggregate protocol
schema. An identical known pair and unverified comparisons can coexist. Related
UUID lists are bounded to 100 per warning; they are examples of reported matches,
not an exhaustive global ownership guarantee. Absence of a warning does not
establish disjoint eligibility. Queries normalize scopes once, index identity and
filter groups, and cache each environment lookup per projection. Comparisons use
linear counts with bounded related-UUID lists rather than all-project pair scans. Cached run summaries retain local times/statuses
and sort newest first. Default query pages include retained unmanaged history;
`summary` counts only current managed projects.

Wire the required invalidation peer as
`(database, id) => commands.invalidateProject(id, database)`; C07 accepts the
shared active transaction without nesting `BEGIN`. A peer failure rolls back
command expiry, projection writes, authenticated sequence and contact together.
Use `resolveTarget` as the C07 project peer on that same database.

[TC-31](../../e2e/scenarios/31-fleet-observations.md) exercises real C04/C05/C06/C07
composition, TLS transport and the bundled publisher. Production route/UI
composition and native OS service acceptance are not supplied by these fixtures.

Retained revoked projects return `access_revoked` for new command submissions.
Enrollment and offline preconditions are checked before active-session UUIDs,
since revocation intentionally deletes the session without deleting observations.

Project UUIDs are scoped to environment, enrolled agent ID and canonical local
project ID. Replacement enrollment creates new project identities; prior
generation observations remain historical, unmanaged and stale, even during a
partial replacement revision. Same-agent reconnects retain their UUIDs. Migration
5 retains v4 history with an unknown generation and fences it until the current
agent publishes newly allocated identities; it never infers ownership from a
replacement credential.

Identity allocation permits at most 100 outstanding unpublished mappings per
environment across calls. Existing mappings and intentionally published history
remain available at capacity. Overflow rolls back the entire allocation batch;
completed publication releases pending capacity. Abandoned unpublished mappings
from retired generations are reclaimed during allocation.

## Bounded read lane (C10)

`createReadService(store, { peers, now?, maximumEntries? })` exposes `submitRead`
and `getRead` plus agent `poll` and `publishResult`. Supply the same authenticated
project/session peers as the command ledger. Reads never acquire a lifecycle
command slot. Admission requires a managed, valid, supported online target;
four pending reads per agent and one per project are allowed. Requests expire
at 30 seconds using server time. Terminal results remain in memory for 60 seconds,
including logs; they never enter SQLite. The result registry defaults to 1024
entries (configurable from 1 to 10000); full registries reject new reads with
`read_busy` rather than evicting a result before its retention ends.

Poll and result publication require the current enrolled session. Results must
match the selected kind/run/stream and requested UTF-8 byte limit. Completion
uses receipt time, and identical completed replay preserves that first receipt.
Disconnection, removal or session replacement makes pending work unavailable.
Expired reads stay expired despite late results. Call `recover()` when restarting
an in-process service; a newly constructed service has no retained results and
unknown IDs explicitly return unavailable. Already completed content retains
its completion timestamp when disconnected; consuming views must display it
as historical and pause follow. Local C09 adapters own file containment, rotation,
truncation and cursor generation; the fleet service preserves reset diagnostics.

`createReadRoutes(reads, browserSecurity)` supplies an HTTP-framework-independent
request dispatcher for `POST /api/v1/projects/:id/reads` (202) and
`GET /api/v1/reads/:id` (200). Mount it only behind the fleet private listener.
POST resolves the actual local-owner CSRF session before parsing/admission.
Errors use the v1 `{ error: { code, message, requestId } }` shape; unmatched routes
return undefined for the owning server to dispatch. The listener must enforce
its existing JSON body limit before invoking this dispatcher. Agent poll/results
remain service composition boundaries shared with lifecycle commands.

`getReadView(id)` returns the v1 result plus a historical flag based on the
current project/session/connection projection. The detail dispatcher preserves
the v1 JSON result and supplies `X-Symphony-Historical: true|false` and
`Cache-Control: no-store`; mounting listeners must forward those headers.
Completed results keep their first receipt timestamp. Non-log payload JSON is
limited to 256 KiB before retention. Serialized log payloads, including cursors,
are limited to 256 KiB plus 1 KiB of metadata overhead, in addition to the
request-specific UTF-8 text limit. Read submission receipts contain only `readId`;
completed JSON replays ignore object key order while preserving array order.

Optional `receiveRunSummaries(database, projectId, runs, receivedAt)` hands
validated completed summaries to C06 on the shared transaction connection,
newest first and capped at 100. The projection owner must merge/prune its cached
history to at most 100 per project, retain it offline and after restart, and
label it using receipt/observation times. The hook must synchronously return
undefined; failure rolls back its writes and leaves the read pending for retry.
Identical completed replay does not invoke it twice. C10 never sends log text
or arbitrary run detail to this persistence hook. Production observation/project
projection remains C06-owned; independent SQLite fixture tables exercise this
boundary while that sibling is unavailable.

[TC-31](../../e2e/scenarios/31-fleet-bounded-reads.md) describes the built-service
HTTPS/C04/C05/C09 contract and nineteen forbidden-condition probes. Run
`node e2e/fleet-reads-e2e.mjs` and `node e2e/fleet-reads-mutations.mjs` after
`pnpm build`, or `./e2e/run-fleet-reads-e2e.sh` for Linux Docker.

## Project presentation boundary (C16)

`src/project-presentation.ts` maps C06 `ObservedProject` values to fleet/detail
widget data. Connection, process, health, agent observation time and receipt time
stay separate. Historical process and snapshot values remain available with
explicit historical flags; missing work counts remain unknown.
`summarizeProjects` requires the complete workspace inventory and labels its
scope; never pass a filtered page. Running totals require fresh managed process
observations, while active-work totals also require a fresh snapshot.

Start/Stop disabled reasons are presentation guidance only. Invalid workflow
blocks Start while a verified running process can remain eligible for Stop;
offline, stale, unmanaged and incompatible targets carry adjacent reasons.
C17 owns command authorization and dispatch. Scope overlap stays advisory.
These internal helpers do not install a fleet listener or alter per-project web
behavior.

`createProjectRoutes(observations, { environments, links?, now? })` returns a
read-only request dispatcher for `GET /projects`, `GET /projects/:projectId`
and allowlisted `/fleet-assets/*`. The consuming **private fleet HTTPS listener**
passes the request pathname plus query and sends the returned status, headers
and body. The dispatcher does not bind a port. Assets ship in this package's
`assets/` directory; preserve that directory next to `dist/`.

The fleet form supports search, environment/state filters, and Previous/Next
pagination. Filters reset the page, counts refer to all matching rows, and the
fresh-only summary explicitly remains workspace-wide. Running/Stopped/Unknown process filters require fresh, online, managed
observations. The stale filter and Offline / stale metric share one predicate:
offline, stale observation/snapshot, or unmanaged. That metric covers all inventory,
including unmanaged projects; running/work totals cover managed projects. Pages are snapshots at request time; refresh
to fetch new observations. Native HTML forms and links work without JavaScript;
the small local script adds a loading announcement during form navigation.

`links` is the typed C17/C18/#1019 composition boundary: optional local-only
environment, lifecycle, runs and commands destinations. Lifecycle links navigate
to confirmation flows; they must never perform mutations on GET. Without a
destination, an otherwise eligible action explains that it is not connected.
Invalid workflow never independently disables eligible Stop. Command results
and run/log history are sibling-owned and are not fabricated in this view.
Only local asset, stylesheet and script sources are permitted by page CSP;
names, paths, diagnostics, filters and URLs are HTML escaped.

Verification: `node e2e/fleet-projects-e2e.mjs` and
`node e2e/fleet-projects-mutations.mjs` after building, or
`./e2e/run-fleet-projects-e2e.sh` for Linux Docker. These exercise actual
enrollment, session, inventory and route services; the loopback HTTP fixture
does not claim native lifecycle or production HTTPS deployment validation.

### Lifecycle presentation compositions (C17)

`src/command-pages.ts` contains typed command history, CommandProgress,
RecoveryPanel and start/stop/unresolved-closure confirmation compositions.
They consume protocol `CommandRecord` values separately from C16 project
observations: accepted/executing never changes process state, superseded targets
do not imply replacement-process termination, and audited closure preserves
unknown with actor/time/reason. Unresolved recovery offers no replay control.
`CommandContext.disabledReasons` carries service-owned admission reasons in
addition to observation eligibility. Forms describe intent only; the consuming
private fleet route must authenticate CSRF, validate input and recheck command
admission. These compositions do not change the per-project web server. Graphite responsive styles cover desktop, tablet and phone widths.

`createCommandRoutes(commands, browserSecurity, { context })` supplies the private
fleet mount for GET `/projects/:id/commands`, `/projects/:id/commands/start|stop`
and `/commands/:id`, and POST `/projects/:id/commands`,
`/commands/:id/closure-confirmation` and `/commands/:id/close-unresolved`.
Compose it with C16 `createProjectRoutes` using `commandProjectLinks` and serve
both dispatchers on the private fleet listener. `context` provides current C06
observations, environment name and backend admission reasons. C07 rechecks
admission and persists command identity; this route never executes lifecycle
operations itself. GET confirmations do not submit commands.

The listener must parse bounded form bodies and reject duplicate keys, pass
canonical Origin/cookie headers unchanged, and return the dispatcher's security
headers. Each mutation requires an actual C04 browser session and matching CSRF.
Session records keep only CSRF digests; a per-process HMAC key derives stable
tokens for valid cookie holders. Restart invalidates these in-memory sessions.
The command service, routes and form share one closure-reason byte limit.
Command GETs reuse a valid browser cookie session without extending its deadline,
so forms in other tabs and cancelled closure confirmations remain valid. Missing
or expired sessions receive a new cookie. Closure reasons are limited to 2048
UTF-8 bytes before review; the textarea also caps input at 2048 characters.
The unresolved closure review issues an expiring receipt bound to command,
reason, CSRF and cookie. Direct, changed or expired confirmation is rejected;
restart discards these receipts without changing durable commands. Native dialog
enhancement explicitly wraps Tab and Shift+Tab focus, places initial focus on Cancel, supports Escape, and
returns to the action anchor. Without enhancement the confirmation is still an
explicit native POST form. Unknown outcomes offer no replay action.

Native forms use `Referrer-Policy: same-origin` so Chromium retains the exact
Origin on POST while cross-origin referrers remain suppressed. The C04 exact
Origin check is unchanged. Command progress is refreshed explicitly through the
Refresh link; unknown has no retry or replacement intent. Invalid workflow
validation blocks Start but does not prevent an otherwise eligible Stop.

C17 verification: [TC-34](../../e2e/scenarios/34-fleet-command-ui.md) covers
21 real HTTPS assertions/probes plus native Chromium's 13 assertions/probes,
including all approved command/recovery states and extra admission/error scenes at 1440/1024/390. Run
`node e2e/fleet-command-ui-e2e.mjs`, `node e2e/fleet-command-ui-mutations.mjs`
and `./e2e/run-fleet-command-ui-e2e.sh` after building. Native browser setup and
artifact mutation commands are in the TC. Process observations and C08 result
records are independent fixtures; no native lifecycle claim follows.

### Run/log presentation state (C18)

`src/run-log-model.ts` owns browser-local bounded log state for a known
environment/project/run/stream selection. It validates C10 protocol results,
retains at most 256 KiB of UTF-8 text, fences late results after disconnect,
and preserves historical content and its fetched timestamp. Rotation requires
explicit reset, including after reconnect; reconnect never resumes follow.
The read transport owns the 30-second request lifetime. This internal model
does not install routes, persist raw logs, or perform lifecycle actions.

`createRunRoutes(observations, browser, { environments, links?, now? })`
mounts C18 beside `createProjectRoutes` and `createReadRoutes` on the private
fleet listener. It handles `GET /projects/:projectId/runs` (optional known
`run`, allowed `stream`, and positive `page`), `GET
/projects/:projectId/runs/state`, and local `runs.css`/`runs.js` assets.
C16 project detail links to this destination by default. The listener must
forward response headers including Set-Cookie and mount C10's submit/result
routes, forwarding Origin, Cookie and X-CSRF-Token for submissions.
The dispatcher shares its private operator session across page navigation.
Sessions renew on navigation after half their lifetime; reused cookies advertise
only their remaining lifetime. If an open tab has an expired or replaced session,
the UI pauses follow, preserves historical content and says to reload the page.
No new listener or per-project server behavior is introduced.

History uses C06's maximum 100 retained summaries, paged 25 at a time.
Native run/stream selection starts a new bounded read; Follow/Pause is
explicit, uses at most one request at a time, and is paced at one second.
The 30-second deadline covers acceptance and polling, including a stalled
network call. Rotation blocks further reads until Reset cursor. Offline
and expired/unavailable states preserve fetched content and timestamps;
reconnection checks observations and leaves follow paused. Logs are text,
never HTML, with a 256 KiB retained UTF-8 view and no browser persistence.
The browser bundle is built with esbuild into `dist/browser/`; ship it with
the server output. C14 native keyboard controls, focus and polite status
announcements are retained; log lines are outside the live region.

When composing C06 target resolution into C10's `CommandPeers`, retain C06's
shared-transaction contract. The read lane invokes target lookups outside its
own transaction; wrap those lookups in `store.transaction` when
`database.isTransaction` is false. The executable C18 listener fixture in
`e2e/fleet-runs-fixture.mjs` demonstrates this adapter against actual services.

Verification after building: `node e2e/fleet-runs-e2e.mjs` and
`node e2e/fleet-runs-mutations.mjs`, or `./e2e/run-fleet-runs-e2e.sh` for Linux
Docker. The real-browser walkthrough and copied-browser-artifact probes use
`e2e/fleet-runs-browser.mjs` and `e2e/fleet-runs-mutations.mjs --browser`;
see TC-34 in AGENT_TEST.md for external Playwright setup. Browser evidence covers
native controls, visible focus, inert text, offline/expiry/reset recovery and
1440/1024/390 geometry. Native service isolation remains outside C18.

## Environment connection UI (C15)

`createEnvironmentRoutes(enrollment, browserSecurity, { publicOrigin,
projectCounts, now? })` supplies the private fleet `/environments` page, local
assets, `/environments/state` polling and per-environment `/connection` reads.
The listener supplies bounded, duplicate-key-free JSON and passes Origin,
cookie and `X-CSRF-Token` headers as `origin`, `cookie`, `csrfToken`. POST
`/environments` accepts only `{ name }`; POST `/environments/:id/regenerate`
accepts `{}` for an unused enrollment or explicit replacement after revocation; POST `/environments/:id/revoke`
requires `{ acknowledged: true }`. Every mutation validates the existing C04
same-origin browser session. Reads never create or regenerate a token.

Mount this dispatcher on the consuming fleet HTTPS listener alongside project
routes, supplying `{ environments: "/environments" }` in their links. It does
not start a listener or change the shipped per-project `--web` service.
`projectCounts()` returns an inventory-owned map: missing means unknown, and a
known zero is displayed as zero. Supply counts only from complete authenticated
inventory; transport success never depends on project readiness. Count-read failures
fall back to unknown after enrollment mutations, so inventory outages cannot
prevent revocation, connection reads or the environment list.

The Graphite list and connection dialog support keyboard focus containment,
Escape/close focus restoration, explicit clipboard success and manual fallback,
expiry cleanup and automatic current-session first-signal transitions. Creation
persists a name-only record. Closing clears the displayed secret and preserves
the record; reopening offers a fresh token rather than recovering the old one.
Tokens expire after ten minutes and are copied separately from
`gh-symphony agent setup --server '<configured-origin>'`, then pasted into the
hidden terminal prompt. Enrolled hosts resume with their saved identity;
regeneration never replaces an enrolled identity. Revocation ends management
access while local execution continues. Browser session expiry requires page
reload to renew the CSRF session; failed mutations are never automatically replayed.
Successful list refresh clears stale alerts and retry controls. Online connection
links use the project route’s `environment` filter. The revoked dialog does not
offer token regeneration; explicit replacement calls follow the enrollment
service’s transactional policy and never bypass the enrolled-identity guard.

Linux requires current-user systemd and linger for boot/logout operation; macOS
uses a login LaunchAgent. This UI does not install or validate native services.
[TC-35](../../e2e/scenarios/35-fleet-environments.md) records HTTPS, browser,
responsive and mutation verification separately from actual native OS acceptance.

## Runnable configuration contract (C23)

`loadRunnableFleetConfig(file)` from `@gh-symphony/fleet-control-plane/runtime` loads the separate fleet YAML file; it does not
read or alter a project's `WORKFLOW.md`. The production listener and CLI wiring are supplied in C23 (#1089). The
configuration contract is:

```yaml
publicOrigin: https://symphony.lan:4690
# Defaults: dataDir: ~/.gh-symphony-control-plane (expanded from the service user's home)
#           bindAddress: 127.0.0.1
#           port: 4690
dataDir: /home/operator/.gh-symphony-control-plane
bindAddress: 127.0.0.1
port: 4690
transport:
  mode: tls
  certFile: ./tls/server-chain.pem
  keyFile: ./tls/server-key.pem
  # caFile: ./tls/private-ca.pem  # optional TLS CA material
```

TLS file paths resolve relative to the YAML file, while `dataDir` must be
absolute. Unknown fields, duplicate YAML keys, invalid ports and non-HTTPS
origins are rejected. Only literal loopback, RFC1918 IPv4 or IPv6 ULA binds are
supported; wildcard/public binds and DNS bind names are rejected. Port conflicts
must fail rather than select another port.

For a trusted local reverse proxy terminating HTTPS, use
`transport: { mode: trusted-proxy }`, with `bindAddress` restricted to
`127.0.0.1` or `::1`. The configured `publicOrigin` remains the externally visible
HTTPS origin. The operator must restrict access to the proxy to the private
network, preserve the public host/origin, and prevent bypass of the HTTPS
boundary. This first release has no human login: network access grants operator
access. Agent clients must trust the private CA separately; CA configuration is
not a substitute for agent enrollment/session authentication.

## Production listener and lifecycle (C23)

The `/runtime` entry keeps transport/YAML out of pure service consumers.
`startFleetServer(file)` composes enrollment, sessions, observations, lifecycle
commands, bounded reads and Environments/Projects/Runs pages on one private
listener. It returns an idempotent asynchronous `close()` method.
`runFleetControlPlane(file)` adds foreground SIGINT/SIGTERM handling and emits a
single JSON `fleet-ready` event after successful bind and recovery. `GET /healthz`
returns `{"status":"ready"}`. All requests, including health, require the Host
header of the configured public origin. Behind a proxy, preserve that Host and
the browser Origin; arbitrary forwarded identity headers are never trusted.

Browser mutations require the configured Origin and the session CSRF token
(header for JSON, hidden field for command forms). Agent endpoints reject browser
cookies/Origin and require their own bearer credential, derived enrolled agent
identity and exclusive session. Browser JSON/form and unauthenticated enrollment
bodies are capped at 16 KiB. Browser duplicate fields are rejected; agent bodies
use the protocol JSON parser semantics, with other agent bodies capped at 4 MiB.
No permissive CORS headers are emitted. Empty inventories
are accepted for the first authenticated signal; the separate project identity
allocation route (#1061) is not added here.

No port fallback is attempted. Storage permissions, TLS files/certificate errors
and bind failures stop startup with diagnostics. Recovery happens only after the
bind succeeds, so a conflicting startup cannot expire the running listener's
sessions. Shutdown cancels long polls, stops accepting requests, drains handlers
(with a five-second connection deadline, including unfinished TLS handshakes) and closes SQLite before returning.
Restart preserves environments and invalidates prior sessions; agents reconnect
using their saved enrollment credential. Stop the process and wait for exit
before copying the database for backup.

C23's [TC-36 production subprocess scenario](../../e2e/scenarios/36-fleet-listener.md)
runs the built CLI, real HTTPS/SQLite, actual CLI agent setup and first signal,
restart, shutdown and trusted proxy. Its native service manager is an independent
OS peer, not a native-supervision acceptance claim. Run
`node e2e/fleet-listener-e2e.mjs` and `node e2e/fleet-listener-mutations.mjs` after
building, or `bash e2e/run-fleet-listener-e2e.sh` for Linux Docker. Report host OS
and container evidence separately. Completed empty current-session inventories
show zero projects; incomplete inventories remain unknown.

## Project identity allocation (#1061)

`POST /api/v1/agents/projects/identify` accepts an authenticated agent envelope
and `localProjectIds` (0–100 unique nonblank IDs, each at most 4096 UTF-8 bytes).
The response echoes the envelope and returns `projects` as `ProjectIdentity`
records. Server UUIDs are scoped to environment and enrollment generation;
repeated requests and session reconnect preserve the mapping. The bearer
credential and current session are verified in the allocation transaction.
Allocation neither refreshes heartbeat expiry nor marks the environment online.
Foreign, revoked, expired and superseded identities fail closed. Existing
unpublished-mapping capacity and observation validation remain authoritative.
The default CLI resolver calls this route with the active foreground session.
`node e2e/agent-allocation-installed.mjs` exercises a clean production install
against the actual HTTPS fleet listener, with no fixture UUID map.
