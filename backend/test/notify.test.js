import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
delete process.env.SMS_MODE;
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');
const notify = await import('../src/channels/notify.js');

let A, h;
before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'NT A', adminEmail: 'nta@test.local', password: 'Password1!' });
  h = { Authorization: `Bearer ${A.adminToken}` };
});
after(() => pool.end());

const receipt = (over = {}) => request().post('/api/packhouse/receipts').set(h)
  .send({ farmer_id: A.ids.farmer, crop_cycle_id: A.ids.cycle, delivered_at: '2026-12-10T08:00:00Z', quantity_kg: 120, price_per_kg: 50, ...over });

test('delivery receipt SMS goes to the farmer in their language', async () => {
  const res = await receipt();
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await notify.settled();
  const { rows } = await pool.query(`SELECT * FROM messages WHERE entity='receipt' AND entity_id=$1`, [res.body.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].farmer_id, A.ids.farmer);
  assert.equal(rows[0].to_addr, '+254711000001');
  assert.equal(rows[0].status, 'logged');
  assert.equal(rows[0].body, `Agrivouch: tumepokea kg 120 za french beans tarehe 2026-12-10. Risiti ${res.body.receipt_code}. Bei KES 6000.`);
});

test('English-speaking farmer gets the English receipt', async () => {
  await pool.query(`UPDATE farmers SET language='en' WHERE id=$1`, [A.ids.farmer]);
  const res = await receipt({ quantity_kg: 10, price_per_kg: null });
  await notify.settled();
  const { rows: [m] } = await pool.query(`SELECT body FROM messages WHERE entity='receipt' AND entity_id=$1`, [res.body.id]);
  assert.equal(m.body, `Agrivouch: received 10 kg french beans on 2026-12-10. Receipt ${res.body.receipt_code}.`);
  await pool.query(`UPDATE farmers SET language='sw' WHERE id=$1`, [A.ids.farmer]);
});

test('receipt for farmer without phone still succeeds', async () => {
  await pool.query(`UPDATE farmers SET phone=NULL WHERE id=$1`, [A.ids.farmer]);
  const res = await receipt({ quantity_kg: 5 });
  assert.equal(res.status, 201);
  await notify.settled();
  const { rows: [m] } = await pool.query(`SELECT status, error FROM messages WHERE entity='receipt' AND entity_id=$1`, [res.body.id]);
  assert.equal(m.status, 'failed');
  assert.equal(m.error, 'no valid phone');
  await pool.query(`UPDATE farmers SET phone='+254711000001' WHERE id=$1`, [A.ids.farmer]);
});

test('red compliance alert is sent once', async () => {
  const { rows: [p] } = await pool.query(`INSERT INTO input_products (trade_name, active_ingredient) VALUES ('Lorsban NT','chlorpyrifos') RETURNING id`);
  const res = await request().post('/api/farm-ops/applications').set(h).send({ crop_cycle_id: A.ids.cycle, input_id: p.id, applied_at: '2026-12-10T08:00:00Z' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await notify.settled();
  const { rows: alerts } = await pool.query(`SELECT id, status, sent_at FROM alerts WHERE farmer_id=$1 AND channel='sms'`, [A.ids.farmer]);
  assert.ok(alerts.length >= 1);
  assert.ok(alerts.every((a) => a.status === 'sent' && a.sent_at));
  const { rows: msgs } = await pool.query(`SELECT body FROM messages WHERE entity='alert' AND entity_id = ANY($1::uuid[])`, [alerts.map((a) => a.id)]);
  assert.equal(msgs.length, alerts.length);
  assert.ok(msgs[0].body.startsWith('Agrivouch: '));
  assert.match(msgs.map((m) => m.body).join(' '), /chlorpyrifos/);
  await notify.notifyFarmerAlerts(alerts.map((a) => a.id));
  const { rows: again } = await pool.query(`SELECT count(*)::int n FROM messages WHERE entity='alert' AND entity_id = ANY($1::uuid[])`, [alerts.map((a) => a.id)]);
  assert.equal(again[0].n, alerts.length);
});
