# Round 2: Pilot Wedge in Depth and Signature Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the five pilot workflows good enough to run a real season. They are: registry and consent, the pre-spray guardrail, harvest and intake with lot lineage, the audit pack with a mock recall, and the national-system (NHTS) export. This round also adds the signature features from spec section 2: a guardrail per importing country, Vouched Release, capacity-locked provenance, precision recall, the Vouched Lot passport and rule-pack importers.

**Architecture:** Compliance decisions move into pure, deterministic functions in `backend/src/compliance/` with no database access, unit-tested against fixtures. Route handlers gather data, call these functions, store the verdict together with the rule-pack version, and append a ledger event (Round 1, `appendEvent`). Documents (audit pack, NHTS file) are compiled from stored records and ledger proofs.

**Tech Stack:** Round 1 stack plus `pdfkit` for PDFs and `csv-parse` for importers.

**Spec:** `docs/superpowers/specs/2026-12-10-agrivouch-production-platform-design.md` (sections 2, 3 anti-goals, 6.3, 6.4, 6.9, 6.10 rows M1, M2, M3, M6; build-order item 2)

## Global Constraints

- **No invented limits:** the engine never invents a limit. Every reason carries `source` and `effective_from` from the rule pack. A pack with `verification_status <> 'verified'` produces `verified: false` on every verdict, and the UI shows an "Unverified rules" badge.
- **Missing MRL:** when a substance has no specific MRL in the pack, the default `default_mrl_mg_kg` applies (EU: 0.01). The verdict is at least `amber`, with code `default_mrl`.
- **Country overlays:** a country overlay (for example `FR`) applies only when the destination country matches. A suspended substance gives `red` with code `country_suspension`.
- **Stored decisions:** every stored decision records `rule_pack_id` and the pack `version`, so a past decision can be explained later.
- **Ledger events:** every decision and generated document is written as a ledger event in the same transaction as its record.
- **Government files:** the NHTS file is labelled "Agrivouch interim format: AFA specification pending". Nothing in the UI says a file was submitted unless a user marked it submitted.
- **Public passport:** the passport shows nothing about a farmer (name, phone, plot coordinates) unless that farmer has an active consent with scope `public_profile`. Otherwise origin is shown at county level only.
- **Tenancy:** all new routes go through `authenticate` and `owns()` (Round 1). The tenancy suite's `PARAM_ENTITY` map must be extended for any new param. The suite fails otherwise.

## Review Focus

1. **Harvest earlier than planned:** a spray that was safe for the planned harvest date can break the waiting period on the actual harvest date. Release must use actual `harvested_at`, not `expected_harvest_at`. Pinned in Task 5 (`release holds lot when actual harvest breaks PHI`).
2. **Active-ingredient spelling variants** ("Lambda-Cyhalothrin", "lambda cyhalothrin ", "λ-cyhalothrin") must match the same rule. Pinned in Task 2 (`normalises active ingredient names`).
3. **Lot with harvests from a farm whose consent was revoked:** release must not be `RELEASE`. Pinned in Task 5 (`release holds lot when a supplying farmer revoked consent`).
4. **Public passport for an unknown or other-org code:** must return 404 with no detail, and must never include a phone number. Pinned in Task 10 (`passport hides farmer identity without public_profile consent`, `unknown passport code is 404`).
5. **Importer with malformed CSV rows** (missing MRL, non-numeric, duplicate substance): reject the whole import with row numbers. Never partially apply it. Pinned in Task 4 (`import rejects malformed rows atomically`).

---

### Task 1: Rule pack model v2 and destination country

**Files:**
- Create: `backend/src/db/migrations/007_rules_v2.js`
- Modify: `backend/src/db/fixtures.js` (seeded packs use the v2 shape)
- Test: `backend/test/rules_v2.test.js`

**Schema:**
- `rule_packs`:
  - add `verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (IN ('unverified','verified'))`, plus `verified_by UUID`, `verified_at TIMESTAMPTZ` and `source_url TEXT`
  - make `UNIQUE(crop, destination, version)`
- Add `destination_country TEXT` to `crop_cycles`, `lots` and `consignments`. It holds an ISO-3166 alpha-2 code, NULL meaning "any country in the market".
- `pcpb_registrations(id, active_ingredient TEXT, crop TEXT, registered BOOLEAN NOT NULL, reg_no TEXT, trade_name TEXT, source TEXT, imported_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE(active_ingredient, crop, reg_no))`

**Rules JSON v2 (the stored shape):**

```json
{ "default_mrl_mg_kg": 0.01,
  "substances": [ { "active_ingredient": "abamectin", "status": "approved", "mrl_mg_kg": 0.02, "phi_days": 3,
                    "source": "EU Reg 396/2005", "source_url": null, "effective_from": "2025-01-01" } ],
  "country_overlays": { "FR": { "suspended_substances": [ { "active_ingredient": "mancozeb", "reason": "...", "source": "...", "effective_from": "2026-01-05" } ] } },
  "maturity": { "dry_matter_min_pct": 20, "dry_matter_max_pct": 24 },
  "eudr_applicable": false }
```

`status` is one of `approved`, `banned` or `not_approved`.

**Migration conversion of existing packs:**
- `banned_chemicals[]` become `{status:'banned', mrl_mg_kg: eu_mrl_mg_kg, phi_days:null, source: reason}`.
- `mrls[]` become `{status:'approved', ...}`.
- `effective_from` is taken from the pack.

- [ ] **Step 1: Write failing tests:**
  - `migration converts v1 packs to v2 substances`: insert a v1 pack before running 005 via a helper that runs migrations up to 004, then 005. Expect `rules.substances` to contain `chlorpyrifos` with status `banned`, and `rules.banned_chemicals` to be undefined.
  - `seeded packs are unverified`
  - `crop cycle accepts destination_country`: `POST /api/farm-ops/cycles` with `destination_country: 'FR'` stores `'FR'`.
- [ ] **Step 2:** Run `cd backend && NODE_ENV=test node --test test/rules_v2.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** migration 007. Rewrite `seedRulePacks` to the v2 shape. Let `POST /api/farm-ops/cycles`, `POST /api/traceability/lots` and `POST /api/traceability/consignments` accept and validate `destination_country` with `isISO31661Alpha2`.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: rule pack v2 model, destination country, PCPB registry table`.

### Task 2: Pure spray guardrail evaluator

**Files:**
- Create: `backend/src/compliance/normalise.js`, `backend/src/compliance/evaluateSpray.js`
- Test: `backend/test/evaluateSpray.test.js` (pure, no DB)

**Interfaces:**
- **Normalising names:** `normaliseAi(name: string): string`. Lowercases, trims, maps `λ` to `lambda`, collapses whitespace, underscores and hyphens to a single `-`, and strips trailing formulation codes such as ` 50ec` or ` 1.8%`.
- **Evaluating a spray:** `evaluateSpray({ activeIngredient, crop, destination, destinationCountry, appliedAt, plannedHarvestAt, pack, pcpb })` returns `SprayVerdict`.
  - `pack` is a rule_packs row (with `rules` v2, `version`, `id`, `verification_status`), or null.
  - `pcpb` is an array of `{ registered, crop, active_ingredient }` rows for this ingredient.
  - `SprayVerdict = { verdict: 'green'|'amber'|'red', reasons: Reason[], earliestSafeHarvest: string|null (ISO date), rulePackId, rulePackVersion, verified: boolean }`
  - `Reason = { code, severity: 'critical'|'high'|'medium'|'info', message_en, message_sw, source, effective_from }`

**Rules, applied in order and all collected:**

| Code | Condition | Verdict |
|---|---|---|
| `no_rule_pack` | pack is null | amber |
| `banned` | substance status is `banned` or `not_approved` | red |
| `country_suspension` | an overlay for `destinationCountry` lists the substance | red |
| `not_registered_kenya` | PCPB rows exist and none is `registered` for this crop | red |
| `no_registration_data` | PCPB rows are empty | amber |
| `phi_violation` | `phi_days` is set, `plannedHarvestAt` is given and `plannedHarvestAt − appliedAt < phi_days` | red |
| `phi_unknown` | `phi_days` is null and not banned | amber |
| `default_mrl` | substance not in the pack; reason says the default `default_mrl_mg_kg` applies | amber |
| `unverified_rules` | pack `verification_status <> 'verified'` (info severity) | does not change verdict |

- When `phi_days` is known, `earliestSafeHarvest = appliedAt + phi_days` as a date.
- The verdict is red if any reason is red-class, else amber if any is amber-class, else green.
- Messages exist in English and Swahili. Example: `phi_violation` gives `"Wait {n} more days: {ai} needs {phi} days before harvest for {destination}."` and `"Subiri siku {n} zaidi: {ai} inahitaji siku {phi} kabla ya kuvuna kwa soko la {destination}."`

- [ ] **Step 1: Write failing tests** (each builds a small v2 pack inline):
  - `normalises active ingredient names`: `normaliseAi('Lambda-Cyhalothrin 50EC') === normaliseAi(' λ cyhalothrin') === 'lambda-cyhalothrin'`
  - `banned substance is red`
  - `france overlay applies only to FR`: mancozeb to FR gives red `country_suspension`. The same to DE has no `country_suspension` reason.
  - `phi violation is red with earliest safe harvest`: phi 7, applied 2026-12-01, planned 2026-12-05 gives red, and `earliestSafeHarvest === '2026-12-08'`.
  - `unknown substance uses default mrl and is amber`
  - `unregistered in kenya is red`
  - `missing registration data is amber`
  - `approved, registered, phi met is green`
  - `unverified pack sets verified false without changing verdict`
  - `no pack is amber`
  - `reasons carry source and effective_from`
- [ ] **Step 2:** Run `NODE_ENV=test node --test test/evaluateSpray.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `normaliseAi` and `evaluateSpray`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat: deterministic spray guardrail evaluator`.

### Task 3: Guardrail API and engine refactor

**Files:**
- Modify: `backend/src/modules/m3_compliance/engine.js` (`runComplianceCheck` uses `evaluateSpray`), `backend/src/modules/m3_compliance/compliance.routes.js`
- Create: `backend/src/db/migrations/008_checks_version.js`. Adds `compliance_checks.rule_pack_version TEXT`, `verdict TEXT CHECK (IN ('green','amber','red'))` and `verified BOOLEAN`.
- Test: `backend/test/guardrail.test.js`

**Interfaces:**
- Consumes: `evaluateSpray`, `normaliseAi` (Task 2), and `appendEvent` and `withTransaction` (Round 1).
- **Active pack lookup:** `findActivePack(crop, destination, onDate = today): Promise<RulePack|null>`, exported from `engine.js`. It returns the newest pack where `effective_from <= onDate` and `effective_to` is null or `>= onDate`.
- **Pre-spray check:** `POST /api/compliance/guardrail { crop_cycle_id, input_id | active_ingredient, applied_at?, planned_harvest_at? }` returns `SprayVerdict`. Nothing is recorded except a ledger event `guardrail.checked`. Permission: `farmops.write`.
- **Offline cache:** `GET /api/compliance/rule-packs/active` returns `[{ id, crop, destination, version, verification_status, rules }]` for caching on devices.
- **Stored checks:**
  - `runComplianceCheck(applicationId)` stores status, mapped red→`fail`, amber→`warn`, green→`pass`. It also stores `violations` (the reasons), `vouch_score` (red 0, amber 60, green 100), `verdict`, `verified`, `rule_pack_id` and `rule_pack_version`.
  - It uses the cycle's `destination_country` and `expected_harvest_at` as `plannedHarvestAt`.
  - Alerts are created for red verdicts only.

- [ ] **Step 1: Write failing tests:**
  - `guardrail returns red for banned product without recording application`: the application count is unchanged.
  - `guardrail uses cycle destination country`: a cycle with FR and mancozeb gives red `country_suspension`.
  - `recorded spray stores verdict and pack version`
  - `active packs endpoint lists current packs`
  - `guardrail writes a guardrail.checked ledger event`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Delete the v1 logic from `engine.js`. Keep `calculateLotVouchScore` until Task 5 replaces it.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: guardrail API, engine on deterministic evaluator, decisions store rule pack version`.

### Task 4: Rule-pack importers and verification

**Files:**
- Create: `backend/src/compliance/importers.js`
- Modify: `backend/src/modules/m3_compliance/compliance.routes.js`
- Create: `docs/rule-pack-import.md` (CSV templates and how to export from the official sources)
- Test: `backend/test/importers.test.js`

**CSV templates** (header row required):
- **EU and destination MRLs:** `active_ingredient,status,mrl_mg_kg,phi_days,source,source_url,effective_from`. `status` must be one of `approved`, `banned` or `not_approved`. `phi_days` may be empty.
- **PCPB:** `active_ingredient,crop,registered,reg_no,trade_name`. `registered` is `yes`/`no`/`true`/`false`.

**Interfaces:**
- **Parsing MRL CSVs:** `parseMrlCsv(text): { substances: Substance[] }`. It throws `ImportError` with `.rows = [{ row, message }]` (row numbers are 1-based and include the header line) when any row is invalid. A row is invalid when the ingredient is missing, the status is unknown, an approved row has a non-numeric or missing `mrl_mg_kg`, or the substance appears twice after `normaliseAi`.
- **Parsing PCPB CSVs:** `parsePcpbCsv(text): PcpbRow[]`, with the same error contract.
- **Routes** (all `can('reference.write')`, body is `text/csv` or `{ csv }`):
  - `POST /api/compliance/rule-packs/:id/import`: creates a new pack version that copies the old one with `substances` replaced, `version = <old>+import.<yyyymmddHHMM>`, `effective_from = today` and `verification_status 'unverified'`. It sets the old pack's `effective_to = yesterday`, and returns the new pack.
  - `POST /api/compliance/pcpb/import`: upserts rows inside one transaction.
  - `POST /api/compliance/rule-packs/:id/verify`: sets `verified`, `verified_by` and `verified_at`, and writes ledger event `rulepack.verified` under the platform org.
- `ImportError` maps to 422 `{ error: 'Import rejected', rows }` in `errorHandler`.

- [ ] **Step 1: Write failing tests:**
  - `parses valid mrl csv`
  - `import rejects malformed rows atomically`: rows 3 and 5 bad give `ImportError` listing rows 3 and 5. Through the API, the pack count is unchanged and the response is 422.
  - `import creates new unverified version and closes old one`
  - `pcpb import upserts`
  - `verify marks pack verified`: an exporter admin gets 403, and a platform admin gets 200.
  - `guardrail uses newly imported version`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `csv-parse` to dependencies and write `docs/rule-pack-import.md`.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: rule-pack and PCPB CSV importers with versioning and verification`.

### Task 5: Vouch Score v2 and Vouched Release

**Files:**
- Create: `backend/src/compliance/release.js` (pure), `backend/src/compliance/yieldCaps.js`, `backend/src/compliance/gatherLot.js` (database gathering)
- Create: `backend/src/db/migrations/009_release.js`. Adds the table `release_decisions(id, org_id, lot_id NULL, consignment_id NULL, stage TEXT CHECK (IN ('packing','shipping')), decision TEXT CHECK (IN ('RELEASE','HOLD','TEST_FIRST')), score INT, components JSONB, blockers JSONB, rule_pack_version TEXT, decided_by UUID, decided_at TIMESTAMPTZ DEFAULT NOW())`.
- Modify: `backend/src/modules/m6_traceability/traceability.routes.js`
- Test: `backend/test/release.test.js` (pure cases plus API cases)

**Yield caps:** `YIELD_CAPS_KG_PER_HA_PER_CYCLE = { french_beans: 15000, snow_peas: 10000, avocado: 30000, coffee: 12000, flowers: null }`.
- These are flagging thresholds, not agronomic facts.
- The file header says they are adjustable defaults that the compliance specialist should tune per region.
- They can be overridden by env `YIELD_CAPS_JSON`.

**Interfaces:**
- **Gathering lot data:** `gatherLot(lotId, db): Promise<LotFacts>`, where `LotFacts` is:
  - `{ lot, destination, destinationCountry, harvests: [{ id, harvested_at, quantity_kg, crop_cycle_id, plot: { id, area_ha }, farmer: { id, consentActive } }]`
  - `sprays: [{ application_id, active_ingredient, applied_at, crop_cycle_id }]`
  - `pcpbByAi`, `labSamples: [{ status, results }]`, `intakes: [{ qc_status, dry_matter_pct, rejected_kg }]`
  - `pack`, `cycleHarvestTotals: [{ crop_cycle_id, plot_area_ha, crop, total_kg }]` }
- **Evaluating release:** `evaluateRelease(facts, { stage = 'packing', documents = null, now = new Date() }): ReleaseResult`, where `ReleaseResult = { decision, score, components, blockers, rulePackVersion, verified }`.
- **Blockers that force `HOLD`:**

  | Code | Condition |
  |---|---|
  | `no_lineage` | no harvests |
  | `consent_revoked` | any supplying farmer has no active consent |
  | `spray_red` | any spray, evaluated with `evaluateSpray` using the actual `harvested_at` of the harvests from the same cycle as `plannedHarvestAt` (the earliest one), is red |
  | `lab_failed` | any lab sample `failed` |
  | `intake_rejected` | latest intake `qc_status = 'rejected'` |
  | `maturity_out_of_range` | avocado latest intake `dry_matter_pct` outside the pack's maturity range |
  | `capacity_exceeded` | a cycle's `total_kg > area_ha × cap` |
  | `documents_incomplete` | stage `shipping` and any required document has a status other than `approved`/`submitted` |

- `TEST_FIRST` applies when there are no blockers and either the score is below 80 or there is any amber spray and no passed lab sample.
- `RELEASE` applies otherwise.
- **Score components** (weights in `release.js`, documented):
  - `spray` (40): 100 if all green, 60 if any amber, 0 if any red
  - `lab` (20): passed 100, none 50, failed 0
  - `intake` (15)
  - `records` (15): share of harvests with a GPS point or photo
  - `consent` (10)
- `score = round(Σ weight × component / 100)`.
- **Routes:**
  - `GET /api/traceability/lots/:id/release` returns a `ReleaseResult` computed live.
  - `POST /api/traceability/lots/:id/release` stores a `release_decisions` row (stage `packing`), writes ledger event `lot.release_decided` and updates `lots.vouch_score`. Permission: `compliance.manage`.
  - `GET` and `POST /api/traceability/consignments/:id/release` work at stage `shipping`. They aggregate all lots (the worst decision wins) and the consignment's `export_documents`.
- Replace `calculateLotVouchScore` callers with `evaluateRelease(...).score`.

- [ ] **Step 1: Write failing pure tests:**
  - `clean lot is RELEASE`
  - `release holds lot when actual harvest breaks PHI`: sprayed 2026-12-01 with phi 7, cycle planned 12-20, harvested 12-04, gives HOLD with `spray_red`.
  - `release holds lot when a supplying farmer revoked consent`
  - `failed lab holds lot`
  - `avocado dry matter out of range holds lot`
  - `capacity exceeded holds lot`
  - `amber spray without lab is TEST_FIRST`
  - `shipping stage requires documents`
  - `score components sum to score`
- [ ] **Step 2: Write failing API tests:**
  - `GET release for fixture lot returns decision`
  - `POST release stores decision and ledger event`
  - `consignment release takes worst lot`
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5:** Run `npm test`. Expected: all pass.
- [ ] **Step 6: Commit** with the message `feat: Vouched Release and explainable Vouch Score v2`.

### Task 6: Capacity-locked provenance on deliveries

**Files:**
- Modify: `backend/src/modules/m6_traceability/packhouse.routes.js` (`POST /receipts`)
- Create: `backend/src/db/migrations/010_receipt_capacity.js`. Adds `delivery_receipts.capacity_flag BOOLEAN NOT NULL DEFAULT false`, `capacity_detail JSONB` and `crop_cycle_id UUID REFERENCES crop_cycles(id)`.
- Test: `backend/test/provenance.test.js`

**Interfaces:**
- `POST /api/packhouse/receipts` accepts `crop_cycle_id`, which is required.
- It computes the cumulative delivered kg for that cycle, including this receipt, against `plot.area_ha × YIELD_CAPS[crop]`.
- When the total exceeds the cap it sets `capacity_flag=true` with `capacity_detail = { delivered_kg, cap_kg, area_ha, crop }`, and inserts a `spot_checks` row with `reason='capacity_exceeded'` (add a `reason TEXT` column in 008).
- It writes ledger event `delivery.received`.
- The response includes `capacity_flag`.
- **Consistency check:** the farmer named on the receipt must be the farmer who owns the plot of `crop_cycle_id`. Otherwise 422 `{error:'Cycle does not belong to this farmer'}`.

- [ ] **Step 1: Write failing tests:**
  - `delivery within capacity is not flagged`
  - `delivery beyond capacity is flagged and schedules a spot check`
  - `delivery for another farmer's cycle is rejected`
  - `delivery writes ledger event`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: capacity-locked provenance on deliveries`.

### Task 7: Mock recall and precision forensics

**Files:**
- Modify: `backend/src/modules/m6_traceability/traceability.routes.js` (recall), `backend/src/modules/m14_rejection/rejection.routes.js`
- Create: `backend/src/compliance/forensics.js`
- Create: `backend/src/db/migrations/011_recall_drills.js`. Adds the table `recall_drills(id, org_id, lot_id, started_at, completed_at, elapsed_ms INT, farms_found INT, result JSONB, run_by UUID)`.
- Test: `backend/test/forensics.test.js`

**Interfaces:**
- **Mock recall:** `POST /api/traceability/lots/:id/mock-recall` runs the lineage query from `/recall/:lotCode`. It records a `recall_drills` row with `elapsed_ms` measured server-side and writes ledger event `recall.drill_completed`. It returns `{ elapsed_ms, farms: [...], consignments: [...] }`, where consignments are those containing the lot (forward trace).
- **Ranking suspects:** `rankSuspects({ lotFacts, activeIngredient, detectedMgKg }): Suspect[]` (pure), where `Suspect = { farmer_id, farm_id, plot_id, application_id, applied_at, days_before_harvest, phi_days, score }`.
  - It returns only applications of the detected ingredient (normalised) in the lot's lineage.
  - The rank is by `score = (phi_days and days_before_harvest < phi_days ? 100 : 50) + recency bonus (0 to 20 by closeness to harvest)`.
- **Tracing an incident:** `POST /api/rejection/incidents/:id/trace { active_ingredient, detected_mg_kg? }` uses the incident's `lot_id`. It returns `{ suspects, clearedFarms }`, where `clearedFarms` are lineage farms with no application of that ingredient. It stores the result in `incidents.root_cause` (JSONB, added in 009 if absent) and writes ledger event `incident.traced`.

- [ ] **Step 1: Write failing tests:**
  - `mock recall records drill with elapsed time`
  - `mock recall includes forward consignments`
  - `trace ranks the farm that broke PHI first`
  - `trace clears farms that never used the ingredient`
  - `trace on incident without lot is 422`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: timed mock recall and precision rejection forensics`.

### Task 8: Audit pack PDF

**Files:**
- Create: `backend/src/documents/auditPack.js`, `backend/src/documents/pdf.js` (shared pdfkit helpers: header, table, footer with page numbers and "Generated by Agrivouch <timestamp>")
- Modify: `backend/src/modules/m4_certification/certification.routes.js`
- Test: `backend/test/auditPack.test.js`

**Interfaces:**
- **Gathering the data:** `buildAuditPackData({ orgId, farmId?, from, to }): Promise<AuditPackData>`. It covers farms and plots (with evidence type and trust level), active consents, spray records with the stored verdict and pack version, harvests, lots with the latest release decision, the latest recall drill, `verifyChain(orgId)` and the ledger head hash.
- **Rendering:** `renderAuditPackPdf(data): Promise<Buffer>`.
- **Routes:**
  - `GET /api/certification/audit-pack?farm_id=&from=&to=&format=pdf|json` (default pdf). It returns `application/pdf` with `Content-Disposition: attachment; filename="audit-pack-<org>-<from>-<to>.pdf"`.
  - It writes ledger event `document.audit_pack_generated` with a SHA-256 of the PDF bytes, so an auditor can check the file later.
  - `GET /api/ledger/document/:sha256` returns the matching event if the hash was generated by this org. This needs `PARAM_ENTITY` entry `':sha256': 'SELF'`; the tenancy suite treats `'SELF'` as "the route scopes by org itself" and still expects no foreign data.

- [ ] **Step 1: Write failing tests:**
  - `audit pack json contains sprays with verdicts and ledger proof`
  - `audit pack pdf starts with %PDF and is logged with its hash`
  - `document hash lookup finds generated pack`
  - `audit pack is org scoped`: another org's farm_id gives 404.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `pdfkit` to dependencies.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: audit pack PDF with ledger proof and document hash verification`.

### Task 9: NHTS export file and submission tracking

**Files:**
- Create: `backend/src/documents/nhtsExport.js`
- Create: `backend/src/db/migrations/012_nhts.js`. Adds the table `nhts_submissions(id, org_id, period_from DATE, period_to DATE, file_sha256 TEXT, record_counts JSONB, status TEXT CHECK (IN ('generated','submitted','acknowledged','rejected')) DEFAULT 'generated', reference TEXT, notes TEXT, created_by UUID, created_at, updated_at)`.
- Modify: `backend/src/modules/m7_export_docs/exportDocs.routes.js`
- Test: `backend/test/nhts.test.js`

**Interfaces:**
- **Building the export:** `buildNhtsExport({ orgId, from, to }): Promise<{ format: 'agrivouch-nhts-interim-v1', notice: 'Agrivouch interim format: AFA specification pending', generated_at, exporter, farms: [...], production: [...], harvests: [...], lots: [...], dispatches: [...] }>`.
  - Farms carry `farm_ref`, county, village, plot centroid and area, and land evidence type.
  - Production carries cycles with crop, variety, planted and expected dates, plus sprays with trade name, active ingredient, date and verdict.
  - Dispatches are consignments with lots, destination, `destination_country` and `flight_ref`.
- **Routes:**
  - `GET /api/export-docs/nhts?from=&to=&format=json|csv`. CSV is a zip of one CSV per section, made with Node's built-in zlib and a minimal zip writer, or JSON plus a separate CSV per section when `section=farms|production|...` is given. Rule on the simplest option and ledger it.
  - Generating the file creates an `nhts_submissions` row with status `generated` and the file hash, and writes ledger event `nhts.export_generated`.
  - `PATCH /api/export-docs/nhts/submissions/:id { status, reference, notes }` only changes status through a user action, and writes ledger event `nhts.status_changed`. The tenancy map entry is `'submissions/:id': 'nhtsSubmission'` (add it to `OWNER_SQL`).
  - `GET /api/export-docs/nhts/submissions` returns the list.

- [ ] **Step 1: Write failing tests:**
  - `nhts export contains farms, harvests and dispatches for period`
  - `nhts export carries interim notice`
  - `generating export records submission as generated`
  - `status changes only via patch and are ledgered`
  - `nhts export is org scoped`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: NHTS interim export and submission tracking`.

### Task 10: Vouched Lot passport (public)

**Files:**
- Create: `backend/src/modules/m18_portals/passport.routes.js`, mounted at `/api/public` with no authentication and a rate limit of 60 requests per minute per IP
- Create: `backend/src/db/migrations/013_passport.js`. Adds `lots.passport_code TEXT UNIQUE`, generated as 10 base32 characters on lot creation and back-filled for existing lots.
- Create: `frontend/src/pages/public/Passport.jsx`, routed at `/v/:code` outside the authenticated layout
- Test: `backend/test/passport.test.js`

**Interfaces:**
- `GET /api/public/v/:code` returns:
  - `{ lot_code, crop, destination, destination_country, status, release: { decision, decided_at } | null, vouch_score`
  - `origin: [{ county, farmer_name?, farm_name? }]`
  - `ledger: { events: count for this lot, verified: verifyChain(org).valid }`
  - `issued_by: org name }`
- `farmer_name` and `farm_name` appear only when the farmer has an active consent with scope `public_profile`.
- It never includes phone, national ID, coordinates, prices or internal ids.
- Unknown codes return 404 `{ error: 'Not found' }`.
- `PARAM_ENTITY` in the tenancy suite gets `':code': 'PUBLIC'`, which is skipped in the cross-org test. Public routes are covered by this task's tests.
- `GET /api/traceability/lots/:id` includes `passport_code` and `passport_url` (`/v/<code>`).

- [ ] **Step 1: Write failing tests:**
  - `passport shows lot status and release`
  - `passport hides farmer identity without public_profile consent`
  - `passport shows farmer name with public_profile consent`
  - `passport never includes phone or coordinates` (scan the JSON text for the fixture phone and the coordinates)
  - `unknown passport code is 404`
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement** the backend and the `Passport.jsx` page (no login, mobile-first). Add the route and a frontend smoke-test entry for `/v/TESTCODE` that mocks `GET /public/v/TESTCODE`.
- [ ] **Step 4:** Run `npm test` in backend and frontend. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat: public Vouched Lot passport`.

### Task 11: Frontend for the wedge

**Files:**
- Create: `frontend/src/components/VerdictCard.jsx`. Props: `{ verdict: SprayVerdict }`. It shows a green, amber or red banner, a reasons list in the user's language (English/Swahili toggle in localStorage `lang`), source and date per reason, an "Unverified rules" badge when `verified === false`, and the earliest safe harvest.
- Create: `frontend/src/components/ReleasePanel.jsx`. Props: `{ kind: 'lot'|'consignment', id }`. It loads `GET .../release` and shows the decision, score, component bars and blockers. It has a "Record decision" button (POST), a "Run mock recall" button for lots that shows elapsed time and farms, and passport link and QR (generate the QR with `qrcode` npm package as a data URL).
- Modify: `frontend/src/pages/farms/FarmOps.jsx`. The spray form calls `/compliance/guardrail` before saving, shows `VerdictCard`, and requires an explicit "Record anyway" confirmation when red.
- Modify: `frontend/src/pages/traceability/Traceability.jsx`. Embeds `ReleasePanel` in the lot and consignment detail views.
- Modify: `frontend/src/pages/rejection/Rejection.jsx`. Adds a "Trace cause" form (active ingredient, detected mg/kg) showing suspects and cleared farms.
- Modify: `frontend/src/pages/certification/Certification.jsx`. Adds an "Audit pack" download with date range and farm filter.
- Modify: `frontend/src/pages/export_docs/ExportDocs.jsx`. Adds an "NHTS export" section with generate and download, and a submissions table with a status update control and the interim-format notice.
- Modify: `frontend/src/pages/compliance/Compliance.jsx`. Adds a rule-pack console visible to platform admins (`user.org_type === 'agrivouch'`): a CSV import with the row-error list, and a verify button. The pack list shows the verification badge.
- Test: `frontend/src/test/wedge.test.jsx`

- [ ] **Step 1: Write failing tests** (React Testing Library, API mocked):
  - `VerdictCard shows red banner, reasons, sources and unverified badge`
  - `VerdictCard shows Swahili when lang is sw`
  - `spray form blocks save on red until confirmed`
  - `ReleasePanel lists blockers for HOLD`
  - `rule pack console shows import row errors`
- [ ] **Step 2:** Run `cd frontend && npx vitest run`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npx vitest run && npm run build`. Expected: pass and build OK.
- [ ] **Step 5: End-to-end check in the browser** against the dev servers, logged in as the seeded admin:
  1. Create a cycle with destination EU/FR.
  2. Run the guardrail for mancozeb: red with a France reason.
  3. Record a compliant spray, then a harvest.
  4. Create a lot and link the harvest.
  5. Release shows a decision.
  6. Run the mock recall: elapsed time is shown.
  7. Download the audit pack PDF.
  8. Generate the NHTS export.
  9. Open the passport URL logged out.
- [ ] **Step 6: Commit** with the message `feat: wedge UI for guardrail, release, recall, audit pack, NHTS export, rule console`.
