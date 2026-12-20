# TC-37 — authenticated project identity allocation (#1061)

Layers: Integration, Execution, Configuration, Coordination.

After `pnpm build`, run `node e2e/agent-allocation-installed.mjs`. The runner
packs the CLI, installs with `npm install --omit=dev --ignore-scripts` outside
the checkout and uses that installation's CLI and agent entry with the actual
private HTTPS fleet listener, C04 enrollment, C05 sessions and C06 SQLite.
Only OS service supervision is simulated. No UUID resolver/map is injected.

The C23 regression asserts zero-project first signal and fleet restart/reconnect.
TC-37 then registers a prepared folder through `agent project add`, restarts the
actual agent/fleet, verifies its canonical path in published inventory, repeats
allocation to verify the same server UUID, and rejects a foreign session with 401. Each assertion prints `reached:` before validation. `C23_PLANT` with any of
these names plants a forbidden observed outcome and must exit nonzero:

- `allocation CLI registration`
- `allocation installed CLI publishes registered folder`
- `allocation repeat preserves server UUID`
- `allocation foreign session rejected`

For faster probes use `C1061_ALLOCATION=1 C23_PLANT='<name>' node
e2e/fleet-listener-e2e.mjs` against the same built artifacts. Additionally,
changing the bundled outbound allocation route to an absent route must fail the
installed registered-folder assertion; restore the artifact afterwards.

Service tests `fleet-control-plane/src/project-identities.test.ts` cover two
independently enrolled environments with the same local ID, invalid credentials,
foreign/expired/superseded sessions, reconnect, revocation, request bounds and
strict foreign/duplicate identity validation. C06 observation tests additionally
cover cumulative unpublished capacity, rollback, generation replacement and
restart. Agent inventory tests guard malformed/foreign identity rejection and
canonical local removal/alias authority. These are complementary evidence, not
claims that the installed scenario covers two native machines.

Epic #983 registered-project integration evidence comprises the installed
scenario plus service/publisher tests. Native macOS LaunchAgent and Linux systemd
lifecycle/isolation acceptance remain separate release gates. Linux Docker
confirmation runs the allocation variant through the C23 runner with
`C1061_ALLOCATION=1 bash e2e/run-fleet-listener-e2e.sh`; its production image uses
the bundled CLI rather than a new npm installation. Run the clean installation
scenario separately on the host. Preflight 69 is the documented unattended-worker
Docker exception, not a passed container test.
