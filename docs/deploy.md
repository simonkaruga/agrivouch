# Deploying Agrivouch

This guide puts Agrivouch on one Linux server with Docker. The stack has four containers: the database (PostgreSQL with PostGIS), the API, the web app (nginx), and a nightly backup job.

## 1. Server

- Ubuntu 22.04 or 24.04, 2 vCPU, 4 GB RAM and 40 GB disk is enough for a pilot.
- A domain name pointing at the server, for example `app.agrivouch.com`.
- Docker Engine and the Compose plugin: https://docs.docker.com/engine/install/ubuntu/

## 2. Get the code and configure it

```bash
git clone https://github.com/simonkaruga/agrivouch.git
cd agrivouch
cp .env.example .env                  # database password and web port
cp backend/.env.example backend/.env  # API secrets
```

Generate a fresh value for each secret, and paste it into the two `.env` files:

```bash
openssl rand -base64 32
```

| File | Variable | Value |
|---|---|---|
| `.env` | `POSTGRES_PASSWORD` | a generated value |
| `backend/.env` | `JWT_SECRET`, `LEDGER_SIGNING_KEY`, `DATA_ENCRYPTION_KEY` | a different generated value each |
| `backend/.env` | `CORS_ORIGINS` | `https://app.agrivouch.com` |

**Keep `DATA_ENCRYPTION_KEY` and `LEDGER_SIGNING_KEY` safe and backed up.** Without the first, encrypted national IDs cannot be read. Without the second, the ledger cannot be verified. Never change them on a running system.

## 3. Start

```bash
docker compose up -d --build
docker compose ps                       # all services "running"/"healthy"
curl -s localhost/ready                 # {"status":"ok","db":"ok"}
```

The API applies database migrations automatically every time it starts.

## 4. First data

Demo organisation and logins (optional, for training and demos):

```bash
docker compose exec api node src/db/seed.js
```

This creates `admin@agrivouch.com / Admin1234!`, `jane@agrivouch.com / Field1234!` and the platform admin `platform@agrivouch.com / Platform1234!`. **Change these passwords** before giving anyone access.

For a real client, register their organisation from the web app's sign-up, or ask the platform admin to create it.

## 5. HTTPS

Put Caddy in front of port 80. It gets and renews certificates automatically. Change `WEB_PORT=8080` in `.env`, then install Caddy and use this `/etc/caddy/Caddyfile`:

```
app.agrivouch.com {
  reverse_proxy localhost:8080
}
```

```bash
docker compose up -d && sudo systemctl reload caddy
```

## 6. Backups and restore

The `backup` container writes a compressed dump to `./backups` every 24 hours and keeps 14 days. Copy that folder off the server (for example with `rclone` to cloud storage) so a lost server does not lose data.

To restore:

```bash
docker compose stop api
docker compose exec -T db pg_restore -U agrivouch -d agrivouch --clean --if-exists < backups/agrivouch-YYYYMMDD-HHMM.dump
docker compose start api
```

## 7. Upgrades

```bash
git pull
docker compose up -d --build
```

Migrations run on start. Take a manual backup first for major upgrades:

```bash
docker compose exec backup sh -c 'pg_dump -h db -U agrivouch -d agrivouch -Fc -f /backups/pre-upgrade.dump'
```

## 8. Health and logs

- `GET /health`: the API process is up.
- `GET /ready`: the API can reach the database.
- `docker compose logs -f api`: structured JSON request logs.
- `GET /api/ledger/verify` (as an admin or compliance manager): proves the organisation's record history has not been altered.
