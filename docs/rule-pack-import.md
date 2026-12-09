# Importing rule packs and the PCPB register

Agrivouch never invents a limit. Every pesticide verdict quotes the rule-pack row, or the PCPB register row, that it came from. This guide explains how platform admins keep those sources current.

Only admins of the **Agrivouch Platform** organisation can import or verify. Exporter admins cannot. Every import and every verification is written to the ledger.

## 1. Destination MRL file (one per crop and destination pack)

Header row, exactly these columns:

```csv
active_ingredient,status,mrl_mg_kg,phi_days,source,source_url,effective_from
abamectin,approved,0.02,3,EU Reg (EU) 2023/1234,https://eur-lex.europa.eu/eli/reg/2023/1234/oj,2026-01-01
chlorpyrifos,banned,0.01,,Commission Reg (EU) 2020/1085,,2020-11-13
```

| Column | Rule |
|---|---|
| `active_ingredient` | Required. Spelling variants are normalised: `Lambda-Cyhalothrin 50EC` and `λ cyhalothrin` both become `lambda-cyhalothrin`. Two rows that normalise to the same name reject the file. |
| `status` | `approved`, `banned` or `not_approved`. Banned and not-approved substances always give a **red** verdict. |
| `mrl_mg_kg` | Required for `approved` rows, as a non-negative number. Optional for banned rows; when given, it is the limit of determination. |
| `phi_days` | Pre-harvest interval in whole days. Leave it empty when the source does not state one; the guardrail then gives **amber** "PHI unknown". |
| `source` | Required. The regulation or list the limit comes from. It is shown to field officers next to the verdict. |
| `source_url` | Optional link to the official text. |
| `effective_from` | Required, in `YYYY-MM-DD` format. The date the limit applies from. |

Substances that are not in the file fall back to the pack's default MRL: 0.01 mg/kg for the EU (Reg. 396/2005 Art. 18(1)(b)). The verdict for them is **amber**.

**Where to get the data:**
- **EU:** use the EU Pesticides Database (Food Safety, "MRLs" section). Search by product, for example "Beans (with pods)" (code 0260010), and export to Excel. Keep the active substance, MRL and legal-act columns. Save as CSV and add `status`, `phi_days` and `effective_from`. PHI comes from the product label or the exporter's GAP protocol, not from the EU database.
- **UK:** use the HSE/CRD MRL database.
- **Country suspensions** (for example France's import suspensions) are not part of this file. Add them on the pack as a country overlay from the compliance console.

**What an import does:**
- It creates a **new pack version**, `2025.1+import.<timestamp>`, effective today, with `substances` replaced. Overlays, maturity rules and EUDR flags are carried over.
- It closes the previous version from yesterday.
- The new version starts **unverified**, and every verdict shows an "Unverified rules" badge until a specialist verifies it.

**Errors:** if any row is invalid, the whole file is rejected (HTTP 422) with each bad line number and the reason. Nothing is partly applied. Fix the lines and re-upload.

## 2. PCPB register file

```csv
active_ingredient,crop,registered,reg_no,trade_name
abamectin,french_beans,yes,PCPB(CR)1001,Dynamec 1.8EC
abamectin,avocado,no,,
```

- `registered` accepts `yes`, `no`, `true` or `false`.
- Crops are normalised: `french beans` becomes `french_beans`.
- Rows are matched on (active ingredient, crop, reg_no) and updated in place, so re-importing the register is safe.

**Source:** the Pest Control Products Board publishes the list of registered pest control products for use on crops. Convert it to one row per active ingredient and crop. A product with no row for an ingredient gives **amber** "no registration data". Rows that exist but are not registered for the crop give **red**.

## 3. Verifying a pack

When a compliance specialist has checked a pack version against the official sources, open the compliance console and press **Verify**. This calls `POST /api/compliance/rule-packs/:id/verify`. The pack records who verified it and when, and verdicts stop showing the "Unverified rules" badge.

## API

| Method | Path | Body |
|---|---|---|
| POST | `/api/compliance/rule-packs/:id/import` | `text/csv` body, or JSON `{ "csv": "..." }` |
| POST | `/api/compliance/pcpb/import` | as above |
| POST | `/api/compliance/rule-packs/:id/verify` | none |
| GET | `/api/compliance/rule-packs/active` | Packs in force today, for offline caching on field devices |
