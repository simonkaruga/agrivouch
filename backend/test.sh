#!/bin/bash
set -e

BASE="http://localhost:4000"

echo "=== Health ==="
curl -s $BASE/health

echo -e "\n=== Login ==="
RESP=$(curl -s -X POST $BASE/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@agrivouch.com","password":"Admin1234!"}')
echo $RESP
T=$(echo $RESP | python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")

echo -e "\n=== Farmers ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/farmers

echo -e "\n=== Farms ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/farms

echo -e "\n=== Compliance Dashboard ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/compliance/dashboard

echo -e "\n=== Rule Packs ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/compliance/rule-packs

echo -e "\n=== Farm Ops - Cycles ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/farm-ops/cycles

echo -e "\n=== Lots ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/traceability/lots

echo -e "\n=== Consignments ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/traceability/consignments

echo -e "\n=== Admin Stats ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/admin/stats

echo -e "\n=== Anti-Fraud Anomalies ==="
curl -s -H "Authorization: Bearer $T" $BASE/api/anti-fraud/anomalies

echo -e "\n=== Create Farmer ==="
curl -s -X POST $BASE/api/farmers \
  -H "Authorization: Bearer $T" \
  -H "Content-Type: application/json" \
  -d '{"name":"Mary Wanjiku","phone":"+254722000002","language":"sw","location_name":"Meru"}'

echo -e "\n\nAll tests done."
