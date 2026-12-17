# Run Infralynx with Docker Compose

Use a separate test installation on each Linux server. From the repository root, Docker Compose builds the app using Node 24 and the pinned pnpm lockfile, then runs PostgreSQL 17 and Valkey 8. There is no dependency on Kubernetes, a pre-rendered manifest or a private image registry. The build needs access to the public base images and package registry. Docker uses the host architecture.

Only the app publishes a port, at `127.0.0.1:8300` by default. The database and cache share a private internal Docker network with the app. This profile uses local sign-in and HTTP on loopback. Keep it behind an SSH tunnel when accessing a remote server. External authentication requires an HTTPS origin and a separate TLS configuration.

## 1. Create local settings and secret files

Use a current Docker Engine with the Compose v2 plugin, a POSIX shell and OpenSSL. Keep the same checkout directory or Compose project name between upgrades so Docker reuses the database volume. Run the following once, on the server, as the account that will run Compose. It refuses to replace an existing `.env` and prompts for an administrator username.

```sh
(
  set -eu
  umask 077
  test ! -e .env || { echo 'Existing .env found. Keep your current configuration.' >&2; exit 1; }
  printf 'Administrator username: '
  read -r operator </dev/tty
  case "$operator" in ''|*[!a-zA-Z0-9_.-]*) echo 'Choose a simple username.' >&2; exit 1;; esac
  directory=$(mktemp -d "$HOME/.infralynx-secrets.XXXXXXXX")
  chmod 700 "$directory"
  for name in db_password cache_password admin_password api_token read_token
  do
    openssl rand -hex 32 > "$directory/$name"
    chmod 444 "$directory/$name"
  done
  printf 'INFRALYNX_SECRETS_DIR="%s"\nINFRALYNX_ADMIN_USERNAME=%s\nINFRALYNX_PORT=8300\n' \
    "$directory" "$operator" > .env
)
```

The private directory must stay mode `0700`. File-based Compose secrets use bind mounts. Mode `0444` lets different non-root container users read the individually mounted files without granting other host users access through the parent directory. Keep the files outside the checkout. Protect their backups and limit access to the Docker daemon.

Alternatively, copy [the configuration template](../.env.example) to `.env` and set the absolute directory path, chosen username and optional port there. Provision five separate random 64-character hexadecimal values, one per file. Use `admin_password` for browser login, `api_token` for operator API access and `read_token` for read-only API access. The services consume `db_password` and `cache_password` internally. Do not put secret values in `.env`, command arguments or Git.

## 2. Build, start and verify

```sh
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8300/health/ready
```

Expect three healthy services and `{"status":"ok"}`. The app applies database migrations before serving requests. Readiness checks both the database and cache. If startup fails, inspect `docker compose logs --tail=80 app database cache` locally. Check secret mount permissions, port availability and database initialization before retrying.

On the same machine, open [the local app](http://127.0.0.1:8300/). To use a remote server, verify its SSH host key through a trusted channel first. From your workstation, replace `user@server` with your SSH destination and keep this session open.

```sh
ssh -o StrictHostKeyChecking=yes -N -L 127.0.0.1:8300:127.0.0.1:8300 user@server
```

Open the same loopback URL. Use the username in `.env` and retrieve `admin_password` through your private credential manager or secure file viewer. Confirm you can open the inventory. If you choose a different `INFRALYNX_PORT`, use that port consistently in the URL, readiness check and both ends of the tunnel.

## 3. Optional demonstration inventory

For a disposable test installation, run the explicit seed command once. It writes to the main inventory and persists in PostgreSQL. An empty database receives 189 base objects plus 16 topology records across three documentation networks. A marker prevents subsequent runs from resetting edits. Existing address overlaps can reduce these counts.

```sh
docker compose exec -T app sh -ec '
  PGPASSWORD="$(cat /run/secrets/db_password)"
  export PGPASSWORD ALLOW_DEMO_SEED=true
  node dist/demo.js
  node dist/demo-topology.js
  exec node dist/demo-branches.js
'
```

Open the IP map to check the fictional sites and addresses. No demonstration data is installed by default.

## 4. Preserve data and test a restore

`docker compose down` stops the stack and retains the named `db_data` volume. Avoid `down -v` and volume pruning. Valkey is ephemeral and restarting it ends browser sessions. Keep the original database password file. Replacing that file alone does not change the password in an initialized PostgreSQL volume.

Before upgrading, create a private dump outside the checkout and save it in protected storage. Keep the exact source revision and secret files separately.

```sh
umask 077
backup=$(mktemp "$HOME/infralynx.XXXXXXXX")
docker compose exec -T database pg_dump -U infralynx -d infralynx -Fc > "$backup"
docker compose exec -T database pg_restore --list < "$backup" > /dev/null
```

Test the dump in a **new, unused** Compose project on an available second loopback port. The commands below use a new database volume and never clear the running installation. Use the same source revision first.

```sh
project="infralynx-restore-$(date +%s)"
docker compose -p "$project" up -d --wait database
docker compose -p "$project" exec -T database pg_restore \
  --exit-on-error --no-owner -U infralynx -d infralynx < "$backup"
INFRALYNX_PORT=8301 docker compose -p "$project" up -d --build --wait
curl -fsS http://127.0.0.1:8301/health/ready
```

Sign in and verify known inventory records. Stop the restore project with `docker compose -p "$project" down`. After checking the backup, select the desired source revision in the original checkout and run `docker compose up -d --build --wait` to upgrade the original stack. Recheck readiness and sign-in.

## Change the local password

Use a password manager to create a fresh 64-character hexadecimal password. In the same protected secrets directory, replace only the contents of `admin_password`. Keep the parent directory at mode 0700 and the file readable by the container user. Recreate just the app so that it reads the new value.

```sh
docker compose up -d --no-deps --force-recreate --wait app
curl -fsS http://127.0.0.1:8300/health/ready
```

Sign in again. Keep the database and other credential files unchanged. The [K3s helper](../INSTALL.md#view-or-change-the-local-administrator-password) applies only to the isolated cluster deployment.
