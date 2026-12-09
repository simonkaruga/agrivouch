import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg } = await import('../src/db/fixtures.js');

let A, h;
before(async () => {
  await resetTestDb();
  A = await seedOrg(pool, { name: 'PROV A', adminEmail: 'prova@test.local', password: 'Password1!' });
  h = { Authorization: `Bearer ${A.adminToken}` };
  // Fixture plot: 0.5 ha of french beans → cap 0.5 × 15000 = 7500 kg per cycle.
});
after(() => pool.end());

const receipt = (over = {}) => request().post('/api/packhouse/receipts').set(h)
  .send({ farmer_id: A.ids.farmer, crop_cycle_id: A.ids.cycle, delivered_at: new Date().toISOString(), quantity_kg: 1000, ...over });

test('delivery within capacity is not flagged', async () => {
  const res = await receipt({ quantity_kg: 3000 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.capacity_flag, false);
  assert.equal(res.body.crop_cycle_id, A.ids.cycle);
});

test('delivery beyond capacity is flagged and schedules a spot check', async () => {
  const before = (await pool.query(`SELECT count(*)::int n FROM spot_checks WHERE reason='capacity_exceeded'`)).rows[0].n;
  const res = await receipt({ quantity_kg: 5000 }); // cumulative 8000 > 7500
  assert.equal(res.status, 201);
  assert.equal(res.body.capacity_flag, true);
  assert.deepEqual(res.body.capacity_detail, { delivered_kg: 8000, cap_kg: 7500, area_ha: 0.5, crop: 'french_beans' });
  const { rows } = await pool.query(`SELECT * FROM spot_checks WHERE reason='capacity_exceeded' ORDER BY created_at DESC`);
  assert.equal(rows.length, before + 1);
  assert.equal(rows[0].farmer_id, A.ids.farmer);
  assert.equal(rows[0].farm_id, A.ids.farm);
  assert.equal(rows[0].status, 'scheduled');
});

test('crop_cycle_id is required', async () => {
  const res = await receipt({ crop_cycle_id: undefined });
  assert.equal(res.status, 422);
});

test("delivery for another farmer's cycle is rejected", async () => {
  const other = (await pool.query(`INSERT INTO farmers (org_id, name) VALUES ($1,'Other Farmer') RETURNING id`, [A.orgId])).rows[0].id;
  const res = await receipt({ farmer_id: other });
  assert.equal(res.status, 422);
  assert.equal(res.body.error, 'Cycle does not belong to this farmer');
});

test('delivery writes ledger event', async () => {
  const res = await receipt({ quantity_kg: 10 });
  const ev = await pool.query(`SELECT payload FROM events WHERE type='delivery.received' AND entity_id=$1`, [res.body.id]);
  assert.equal(ev.rows.length, 1);
  assert.equal(ev.rows[0].payload.crop_cycle_id, A.ids.cycle);
  assert.equal(ev.rows[0].payload.capacity_flag, true);
});
