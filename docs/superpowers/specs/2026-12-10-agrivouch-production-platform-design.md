# Agrivouch Production Platform: Design

*Date: 10 December 2026. Source documents: AGRIVOUCH masterplan v3.2, competitive research at `~/Documents/Agrivouch_Competitive_Research_20261210/report.md`, and the existing code in this repo.*

## 1. Intent

Simon wants Agrivouch to be **fully functional, complete and deployable for paying clients**: exporters, aggregators, cooperatives and large farms, with farmers using it at near-zero cost. It must solve the real problems of farmers and exporters set out in the masterplan, and offer something the market does not, so that "when people think of export compliance they go to Agrivouch".

He chose to do both:
- **(A) depth:** make the pilot-wedge workflows trustworthy enough to run a real season, and
- **(B) breadth:** make every module in the masterplan work, not just exist.

## 2. The Position: "One record that clears everything"

The research found the gap competitors leave open (report, section 5). Agrivouch's signature features, built into the product rather than added as modules:

1. **Enter once, file everywhere.** Every field action is stored once as a signed, append-only event. NHTS payloads, KEPHIS and KenTrade documents, GLOBALG.A.P. evidence, buyer reports, EUDR files and finance packages are all compiled from the same events. This answers KNCCI's duplicate-reporting complaint and AFA's 30 June 2027 traceability deadline.
2. **Spray guardrail by importing country.** Green, amber or red before mixing a tank, for a given product, crop, destination country and planned harvest date. It covers EU limits, national overlays such as France's 2026 suspension, the 0.01 mg/kg default, Kenyan PCPB registration and waiting periods. Every answer shows its source and the date that rule took effect.
3. **Vouched Release.** One go/no-go decision per lot, at packing and again at shipping, with reasons. It combines:
   - spray history against waiting periods
   - lab results
   - intake quality checks
   - document completeness
   - certificate validity
   - fraud flags
4. **Consignment document pre-check** against destination requirements before anything is submitted.
5. **Precision recall and rejection forensics.** From an interception notice to the exact farms, plots, sprays and lots in minutes, with corrective actions and sanctions aimed at one farm, not a whole group.
6. **Capacity-locked provenance.** Every delivery is checked against registered area and expected yield. Digital delivery receipts are sent by SMS. Fast M-Pesa payment tracking gives farmers a reason to stay. This exposes poached or laundered produce.
7. **Risk-based lab sampling.** The Vouch Score picks which lots to test.
8. **Inclusive identity.** Alternative land and identity evidence with trust levels.
9. **Farmer channels.** SMS, USSD and WhatsApp in Swahili and English.
10. **Vouched Lot passport.** A public QR page showing lineage and compliance status, filtered by farmer consent.

## 3. Goals, Non-goals, Anti-goals

**Goals**
- Every module in masterplan sections 7.2 and 7.3 (M1 to M25) works end to end: data entry, rules, outputs, and screens reachable from the app, for the roles that use it.
- An exporter can run a full season: register farms, record sprays offline, receive guardrail warnings, take in harvest, build lots and consignments, get a Vouched Release, produce an audit pack and an NHTS file, and trace any rejection.
- Deployable: one command brings up the database, API and web app on a server; secrets come from environment variables; migrations are versioned; backups and health checks exist.
- Tested: automated API tests for every module and browser tests for the key journeys.

**Non-goals (for now)**
- Native iOS or Android apps. The field app is an installable offline web app (see section 5).
- Agrivouch lending money or holding funds. Finance stays partner-led.
- An open marketplace.
- Blockchain.

**Anti-goals: the project fails if any of these happen, even if it technically works**
- **The engine invents a residue limit or waiting period.** Rule data must come from a cited source with an effective date. Data that has not been checked by a person is marked "unverified" and shown that way. The AI never states limits on its own.
- **One exporter can see another exporter's data.**
- **History can be silently rewritten.** Corrections are added as new records; nothing is overwritten.
- **Connections are faked.** A government or payment connection that is not really connected must say so on screen, never pretend to have submitted.
- **Farmer data is shared without consent.**

## 4. Constraints

- **External access that does not exist yet:**
  - NHTS, KenTrade and KEPHIS connection specifications are unconfirmed (masterplan 26.1).
  - M-Pesa Daraja, WhatsApp Cloud API, Africa's Talking live mode and an AI API key each need accounts.
  - Each connection is built as an adapter with three modes: `disabled`, `sandbox` (talks to the provider's test service, or writes a file) and `live`.
  - The NHTS, KEPHIS and KenTrade adapters start with export files plus a manual-upload checklist, which is the honest path until AFA replies to the integration letter.
- **Data protection:** Kenya Data Protection Act 2019. Consent records, farmers' right to export and delete their data, and encryption of sensitive identifiers.
- **Connectivity:** field use happens offline. Farmers mostly have basic phones.
- **Team:** Simon plus a partner. The codebase must stay understandable to a small team, so the modular monolith stays.

## 5. Approaches Considered

| Option | What it means | Verdict |
|---|---|---|
| A. Depth first | Pilot wedge made trustworthy, then widen | Chosen, combined with B |
| B. Breadth first | Every module working at a basic level | Chosen, combined with A |
| C. Rebuild on a new stack | Rewrite | Rejected. The existing Express, Postgres and React base matches the masterplan's own technical choices |

Simon chose **A and B together**: depth on the wedge and the signature features, and every other module brought to genuinely working.

**Field app options:**
1. React Native. A second codebase.
2. Flutter. A second language.
3. **Installable offline web app (PWA) inside the existing React app** (my call). It reuses the code, installs on Android from Chrome, and works offline with a service worker and IndexedDB.

A native wrapper can come later if a device feature requires it.

## 6. Architecture

```
[Web dashboard + Field PWA (React/Vite)]   [SMS / USSD / WhatsApp]   [Partner API clients]
              |                                     |                         |
              +---------------- Express API (modular monolith) ---------------+
                     |            |             |              |
              Event ledger   Rule engine   Job worker     Adapters (NHTS, KEPHIS, KenTrade,
              (append-only,  (versioned    (alerts,       M-Pesa, Africa's Talking, WhatsApp,
               hash-chained)  rule packs)   files, sync)   labs, GFW satellite, AI, weather)
                     |
              PostgreSQL + PostGIS     Object storage (local disk in dev, S3-compatible in prod)
```

### 6.1 Foundations (fixes to existing code)
- **Async errors:** every route handler is wrapped so a database error returns a clean error and does not crash the process.
- **Tenancy:** a single helper scopes every query by `org_id` from the token. A test suite tries cross-organisation access on every resource and must get 404 or 403. Agrivouch platform admins have explicit cross-org access, and that access is logged.
- **Roles:** the existing role set, plus `aggregator`, `spray_provider`, `agrovet`, `lab` and `regulator_viewer` (masterplan 5 and 7.2, M9 and M22). Route-level permission maps are in one file.
- **Validation:** request validation on every write endpoint, using the existing express-validator package.
- **Versioned migrations:** replace the single `migrate.js` with numbered migration files and a migrations table. The existing schema becomes migration 001.
- **Security:**
  - helmet
  - a CORS allow-list from env
  - rate limiting on auth and public endpoints
  - bcrypt passwords
  - short-lived access tokens with refresh tokens
  - PIN and OTP login for farmers and shared field devices
  - AES-GCM encryption for national ID and phone at rest
- **Module numbering** aligned to the masterplan:
  - the folder currently named m22_esg becomes m24
  - agrovet becomes m22
  - production becomes m23

### 6.2 Event ledger (design rule 1 in the masterplan)
- Every field action is written to an `events` table: spray, harvest, delivery, intake QC, lot build, consent change, lab result, document generated.
- Each event stores: type, payload, actor, device, `captured_at` (from the device), `received_at`, geo point, `prev_hash` and `hash`. The hash is SHA-256 of the previous hash plus the canonical payload, chained per organisation.
- Each event has a server signature (HMAC with a key from env).
- Domain tables (application_records and so on) are projections written in the same transaction. Corrections are new events that point to the one they correct.
- A `/verify` endpoint re-walks the chain to prove nothing was tampered with. The audit pack includes that proof.

### 6.3 Rule engine (M3)
- Rule packs are versioned data: crop, destination market, destination country overlays, banned substances, MRLs per active ingredient, waiting periods, PCPB registration, source URL, effective dates and verification status.
- The engine is deterministic and pure: (application or lot, rule pack version) gives a verdict with reasons. It is unit-tested against fixture cases.
- **Importers:** CSV import for an EU Pesticides Database export and a PCPB register export. Imported rows carry their source.
- **Seed data:** the existing starter rules stay but are marked `unverified` and labelled that way in the UI until a compliance specialist confirms them.
- Past decisions record the rule pack version used, so they can be explained later.

### 6.4 Vouched Release and Vouch Score
- **Vouch Score (0 to 100)** per farm, lot and exporter. It is a weighted, explainable sum of:
  - compliance check results
  - record completeness
  - lab history
  - incidents
  - fraud flags
  - certificate status
- Each component is shown, and farmers can see and appeal their own score (masterplan 11.11).
- **Release:** `RELEASE`, `HOLD` (with the list of blockers) or `TEST_FIRST` (risk-based sampling).

### 6.5 Field PWA (`/field`)
- Installable, offline-first.
- **Data and sync:** IndexedDB holds an outbox of events with client-generated UUIDs. Sync is idempotent on the server, so replays are safe. Last sync status is visible.
- **Field workflows:**
  - farmer and plot registration with GPS point or walked polygon
  - the spray guardrail
  - spray, scouting and harvest records with photos (compressed on the device)
  - delivery receipts
  - packhouse intake QC
  - QR scan with the camera
- PIN switching between officers on a shared device.
- Big buttons, high contrast, English and Swahili.
- **Guardrail when offline:** the active rule packs are cached on the device and checked locally, then re-checked on the server when the device syncs.

### 6.6 Farmer channels
- **Africa's Talking:**
  - outbound SMS for alerts, delivery receipts and payment confirmations
  - a USSD callback endpoint with menus (my records, last delivery and payment, check a product, consent settings), in Swahili and English
- **WhatsApp Cloud API:** a webhook for inbound questions (routed to the assistant), plus outbound templates.
- Every message is logged and linked to the farmer.

### 6.7 Integrations (adapters with disabled, sandbox and live modes)

| Adapter | Live target | Sandbox behaviour |
|---|---|---|
| NHTS | Their API once known | Generates the farm, harvest and dispatch payload file plus an upload checklist; records submission status manually |
| KEPHIS / KenTrade | Their interfaces once known | Generates phytosanitary request and permit data packs |
| M-Pesa Daraja | B2C payouts, STK push, C2B confirmations | Daraja sandbox |
| Africa's Talking | SMS, USSD | AT sandbox (keys already in .env) |
| WhatsApp | Cloud API | Logged, not sent |
| Labs | CSV or PDF result import; per-lab API later | CSV import |
| Satellite (EUDR) | Global Forest Watch API for tree-cover loss after 31 December 2020 | Cached responses |
| Weather | Open-Meteo (free, no key) | Same |
| AI | Claude API: grounded assistant and photo pest ID | Deterministic fallback answers from rule data |

### 6.8 AI layer (M12)
- **Assistant:** retrieval over rule packs, the lesson library and the user's own records (scoped to their organisation). Answers cite the rule and its date.
- **Hard rule:** a numeric limit in an answer must come from the rule engine's output, never from the model. High-stakes answers carry "confirm with your compliance officer".
- **Photo pest and disease identification:** uses a vision model and returns a likely identification, a confidence level and registered treatment options filtered by destination.
- All advice given is logged.

### 6.9 Outputs (documents)
- **Generated as PDF and CSV or JSON:**
  - audit pack (GLOBALG.A.P. IFA v6 evidence, mock recall result, ledger proof)
  - NHTS file
  - consignment document pack with pre-check results
  - EUDR due diligence file
  - finance package (consent-gated)
  - ESG report
  - delivery receipt
- **Public Vouched Lot passport:** `/v/:code`, with no login. It shows only consented fields.

### 6.10 Module completion: what "working" means for each

| Module | Working means |
|---|---|
| M1 | Registry, plots with geometry, consent capture, alternative evidence paths with trust levels |
| M2 | Crop cycles, inputs, sprays, scouting, harvests, all offline-capable |
| M3 | Guardrail, versioned rule packs, importers, country overlays, alerts |
| M4 | IFA v6, PFA levels, GRASP checklists with evidence pulled from records; internal audits, non-conformances, corrective actions; group QMS across outgrowers |
| M5 | Sampling plans (risk-based), lab result import, residue trends, hold or release |
| M6 | Intake QC gate (dry matter, defects, rejection slip by SMS), lot lineage, mass balance, mock recall timer |
| M7 | Destination checklists, document pre-check, document generation, EUDR plot rules (point vs polygon at 4 ha, overlap and self-intersection checks, forest-loss check) |
| M8 | Shipments, status events, cold-chain reading ingestion with threshold alerts, storage-cost tracking |
| M9 | Contracts, orders, delivery receipts, grading, aggregator sub-accounts and commissions, payments with M-Pesa and ageing, price observations, downgraded-produce routing |
| M10 | Consent-gated finance packages and farmer financial passport |
| M11 | Role dashboards and an anonymised sector view |
| M12 | Section 6.8 |
| M13 | Billing plans, usage metering (active farmers), rule pack console, integration status page, audit log viewer |
| M14 | Incident to traced records, root cause, corrective actions, sanctions and probation, season learning report |
| M15 | Water tests, hygiene, pest surveillance (trap counts, false codling moth alerts) |
| M16 | Workers, contracts, training, PPE, grievances, GRASP evidence pack |
| M17 | Micro-lessons by app, SMS and WhatsApp; spray-provider certification registry; farm compliance score and rewards |
| M18 | Consent-scoped auditor and buyer portal logins, document requests, scorecards |
| M19 | Rule-change and disruption events with automatic flagging of affected farms, lots and consignments |
| M20 | Open-Meteo forecasts per farm, disease-pressure rules, spray-window advice |
| M21 | Geo and time checks, duplicate detection, yield and capacity anomalies, spot-check scheduling |
| M22 | Agrovet product verification, label photo check, spray-provider scan with a green or red result, sales-to-spray linkage |
| M23 | Planting plans against demand, weekly supply forecast |
| M24 | ESG indicators from existing records, buyer reports |
| M25 | API keys with scopes, documented OpenAPI spec, data export for farmers and exporters, GS1-style identifiers |

### 6.11 Deployment
- **Docker Compose:**
  - `db` (postgis/postgis)
  - `api`
  - `worker` (same image, job mode)
  - `web` (nginx serving the built frontend and proxying `/api`)
- `.env.example` documents every variable. No secrets are committed. The existing `backend/.env` stays local and gets added to `.gitignore`.
- Health and readiness endpoints, structured logs and a nightly `pg_dump` backup job.
- GitHub Actions CI: lint, unit and API tests against a Postgres service, then the build.
- Works on any Linux VPS or cloud VM. HTTPS through a Caddy or nginx proxy, with a deployment guide in `docs/deploy.md`.

### 6.12 Testing
- **Backend:** node:test with supertest against a disposable test database. It covers:
  - every route's happy path
  - the cross-tenant denial suite
  - rule engine fixtures
  - ledger tamper detection
  - sync idempotency
- **Frontend:** a smoke test of every page.
- **Browser tests (Playwright):** the season journey, from registering a farm through spraying with a guardrail warning, harvest, intake, lot, consignment and release to the audit pack, plus the recall journey.

## 7. Build Order (each round ends working and tested)

1. **Foundations:** error handling, tenancy, roles, migrations, security, ledger, test harness, Docker and CI, module renumbering, wiring the five unreachable pages.
2. **Pilot wedge, in depth, with the signature features:** M1, M2, M3 guardrail and rule-pack importers, M6 intake and lineage, Vouched Release, audit pack with mock recall, NHTS file, Vouched Lot passport.
3. **Field PWA and farmer channels:** offline sync, SMS, USSD, WhatsApp, delivery receipts.
4. **Phase 2 modules:** M4, M5, M7 with document pre-check and EUDR, M14, M15, M16, M18.
5. **Phase 3 and 4 modules:** M8, M9 with M-Pesa, M10, M11, M12 with the Claude API, M19 to M24.
6. **Phase 5 and hardening:** M25, billing and metering, the full browser test suite, deployment guide, performance pass.

Each round gets its own implementation plan. Work goes on a feature branch. Commits happen only when Simon asks.

## 8. Decisions I Made (please check)

1. The field app is an installable offline web app, not React Native or Flutter.
2. The existing stack stays: Express, Postgres with PostGIS, React and Vite.
3. Government connections start as generated files plus a manual-upload checklist, clearly labelled, until the agencies publish an interface.
4. Starter residue and waiting-period data is marked "unverified" until a compliance specialist confirms it. Real data loads through the EU and PCPB importers.
5. The AI uses the Claude API, with deterministic fallbacks when no key is set. Weather uses Open-Meteo. Satellite checks use Global Forest Watch.
6. Docker Compose deployment, portable to any VPS or cloud.
7. Module folders are renumbered to match the masterplan.

## 9. Left to the Builder

Table and column names for new features, UI layout within the existing visual style, exact Vouch Score weights (documented and adjustable in config), and the PDF layout.

## 10. Needed From Simon (not blocking the build)

- Accounts and keys for going live: Africa's Talking live, M-Pesa Daraja (shortcode), WhatsApp Business (Meta), an Anthropic API key, a domain and a server.
- A compliance or agronomy specialist to verify rule pack data before any client relies on it.
- AFA, KEPHIS and KenTrade replies to the integration letter, to switch those adapters from files to live connections.
