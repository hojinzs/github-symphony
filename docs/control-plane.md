# Install and start the Control Plane

Use one fleet server and one outbound agent per Linux or macOS host. Each
agent runs as the ordinary user who owns the prepared project folders. The
server can share a host with an agent. Local `gh-symphony project` commands
and per-project `--web` on port 4680 continue independently.

**Restrict network access before starting.** Anyone who can reach the UI
has operator access. Allow only your workstation and managed hosts on the
private network. This release has no human login or OIDC. Keep the listener
off the public internet.

## 1. Install the same CLI on each host

Use Node.js 24+ with npm, a shell and curl. Leave existing project runtimes,
Git, credentials and `WORKFLOW.md` files on their hosts. Install
**@gh-symphony/cli 3.0.2 or later** on the server and each agent host.
Versions 3.0.1 and earlier lack project identity allocation. These commands
pin the first compatible release on both Linux and macOS.

```bash
node --version
npm install --prefix "$HOME/.local/symphony" --omit=dev --ignore-scripts @gh-symphony/cli@3.0.2
export PATH="$HOME/.local/symphony/node_modules/.bin:$PATH"
gh-symphony --version
gh-symphony control-plane run --help
gh-symphony agent setup --help
```

Repeat the PATH export in new terminals. **Upgrade the fleet server first.**
Verify readiness before updating agents. A newer agent with registered
folders exits against a server missing `POST /api/v1/agents/projects/identify`.
An empty first inventory alone cannot verify compatibility. Before replacing
an agent's binaries, stop its service. If the executable paths will change,
uninstall the old service while its definition still matches. Update the
saved paths and rerun setup with the same origin and registry.

## 2. Configure private HTTPS on the server

Example private DNS maps `fleet.lan` to the server's own `192.168.10.20`.
Substitute your name and address throughout. Obtain a server certificate
with that DNS subject alternative name from your private CA. Put the leaf
followed by intermediates in `server-chain.pem`, its matching private key in
`server-key.pem` and the public trust root in `private-ca.pem`. Keep the CA
signing key offline. From the directory containing these files, run these commands on first install.

```bash
umask 077
mkdir -m 700 "$HOME/fleet"
install -m 600 server-chain.pem server-key.pem private-ca.pem "$HOME/fleet/"
cat > "$HOME/fleet/control-plane.yaml" <<'YAML'
publicOrigin: https://fleet.lan:4690
bindAddress: 192.168.10.20
port: 4690
transport:
  mode: tls
  certFile: ./server-chain.pem
  keyFile: ./server-key.pem
YAML
gh-symphony control-plane run --config "$HOME/fleet/control-plane.yaml"
```

TLS paths resolve beside the YAML. The default data directory is
`~/.gh-symphony-control-plane` (0700), containing `fleet.sqlite` (0600).
Use an absolute, canonical, user-owned `dataDir` if your home has symlinked
parents. See the [complete YAML contract](configuration.md#fleet-runnable-configuration-c23)
and [storage rules](configuration.md#fleet-service-configuration-and-enrollment-c04).

**Alternative with a local HTTPS proxy.** Keep the same external origin.
Have the proxy terminate TLS on the private IP and forward all paths and
long polls to `http://127.0.0.1:4690`. Preserve Host including port, browser
Origin, cookies, CSRF and Authorization headers. Restrict backend access to
trusted local processes. Use this YAML in place of the direct TLS example.

```yaml
publicOrigin: https://fleet.lan:4690
bindAddress: 127.0.0.1
port: 4690
transport: { mode: trusted-proxy }
```

## 3. Check readiness and prepare agent trust

Leave the server in the foreground. Wait for the JSON `fleet-ready` event
after bind and recovery. Distribute **only the public CA certificate** to
the workstation and each agent host. Verify its fingerprint through a
trusted channel. Import it as a trusted authority in the operator's browser
or its system trust store. From each client with the CA in the current directory:

```bash
curl --fail --show-error --cacert private-ca.pem https://fleet.lan:4690/healthz
```

Expect `{"status":"ready"}`. Open <https://fleet.lan:4690/environments> without
certificate warnings. The server's optional `transport.caFile` cannot establish
client trust. Never disable TLS verification.

On each **fresh agent host**, create the [private JSON configuration](configuration.md#guided-agent-cli-configuration-c13)
before requesting a token. This uses the real executable paths on either OS.
For an existing installation, preserve the saved paths and identity and update
only the needed fields while stopped.

```bash
umask 077
mkdir -m 700 "$HOME/.gh-symphony-agent"
install -m 600 private-ca.pem "$HOME/.gh-symphony-agent/ca.pem"
node - "$(command -v gh-symphony)" <<'JS'
const fs = require('node:fs')
const home = fs.realpathSync(require('node:os').homedir())
const dir = home + '/.gh-symphony-agent'
const config = {
  version: 1, dataDirectory: dir, projectConfigDir: home + '/.gh-symphony',
  nodePath: fs.realpathSync(process.execPath), cliPath: fs.realpathSync(process.argv[2]),
  caFile: dir + '/ca.pem'
}
fs.writeFileSync(dir + '/config.json', JSON.stringify(config, null, 2), { flag: 'wx', mode: 0o600 })
JS
```

## 4. Connect a host

Choose the service path before enrollment.

- **Linux** requires systemd 254+, unified cgroup v2 and a reachable user
  manager. Check `systemctl --version`, `systemctl --user status` and
  `loginctl show-user "$(id -un)" -p Linger`. Without linger, expect login
  limits at boot and logout. If authorized, run `loginctl enable-linger "$(id -un)"`
  and check again. See [Linux requirements](configuration.md#linux-agent-service-adapter-c11).
- **macOS** requires a graphical login for the user's LaunchAgent. Check
  `launchctl print "gui/$(id -u)"`. Auto-start covers login only. Logout ends
  the session. See [macOS requirements](configuration.md#macos-agent-service-configuration-c12).

In **Environments**, select **Add environment**, name the host and choose
**Create environment**. Select the host OS. Use **Copy setup command** and
**Copy token** separately. Paste the single-use token at the hidden terminal
prompt only. Closing the panel keeps the environment and hides the token.
Reopen and choose **Generate new token** if lost or expired (ten minutes).
This invalidates the previous unused token.

```bash
gh-symphony agent setup --server https://fleet.lan:4690
gh-symphony agent service status
```

Setup checks prerequisites, enrolls, installs and starts the user service.
Enrollment can show **awaiting first signal** until the agent authenticates.
Wait for **Connection successful** and **No projects yet**. An unreported
inventory is still unknown.

For an unsupported manager or headless session, use **foreground mode**.

```bash
gh-symphony agent enroll --server https://fleet.lan:4690
gh-symphony agent run
```

Use Ctrl-C to stop foreground execution. To switch an enrolled, stopped agent
to supported native supervision, run `gh-symphony agent service install` then
`gh-symphony agent service start`. Install alone leaves it stopped.

## 5. Register two prepared folders locally

Only one process can own the registry. Stop the service first, even to list
folders. For foreground operation use Ctrl-C and substitute `agent run` for
service start.

After a quick restart, `agent run` may print
`{"state":"retrying","code":"session_conflict"}` even after a clean Ctrl-C.
Leave it running. It retries automatically and reports `online` once the old
session expires. If the conflict persists, check for another running agent
using the same identity.

```bash
gh-symphony agent service stop
gh-symphony agent project add "$HOME/projects/alpha"
gh-symphony agent project add "$HOME/projects/beta"
gh-symphony agent project list
gh-symphony agent service start
```

Substitute two real folders. Select **View projects** for that environment.
Verify both paths and their current observations. Registration grants local
management authority. It neither prepares a workflow nor starts a project.
Inspect invalid workflows locally. To withdraw access while stopped, use
`gh-symphony agent project remove <local-project-id>` with the ID from the
list. Removing a registration or choosing **Revoke agent access** in the UI
leaves local execution running.

## 6. Operate and recover

- **Server fails before ready.** Check the YAML for duplicate or unknown
  fields, an unavailable private address, bad key pair or unsafe storage.
  Free the selected port or update the bind and client-facing configuration
  together. There is no automatic port fallback. A 401 on health means to
  check the configured Host and port. For TLS errors verify DNS, SAN, chain,
  CA file and clock on each host.
- **Setup stopped after enrollment.** Check service status, stop any live
  agent, repair the prerequisite and rerun the same setup command against
  the saved origin. It resumes without a new token. An owner conflict during
  `agent run` means another writer holds the registry. Stop it normally.
  Never delete a lock or journal to force a retry.
- **Agent offline.** Check service status, HTTPS from that host and saved
  executable paths. On Linux inspect `journalctl --user -u gh-symphony-agent.service`.
  On macOS inspect `agent.stderr.log` in the agent data directory. For a
  stale LaunchAgent follow the [definition repair instructions](configuration.md#macos-agent-service-configuration-c12).
  Use `gh-symphony agent service restart` and verify a fresh inventory.
  Treat disconnected observations as historical. Check local process state
  before acting on an unknown command result.
- **Retire supervision.** Run `gh-symphony agent service stop` then
  `gh-symphony agent service uninstall`. This retains credentials, registrations
  and journal. Revoke access separately when retiring a host. Service stop,
  restart and uninstall must leave managed orchestrators running. Linux uses
  separate project units and cgroups. Process detachment alone cannot prove
  isolation. Machine shutdown and session teardown have separate consequences.

## 7. Back up and restore

Pause management commands and reconcile outstanding effects. Stop the agents.
Send Ctrl-C or SIGTERM to the fleet server and wait for exit before copying
SQLite. Keep an encrypted, access-controlled snapshot of each host separately.
For the default paths, set `BACKUP` to a fresh private directory on encrypted
storage and run the appropriate command on each host.

```bash
umask 077
mkdir -m 700 "${BACKUP:?set a new host-specific backup path}"
# Server
tar -czf "$BACKUP/server.tgz" -C "$HOME" fleet .gh-symphony-control-plane
# Agent
tar -czf "$BACKUP/agent.tgz" -C "$HOME" .gh-symphony-agent
```

Include any external TLS files, proxy configuration or custom data paths.
Keep `registry.json` (credential and registrations), `commands.json` (journal)
and config together. Back up project folders and runtime state independently.

Restore matching snapshots with both processes stopped, under the original
owners at the same canonical paths. Preserve directory mode 0700 and private
file mode 0600. Keep the originals isolated and never start two copies of an
identity. Review revocations and command effects since the snapshot before
allowing access. A stale journal can lose evidence of a completed action.
If identity is lost or compromised, revoke it and enroll a fresh environment.
Restart the server with the same YAML, check health, then start agents one at
a time. Sessions renew from saved credentials. Verify registrations and fresh
inventory before resuming management.

## Verify on a clean host

Run steps 1–5 with new user state. Check that a second server on the occupied
port fails and the original stays healthy. Reopen a pending environment and
regenerate its token. Confirm zero inventory, then two folders, then repeat
the checks after a stopped backup and restart. On disposable native hosts
only, verify a second foreground writer fails and compare a managed project's
PID and start time before and after service restart, stop and uninstall.
Check Linux cgroup separation and linger, and macOS logout and login separately.

### Maintainers only — verify a source checkout

To test a local build separately from the registry install, use pnpm 9.15.9
and run these commands from a directory where you can create a fresh checkout.

```bash
git clone https://github.com/hojinzs/github-symphony.git
cd github-symphony
pnpm install --frozen-lockfile
pnpm build:cli
node e2e/agent-allocation-installed.mjs
```

[TC-37](../e2e/scenarios/37-agent-project-allocation.md)
uses a clean npm install, HTTPS, SQLite, one registered folder and restart.
Its service manager is simulated. Record native macOS, native Linux and
container results separately.
