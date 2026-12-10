import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'agv-photos-'));
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request, loginAs } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');
const { settled } = await import('../src/channels/notify.js');

let A, B, h;
before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'FS A', adminEmail: 'fsa@test.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'FS B', adminEmail: 'fsb@test.local', password: 'Password1!' });
  h = { Authorization: `Bearer ${A.adminToken}` };
});
after(async () => { await settled(); await pool.end(); });

const batch = () => ({
  applications: [{ id: randomUUID(), crop_cycle_id: A.ids.cycle, input_id: A.ids.input, applied_at: '2026-12-09T07:00:00Z', captured_at: '2026-12-09T07:01:00Z' }],
  scouting: [{ id: randomUUID(), crop_cycle_id: A.ids.cycle, pest_name: 'Thrips', severity: 'medium', notes: 'Under leaves', observed_at: '2026-12-09T08:00:00Z', geo_lat: -0.5, geo_lng: 37.3 }],
  deliveries: [{ id: randomUUID(), farmer_id: A.ids.farmer, crop_cycle_id: A.ids.cycle, delivered_at: '2026-12-09T10:00:00Z', quantity_kg: 40, price_per_kg: 60 }],
  intakes: [{ id: randomUUID(), lot_id: A.ids.lot, gross_weight_kg: 40, accepted_kg: 38, rejected_kg: 2, received_at: '2026-12-09T11:00:00Z' }],
});
const counts = async () => (await pool.query(`SELECT
  (SELECT count(*) FROM application_records)::int a, (SELECT count(*) FROM scouting_records)::int s,
  (SELECT count(*) FROM delivery_receipts)::int d, (SELECT count(*) FROM packhouse_intake)::int i,
  (SELECT count(*) FROM events)::int e, (SELECT count(*) FROM alerts)::int al`)).rows[0];

test('syncs scouting, deliveries and intakes with client ids', async () => {
  const b = batch();
  const res = await request().post('/api/farm-ops/sync').set(h).send(b);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const by = Object.fromEntries(res.body.items.map((i) => [i.id, i]));
  for (const k of ['applications', 'scouting', 'deliveries', 'intakes']) assert.equal(by[b[k][0].id].status, 'created', k);
  assert.ok(['green', 'amber', 'red'].includes(by[b.applications[0].id].compliance.verdict));
  const { rows: [s] } = await pool.query('SELECT * FROM scouting_records WHERE id=$1', [b.scouting[0].id]);
  assert.equal(s.pest_name, 'Thrips');
  const { rows: [d] } = await pool.query('SELECT * FROM delivery_receipts WHERE id=$1', [b.deliveries[0].id]);
  assert.match(d.receipt_code, /^RCP-/);
  assert.equal(Number(d.total_amount), 2400);
  const { rows: [i] } = await pool.query('SELECT * FROM packhouse_intake WHERE id=$1', [b.intakes[0].id]);
  assert.equal(i.qc_status, 'partially_accepted');
  const { rows: ev } = await pool.query('SELECT type FROM events WHERE id = ANY($1::uuid[]) ORDER BY type',
    [[b.scouting[0].id, b.deliveries[0].id, b.intakes[0].id]]);
  assert.deepEqual(ev.map((e) => e.type), ['delivery.received', 'intake.recorded', 'scouting.recorded']);
  await settled();
  const { rows: sms } = await pool.query(`SELECT count(*)::int n FROM messages WHERE entity='receipt' AND entity_id=$1`, [b.deliveries[0].id]);
  assert.equal(sms[0].n, 1);
});

test('replayed outbox creates nothing new', async () => {
  const b = batch();
  await request().post('/api/farm-ops/sync').set(h).send(b);
  await settled();
  const mid = await counts();
  const msgs = (await pool.query('SELECT count(*)::int n FROM messages')).rows[0].n;
  const again = await request().post('/api/farm-ops/sync').set(h).send(b);
  assert.equal(again.status, 200);
  assert.ok(again.body.items.every((i) => i.status === 'duplicate'), JSON.stringify(again.body.items));
  assert.ok(again.body.items.find((i) => i.kind === 'applications').compliance, 'replay still returns the stored verdict');
  await settled();
  assert.deepEqual(await counts(), mid);
  assert.equal((await pool.query('SELECT count(*)::int n FROM messages')).rows[0].n, msgs);
});

test('one bad item does not reject the batch', async () => {
  const b = batch();
  b.scouting.push({ id: randomUUID(), crop_cycle_id: A.ids.cycle, pest_name: '', severity: 'extreme', observed_at: 'nope' });
  b.deliveries.push({ id: randomUUID(), farmer_id: A.ids.farmer, crop_cycle_id: B.ids.cycle, delivered_at: '2026-12-09T10:00:00Z', quantity_kg: 5 });
  const res = await request().post('/api/farm-ops/sync').set(h).send(b);
  assert.equal(res.status, 200);
  const st = res.body.items.map((i) => i.status);
  assert.equal(st.filter((s) => s === 'created').length, 4);
  const rejected = res.body.items.filter((i) => i.status === 'rejected');
  assert.equal(rejected.length, 2);
  assert.ok(rejected.every((r) => r.error && !r.error.includes(B.ids.cycle)));
});

const jpeg = (size = 2048) => { const b = Buffer.alloc(size, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };

test('photo upload stores by hash and is served only to the same org', async () => {
  const img = jpeg();
  const up = await request().post('/api/photos').set(h).set('Content-Type', 'image/jpeg').send(img);
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.match(up.body.url, /^\/api\/photos\/[0-9a-f]{64}$/);
  const own = await request().get(up.body.url).set(h).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(own.status, 200);
  assert.equal(own.headers['content-type'], 'image/jpeg');
  assert.ok(Buffer.compare(own.body, img) === 0);
  const other = await request().get(up.body.url).set({ Authorization: `Bearer ${B.adminToken}` });
  assert.equal(other.status, 404);
  const again = await request().post('/api/photos').set(h).set('Content-Type', 'image/jpeg').send(img);
  assert.equal(again.body.url, up.body.url);
});

test('photo over 1 MB is 413', async () => {
  const res = await request().post('/api/photos').set(h).set('Content-Type', 'image/jpeg').send(jpeg(1024 * 1024 + 10));
  assert.equal(res.status, 413);
});

test('non-jpeg is 415', async () => {
  const png = await request().post('/api/photos').set(h).set('Content-Type', 'image/png').send(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.equal(png.status, 415);
  const fake = await request().post('/api/photos').set(h).set('Content-Type', 'image/jpeg').send(Buffer.from('not a jpeg at all'));
  assert.equal(fake.status, 415);
});

test('each role syncs only the records it may write, and can load the field cache', async () => {
  const pk = await loginAs('packhouse', A.orgId);
  const fo = await loginAs('field_officer', A.orgId);
  const b = batch();
  const asPack = await request().post('/api/farm-ops/sync').set({ Authorization: `Bearer ${pk.token}` }).send(b);
  assert.equal(asPack.status, 200, JSON.stringify(asPack.body));
  const st = Object.fromEntries(asPack.body.items.map((i) => [i.kind, i.status]));
  assert.equal(st.deliveries, 'created');
  assert.equal(st.intakes, 'created');
  assert.equal(st.applications, 'rejected');
  assert.equal(st.scouting, 'rejected');
  const asFo = await request().post('/api/farm-ops/sync').set({ Authorization: `Bearer ${fo.token}` }).send(batch());
  const fst = Object.fromEntries(asFo.body.items.map((i) => [i.kind, i.status]));
  assert.equal(fst.applications, 'created');
  assert.equal(fst.deliveries, 'rejected');
  const cache = await request().get('/api/compliance/field-cache').set({ Authorization: `Bearer ${pk.token}` });
  assert.equal(cache.status, 200);
  const buyer = await loginAs('buyer', A.orgId);
  assert.equal((await request().post('/api/farm-ops/sync').set({ Authorization: `Bearer ${buyer.token}` }).send(batch())).status, 403);
});

test('a spray whose compliance check fails is still created, and a replay runs the missing check', async () => {
  const b = { applications: batch().applications };
  const id = b.applications[0].id;
  await pool.query(`CREATE OR REPLACE FUNCTION fail_check() RETURNS trigger AS $$
    BEGIN IF NEW.application_id = '${id}' THEN RAISE EXCEPTION 'simulated outage'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  await pool.query('CREATE TRIGGER fail_check BEFORE INSERT ON compliance_checks FOR EACH ROW EXECUTE FUNCTION fail_check()');
  try {
    const first = await request().post('/api/farm-ops/sync').set(h).send(b);
    assert.equal(first.body.items[0].status, 'created', JSON.stringify(first.body.items));
    assert.equal(first.body.items[0].compliance, null);
  } finally {
    await pool.query('DROP TRIGGER IF EXISTS fail_check ON compliance_checks');
  }
  const again = await request().post('/api/farm-ops/sync').set(h).send(b);
  assert.equal(again.body.items[0].status, 'duplicate');
  assert.ok(again.body.items[0].compliance?.verdict, 'replay ran the missing check');
  const { rows } = await pool.query('SELECT count(*)::int n FROM compliance_checks WHERE application_id=$1', [id]);
  assert.equal(rows[0].n, 1);
  await settled();
});
