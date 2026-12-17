# Install Infralynx on the isolated K3s cluster

This procedure targets the approved personal test environment. Run the PowerShell steps on the deployment workstation and the Linux commands on the configured Pi. No application, database or cache service needs to run on Windows. Use only synthetic data. There is no validated migration from an existing NetBox installation.

## Prerequisites

- On Windows, use PowerShell 7, Git, OpenSSH, tar, Node.js 24.14 or newer in the 24 series and pnpm 11.25.0. Use an existing verified SSH host key. Do not disable host verification.
- On the configured Pi, use an ARM64 Linux installation with K3s, Docker, Node.js 24.14+, Bash and sudo. The renderer targets the node labeled `kubernetes.io/hostname=<target-node>` for images imported into its local containerd store. The test database needs a 2 GiB `local-path` volume. The base images and locked dependencies require outbound download access.
- The scripts check the Pi hostname and namespace label. They operate on `infralynx-test`. The operator runs the administrative client locally on the Pi. The kubeconfig stays there and the deployed pods do not mount service-account tokens.

## Build and launch

From the project root in PowerShell, run the read-only preflight. Enter passwords only at the interactive SSH and sudo prompts. Confirm the expected Pi, Ready nodes, storage class and namespace before deployment.

```powershell
# Run from the repository root and supply the target inventory.
$env:INFRALYNX_WORKSTATION = $env:COMPUTERNAME
$env:INFRALYNX_HOST = Read-Host 'Exact Linux management hostname'
$env:INFRALYNX_NODE = Read-Host 'Kubernetes hostname label for the image node'
$env:INFRALYNX_LAN = Read-Host 'Management server private IPv4 address'
$env:INFRALYNX_SSH = Read-Host 'SSH user@host'
node tools/pi.ts check
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm test
pnpm build
```

Deploy the standalone application and run its cluster tests. No reference checkout is required.

~~~powershell
$tag = 'test-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-arm64'
node tools/pi.ts bundle infralynx $tag
if ($LASTEXITCODE) { throw 'Bundle failed' }
tar.exe -tf "artifacts/infralynx-$tag.tar.gz"
node tools/pi.ts run infralynx $tag
~~~

The Windows helper verifies the transferred archive digest. The Pi validates the manifests with a server dry run, creates the dedicated namespace if needed, generates credentials if missing, builds ARM64 images and imports them directly into K3s. It applies migrations before starting Node. The verifier uses a separate image with Chromium.

The application log is saved as `artifacts/infralynx-<tag>.log`. Keep each tag unique. See [Build](BUILD.md) for the optional upstream checkout. Include the isolated reference image only by appending `--with-baseline` to the bundle command. The separate comparison stage on the Pi uses `node deploy/pi.ts compare <tag>` from the matching extracted directory after `sudo -v`. A difference exits nonzero. Its outcome is independent of the application's rollout.

## Access and verification

The service is a private ClusterIP. The optional LAN endpoint is http:// followed by the configured private IPv4 address and port 8300 during the 24-hour lifetime of the transient `infralynx-test-forward` systemd unit. HTTP is unencrypted. Use only the dedicated test credentials on the trusted network. A restart of the Pi or the forwarded pod may interrupt access.

The test username is `admin`. The operator manages its password in the namespace Secret `infralynx-test-config` under `ADMIN_PASSWORD`. Keep credentials out of command history, chat, logs and version control. Do not reuse a production password.

### View or change the local administrator password

Use a private, unrecorded SSH terminal on the configured Pi with an approved sudo session. Start in the extracted release directory. The [password helper](deploy/admin-password.ts) uses only the project namespace. Do not include a password on the command line.

```sh
export INFRALYNX_HOST="$(hostname)"
sudo -v
node deploy/admin-password.ts check
node deploy/admin-password.ts change
```

The check validates the patch on the server without saving it. The change command prompts twice without echoing input. Use a unique 16 to 256 character password. On success it updates only the administrator password, restarts the application and waits for the rollout. The database, API tokens and cache credentials are preserved. Existing browser sessions no longer match the new session key. Allow the port forward to reconnect and sign in again as `admin`.

To retrieve the current password privately, use `node deploy/admin-password.ts show` in place of the change command. This prints the password on the terminal. Close the terminal and clear its scrollback afterward. Never redirect this output to a file or run it in CI.

If the password was saved and the rollout failed, check the deployment events in the project namespace. After resolving the rollout issue run `sudo k3s kubectl -n infralynx-test rollout restart deployment/infralynx` and wait for the rollout. The stored password applies on the new pod. For a standalone deployment see [Compose password changes](docs/PORTABLE.md#change-the-local-password).

### Renew access

To renew a stopped LAN forward, run these commands in the extracted application folder on the Pi. The helper only binds the Pi's home LAN address.

~~~sh
sudo -v
export INFRALYNX_HOST="$(hostname)"
read -rp 'Private IPv4 address: ' INFRALYNX_LAN
export INFRALYNX_LAN
node deploy/pi.ts access
~~~

Check the deployment directly on the Pi.

```sh
sudo k3s kubectl -n infralynx-test rollout status deployment/infralynx --timeout=180s
sudo k3s kubectl -n infralynx-test get pods,svc,jobs,pvc
sudo k3s kubectl -n infralynx-test get deployment/infralynx -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
sudo k3s kubectl -n infralynx-test exec deployment/infralynx -- node -e 'fetch("http://127.0.0.1:3000/health/ready").then(async r=>{console.log(r.status,await r.text());if(!r.ok)process.exitCode=1})'
sudo systemctl is-active infralynx-test-forward.service
```

If the LAN forward is inactive, an operator on the Pi can check the app through a loopback-only port forward. Leave the following process active only while needed and stop it with Ctrl+C.

```sh
sudo k3s kubectl -n infralynx-test port-forward --address 127.0.0.1 service/infralynx 8301:3000
```

For an encrypted connection from the personal Windows PC, open a separate terminal, run the following command, then visit [the local tunnel](http://127.0.0.1:8301/). This forwards traffic without installing any application services on the PC.

```powershell
ssh.exe -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -N -L 127.0.0.1:8301:127.0.0.1:8301 $env:INFRALYNX_SSH
```

## Backup and recovery

These are proposed operator procedures for the test database. A successful recovery drill has not been established. The local-path volume is tied to a node. Keep a protected backup before upgrades and retain existing images and the credential Secret. Neither the Valkey session cache nor the reference test database is a durable backup.

Run the following in Bash on the Pi while no test writes or migrations are running. This creates a private PostgreSQL archive, validates that its table of contents can be read and computes its checksum. Store a separate encrypted copy in an approved backup location before relying on it.

```bash
set -euo pipefail
umask 077
backup="$HOME/infralynx-$(date -u +%Y%m%dT%H%M%SZ).dump"
sudo k3s kubectl -n infralynx-test exec deployment/infralynx-db -- pg_dump -U infralynx -d infralynx -Fc --no-owner > "$backup"
test -s "$backup"
sudo k3s kubectl -n infralynx-test exec -i deployment/infralynx-db -- pg_restore --list < "$backup" > /dev/null
sha256sum "$backup" > "$backup.sha256"
```

Restore only to a fresh database. In the same shell, check available storage first and use a unique name. The active application continues using its original database.

```bash
sha256sum -c "$backup.sha256"
restore_db="infralynx_recovery_$(date -u +%Y%m%d%H%M%S)"
sudo k3s kubectl -n infralynx-test exec deployment/infralynx-db -- createdb -U infralynx "$restore_db"
sudo k3s kubectl -n infralynx-test exec -i deployment/infralynx-db -- pg_restore -U infralynx -d "$restore_db" --single-transaction --no-owner --no-privileges < "$backup"
sudo k3s kubectl -n infralynx-test exec deployment/infralynx-db -- psql -X -U infralynx -d "$restore_db" -c 'SELECT path, count(*) FROM infralynx.objects GROUP BY path ORDER BY path'
```

Compare counts, migration digests and representative records with the source before considering any cutover. The archive does not include the cluster Secret. Keep account and access recovery separate. Do not restore over an existing database.

## Rollback and shutdown

If a rollout fails, inspect the current and previous deployments. Roll back only when the previous image still exists on the selected node and its migrations are compatible with the active schema. Otherwise stop writes, restore separately and verify the matching image and schema before switching.

```sh
sudo k3s kubectl -n infralynx-test rollout history deployment/infralynx
sudo k3s kubectl -n infralynx-test rollout undo deployment/infralynx
sudo k3s kubectl -n infralynx-test rollout status deployment/infralynx --timeout=180s
```

To close LAN access early, stop the temporary forwarding unit. To pause only the application, scale its deployment to zero. Restart by scaling it to one. The database and volume remain intact.

```sh
sudo systemctl stop infralynx-test-forward.service
sudo k3s kubectl -n infralynx-test scale deployment/infralynx --replicas=0
```

Full removal of the namespace can delete its local volume. Treat removal as a separate destructive operation requiring express authorization and a verified backup. See [configuration](CONFIGURATION.md), [build instructions](BUILD.md) and [known differences](KNOWN_DIFFERENCES.md) for limitations.
