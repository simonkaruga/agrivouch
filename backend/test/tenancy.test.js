import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDb, pool } from './helpers/db.js';
import { request } from './helpers/app.js';
import { listRoutes } from './helpers/routeInventory.js';
import { createApp } from '../src/app.js';
import { seedOrg, seedRulePacks } from '../src/db/fixtures.js';

// Which fixture entity fills a route param. Key: "<segment before param>/<param>" or "<param>".
const PARAM_ENTITY = {
  'farmers/:id': 'farmer', 'farms/:id': 'farm', ':farmId': 'farm', ':consentId': 'consent',
  'cycles/:id': 'cycle', ':applicationId': 'application', 'assessments/:id': 'assessment',
  'non-conformances/:id': 'nonConformance', 'samples/:id': 'sample', 'lots/:id': 'lot',
  'consignments/:id': 'consignment', ':lotCode': 'lotCode', 'documents/:id': 'document',
  ':consignmentId': 'consignment', 'users/:id': 'user', 'incidents/:id': 'incident',
  'workers/:id': 'worker', ':farmerId': 'farmer', ':orgId': 'org', 'consignment/:id': 'consignment',
  'farm/:id': 'farm', 'logistics/:id': 'shipment', 'contracts/:id': 'contract', 'payments/:id': 'payment',
  'finance/:id': 'financePackage', ':farmer_id': 'farmer', 'conversations/:id': 'conversation',
  ':lot_id': 'lot', 'alerts/:id': 'weatherAlert', 'reports/:id': 'esgReport', 'orders/:id': 'agrovetOrder',
  'production/:id': 'plan', 'keys/:id': 'apiKey', ':lotId': 'lot', 'receipts/:id': 'receipt', ':plotId': 'plot',
  // Global reference data (not org-owned); write permissions are covered by permissions.test.js
  'rule-packs/:id': 'GLOBAL', ':country_code': 'GLOBAL', 'shock-radar/:id': 'GLOBAL', 'products/:id': 'GLOBAL',
};

// A body that passes validation on the route when sent by the owner, so the cross-org call
// really exercises the scoping check rather than failing validation first.
const BODY = {
  'PUT /api/farmers/:id': { name: 'Changed' },
  'POST /api/farmers/:id/consent': { scope: 'records' },
  'POST /api/farms/:farmId/plots': { name: 'Plot X', area_ha: 1, land_evidence: 'lease', trust_level: 2 },
  'PATCH /api/certification/assessments/:id': { status: 'submitted' },
  'PATCH /api/certification/non-conformances/:id': { status: 'closed', corrective_action: 'fixed' },
  'PATCH /api/quality/samples/:id/results': { results: { residues: [{ active_ingredient: 'abamectin', detected_mg_kg: 0.001, mrl_mg_kg: 0.02 }] } },
  'POST /api/traceability/lots/:id/harvests': { harvest_ids: ['HARVEST'] },
  'PATCH /api/traceability/lots/:id/status': { status: 'packed' },
  'POST /api/traceability/consignments/:id/lots': { lot_ids: ['LOT'] },
  'PATCH /api/traceability/consignments/:id/status': { status: 'documents_ready' },
  'PATCH /api/export-docs/documents/:id': { status: 'submitted' },
  'PATCH /api/rejection/incidents/:id': { status: 'investigating' },
  'PATCH /api/workers/workers/:id': { name: 'Changed' },
  'PATCH /api/logistics/:id/status': { status: 'departed' },
  'POST /api/logistics/:id/cold-chain': { sensor_id: 'S2', temp_c: 5 },
  'PATCH /api/market/contracts/:id/status': { status: 'active' },
  'PATCH /api/market/payments/:id/status': { status: 'completed' },
  'PATCH /api/finance/:id/status': { status: 'shared' },
  'POST /api/ai/conversations/:id/message': { text: 'hello', language: 'en' },
  'PATCH /api/weather/alerts/:id/status': { status: 'expired' },
  'PATCH /api/esg/reports/:id/status': { status: 'submitted' },
  'PATCH /api/agrovet/orders/:id/status': { status: 'confirmed' },
  'PATCH /api/production/:id/status': { status: 'approved' },
  'POST /api/production/:id/actuals': { week_start: '2026-12-07', actual_kg: 10 },
  'PATCH /api/packhouse/receipts/:id/payment': { payment_status: 'paid' },
  'POST /api/packhouse/eudr-check/:plotId': {},
  'POST /api/rejection/incidents/:id/trace': { active_ingredient: 'abamectin' },
};

let A, B, routes;
const ALLOWED = new Set([401, 403, 404, 422]);

function entityFor(path, param) {
  const seg = path.split('/');
  const i = seg.indexOf(param);
  return PARAM_ENTITY[`${seg[i - 1]}/${param}`] ?? PARAM_ENTITY[param];
}

function fill(path, fx) {
  const used = [];
  const url = path.replace(/:[A-Za-z_]+/g, (param) => {
    const e = entityFor(path, param);
    const v = e === 'org' ? fx.orgId : e === 'GLOBAL' ? null : fx.ids[e];
    used.push(v);
    return v;
  });
  return { url, used };
}

function bodyFor(route, fx) {
  const b = structuredClone(BODY[`${route.method} ${route.path}`] ?? {});
  for (const [k, v] of Object.entries(b)) {
    if (Array.isArray(v)) b[k] = v.map(x => x === 'HARVEST' ? fx.ids.harvest : x === 'LOT' ? fx.ids.lot : x);
  }
  return b;
}

async function snapshotOrg(fx) {
  const allIds = [fx.orgId, ...Object.values(fx.ids)];
  const { rows: tables } = await pool.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'
     AND table_name NOT IN ('audit_log','api_usage_log','schema_migrations','events','ledger_heads','refresh_tokens')`
  );
  const snap = {};
  for (const { table_name } of tables) {
    const { rows } = await pool.query(`SELECT row_to_json(t)::text AS j FROM ${table_name} t`);
    snap[table_name] = rows.map(r => r.j).filter(j => allIds.some(id => j.includes(id))).sort();
  }
  return snap;
}

before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'Org A', adminEmail: 'a@tenancy.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'Org B', adminEmail: 'b@tenancy.local', password: 'Password1!' });
  const { rows } = await pool.query('SELECT lot_code FROM lots WHERE id=$1', [A.ids.lot]);
  A.ids.lotCode = rows[0].lot_code;
  const { rows: rb } = await pool.query('SELECT lot_code FROM lots WHERE id=$1', [B.ids.lot]);
  B.ids.lotCode = rb[0].lot_code;
  routes = listRoutes(createApp()).filter(r => r.path.startsWith('/api') && r.path.includes(':'));
});
after(() => pool.end());

test('inventory covers every param route', () => {
  const unknown = [];
  for (const r of routes) for (const p of r.path.match(/:[A-Za-z_]+/g)) if (!entityFor(r.path, p)) unknown.push(`${r.path} ${p}`);
  assert.deepEqual(unknown, []);
});

test('cross-org access to every param route is denied and leaks nothing', async () => {
  const before = await snapshotOrg(A);
  const failures = [];
  const aIds = [A.orgId, ...Object.values(A.ids)];
  for (const r of routes) {
    if (r.path.split('/').some(s => s.startsWith(':') && entityFor(r.path, s) === 'GLOBAL')) continue;
    const { url, used } = fill(r.path, A);
    const res = await request()[r.method.toLowerCase()](url)
      .set('Authorization', `Bearer ${B.adminToken}`).send(bodyFor(r, B));
    const text = JSON.stringify(res.body);
    const leaked = aIds.filter(id => !used.includes(id) && text.includes(id));
    if (!ALLOWED.has(res.status) || leaked.length) failures.push(`cross-org ${r.method} ${r.path} -> ${res.status}${leaked.length ? ' leaked ' + leaked.length : ''}`);
  }
  const afterSnap = await snapshotOrg(A);
  for (const t of Object.keys(before)) {
    if (JSON.stringify(before[t]) !== JSON.stringify(afterSnap[t])) failures.push(`org A data changed in ${t}`);
  }
  assert.deepEqual(failures, []);
});

test('writes referencing another org\'s records are rejected', async () => {
  const before = await snapshotOrg(A);
  const refs = {
    farm_id: A.ids.farm, farmer_id: A.ids.farmer, plot_id: A.ids.plot, crop_cycle_id: A.ids.cycle,
    lot_id: A.ids.lot, lot_ids: [A.ids.lot], harvest_id: A.ids.harvest, harvest_ids: [A.ids.harvest],
    consignment_id: A.ids.consignment, shipment_id: A.ids.shipment, application_id: A.ids.application,
    assessment_id: A.ids.assessment, delivery_id: A.ids.receipt, consent_id: A.ids.consent,
    worker_id: A.ids.worker, contract_id: A.ids.contract, plan_id: A.ids.plan,
  };
  const failures = [];
  const creates = listRoutes(createApp()).filter(r => r.path.startsWith('/api') && ['POST', 'PUT', 'PATCH'].includes(r.method));
  for (const r of creates) {
    const url = r.path.includes(':') ? fill(r.path, B).url : r.path;
    if (url.includes('null')) continue;
    const body = { name: 'x', crop: 'french_beans', destination: 'EU', quantity_kg: 10, ...refs };
    const res = await request()[r.method.toLowerCase()](url).set('Authorization', `Bearer ${B.adminToken}`).send(body);
    if (res.status < 400) failures.push(`${r.method} ${r.path} accepted foreign refs (${res.status})`);
  }
  const afterSnap = await snapshotOrg(A);
  for (const t of Object.keys(before)) {
    if (JSON.stringify(before[t]) !== JSON.stringify(afterSnap[t])) failures.push(`org A data changed in ${t}`);
  }
  assert.deepEqual(failures, []);
});

test('nested child routes deny cross-org', async () => {
  const res = await request().delete(`/api/farmers/${B.ids.farmer}/consent/${A.ids.consent}`)
    .set('Authorization', `Bearer ${B.adminToken}`);
  const { rows } = await pool.query('SELECT is_active FROM consents WHERE id=$1', [A.ids.consent]);
  assert.equal(rows[0].is_active, true, `consent revoked cross-org (status ${res.status})`);
});

test('test bodies are valid for the owner (so cross-org checks are meaningful)', async () => {
  const failures = [];
  const writes = routes.filter(r => ['POST', 'PUT', 'PATCH'].includes(r.method) && !r.path.includes('/open/v1/'))
    .filter(r => !r.path.split('/').some(s => s.startsWith(':') && entityFor(r.path, s) === 'GLOBAL'));
  for (const r of writes) {
    const { url } = fill(r.path, B);
    const res = await request()[r.method.toLowerCase()](url).set('Authorization', `Bearer ${B.adminToken}`).send(bodyFor(r, B));
    if (res.status >= 400) failures.push(`${r.method} ${r.path} -> ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
  }
  assert.deepEqual(failures, []);
});

test('every write route validates input', async () => {
  const failures = [];
  const writes = listRoutes(createApp()).filter(r => r.path.startsWith('/api') && ['POST', 'PUT', 'PATCH'].includes(r.method));
  for (const r of writes) {
    const url = r.path.includes(':') ? fill(r.path, B).url : r.path;
    if (url.includes('null')) continue;
    const res = await request()[r.method.toLowerCase()](url).set('Authorization', `Bearer ${B.adminToken}`).send({});
    if (res.status >= 500) failures.push(`${r.method} ${r.path} -> ${res.status}`);
  }
  assert.deepEqual(failures, []);
});
