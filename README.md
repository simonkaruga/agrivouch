# AGRIVOUCH

> Vouched from farm to destination. One trusted platform for compliance, traceability, markets and finance in fresh produce and export agriculture.

---

## Project Structure

```
agrivouch/
├── frontend/   # Web dashboard, mobile app, farmer-facing interfaces
└── backend/    # API, compliance engine, rule packs, data, integrations
```

---

## Running locally

Requirements: Node 20+, PostgreSQL 14+ (PostGIS optional locally).

```bash
cp backend/.env.example backend/.env   # then fill in secrets (openssl rand -base64 32)
createdb agrivouch && createdb agrivouch_test
npm install --prefix backend && npm install --prefix frontend
npm run db:migrate --prefix backend
npm run db:seed --prefix backend       # demo logins: admin@agrivouch.com / Admin1234!
npm run dev                            # API on :4000, web on :3000
```

## Tests

```bash
npm test --prefix backend    # API, tenancy, permissions, auth, ledger (uses agrivouch_test)
npm test --prefix frontend   # every page renders; session refresh
```

## Deploy

See [docs/deploy.md](docs/deploy.md) for Docker Compose deployment, HTTPS, backups and upgrades.

---

## Frontend

**What it covers**

| Interface | Users | Tech notes |
|---|---|---|
| Web dashboard | Exporters, compliance managers, cooperatives, associations, auditors, buyers | Component-based framework (e.g. React). Rich dashboards, charts, document flows. |
| Field officer mobile app | Field officers, agents, packhouse staff | Cross-platform (Flutter or React Native), Android-first, **offline-first** with sync. |
| Farmer-facing channels | Smallholder farmers | SMS, USSD, WhatsApp Business. Low data, Swahili and English, icon-led flows. |
| Auditor / buyer portal | Certification bodies, auditors, importers | Read-only, consent-gated web views. |
| Admin console | Agrivouch staff | Rule pack management, billing, integration monitoring. |

**Key UX principles**
- Offline-first: capture data in the field, sync when connected
- Low data cost: compressed images, light payloads
- Language: English and Swahili first, voice prompts, icon-led for low literacy
- Outdoor-ready: high contrast, large buttons
- Role-based: each user sees only what their role requires
- Visible trust: farmers can see their own records and who has accessed them

**Modules with significant frontend work**

| Module | Frontend surface |
|---|---|
| M1 Identity, Registry, Consent | Farm and farmer registration flows, consent screens |
| M2 Farm Operations | Offline spray, input and harvest capture forms |
| M3 Compliance Engine | Spray advisor alerts, Vouch Score display, risk warnings |
| M4 Certification and Audit | Self-assessment checklists, evidence upload, audit-ready export packs |
| M5 Quality and Lab | Sample request forms, result views, residue trend charts |
| M6 Traceability | Lot lineage viewer, QR/barcode scanning, mock recall UI |
| M7 Export Documentation | Per-consignment document checklist, error highlights |
| M8 Logistics | Booking status, live tracking map, delay alerts |
| M9 Market and Payments | Supplier profiles, contract views, payment tracker, price charts |
| M11 Analytics | Exporter, cooperative, regulator and donor dashboards; early-warning maps |
| M12 AI Layer | Chat assistant (Swahili/English), photo pest ID, document checker |
| M17 Training | Micro-lesson player (WhatsApp, SMS, voice, app), farm compliance score display |
| M18 Auditor/Buyer Portals | Secure read-only portal, document request flows |
| M19 Shock Radar | Alert feed, affected-consignment highlights |

---

## Backend

**What it covers**

| Layer | Responsibility |
|---|---|
| API | REST/GraphQL endpoints consumed by all frontend surfaces |
| Compliance Engine (M3) | Rule pack evaluation, Vouch Score calculation, spray advice, rejection-risk prediction |
| Rule Packs | Versioned, crop- and destination-specific rules (MRLs, PHIs, banned chemicals, EUDR, GlobalG.A.P.) |
| Data model | Relational + geospatial (PostgreSQL + PostGIS). Core entities: Farm, Plot, Crop Cycle, Application Record, Lot, Consignment, Document, Invoice, Consent, Audit Log, Rule Pack, Incident. |
| File storage | Cloud object storage for photos, lab reports, certificates |
| Background jobs | Alerts, document generation, sync, rule-change monitoring |
| Messaging | SMS/USSD aggregator and WhatsApp Business API integrations |
| Payments | M-Pesa (Daraja), bank APIs |
| AI layer (M12) | LLM with retrieval over rule packs and farm records; image models for pest ID |
| Anti-fraud (M21) | Geo-stamp validation, duplicate detection, anomaly alerts, append-only records |
| Multi-tenancy | Strict organisation-scoped data separation |
| Auth | Role-based access control; strong auth for exporters/staff, PIN/OTP for farmers |

**External integrations**

| System | Purpose |
|---|---|
| AFA / HCD (NHTS) | Farm registration sync, export dispatch records |
| KenTrade | Single-window permit and clearance interfaces |
| KEPHIS | Phytosanitary certification, inspection scheduling, lab results |
| PCPB | Registered pesticide product data |
| Accredited labs | Residue result import |
| Airlines / forwarders / cargo platforms | Logistics status and booking data |
| Cold-chain sensors (IoT) | Temperature and location telemetry |
| Satellite / land-cover services | EUDR deforestation-free evidence, plot geolocation |
| Mobile money (M-Pesa) | Farmer and supplier payments |
| Banks / invoice discounters / insurers | Finance enablement data packages (M10), with consent |
| SMS/USSD aggregators | Farmer alerts and USSD flows |
| WhatsApp Business API | Farmer messages, spray alerts, micro-lessons |
| Destination-market rule feeds | Regulatory change monitoring for rule pack updates |

**Modules with significant backend work**

| Module | Backend responsibility |
|---|---|
| M1 Identity, Registry, Consent | Org/user/farmer/farm/plot data model, consent records, land-evidence trust levels |
| M2 Farm Operations | Offline sync, crop cycle, input and spray records |
| M3 Compliance Engine | Rule pack engine, MRL/PHI checks, Vouch Score, alert dispatch |
| M4 Certification | Checklist engine, evidence linking, non-conformance and corrective action tracking |
| M5 Quality and Lab | Sample plans, result intake, residue trend analysis |
| M6 Traceability | Lot lineage, mass balance, mock recall, NHTS sync |
| M7 Export Docs | Document checklist engine, KenTrade/KEPHIS integration, EUDR data assembly |
| M8 Logistics | Booking and tracking integrations, cold-chain sensor ingestion, contingency tools |
| M9 Market and Payments | Contract and order management, M-Pesa integration, payment ageing |
| M10 Finance Enablement | Verified delivery/invoice package builder, farmer financial passport, consent-gated sharing |
| M11 Analytics | Aggregation pipelines, anonymised sector analytics, early-warning maps |
| M12 AI Layer | LLM retrieval pipeline, image model API, advice logging |
| M13 Admin | Billing, usage metering, rule pack console, integration monitoring |
| M14 Rejection Forensics | Root-cause workflow, corrective actions, season-over-season learning reports |
| M19 Shock Radar | Rule-change and disruption monitoring, affected-record flagging |
| M21 Anti-Fraud | Geo-stamp checks, anomaly detection, append-only audit log |
| M25 Open APIs | Documented partner APIs, data export, standards-based identifiers |

---

## Technical Decisions

| Concern | Decision |
|---|---|
| Architecture | Modular monolith first; split services where load demands |
| Database | PostgreSQL + PostGIS |
| Mobile | Flutter or React Native, Android-first, offline-first |
| Messaging | SMS/USSD aggregator + WhatsApp Business API |
| Payments | M-Pesa Daraja |
| AI | LLM with retrieval over rule packs; image models for pest ID |
| Blockchain | Not used; signed append-only records give equivalent trust at lower cost |
| Data law | Kenya Data Protection Act (2019); data protection impact assessments required |
| Hosting | Cloud with East Africa regional presence |

---

## Phases (build order)

| Phase | Focus |
|---|---|
| 1 | Identity, farm ops, compliance engine, traceability v1, alerts, verification basics — pilot |
| 2 | Certification, quality/lab, export docs, EUDR, rejection forensics, food safety, worker compliance, auditor/buyer portals |
| 3 | Logistics, market, payments, shock radar, weather intelligence, agrovet, production planning |
| 4 | Finance enablement, analytics, AI layer complete, sustainability/ESG, advanced anti-fraud |
| 5 | Open APIs, additional crops/markets, regional expansion, white-label |
