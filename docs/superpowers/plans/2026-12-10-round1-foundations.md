# Round 1: Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the existing Agrivouch codebase safe to build on and deploy. That means no crashes on bad input, no data leaking between organisations, versioned migrations, hardened authentication, an append-only hash-chained event ledger, every page reachable, automated tests, Docker deployment and CI.

**Architecture:** Express modular monolith (`backend/src/modules/mNN_*`) on PostgreSQL. `app.js` builds the app and `server.js` listens, so tests can import the app. Tests use `node:test` and `supertest` against a disposable `agrivouch_test` database rebuilt from migrations. The frontend stays React and Vite, with vitest smoke tests.

**Tech Stack:**
- Node 20+ (ES modules), Express 5, pg
- node:test and supertest
- helmet, express-rate-limit, pino-http
- React 19 and Vite 8, vitest, @testing-library/react, jsdom
- Docker Compose with postgis/postgis:16-3.4, nginx
- GitHub Actions

**Spec:** `docs/superpowers/specs/2026-12-10-agrivouch-production-platform-design.md` (sections 6.1, 6.2, 6.11, 6.12 and build-order item 1)

## Global Constraints

- **Tenancy:** one exporter must never see another exporter's data. Every org-owned read or write is scoped by `req.user.org_id`. Cross-org access returns 404 (preferred) or 403, never the record.
- **History:** corrections are added as new records, nothing is overwritten. The `events` table rejects UPDATE and DELETE at the database level.
- **Secrets:** come from environment variables only. `backend/.env` is never committed. `.env.example` documents every variable.
- **Bad input:** an error in a handler must return a JSON error, never crash the process or leak a stack trace (`{ "error": "..." }`).
- **Login:** the existing seeded logins keep working: `admin@agrivouch.com` / `Admin1234!` and `jane@agrivouch.com` / `Field1234!`.
- **Login response:** the frontend reads `data.token` and `data.user` from login, so those keys stay. New keys are added alongside them.
- **Module folders** must match masterplan numbering: M22 agrovet, M23 production, M24 ESG.
- **Commits:** work on the branch `round1-foundations`. Commit after each task only if Simon has approved committing (he will be asked at execution start).

## Review Focus

1. **Malformed IDs** (`/api/farmers/abc`, `/api/lots/123`) must return 400 JSON, not 500 and not a crash. Pinned in Task 1 (`malformed uuid returns 400`).
2. **Nested-resource tenancy:** routes that take a child id under a parent id (`DELETE /api/farmers/:id/consent/:consentId`, `POST /api/traceability/lots/:id/harvests`) must check that both belong to the caller's org. The current consent revoke does not check this. Pinned in Task 4 (`nested child routes deny cross-org`).
3. **Concurrent ledger appends** for one org must not fork the chain (two events with the same `prev_hash`). Pinned in Task 7 (`20 concurrent appends form one valid chain`).
4. **Expired access token with a valid refresh token:** the web app should refresh silently, not dump the user to /login mid-form. Pinned in Task 6 (`refresh issues new access token`) and the client interceptor test.
5. **Brute-force PIN or password guessing** on shared field devices must be rate-limited. Pinned in Task 6 (`login is rate limited after 10 attempts`).

---

### Task 1: Testable app, Express 5, error handling, health and readiness

**Files:**
- Create: `backend/src/app.js`
- Modify: `backend/src/server.js` (keep only listen and shutdown)
- Create: `backend/src/middleware/errorHandler.js`
- Create: `backend/test/helpers/db.js`, `backend/test/helpers/app.js`
- Test: `backend/test/app.test.js`
- Modify: `backend/package.json` (express ^5, add `supertest`, `pino-http`; scripts `"test": "NODE_ENV=test node --test --test-concurrency=1 test/"`, `"start": "node src/server.js"`, `"dev": "node --watch src/server.js"`)

**Interfaces:**
- Produces:
  - `createApp(): express.Application` in `src/app.js`. It mounts all existing routes exactly as `server.js` does today, plus `GET /health` and `GET /ready`.
  - `errorHandler(err, req, res, next)`. It maps pg codes `22P02` to 400 `{error:'Invalid identifier'}`, `23505` to 409 `{error:'Already exists'}`, `23503` to 400 `{error:'Referenced record does not exist'}` and `23514` to 400 `{error:'Value not allowed'}`. Anything else returns 500 `{error:'Internal server error'}`, logged with the request id.
  - Test helpers:
    - `resetTestDb(): Promise<void>`. It drops and recreates schema `public` in the database named by `TEST_DATABASE_URL` (default `postgres:///agrivouch_test?host=/var/run/postgresql`), then runs migrations.
    - `request()`, which returns `supertest(createApp())`.
    - `loginAs(role, orgId?)`, which returns `{ token, user, orgId }`.
- **Note:** `pool.js` must use `TEST_DATABASE_URL` when `NODE_ENV=test`.

- [ ] **Step 1: Write failing tests** in `test/app.test.js`:
  - `health returns ok`: `GET /health` returns 200 and `body.status === 'ok'`.
  - `ready checks database`: `GET /ready` returns 200 and `body.db === 'ok'`.
  - `malformed uuid returns 400`: logged in as admin, `GET /api/farmers/abc` returns 400 and `body.error === 'Invalid identifier'`.
  - `unknown route returns 404 json`: `GET /api/nope` returns 404 with an `error` string.
  - `server survives handler error`: after the malformed-id request, `GET /health` still returns 200.
- [ ] **Step 2:** Run `createdb agrivouch_test; cd backend && npm test`. Expected: FAIL (`createApp` not found).
- [ ] **Step 3: Implement `createApp`, `errorHandler`, `/ready` (runs `SELECT 1`), pino-http request logging** (silent when `NODE_ENV=test`), and upgrade to Express 5.
  - Express 5 forwards rejected async handlers to `errorHandler`, so no wrapper is needed.
  - Remove the ad-hoc `res.status(500).json({error: err.message})` in `auth.routes.js` register, so internal messages never leak.
- [ ] **Step 4:** Run `npm test`. Expected: PASS, 5 tests.
- [ ] **Step 5: Smoke every existing GET route.** Add a test `every list route returns 200 for admin` that walks `app.router.stack` (Express 5: `app.router`) for GET routes without `:` params under `/api` and asserts each returns status < 500. Fix any route Express 5 breaks.
- [ ] **Step 6: Commit** with the message `feat: testable app, express 5, json error handling, readiness`.

### Task 2: Versioned migrations

**Files:**
- Create: `backend/src/db/migrations/001_initial.js`. Move the body of the current `migrate.js` into `export async function up(client)`, unchanged. Its `CREATE ... IF NOT EXISTS` statements make it safe on the existing dev database.
- Create: `backend/src/db/migrator.js`
- Modify: `backend/src/db/migrate.js` (becomes a CLI that calls the migrator)
- Test: `backend/test/migrator.test.js`

**Interfaces:**
- Produces:
  - `runMigrations(pool): Promise<string[]>`. It returns the names of the migrations it applied.
  - It creates the `schema_migrations(name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())` table.
  - It applies `migrations/NNN_*.js` files in filename order, each inside its own transaction, and skips any already recorded.
  - Later tasks add migrations as `002_*.js`, `003_*.js` and so on.

- [ ] **Step 1: Write failing tests:**
  - `applies all migrations on empty db`: after a fresh schema, `runMigrations` returns an array starting with `'001_initial'`, and table `farmers` exists.
  - `is idempotent`: a second call returns `[]`.
- [ ] **Step 2:** Run `npm test -- test/migrator.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `runMigrations`,** and point `resetTestDb` from Task 1 at it.
- [ ] **Step 4:** Run `npm test` (all pass), then `npm run db:migrate` against the dev database. Expected: `001_initial` is recorded and no table is changed.
- [ ] **Step 5: Commit** with the message `feat: versioned migrations`.

### Task 3: Reusable org fixture and seed

**Files:**
- Create: `backend/src/db/fixtures.js`
- Modify: `backend/src/db/seed.js` (uses `seedOrg` for the demo org; same logins and same rule packs as today)
- Test: `backend/test/fixtures.test.js`

**Interfaces:**
- Produces: `seedOrg(client, { name, adminEmail, password }): Promise<OrgFixture>`.
  - It creates one row of every org-owned entity the current schema has: farmer, farm, plot, crop cycle, input, application, harvest, lot, consignment, intake, receipt, sample, document, incident, worker, contract, payment, shipment, finance package, API key and so on.
  - `OrgFixture` is `{ orgId, adminToken, ids: { [entityName]: uuid } }`.
  - Entity names use the singular form of the table: `farmer`, `farm`, `plot`, `cycle`, `application`, `harvest`, `lot`, `consignment`, `intake`, `receipt`, `sample`, `document`, `incident`, `worker`, `contract`, `payment`, `shipment`, `financePackage`, `apiKey`, `consent`, and so on. Add one entry for every table that has `org_id`, or that hangs off a table that does.
  - Rule packs are global (not org-scoped) and are seeded once by `seedRulePacks(client)`.

- [ ] **Step 1: Write failing test** `seedOrg creates every org-owned entity`. For each table with an `org_id` column (queried from `information_schema.columns`), at least one row must exist for the fixture's `orgId`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement `seedOrg` and `seedRulePacks`.** Mark every seeded rule pack with `verification_status: 'unverified'` inside its `rules` JSON (the column is added in Round 2).
- [ ] **Step 4:** Run `npm test`. Expected: PASS. Then run `npm run db:seed` on a fresh dev database. Expected: the admin and field officer can log in.
- [ ] **Step 5: Commit** with the message `feat: reusable org fixture`.

### Task 4: Cross-tenant denial suite and fixes

**Files:**
- Test: `backend/test/tenancy.test.js`
- Create: `backend/test/helpers/routeInventory.js`
- Modify: any `backend/src/modules/**/*.routes.js` the suite catches (known case: `m1_identity/farmers.routes.js` consent revoke)

**Interfaces:**
- Consumes: `seedOrg` (Task 3), `request()` (Task 1).
- Produces: `listRoutes(app): Array<{ method, path }>`, which covers every route under `/api` with its full mount path.

- [ ] **Step 1: Write the failing suite.**
  - Seed org A and org B with `seedOrg`.
  - For every parameterised route from `listRoutes`, fill each `:param` with org A's id of the matching entity. Map param names using a table in the test: `:id` takes the entity implied by the path segment before it (`/farmers/:id` takes `farmer`, `/lots/:id` takes `lot`); `:plotId` takes `plot`; `:consentId` takes `consent`; and so on.
  - Call each route with org B's admin token and a minimal valid body for writes.
  - **Assertions:**
    - The status is one of 403, 404 or 422.
    - The response body does not contain any of org A's ids.
    - A follow-up read as org A shows the record unchanged (compare `updated_at` or the row JSON).
  - Name the generated test cases `cross-org <METHOD> <path>`. Add an explicit case `nested child routes deny cross-org`: org B revoking org A's consent via `DELETE /api/farmers/<B farmer>/consent/<A consent>` must leave A's consent active.
  - Add `inventory covers every param route`. It fails if any route has a param the mapping table does not know, so new routes cannot slip past the suite.
  - Add `every write route validates input`: for every POST, PUT and PATCH route, an empty body `{}` sent with org A's own admin token must return status < 500 (422 for missing required fields). Fix failures by adding express-validator chains plus `validate` to that route. This covers the design's "validation on every write endpoint".
- [ ] **Step 2:** Run `npm test -- test/tenancy.test.js`. Expected: FAIL, with the consent revoke among the failures.
- [ ] **Step 3: Fix each failing route.** Add `org_id` to the `WHERE` clause, or join to an org-owned parent for child tables (consents through farmers, plots through farms, and so on).
  - Writes that reference other entities (for example a lot id in a consignment) must verify those referenced ids belong to the caller's org before inserting.
  - Platform admins of the `agrivouch` org type are not exempt in this round.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `fix: enforce organisation scoping on every route`.

### Task 5: Roles and central permission map

**Files:**
- Create: `backend/src/db/migrations/002_roles.js`. Replace the `users.role` CHECK constraint with the list below.
- Create: `backend/src/auth/permissions.js`
- Modify: `backend/src/middleware/auth.js` (add `can(permission)`)
- Test: `backend/test/permissions.test.js`

**Interfaces:**
- Produces:
  - `ROLES`: `['admin','exporter_manager','compliance_manager','field_officer','packhouse','farmer','auditor','buyer','aggregator','spray_provider','agrovet','lab','regulator_viewer']`.
  - `PERMISSIONS: Record<string, string[]>`, mapping a permission to the roles that hold it.
  - `can(permission): express.RequestHandler`, which returns 403 `{error:'Insufficient permissions'}`.
  - The existing `authorize(...roles)` stays working, so routes migrate gradually.
- **Permission names for this round:**
  - `registry.write`: admin, exporter_manager, field_officer
  - `farmops.write`: those three plus spray_provider
  - `packhouse.write`: admin, exporter_manager, packhouse
  - `compliance.manage`: admin, exporter_manager, compliance_manager
  - `admin.platform`: admin
  - `ledger.verify`: admin, exporter_manager, compliance_manager, auditor

- [ ] **Step 1: Write failing tests:**
  - `aggregator role can be created`
  - `field officer cannot manage rule packs` (403 on a compliance rule-pack write)
  - `spray provider can record application`
  - `every PERMISSIONS role exists in ROLES`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Switch the farmers, farms, farm-ops, packhouse and compliance write routes to `can(...)`.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat: expanded roles and central permission map`.

### Task 6: Authentication and transport hardening

**Files:**
- Create: `backend/src/db/migrations/003_auth.js`:
  - `refresh_tokens(id UUID PK, user_id UUID FK, token_hash TEXT UNIQUE, expires_at, revoked_at)`
  - `users.pin_hash TEXT`
  - `users.failed_attempts INT DEFAULT 0`
  - `users.locked_until TIMESTAMPTZ`
  - `farmers.national_id_enc TEXT`, followed by a data migration that encrypts existing `national_id` values into it and sets `national_id = NULL`
- Create: `backend/src/lib/crypto.js`
- Modify: `backend/src/modules/m1_identity/auth.routes.js`, `backend/src/modules/m1_identity/farmers.routes.js`, `backend/src/app.js`
- Modify: `frontend/src/api/client.js`, `frontend/src/context/AuthContext.jsx`
- Test: `backend/test/auth.test.js`, `backend/test/crypto.test.js`

**Interfaces:**
- **Crypto:**
  - `encrypt(plain: string): string` and `decrypt(token: string): string` use AES-256-GCM. The key comes from `DATA_ENCRYPTION_KEY` (32 bytes, base64). The output format is `v1:<iv>:<tag>:<ciphertext>`, base64 parts.
- **Login and PIN login:**
  - `POST /api/auth/login` returns `{ token, refreshToken, user }`. The access token is valid for 15 minutes (`JWT_EXPIRES_IN` default `15m`). The refresh token is valid for 30 days and stored hashed.
  - `POST /api/auth/pin-login { phone, pin }` returns the same shape. It is for field devices.
  - `POST /api/auth/pin { pin }` (authenticated) sets the PIN, which must be 4 to 6 digits.
- **Refresh and logout:**
  - `POST /api/auth/refresh { refreshToken }` rotates the token: it returns a new pair and revokes the old one. Reusing a revoked token revokes all of that user's tokens.
  - `POST /api/auth/logout { refreshToken }` revokes it.
- **Account lock:** 5 consecutive failed password or PIN attempts lock the account for 15 minutes. The response is 423 `{error:'Account temporarily locked'}`.
- **Middleware in `app.js`:**
  - `helmet()`
  - `cors({ origin: CORS_ORIGINS.split(',') })`. When unset in development, allow `http://localhost:5173`.
  - `express-rate-limit` on `/api/auth`: 10 requests per minute per IP. It is disabled when `NODE_ENV=test` unless the test sets `RATE_LIMIT_TEST=1`.
- **Farmers API:**
  - It accepts and returns `national_id` in plaintext to authorised callers, stores only `national_id_enc`, and list endpoints return `national_id_masked` (last 3 digits) instead.

- [ ] **Step 1: Write failing tests:**
  - `login returns token and refreshToken`
  - `refresh issues new access token`
  - `refresh token reuse revokes family`
  - `pin login works for field officer`
  - `five bad passwords lock account` (423)
  - `login is rate limited after 10 attempts` (with `RATE_LIMIT_TEST=1`, the 11th returns 429)
  - `national id stored encrypted`: the raw DB column `national_id` is null and `national_id_enc` starts with `v1:`
  - `crypto roundtrip`
  - `tampered ciphertext throws`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement the backend.** Add `DATA_ENCRYPTION_KEY`, `CORS_ORIGINS` and `JWT_REFRESH_DAYS=30` to `backend/.env` locally, and generate a key with `openssl rand -base64 32`.
- [ ] **Step 4: Implement the frontend.**
  - `AuthContext.login` stores `refreshToken`.
  - The `client.js` response interceptor handles a 401 on any non-auth request: it calls `/auth/refresh` once (with concurrent 401s sharing one in-flight refresh), retries the original request, and only on refresh failure clears storage and redirects to `/login`.
  - `logout` calls `/auth/logout`.
- [ ] **Step 5:** Run `npm test` in `backend`. Then log in manually at `npm run dev` with the seeded admin. Expected: the dashboard loads.
- [ ] **Step 6: Commit** with the message `feat: refresh tokens, PIN login, lockout, rate limits, field encryption`.

### Task 7: Append-only event ledger

**Files:**
- Create: `backend/src/db/migrations/004_ledger.js`
- Create: `backend/src/ledger/ledger.js`, `backend/src/ledger/canonical.js`, `backend/src/modules/m21_antiFraud/ledger.routes.js` (mounted at `/api/ledger`)
- Modify: the write handlers listed in Step 5
- Test: `backend/test/ledger.test.js`

**Schema (migration 004):**
- `ledger_heads(org_id UUID PK, last_seq BIGINT NOT NULL DEFAULT 0, last_hash TEXT NOT NULL)`
- `events`, with these columns:
  - `id UUID PK` (client-supplied allowed, for idempotent sync)
  - `org_id`, `seq BIGINT`, `type TEXT`, `entity TEXT`, `entity_id UUID`
  - `payload JSONB`, `actor_id UUID`, `device_id TEXT`
  - `captured_at TIMESTAMPTZ`, `received_at TIMESTAMPTZ DEFAULT NOW()`
  - `lat`, `lng` (NUMERIC)
  - `corrects UUID NULL REFERENCES events(id)`
  - `prev_hash TEXT`, `hash TEXT`, `signature TEXT`
  - `UNIQUE(org_id, seq)`
- A trigger `events_no_update_delete` that raises an exception on UPDATE or DELETE.

**Interfaces:**
- **Canonical form:** `canonicalJson(value): string` sorts keys recursively, uses no whitespace, and keeps array order.
- **Appending:**
  - `appendEvent(client, { id?, orgId, type, entity, entityId, payload, actorId, deviceId?, capturedAt?, lat?, lng?, corrects? }): Promise<EventRow>`.
  - It must run inside the caller's transaction and locks the org's `ledger_heads` row with `SELECT ... FOR UPDATE`.
  - The genesis `prev_hash` is `'GENESIS'`.
  - `hash = sha256(prev_hash + '|' + seq + '|' + canonicalJson({type, entity, entityId, payload, actorId, deviceId, capturedAt, lat, lng, corrects}))`. `capturedAt` is an ISO string, and missing optional fields are `null`.
  - `signature = HMAC-SHA256(LEDGER_SIGNING_KEY, hash)`.
  - If `id` already exists for that org, it returns the existing row unchanged (idempotent).
- **Verifying:** `verifyChain(orgId): Promise<{ valid: boolean, count: number, brokenAtSeq: number|null }>`.
- **Routes:**
  - `GET /api/ledger/verify` (permission `ledger.verify`) returns the result of `verifyChain`.
  - `GET /api/ledger/events?entity=&entity_id=&limit=` returns org-scoped events.

- [ ] **Step 1: Write failing tests:**
  - `appends link to previous hash`
  - `verify detects tampered payload`: disable the trigger in the test with `ALTER TABLE events DISABLE TRIGGER`, edit a payload, re-enable, and expect `valid=false` and `brokenAtSeq` equal to the edited seq.
  - `update is rejected by database`
  - `same id appended twice returns one event`
  - `20 concurrent appends form one valid chain`: use `Promise.all` over 20 separate transactions, then expect `count=20`, `valid=true` and seqs 1 to 20.
  - `correction references original`
  - `chains are per organisation`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement the migration, `canonical.js` and `ledger.js`.** Add `LEDGER_SIGNING_KEY` to the env.
- [ ] **Step 4:** Run the ledger tests. Expected: PASS.
- [ ] **Step 5: Write the ledger events** in the same transaction as the existing inserts for these routes (convert each to `pool.connect()` with BEGIN and COMMIT):

  | Route | Event type |
  |---|---|
  | `POST /api/farmers` | `farmer.registered` |
  | `POST /api/farmers/:id/consent` | `consent.granted` |
  | `DELETE /api/farmers/:id/consent/:consentId` | `consent.revoked` |
  | `POST /api/farm-ops/applications` | `spray.recorded` |
  | `POST /api/farm-ops/harvests` | `harvest.recorded` |
  | `POST /api/packhouse/intake` | `intake.recorded` |
  | `POST /api/traceability/lots` | `lot.created` |
  | `POST /api/traceability/lots/:id/harvests` | `lot.harvest_linked` |

  Add a test `recording a spray writes a ledger event`: after posting an application, `GET /api/ledger/events?entity=application&entity_id=<id>` returns one event of type `spray.recorded`.
- [ ] **Step 6:** Run `npm test`. Expected: all pass, including the tenancy suite (which covers the new `/api/ledger` routes).
- [ ] **Step 7: Commit** with the message `feat: append-only hash-chained event ledger`.

### Task 8: Module renumbering, unreachable pages, frontend smoke tests

**Files:**
- Rename these folders (use `git mv` once the branch exists; otherwise plain `mv`), then update their imports in `backend/src/app.js`:
  - `backend/src/modules/m22_esg` to `m24_esg`
  - `m23_agrovet` to `m22_agrovet`
  - `m24_production` to `m23_production`
- Modify: `frontend/src/App.jsx`. Add routes `/weather` (Weather), `/esg` (ESG), `/agrovet` (Agrovet), `/production` (Production) and `/open-api` (OpenAPI).
- Modify: `frontend/src/components/Sidebar.jsx`. Add links: Weather 🌦️, Agrovet 🧴, Production Plan 📅, ESG 🌍, Open API 🔌 (roles: admin, exporter_manager).
- Modify: `frontend/package.json`. Add vitest, @testing-library/react and jsdom, and the script `"test": "vitest run"`.
- Create: `frontend/vitest.config.js`, `frontend/src/test/pages.smoke.test.jsx`

**Interfaces:**
- Consumes: nothing new.
- Produces: one `pages` array in the smoke test, `[{ path, name }]`, covering every route in `App.jsx`.

- [ ] **Step 1: Write the failing smoke test.**
  - Mock `src/api/client.js`: `get` resolves `{ data: [] }`, except paths containing `dashboard` or `stats`, which resolve `{ data: {} }`.
  - Seed `localStorage.user` with an admin user.
  - For each path, render `<App/>` at that URL (via `window.history.pushState` before render).
  - **Assertions:** no error is thrown, `console.error` is not called, and the sidebar contains a link whose `href` is the path.
  - Include the five new paths.
- [ ] **Step 2:** Run `cd frontend && npm test`. Expected: FAIL for the five unrouted pages (plus any page that crashes on empty data; fix those too).
- [ ] **Step 3: Implement** the renames, routes and sidebar links. Fix any page that crashes when the API returns empty arrays or objects.
- [ ] **Step 4:** Run `cd frontend && npm test && npm run build`, then `cd backend && npm test`. Expected: all pass and the build succeeds.
- [ ] **Step 5: Commit** with the message `feat: align module numbering, route all pages, frontend smoke tests`.

### Task 9: Docker, CI, environment and deployment guide

**Files:**
- Create: `/.gitignore` (`node_modules/`, `**/.env`, `backend/uploads/`, `frontend/dist/`, `*.log`, `backups/`)
- Create: `backend/.env.example` (every variable used: `PORT`, `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `JWT_REFRESH_DAYS`, `DATA_ENCRYPTION_KEY`, `LEDGER_SIGNING_KEY`, `CORS_ORIGINS`, `UPLOAD_DIR`, `AT_API_KEY`, `AT_USERNAME`, `AT_SENDER_ID`, `WA_TOKEN`, `WA_PHONE_ID`), with placeholder values only
- Create: `backend/Dockerfile` (node:20-alpine, `npm ci --omit=dev`, `CMD ["node","src/server.js"]`). The container runs migrations on start through `node src/db/migrate.js && node src/server.js`.
- Create: `frontend/Dockerfile` (multi-stage build, then nginx:alpine)
- Create: `frontend/nginx.conf` (SPA fallback to `index.html`, `/api/` proxied to `http://api:4000`)
- Create: `docker-compose.yml`:
  - `db`: postgis/postgis:16-3.4, with a volume and a healthcheck using `pg_isready`
  - `api`: depends on a healthy db, env from `backend/.env`
  - `web`: port 80
  - `backup`: postgres image running a nightly `pg_dump` loop into `./backups`, keeping 14 days
- Create: `.github/workflows/ci.yml`:
  - Job `backend`: postgis service, `npm ci`, `npm test`, with `TEST_DATABASE_URL` pointing at the service.
  - Job `frontend`: `npm ci`, `npm test`, `npm run build`.
- Create: `docs/deploy.md`. It covers server requirements, copying `.env.example`, generating keys with `openssl rand -base64 32`, `docker compose up -d --build`, HTTPS with Caddy in front of port 80, running the seed, restoring a backup, and upgrading.
- Modify: `README.md` (add a Running locally / Tests / Deploy section that links to `docs/deploy.md`)
- Delete: `backend/test.sh`, `backend/test_v32.sh` (replaced by the automated suite)

- [ ] **Step 1: Check nothing secret is tracked.** Run `git status --porcelain | grep -E '\.env$'`. Expected: no output once `.gitignore` is in place.
- [ ] **Step 2:** Run `docker compose up -d --build` (nginx also proxies `location = /health` and `location = /ready` to the api). Expected: `curl -s localhost/health` returns `{"status":"ok"...}`, `curl -s localhost/ready` returns `"db":"ok"`, and `curl -s localhost/` returns HTML containing `<div id="root">`.
- [ ] **Step 3: Seed and log in.** Run `docker compose exec api node src/db/seed.js`, then `curl -s -X POST localhost/api/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@agrivouch.com","password":"Admin1234!"}'`. Expected: the response contains `"token"` and `"refreshToken"`.
- [ ] **Step 4: Validate the CI workflow.** Run `npx --yes action-validator .github/workflows/ci.yml`, or push the branch and watch the run if Simon approves pushing. Expected: valid, or a green run.
- [ ] **Step 5:** Run `docker compose down`.
- [ ] **Step 6: Commit** with the message `chore: docker deployment, CI, env example, deploy guide`.

---

## After Round 1

Round 2 (the pilot wedge in depth, with Vouched Release, the guardrail, rule-pack importers, the audit pack, the NHTS file and the lot passport) gets its own plan once this round is merged. Phone-number encryption moves to Round 3 together with the SMS and USSD channels. That is where lookup-by-phone (needed for USSD) is designed, so it is not done here.
