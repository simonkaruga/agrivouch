#!/bin/bash
BASE="http://localhost:4000"

RESP=$(curl -s -X POST $BASE/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@agrivouch.com","password":"Admin1234!"}')
T=$(echo $RESP | python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")
echo "Login OK"

echo -e "\n=== Rule Packs (should now have avocado, coffee + France overlay) ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/compliance/rule-packs | python3 -c "
import sys,json
packs = json.load(sys.stdin)
for p in packs:
    overlay = ' [FR overlay]' if p.get('rules') and 'country_overlays' in str(p) else ''
    print(f\"  {p['crop']} -> {p['destination']} v{p['version']}{overlay}\")
"

echo -e "\n=== Get farms to find a plot ID ==="
FARMS=$(curl -s -H "Authorization: Bearer $T" $BASE/api/farms)
FARM_ID=$(echo $FARMS | python3 -c "import sys,json; print(json.load(sys.stdin)[0]['id'])")
echo "Farm ID: $FARM_ID"

PLOTS=$(curl -s -H "Authorization: Bearer $T" $BASE/api/farms/$FARM_ID/plots)
PLOT_ID=$(echo $PLOTS | python3 -c "import sys,json; d=json.load(sys.stdin); print(d[0]['id']) if d else print('')")
echo "Plot ID: $PLOT_ID"

echo -e "\n=== Create crop cycle (french beans -> EU) ==="
CYCLE=$(curl -s -X POST $BASE/api/farm-ops/cycles \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d "{\"plot_id\":\"$PLOT_ID\",\"crop\":\"french_beans\",\"destination\":\"EU\",\"planted_at\":\"2026-10-01\",\"expected_harvest_at\":\"2026-12-20\"}")
CYCLE_ID=$(echo $CYCLE | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
echo "Cycle ID: $CYCLE_ID"

echo -e "\n=== Add banned chemical (chlorpyrifos) — should FAIL compliance ==="
INPUT=$(curl -s -X POST $BASE/api/farm-ops/inputs \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d '{"trade_name":"Dursban 4E","active_ingredient":"chlorpyrifos","pcpb_reg_no":"PCPB-001"}')
INPUT_ID=$(echo $INPUT | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

APP=$(curl -s -X POST $BASE/api/farm-ops/applications \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d "{\"crop_cycle_id\":\"$CYCLE_ID\",\"input_id\":\"$INPUT_ID\",\"applied_at\":\"2026-11-01T08:00:00Z\",\"rate_per_ha\":1.5,\"unit\":\"L/ha\",\"reason\":\"aphid control\",\"geo_lat\":-0.4833,\"geo_lng\":37.2833}")
echo $APP | python3 -c "
import sys,json
d=json.load(sys.stdin)
c=d.get('compliance',{})
print(f\"  Status: {c.get('status')} | Score: {c.get('vouch_score')}\")
for v in (c.get('violations') or []):
    if v.get('severity') in ['critical','high']:
        print(f\"  ⚠️  {v['message'][:80]}\")
"

echo -e "\n=== Add safe chemical (spinosad) — should PASS ==="
INPUT2=$(curl -s -X POST $BASE/api/farm-ops/inputs \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d '{"trade_name":"Tracer 120SC","active_ingredient":"spinosad","pcpb_reg_no":"PCPB-002"}')
INPUT2_ID=$(echo $INPUT2 | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

APP2=$(curl -s -X POST $BASE/api/farm-ops/applications \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d "{\"crop_cycle_id\":\"$CYCLE_ID\",\"input_id\":\"$INPUT2_ID\",\"applied_at\":\"2026-11-05T08:00:00Z\",\"rate_per_ha\":0.5,\"unit\":\"L/ha\",\"reason\":\"thrips control\",\"geo_lat\":-0.4833,\"geo_lng\":37.2833}")
echo $APP2 | python3 -c "
import sys,json
d=json.load(sys.stdin)
c=d.get('compliance',{})
print(f\"  Status: {c.get('status')} | Score: {c.get('vouch_score')}\")
"

echo -e "\n=== Record harvest ==="
HARVEST=$(curl -s -X POST $BASE/api/farm-ops/harvests \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d "{\"crop_cycle_id\":\"$CYCLE_ID\",\"harvested_at\":\"2026-12-15T06:00:00Z\",\"quantity_kg\":450,\"grade\":\"Export Grade 1\",\"geo_lat\":-0.4833,\"geo_lng\":37.2833}")
HARVEST_ID=$(echo $HARVEST | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
echo "Harvest ID: $HARVEST_ID"

echo -e "\n=== Create lot and link harvest ==="
LOT=$(curl -s -X POST $BASE/api/traceability/lots \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d '{"lot_code":"LOT-2026-001","crop":"french_beans","destination":"EU","quantity_kg":450}')
LOT_ID=$(echo $LOT | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
echo "Lot ID: $LOT_ID"

curl -s -X POST $BASE/api/traceability/lots/$LOT_ID/harvests \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d "{\"harvest_ids\":[\"$HARVEST_ID\"]}" | python3 -c "
import sys,json; d=json.load(sys.stdin)
print(f\"  Vouch Score after linking: {d.get('vouch_score')}\")
"

echo -e "\n=== Packhouse intake QC ==="
curl -s -X POST $BASE/api/packhouse/intake \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d "{\"lot_id\":\"$LOT_ID\",\"gross_weight_kg\":450,\"accepted_kg\":420,\"rejected_kg\":30,\"defect_pct\":6.7,\"grade\":\"Export Grade 1\",\"rejection_reason\":\"minor blemishes\"}" | python3 -c "
import sys,json; d=json.load(sys.stdin)
print(f\"  QC Status: {d.get('qc_status')} | Accepted: {d.get('accepted_kg')}kg | Rejected: {d.get('rejected_kg')}kg\")
if d.get('warnings'): print(f\"  Warnings: {d['warnings']}\")
"

echo -e "\n=== Delivery receipt ==="
FARMER_ID=$(curl -s -H "Authorization: Bearer $T" $BASE/api/farmers | python3 -c "import sys,json; print(json.load(sys.stdin)[0]['id'])")
curl -s -X POST $BASE/api/packhouse/receipts \
  -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  -d "{\"farmer_id\":\"$FARMER_ID\",\"lot_id\":\"$LOT_ID\",\"delivered_at\":\"2026-12-15T10:00:00Z\",\"quantity_kg\":420,\"price_per_kg\":85,\"payment_due_at\":\"2027-01-15\"}" | python3 -c "
import sys,json; d=json.load(sys.stdin)
print(f\"  Receipt: {d.get('receipt_code')} | Total: KES {d.get('total_amount')} | Payment: {d.get('payment_status')}\")
"

echo -e "\n=== EUDR check on plot ==="
curl -s -X POST $BASE/api/packhouse/eudr-check/$PLOT_ID \
  -H "Authorization: Bearer $T" | python3 -c "
import sys,json; d=json.load(sys.stdin)
print(f\"  EUDR Status: {d.get('status')} | Notes: {str(d.get('notes',''))[:80]}\")
"

echo -e "\n=== Mock recall trace ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/traceability/recall/LOT-2026-001 | python3 -c "
import sys,json; d=json.load(sys.stdin)
print(f\"  Lot: {d.get('lot_code')} | Crop: {d.get('crop')} | Score: {d.get('vouch_score')}\")
print(f\"  Farms in trace: {len(d.get('trace') or [])}\")
"

echo -e "\n=== Compliance dashboard ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/compliance/dashboard | python3 -c "
import sys,json; d=json.load(sys.stdin)
print(f\"  Farms: {d['total_farms']} | Applications: {d['total_applications']} | Avg Score: {d['avg_vouch_score']}\")
print(f\"  Pass: {d['passed_checks']} | Warn: {d['warned_checks']} | Fail: {d['failed_checks']}\")
"

echo -e "\n=== Anti-fraud anomalies ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/anti-fraud/anomalies | python3 -c "
import sys,json; d=json.load(sys.stdin)
print(f\"  Total anomalies: {d['total']}\")
for a in d['anomalies']: print(f\"  - {a['type']} ({a['severity']})\")
"

echo -e "\nAll v3.2 tests done."
