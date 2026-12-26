# TC-29: OTLP lifecycle and safe diagnostics (H/I)

## Setup

Run `pnpm build`, then `node e2e/otlp-lifecycle-contract.mjs` locally, or
`./e2e/run-otlp-lifecycle-e2e.sh` for the isolated Docker run and all eight probes.
The fixture creates temporary project state, an empty file tracker, a real
HTTP control-plane listener and a local receiver. Explicit injection enables
the built owned pipeline; default production startup still rejects enablement.
The audited CLI also verifies normal YAML-enabled startup through H's existing
capability input. Clean production tarball installs are covered separately by
the CLI package audit; this loopback fixture is not Epic Collector dogfood proof.

## Steps

1. Verify enabled startup rejects unsupported capability and disabled startup
   constructs no pipeline.
2. Start the injected Logs/Metrics pipeline, commit status and append a durable
   event. The receiver returns a permanent failure with a secret-like body.
3. Disable policy; reload, then read `/api/v1/state` with bearer authentication.
   Verify applied enablement remains true, pending disable/restart is visible,
   construction occurs once, and exporter degradation leaves `lastError` null.
4. Reload an invalid credential-bearing endpoint. Verify last-known-good workflow
   and unchanged applied/pending status. Repeat the tick and verify a single warning
   and the same one-line HTTP lastError.
5. Revert to startup policy; verify pending clears and secret sentinels from
   credentials/receiver/invalid URLs are absent from HTTP output and diagnostics.
6. Shutdown and verify the shared telemetry operation completes in five seconds
   (100 ms measurement tolerance).
7. Start a separate empty file-tracker project through the built CLI with YAML
   enablement, then query JSON status. Verify the CLI supplies production capability,
   applied enablement is true, coordination remains healthy and credentials stay absent.
8. Plant each forbidden condition and require failure after its reached marker:
   `--probe=duplicate-reload` adds a duplicate warning after the second invalid tick.
   `--probe=pending-disable` discards the applied owner before the disable reload;
   `--probe=secret-diagnostic` writes a credential sentinel into persisted status.
   `--probe=cli-capability` removes applied enablement from the CLI result.

## Expected

The normal run prints `OTLP H/I lifecycle contract passed`. Every named assertion
prints `reached:` before evaluation. Each probe fails with `AssertionError` after
its matching marker. The Docker runner checks the marker and assertion failure for every probe.

Real-provider unit fixtures separately verify both concurrent flushes start,
abort pending requests and clear timers within the same five-second deadline;
service fixtures verify SDK graph exclusion and post-append publication.

## Cleanup

The contract closes both HTTP servers, shuts down providers and removes its
own temporary directory. The Docker runner removes its isolated Compose project
and image. An unavailable unattended-worker Docker prerequisite is accepted only
when the runner's preflight returns status 69, as documented in AGENT_TEST.md.

#1053 adds real bundled doctor text/JSON checks with credential-bearing endpoint
environment values: fixed endpoint remediation must appear and endpoint/header
credentials must remain absent. `doctor-secret` and `doctor-reason` probes reach
and fail those assertions. Unit parity cases also cover SDK-free ownership, finite
scalar resources and reserved instance identity; existing disabled and worker SDK
package guards remain required.

## Ambient OTEL resource isolation (#1096)

The same runner verifies enabled startup with a foreign ambient service name and
reloads with instance identity, empty/malformed resource lists, secret-like keys,
and 20 Kubernetes attributes. Each keeps valid workflow state and enabled export,
with key/reason diagnostics and no canary values in HTTP status. Installed CLI
doctor text and JSON also show the discard. The `ambient-resource` and
`ambient-doctor` probes plant forbidden output/state and must fail after their
reached markers.
