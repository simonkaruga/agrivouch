import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');

let A, B;
before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'FC A', adminEmail: 'fca@test.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'FC B', adminEmail: 'fcb@test.local', password: 'Password1!' });
});
after(() => pool.end());

test("field cache returns active packs, pcpb, products and only this org's cycles", async () => {
  const res = await request().get('/api/compliance/field-cache').set({ Authorization: `Bearer ${A.adminToken}` });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.generated_at);
  assert.ok(res.body.packs.length >= 1);
  assert.ok(res.body.packs.every((p) => p.rules && p.version && 'verification_status' in p));
  assert.ok(Array.isArray(res.body.pcpb));
  assert.ok(res.body.products.some((p) => p.active_ingredient === 'abamectin'));
  const ids = res.body.cycles.map((c) => c.id);
  assert.ok(ids.includes(A.ids.cycle));
  assert.ok(!ids.includes(B.ids.cycle));
  assert.ok(res.body.lots.some((l) => l.id === A.ids.lot && l.lot_code));
  assert.ok(!res.body.lots.some((l) => l.id === B.ids.lot));
  const c = res.body.cycles.find((x) => x.id === A.ids.cycle);
  for (const k of ['farmer_name', 'farmer_id', 'plot_name', 'crop', 'destination', 'destination_country', 'expected_harvest_at']) assert.ok(k in c, k);
});

test('field cache needs farm-ops write access', async () => {
  const res = await request().get('/api/compliance/field-cache');
  assert.equal(res.status, 401);
});
