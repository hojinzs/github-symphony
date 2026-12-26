# TC-38 — Fleet dogfood release gate (#1025, Epic #983)

This is cross-layer acceptance for Configuration, Coordination, Execution,
Integration and Observability. Fleet management remains a repository extension
to Symphony. It adds no scheduling policy or deployment mode.

## Installed acceptance

Use the same clean candidate on macOS and Linux with Node 24, npm, Git and
OpenSSL. Run `pnpm build` first. Save stdout, exit status, revision, OS,
Node version and CLI entry digest for each run. Retain only sanitized evidence.

```bash
set -euo pipefail
C21_DOGFOOD=1 node e2e/agent-allocation-installed.mjs
```

The TC-37 installer packs the CLI once and runs two foreground instances from
that production installation. TC-36 supplies the private HTTPS listener, TLS
trust, first enrollment, zero-project signal and isolated setup OS peer.
The second agent enrolls over HTTPS using a separate credential, registry and
runtime directory. The two instances share a test filesystem so the same
canonical folder yields exactly the same local ID. This intentionally exercises
the shared folder lock. These are two environments on each host, not a WAN test.

1. Register two prepared folders and a folder without a workflow on A. Register
   the first folder on B. Require four schema-validated observations and distinct
   aggregate IDs. Verify disabled Start and HTTP 409 on a direct form submission.
2. Start A through the browser form. Check the command result separately from
   the agent observation. A dispatches the local file-tracker issue using the
   seed clone hook and stub worker. B sees an unverified lock owner and cannot
   count A's process as its own. The second project stays stopped.
3. Kill the fleet listener during the run. Reopen its database through a new
   listener. Require observations from both agents after restart, the same
   process identity and the same active run. Inspect Stop without submitting,
   then confirm and require verified shutdown and lock release on both sides.
4. Remove the second project's hook. Require a failed start with a diagnostic,
   unchanged workflow bytes and no process. Allow the full 60-second observation
   deadline. Success prints the C21 JSON report with 32 reached assertions.
   A nonzero exit fails the gate even if earlier assertions passed.

Run `bash e2e/run-fleet-dogfood-e2e.sh` separately. This uses the bundled CLI
and compiled stub in isolated Linux Docker. Its result covers neither clean npm
installation nor a native service manager.

## CP and operator evidence

Run the following complementary scenarios from the same build. Each uses
the production component under test. See its scenario for peer boundaries.

```bash
set -euo pipefail
for scenario in management-agent-contract expected-target-stop bounded-read-contract \
  agent-{transport,executor,setup}-e2e \
  fleet-{enrollment,observations,commands,reads,projects,command-ui,runs,environments}-e2e
do
  node "e2e/$scenario.mjs"
done
```

| CP    | Evidence                                                                                                                                                   | Walkthrough |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 01–04 | TC-38, management-agent-contract and fleet-observations cover scoped IDs, aliases, invalid folders, simultaneous ownership and duplicate starts.           | 1, 2        |
| 05–07 | TC-38, agent-transport, fleet-projects, fleet-commands and agent-executor cover stale totals, offline admission, claim deadlines and lost results.         | 4, 5        |
| 08–09 | expected-target-stop, agent-executor, fleet-commands and fleet-command-ui cover replacement processes, lock release, unknown outcomes and audited closure. | 3, 5        |
| 10–11 | agent-transport and fleet-enrollment exercise receipt time, ordering, session fencing, token reuse, incorrect credentials and revocation.                  | 4, 7        |
| 12    | bounded-read-contract, fleet-reads and fleet-runs exercise containment, missing streams, byte limits, rotation and historical display.                     | 6           |
| 13–15 | TC-38, management-agent-contract and fleet-observations exercise remediation, local revocation and credential filtering.                                   | 2, 7        |
| 16–17 | TC-36, agent-transport, fleet-projects and fleet-observations exercise origin checks, protocol refusal and overlap warnings.                               | 2, 8        |
| 18–19 | fleet-commands and agent-executor cover lost claims, stale ownership and replay after effects.                                                             | 2, 5        |
| 20–21 | fleet-environments and TC-36 cover regeneration, pending enrollment and empty inventory.                                                                   | 9           |
| 22–23 | agent-setup and both native suites below cover retry, startup limits, ownership conflicts and process isolation.                                           | 10          |

Run the actual Chromium checks in [command UI](34-fleet-command-ui.md),
[runs](34-fleet-runs.md) and [environments](35-fleet-environments.md).
Include keyboard focus, cancel and return, status text independent of color,
historical log state and reopening a pending connection without recovering
its token. Follow the [approved walkthroughs](../../docs/designs/2026-10-04-control-plane-management-agents-design.md#screen-inventory-and-walkthrough-criteria)
for operator sign-off.

## Native gate

On a dedicated Linux user account without an existing agent unit, run both
[systemd checks](31-linux-agent-user-service.md). Require real cgroup v2
readback, a user manager and a run with linger disabled.

```bash
node e2e/linux-agent-service-e2e.mjs --native &&
  node e2e/run-linux-agent-service-probes.mjs --native
```

In a macOS GUI session run
`bash e2e/run-macos-agent-service-e2e.sh` for the
[LaunchAgent checks](31-macos-agent-service.md). Require a different project
process group and a responsive project endpoint. Both native fixtures supply
independent command peers. Require the same managed process through service
stop, restart and uninstall, retained registration and journal, and a rejected
foreground conflict. Never infer isolation from detached spawning.

**Release decision.** Hold on a missing, failed or skipped check. Require
the repository checks, installed runs, Docker, supporting scenarios, browser
checks and both native suites above. Separately record a supervised logout
and login on a dedicated Mac with the agent installed. Verify that the job
returns at GUI login with its saved enrollment and allowlist. Session teardown
has no project survival guarantee. Record the operator's walkthrough verdict
against the candidate revision before release. Passing automated checks alone
does not authorize deployment.

## Evidence for #1025

Tested the CLI from base `cb2b1a618bea86b34233c986bcbcbbc5201fe70b`
with this test-only change on 2026-12-25. The CLI entry SHA-256 was
`b3af13435d599164de33a3b30cfd90f65a59836fb6e3fae633d8e2056e280da6`.
This digest identifies the entry file only. Rerun against each release candidate.

| Environment                                          | Observed result                                                                                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Darwin 27.3.0, Node 24.18.0                          | Clean install passed 32 assertions. Native launchd passed process-group, endpoint, unexpected-exit and retention checks plus five negative probes.           |
| Ubuntu 26.04 arm64 VM, kernel 7.0.0-28, Node 24.18.0 | Clean install passed 32 assertions. Actual systemd 259 user manager with linger off passed cgroup v2, survival and retention checks plus 18 negative probes. |
| Linux Docker                                         | Bundled CLI passed the two-agent scenario. Service supervision was simulated.                                                                                |
| macOS supporting scenarios                           | All 14 commands above and all three Chromium checks passed. Eight planted forbidden observations failed their named TC-38 assertions.                        |

**Release held** pending supervised Mac logout/login and operator walkthrough
sign-off. Neither was performed during unattended acceptance.
