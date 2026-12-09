import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');
const { rankSuspects } = await import('../src/compliance/forensics.js');

let A, h, lotId, incidentId, farms;
const q1 = async (sql, p) => (await pool.query(sql, p)).rows[0].id;

// Three farms supply one lot harvested on 2026-12-10:
//  - "Late": lambda-cyhalothrin on 12-08 (2 days before; PHI 7) → prime suspect
//  - "Early": lambda-cyhalothrin on 11-20 (20 days before)       → lower suspect
//  - "Clean": only abamectin                                     → cleared
async function farm(name, ai, appliedAt) {
  const farmer = await q1(`INSERT INTO farmers (org_id, name, phone) VALUES ($1,$2,'+254700000999') RETURNING id`, [A.orgId, `${name} Farmer`]);
  const fm = await q1(`INSERT INTO farms (farmer_id, org_id, name, county) VALUES ($1,$2,$3,'Kirinyaga') RETURNING id`, [farmer, A.orgId, `${name} Farm`]);
  const plot = await q1(`INSERT INTO plots (farm_id, name, area_ha) VALUES ($1,'P',1) RETURNING id`, [fm]);
  await pool.query(`INSERT INTO consents (farmer_id, granted_to, scope) VALUES ($1,$2,'records')`, [farmer, A.orgId]);
  const cyc = await q1(`INSERT INTO crop_cycles (plot_id, crop, destination) VALUES ($1,'french_beans','EU') RETURNING id`, [plot]);
  const input = await q1(`INSERT INTO input_products (trade_name, active_ingredient) VALUES ($1,$2) RETURNING id`, [`${name} product`, ai]);
  await pool.query(`INSERT INTO application_records (crop_cycle_id, input_id, applied_at) VALUES ($1,$2,$3)`, [cyc, input, appliedAt]);
  const hv = await q1(`INSERT INTO harvest_records (crop_cycle_id, harvested_at, quantity_kg) VALUES ($1,'2026-12-10T07:00:00Z',200) RETURNING id`, [cyc]);
  await pool.query('INSERT INTO lot_harvests (lot_id, harvest_id) VALUES ($1,$2)', [lotId, hv]);
  return { farmer, farm: fm, plot };
}

before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'FOR A', adminEmail: 'fora@test.local', password: 'Password1!' });
  h = { Authorization: `Bearer ${A.adminToken}` };
  lotId = await q1(`INSERT INTO lots (org_id, lot_code, crop, destination) VALUES ($1,'FOR-LOT-1','french_beans','EU') RETURNING id`, [A.orgId]);
  farms = {
    late: await farm('Late', 'Lambda-Cyhalothrin', '2026-12-08T06:00:00Z'),
    early: await farm('Early', 'lambda cyhalothrin', '2026-11-20T06:00:00Z'),
    clean: await farm('Clean', 'abamectin', '2026-12-01T06:00:00Z'),
  };
  incidentId = await q1(`INSERT INTO incidents (org_id, lot_id, incident_type, description) VALUES ($1,$2,'interception','Lambda-cyhalothrin 0.3 mg/kg at Schiphol') RETURNING id`, [A.orgId, lotId]);
});
after(() => pool.end());

test('mock recall records drill with elapsed time', async () => {
  const res = await request().post(`/api/traceability/lots/${A.ids.lot}/mock-recall`).set(h);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(typeof res.body.elapsed_ms, 'number');
  assert.ok(res.body.elapsed_ms >= 0);
  assert.equal(res.body.farms.length, 1);
  assert.equal(res.body.farms[0].farm_name, 'Kamau Farm');
  const { rows: [d] } = await pool.query('SELECT * FROM recall_drills WHERE id=$1', [res.body.drill_id]);
  assert.equal(d.lot_id, A.ids.lot);
  assert.equal(d.farms_found, 1);
  assert.equal(d.elapsed_ms, res.body.elapsed_ms);
  assert.ok(d.completed_at);
  const ev = await pool.query(`SELECT count(*)::int n FROM events WHERE type='recall.drill_completed' AND entity_id=$1`, [A.ids.lot]);
  assert.equal(ev.rows[0].n, 1);
});

test('mock recall includes forward consignments', async () => {
  const res = await request().post(`/api/traceability/lots/${A.ids.lot}/mock-recall`).set(h);
  assert.ok(res.body.consignments.some((c) => c.id === A.ids.consignment));
});

test('rankSuspects is pure and ignores other ingredients', () => {
  const lotFacts = {
    harvests: [{ id: 'h', harvested_at: '2026-12-10', crop_cycle_id: 'c', farm_id: 'f', plot: { id: 'p' }, farmer: { id: 'fr' } }],
    sprays: [{ application_id: 'a', active_ingredient: 'Abamectin', applied_at: '2026-12-09', crop_cycle_id: 'c' }],
    pack: { rules: { substances: [] } },
  };
  assert.deepEqual(rankSuspects({ lotFacts, activeIngredient: 'lambda-cyhalothrin' }), []);
  assert.equal(rankSuspects({ lotFacts, activeIngredient: 'abamectin 1.8EC' }).length, 1);
});

test('trace ranks the farm that broke PHI first', async () => {
  const res = await request().post(`/api/rejection/incidents/${incidentId}/trace`).set(h).send({ active_ingredient: 'λ-cyhalothrin', detected_mg_kg: 0.3 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.suspects.length, 2);
  const [first, second] = res.body.suspects;
  assert.equal(first.farm_id, farms.late.farm);
  assert.equal(first.days_before_harvest, 2);
  assert.equal(first.phi_days, 7);
  assert.ok(first.score > second.score);
  assert.equal(second.farm_id, farms.early.farm);
  const { rows: [i] } = await pool.query('SELECT root_cause_trace FROM incidents WHERE id=$1', [incidentId]);
  assert.equal(i.root_cause_trace.suspects[0].farm_id, farms.late.farm);
  const ev = await pool.query(`SELECT count(*)::int n FROM events WHERE type='incident.traced' AND entity_id=$1`, [incidentId]);
  assert.equal(ev.rows[0].n, 1);
});

test('trace clears farms that never used the ingredient', async () => {
  const res = await request().post(`/api/rejection/incidents/${incidentId}/trace`).set(h).send({ active_ingredient: 'lambda-cyhalothrin' });
  const cleared = res.body.clearedFarms.map((f) => f.farm_id);
  assert.deepEqual(cleared, [farms.clean.farm]);
  assert.equal(res.body.clearedFarms[0].farm_name, 'Clean Farm');
});

test('trace on incident without lot is 422', async () => {
  const noLot = await q1(`INSERT INTO incidents (org_id, incident_type, description) VALUES ($1,'interception','no lot') RETURNING id`, [A.orgId]);
  const res = await request().post(`/api/rejection/incidents/${noLot}/trace`).set(h).send({ active_ingredient: 'abamectin' });
  assert.equal(res.status, 422);
  const missing = await request().post(`/api/rejection/incidents/${incidentId}/trace`).set(h).send({});
  assert.equal(missing.status, 422);
});
