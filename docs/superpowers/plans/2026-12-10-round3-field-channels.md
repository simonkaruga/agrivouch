# Round 3: Field PWA and Farmer Channels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Field officers capture records offline on a shared phone at `/field`, and farmers are reached and can self-serve through SMS, USSD and WhatsApp. Every message is logged against the farmer.

**Architecture:**
- **Shared compliance code:** the pure compliance code (`normalise.js`, `evaluateSpray.js`) moves to a top-level `shared/compliance/`. The backend and the Vite frontend both import it, so the offline guardrail on the phone gives the same answer as the server.
- **Offline capture:** the Field PWA keeps an IndexedDB outbox of records with client UUIDs. It replays them through the existing idempotent `POST /api/farm-ops/sync`, which gains the new record kinds.
- **Channel adapters:** these live in `backend/src/channels/` and run in `disabled | sandbox | live` modes. Every send or receive writes a `messages` row. Providers are called with `fetch` (no SDKs), and `fetch` is injected for tests.

**Tech Stack:**
- Express 5 ESM with PostgreSQL, tested with node:test and supertest.
- React 19 with Vite, tested with vitest; `fake-indexeddb` for the outbox tests.
- New frontend dependencies: `idb`, `jsqr`. New dev dependency: `fake-indexeddb`.
- Service worker: hand-written in `frontend/public/field-sw.js`, no PWA plugin.

**Spec:** `docs/superpowers/specs/2026-12-10-agrivouch-production-platform-design.md` (§6.5 Field PWA, §6.6 Farmer channels, §6.7 adapter rows for Africa's Talking and WhatsApp, §7 item 3)

## Global Constraints

- **Round 2 constraints still bind:**
  - no invented limits;
  - every decision ledgered in the same transaction;
  - tenancy through `authenticate` and `owns()` or the central `BODY_REFS`;
  - the tenancy suite's `PARAM_ENTITY` map is extended for any new `:param`.
- **Kenyan time:** calendar days are Africa/Nairobi (`farmDay`).
- **Adapter modes:**
  - Each adapter reads its mode from env: `SMS_MODE`, `WHATSAPP_MODE`. Values are `disabled` (default), `sandbox` and `live`.
  - `disabled` sends nothing and stores the message with status `logged`.
  - `sandbox` uses the provider's sandbox host.
  - Missing credentials in `sandbox` or `live` mode mark the message `failed` with error `credentials missing`. They never throw at startup.
- **Phone numbers:** stored and matched in E.164 (`+2547XXXXXXXX`). `normalisePhone('0712 345 678') === '+254712345678'`.
- **Message language:** farmer-facing text uses `farmers.language` (`'sw'` default, or `'en'`).
- **Public webhooks:**
  - The USSD and WhatsApp callbacks are public routes outside `authenticate`.
  - They are rate limited at 120/min per IP; tests switch this off unless `RATE_LIMIT_TEST` is set.
  - Each verifies its caller. USSD uses a shared key in the query (`?key=` equal to `USSD_CALLBACK_KEY`). WhatsApp uses `X-Hub-Signature-256`, an HMAC-SHA256 of the raw body with `WA_APP_SECRET`. A bad key or signature gets 403.
- **Farmer privacy:** USSD answers only about the farmer whose phone dialled. It never shows other farmers' data, national IDs or plot coordinates.
- **Field UI:** buttons at least 48px tall, high contrast. Every visible string comes in English and Swahili through `useLang`.
- **Photos:** compressed on the device to JPEG, at most 1280px on the long side and at most 300 KB. The server rejects uploads over 1 MB with 413.

## Review Focus

1. **Replaying the same outbox twice** (lost network after the server committed): no duplicate rows and no duplicate ledger events, and the second response marks the items `duplicate`. Pinned in Task 6 (`replayed outbox creates nothing new`).
2. **A USSD session where the phone matches no farmer, or matches farmers in two organisations:** no data from any organisation leaks. A phone that matches no farmer gets "Number not registered". A phone that matches several farmers gets a choice that shows only organisation names. Pinned in Task 3 (`unknown phone gets not registered`, `phone in two orgs must choose org`).
3. **WhatsApp webhook with a forged or missing signature:** 403, and no message stored. Pinned in Task 4 (`forged signature is rejected`).
4. **Offline guardrail with an out-of-date rule-pack cache:**
   - The device shows the date of its cached pack.
   - The server re-checks on sync, and its verdict is the one stored.
   - If the server's verdict is worse, the field app says so after sync.
   - Pinned in Task 8 (`server verdict replaces offline verdict after sync`).
5. **SMS to a farmer with no phone or an invalid phone:** a `messages` row with status `failed` and error `no valid phone`. Never a 500 or a crash in the sync or receipt request that triggered it. Pinned in Task 2 (`receipt for farmer without phone still succeeds`).

---

### Task 1: Messaging core: `messages` table, phone normaliser, SMS adapter

**Files:**
- Create: `backend/src/db/migrations/014_messages.js`
- Create: `backend/src/channels/phone.js`
- Create: `backend/src/channels/messages.js`
- Create: `backend/src/channels/sms.js`
- Modify: `backend/src/db/fixtures.js`: seedOrg adds one `messages` row, because the fixture test requires every org table to have a row.
- Test: `backend/test/channels.test.js`

**Interfaces:**
- Produces:
  - `normalisePhone(raw): string|null`
  - `logMessage(db, {orgId, farmerId, channel, direction, to, from, body, template, status, providerId, error, entity, entityId}): row`
  - `sendSms({orgId, farmerId, to, text, entity, entityId}, {db, fetch, env}): Promise<row>`
- `messages` columns:
  - `id`, `org_id` (NOT NULL), `farmer_id` NULL, `created_at`
  - `channel` CHECK in `('sms','ussd','whatsapp')`
  - `direction` CHECK in `('out','in')`
  - `to_addr`, `from_addr`, `body`, `template`
  - `status` CHECK in `('queued','sent','failed','logged','received')`
  - `provider_id`, `error`, `entity`, `entity_id`
  - Index on `(farmer_id, created_at DESC)`.

- [ ] **Step 1: Write the failing tests** in `test/channels.test.js`:
  - `normalises Kenyan phone numbers`: `'0712 345 678'`, `'254712345678'`, `'+254 712-345-678'` and `'712345678'` all give `'+254712345678'`. `'12345'` and `''` give `null`.
  - `disabled mode logs and does not call the provider`: `SMS_MODE` unset gives status `logged` and a fetch spy with 0 calls.
  - `sandbox posts to the Africa's Talking sandbox`: the spy gets the URL `https://api.sandbox.africastalking.com/version1/messaging` and form fields `username`, `to`, `message`, with header `apiKey`. A provider response with `SMSMessageData.Recipients[0].status === 'Success'` gives status `sent` and stores `messageId` as `provider_id`.
  - `provider failure marks failed with the provider's message`.
  - `missing credentials in sandbox marks failed 'credentials missing'`.
  - `invalid phone marks failed 'no valid phone' and never calls fetch`.
- [ ] **Step 2: Run** `cd backend && NODE_ENV=test node --test test/channels.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement.** The live host is `https://api.africastalking.com/version1/messaging`. Credentials are `AT_USERNAME` and `AT_API_KEY`, with an optional `AT_SENDER_ID` (sent as `from`).
- [ ] **Step 4: Run** the channels test and `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: messages log and Africa's Talking SMS adapter`.

### Task 2: Outbound farmer SMS: red alerts and delivery receipts

**Files:**
- Create: `backend/src/channels/notify.js`
- Modify: `backend/src/modules/m3_compliance/engine.js`: after the `runComplianceCheck` transaction commits, call `notifyFarmerAlerts(alertIds)` and don't wait for it.
- Modify: `backend/src/modules/m6_traceability/packhouse.routes.js`: after the receipt commits, call `notifyDeliveryReceipt(receipt)` the same way.
- Test: `backend/test/notify.test.js`

**Interfaces:**
- Consumes: `sendSms` (Task 1).
- Produces:
  - `notifyFarmerAlerts(alertIds, deps): Promise<void>`: sends each pending `alerts` row whose `channel='sms'` to its farmer, then sets `alerts.status` to `sent` or `failed` and `sent_at`.
  - `notifyDeliveryReceipt(receipt, deps): Promise<void>`
  - Both catch everything and log; they never throw into the request.
- Message copy, exact:
  - **en:** `Agrivouch: received {qty} kg {crop} on {day}. Receipt {code}.{pay}`, where `{pay}` is ` Price KES {total}.` when there is a total.
  - **sw:** `Agrivouch: tumepokea kg {qty} za {crop} tarehe {day}. Risiti {code}.{pay}`, where `{pay}` is ` Bei KES {total}.`
  - Red alerts send the alert's `message_sw` or `message_en` according to the farmer's language, prefixed `Agrivouch: `.
  - SMS text is truncated to 459 characters (3 segments).

- [ ] **Step 1: Write the failing tests:**
  - `delivery receipt SMS goes to the farmer in their language`: the farmer has language `sw`, so `messages.body` starts `Agrivouch: tumepokea kg 120`, with `entity='receipt'`.
  - `receipt for farmer without phone still succeeds`: POST receipt gives 201, and there is a messages row with status `failed` and error `no valid phone`.
  - `red compliance alert is sent once`: record a banned spray, then exactly one sms row with entity `alert` and `alerts.status` in `('sent','logged')`. Running `notifyFarmerAlerts` again sends nothing new.
  - Use `SMS_MODE` disabled. Wait on the returned promise through an exported test hook (`notify.settled()`) rather than sleeping.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement.** Map `logged` to an alert status of `sent`, so "logged" counts as handled in disabled mode.
- [ ] **Step 4: Run** the test and `npm test`. Expected: pass.
- [ ] **Step 5: Commit** `feat: SMS delivery receipts and red compliance alerts to farmers`.

### Task 3: USSD menus

**Files:**
- Create: `backend/src/channels/ussd.js`: a pure menu state machine.
- Create: `backend/src/modules/m18_portals/ussd.routes.js`, mounted at `/api/channels/ussd` in `app.js` before the authenticated routers.
- Test: `backend/test/ussd.test.js`

**Interfaces:**
- Produces:
  - `POST /api/channels/ussd?key=…`: the Africa's Talking callback, form-encoded with `sessionId`, `serviceCode`, `phoneNumber`, `text`. It responds `text/plain` starting `CON ` (continue) or `END ` (finish).
  - `menu({ text, farmers, lang, data }) → { reply, end }` is pure.
  - `data` holds loader functions the route provides, which the menu calls.
- Menu, keyed by AT's `*`-joined `text`. Swahili is used unless the farmer's language is `en`.
  - **Root:**
    - en: `CON Agrivouch\n1. My records\n2. Last delivery & payment\n3. Check a product\n4. Consent\n5. Kiswahili/English`
    - sw: `CON Agrivouch\n1. Rekodi zangu\n2. Mzigo na malipo ya mwisho\n3. Kagua dawa\n4. Idhini\n5. Kiswahili/English`
  - **`1`:** the last 3 sprays on active cycles, one line each (`{day} {active_ingredient} {verdict}`), and then `END`.
  - **`2`:** the latest delivery receipt (date, kg, receipt code, payment status), then `END`.
  - **`3`:** asks for the product name. **`3*<name>`:** runs `evaluateForCycle` on the farmer's most recent active cycle and answers with the verdict and the first reason, in the farmer's language, then `END`. With no active cycle, it explains that and ends.
  - **`4`:** shows the farmer's active consent scopes, with `1. Stop sharing my name publicly`. **`4*1`:** revokes the `public_profile` consents and writes a ledger `consent.revoked` event under that org.
  - **`5`:** switches `farmers.language` and returns the root menu in the new language.
- **Phone that matches no farmer:** `END Number not registered. Ask your field officer.` (Swahili: `END Namba haijasajiliwa. Muulize afisa wako wa shamba.`).
- **Phone that matches farmers in two or more organisations:** first `CON Choose exporter:\n1. {org A}\n2. {org B}`. After that, the first `text` segment chooses the org, and every later segment is shifted by one.
- Every request writes one `messages` row with channel `ussd`, direction `in`, `body=text`, status `received`. The reply is logged on the same row's `template` field.

- [ ] **Step 1: Write the failing tests:**
  - `wrong key is 403`
  - `unknown phone gets not registered`
  - `root menu in Swahili by default`
  - `1 shows last sprays`
  - `2 shows last delivery`
  - `3*chlorpyrifos is red for EU french beans`
  - `4*1 revokes public profile and is ledgered`
  - `5 switches language`
  - `phone in two orgs must choose org`: the root shows only org names; `2*1` answers from org B's data.
  - `every session hit is logged`
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement.** Read the form-encoded body with `express.urlencoded({ extended: false })` on this router only.
- [ ] **Step 4: Run** the test and `npm test`. Expected: pass.
- [ ] **Step 5: Commit** `feat: USSD self-service menus for farmers`.

### Task 4: WhatsApp webhook and outbound adapter

**Files:**
- Create: `backend/src/channels/whatsapp.js`
- Create: `backend/src/assistant/fallback.js`: moves the keyword advisory out of `m12_ai/ai.routes.js`, and the route uses it.
- Create: `backend/src/modules/m18_portals/whatsapp.routes.js`, mounted at `/api/channels/whatsapp`.
- Test: `backend/test/whatsapp.test.js`

**Interfaces:**
- Produces:
  - `answer(text, lang): string` (fallback, deterministic).
  - `sendWhatsApp({orgId, farmerId, to, text, template}, deps): row`. Live and sandbox both POST `https://graph.facebook.com/v21.0/{WA_PHONE_ID}/messages` with a Bearer `WA_TOKEN`. There is no separate sandbox host, so sandbox means "send using a test number". Disabled means `logged`.
  - `GET /api/channels/whatsapp`: the Meta verification handshake. When `hub.mode=subscribe` and `hub.verify_token === WA_VERIFY_TOKEN`, respond 200 with `hub.challenge` as plain text; otherwise 403.
  - `POST /api/channels/whatsapp`:
    - Verify `X-Hub-Signature-256` over the **raw** body (`express.raw({type:'application/json'})` on this router).
    - For each `entry[].changes[].value.messages[]` of type `text`, match `from` to a farmer by normalised phone.
    - Store an inbound row, reply with `answer(text, farmer.language)` through `sendWhatsApp`, and respond 200 at once.
    - A sender that matches no farmer gets an inbound row with `farmer_id` NULL, `org_id` set to the platform org, and no reply.

- [ ] **Step 1: Write the failing tests:**
  - `verification handshake echoes challenge`
  - `wrong verify token is 403`
  - `forged signature is rejected`: 403 and 0 rows.
  - `signed text message is logged and answered in the farmer's language`: one `in` row and one `out` row, the out body in Swahili for a `sw` farmer.
  - `unknown sender is logged, not answered`
  - `assistant fallback keeps current answers`: the spray, MRL and EUDR keywords return the existing replies.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test and `npm test`, including `ai` routes still passing. Expected: pass.
- [ ] **Step 5: Commit** `feat: WhatsApp webhook with signature check and assistant replies`.

### Task 5: Shared compliance code and the rule cache endpoint

**Files:**
- Move:
  - `backend/src/compliance/normalise.js` to `shared/compliance/normalise.js`
  - `backend/src/compliance/evaluateSpray.js` to `shared/compliance/evaluateSpray.js`
  - Leave a one-line re-export at each old path, so backend imports keep working.
- Modify: `frontend/vite.config.js` with alias `@shared` pointing to `../shared` and `server.fs.allow: ['..']`.
- Modify: `docker/` or `Dockerfile`s so both images copy `shared/`.
- Modify: `backend/src/modules/m3_compliance/compliance.routes.js` to add `GET /api/compliance/field-cache`.
- Test: `backend/test/fieldCache.test.js`, `frontend/src/test/sharedEval.test.js`

**Interfaces:**
- Produces `GET /api/compliance/field-cache` (requires `farmops.read`), returning `{ generated_at, packs: [...active rule packs with rules], pcpb: [...registrations], products: [...input_products id, trade_name, active_ingredient], cycles: [...org cycles with farmer_name, plot_name, crop, destination, destination_country, expected_harvest_at] }`. The field app evaluates `evaluateSpray` from `@shared/compliance/evaluateSpray.js` against it offline.

- [ ] **Step 1: Write the failing tests:**
  - **Backend:** `field cache returns active packs, pcpb, products and only this org's cycles`.
  - **Frontend:** `shared evaluator runs in the browser bundle`: import `evaluateSpray` from `@shared/compliance/evaluateSpray.js` and check that chlorpyrifos for EU french beans is `red`.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement.** Make the move with `git mv` so history follows.
- [ ] **Step 4: Run** both suites and `npm run build`, then `docker compose build` if Docker is available. Expected: pass.
- [ ] **Step 5: Commit** `refactor: share the spray evaluator with the browser; field cache endpoint`.

### Task 6: Sync kinds for field records and photo upload

**Files:**
- Create: `backend/src/db/migrations/015_field_records.js`:
  - `scouting_records` (`id` UUID PK client-set, `crop_cycle_id`, `pest_name`, `severity` CHECK `low|medium|high`, `notes`, `observed_at` TIMESTAMPTZ, `geo_lat`, `geo_lng`, `photo_url`, `recorded_by`, `synced_at`)
  - `photos` (`sha256` PK, `org_id`, `bytes`, `mime`, `created_by`, `created_at`)
- Create: `backend/src/modules/m2_farm_ops/photos.routes.js`:
  - `POST /api/photos` with a raw `image/jpeg` body, limit 1 MB, returns `{url:'/api/photos/<sha256>'}`.
  - `GET /api/photos/:sha256`: org-checked; served with `Cache-Control: private, max-age=31536000, immutable`.
  - Files are stored under `UPLOAD_DIR/photos/<sha>.jpg`.
- Modify: `SYNC_KINDS` in `farmOps.routes.js` to add `scouting` (`scouting.recorded`), `deliveries` (reuses the receipt logic: extract the receipt insert into `createReceipt(client, body, user)` in `packhouse.routes.js`), and `intakes` (extract `createIntake`).
  - The sync response gains a per-item `status`: `created` | `duplicate` | `rejected`, with `error`.
- Modify: the tenancy suite map for `:sha256`. Name the param `:hash`, because the suite regex has no digits.
- Test: `backend/test/fieldSync.test.js`

- [ ] **Step 1: Write the failing tests:**
  - `syncs scouting, deliveries and intakes with client ids`
  - `replayed outbox creates nothing new`: the same payload twice gives the second response all `duplicate`, and the row and event counts are unchanged.
  - `one bad item does not reject the batch`
  - `photo upload stores by hash and is served only to the same org`: B gets 404.
  - `photo over 1 MB is 413`
  - `non-jpeg is 415`
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test and `npm test`. Expected: pass.
- [ ] **Step 5: Commit** `feat: field sync for scouting, deliveries and intake; photo upload`.

### Task 7: Field PWA shell: install, outbox, sync status, PIN switch

**Files:**
- Create:
  - `frontend/public/field.webmanifest` (name "Agrivouch Field", `start_url` `/field`, `display` `standalone`, theme `#14532d`, icons from `favicon.svg`)
  - `frontend/public/field-sw.js`: caches the app shell; GET `/api/compliance/field-cache` is network-first with a cache fallback; all other API calls go to the network only.
- Create:
  - `frontend/src/field/outbox.js`: `idb` database `agrivouch-field`, stores `outbox` and `cache`.
  - `frontend/src/field/sync.js`
  - `frontend/src/field/FieldApp.jsx`
  - `frontend/src/field/strings.js` (en and sw)
- Modify: `frontend/src/App.jsx`: route `/field/*` outside the desktop layout. `/field` registers the SW with scope `/field`.
- Test: `frontend/src/test/field.test.jsx`

**Interfaces:**
- Produces:
  - `outbox.add(kind, record)`: assigns `id = crypto.randomUUID()` and `captured_at`, and stores `{kind, record, photoBlob?, status:'pending'}`.
  - `outbox.pending()`, `outbox.mark(id, status, error)`
  - `syncNow(api)`: uploads photos first (sets `photo_url`), posts one `/farm-ops/sync` batch grouped by kind, applies the per-item statuses, refreshes the field cache, and records `lastSync {at, ok, sent, failed}`.
  - `FieldApp`:
    - **Home:** big tiles for Register farmer, Spray (guardrail), Scouting, Harvest, Delivery, Intake QC, Scan QR, and Sync.
    - The header shows the officer's name, a Switch officer button (PIN pad, calls `/auth/pin-login`), the language toggle, and an online/offline dot.
    - It shows the pending count and the last sync time.

- [ ] **Step 1: Write the failing tests** (vitest with `fake-indexeddb/auto`, mocked `api`):
  - `outbox keeps records across reloads`
  - `syncNow sends pending records once and marks them`
  - `failed items stay pending with their error`
  - `home shows pending count and last sync`
  - `switch officer uses pin login and swaps the token`
  - `all tiles have Swahili labels`
- [ ] **Step 2: Run** `npx vitest run src/test/field.test.jsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Install `idb` and `jsqr`, and `fake-indexeddb` as a dev dependency.
- [ ] **Step 4: Run** `npx vitest run && npm run build`. Expected: pass.
- [ ] **Step 5: Commit** `feat: installable field app with offline outbox, sync status and PIN switching`.

### Task 8: Field workflows

**Files:**
- Create in `frontend/src/field/`:
  - `RegisterFarmer.jsx`: farmer plus a plot. The plot is either a GPS point or a walked polygon via `watchPosition`: points come every ≥5 m of movement, accuracy ≤25 m is kept, and Finish closes the ring. Area is computed with the shoelace formula on an equirectangular projection. A plot of 4 ha or more needs a polygon, per the EUDR note in the rule pack.
  - `Spray.jsx`: pick the cycle and product, then the offline guardrail using the shared `evaluateSpray` against the field cache. It shows the `VerdictCard` and the cache date, then saves to the outbox.
  - `Scouting.jsx`, `Harvest.jsx`, `Delivery.jsx`, `Intake.jsx`
  - `ScanQr.jsx`: camera via `getUserMedia` with `jsqr` decoding, and a manual code entry fallback. A scanned lot code opens that lot's summary from the cache, or from `/traceability/lots?code=` when online.
  - `photo.js`: `compressPhoto(file) → Blob`, canvas resize to at most 1280px, JPEG quality stepping down from 0.8 until it is at most 300 KB.
- Modify: the farmer and plot sync. Add sync kinds `farmers` and `plots` in Task 6's `SYNC_KINDS` if they are missing. Ruling allowed here: if they would need too much new code, register online-only with a clear message.
- Test: `frontend/src/test/fieldFlows.test.jsx`

- [ ] **Step 1: Write the failing tests:**
  - `offline guardrail shows red for chlorpyrifos with the cache date`
  - `server verdict replaces offline verdict after sync`: the offline verdict is amber; the sync response's `compliance.verdict` is red, so the record shows red with the note "Server re-check: red".
  - `walked polygon area is computed`: a 100 m × 100 m square gives 1.00 ha ±2%.
  - `plot of 4 ha or more requires a polygon`
  - `compressPhoto keeps images at or under 300 KB`: mock the canvas `toBlob` sizes.
  - `delivery form saves to outbox with crop cycle`
  - `manual QR entry opens the lot`
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run && npm run build`. Expected: pass.
- [ ] **Step 5: Commit** `feat: field workflows with offline guardrail, walked plots, photos and QR scan`.

### Task 9: Messages in the office UI and the end-to-end check

**Files:**
- Modify: `frontend/src/pages/farmers/` farmer detail to add a "Messages" tab, listing `GET /api/farmers/:id/messages` (new, owns farmer) newest first, with channel, direction, status and body.
- Modify: `backend/src/modules/m1_identity/farmers.routes.js` to add that route.
- Modify: `docs/` to add `docs/channels-setup.md`. It covers:
  - the env vars for each mode;
  - Africa's Talking USSD callback URL format (`https://<host>/api/channels/ussd?key=<USSD_CALLBACK_KEY>`);
  - Meta webhook setup.
- Test: `backend/test/channels.test.js` (add a case), `frontend/src/test/wedge.test.jsx` (add a case)

- [ ] **Step 1: Write the failing tests:**
  - `farmer messages list is org-scoped`
  - `messages tab lists SMS and USSD rows`
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Browser end-to-end** on the dev stack:
  - In `/field`, go offline (Playwright `context.setOffline(true)`), then record a spray (red guardrail shown) and a delivery.
  - Go back online, press Sync, and confirm the pending count drops to 0.
  - Confirm the delivery appears in Packhouse and the farmer's Messages tab shows the receipt SMS (status `logged`).
  - curl the USSD endpoint through the menu path `1`.
- [ ] **Step 5: Run** both full suites and the build. **Commit** `feat: farmer message history and channel setup guide`.
