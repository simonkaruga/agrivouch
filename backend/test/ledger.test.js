import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg } = await import('../src/db/fixtures.js');
const { appendEvent, verifyChain } = await import('../src/ledger/ledger.js');
const { canonicalJson } = await import('../src/ledger/canonical.js');

let A, B;
before(async () => {
  await resetTestDb();
  A = await seedOrg(pool, { name: 'Ledger A', adminEmail: 'la@test.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'Ledger B', adminEmail: 'lb@test.local', password: 'Password1!' });
});
after(() => pool.end());

async function append(orgId, extra = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ev = await appendEvent(client, { orgId, type: 'test.event', entity: 'farmer', entityId: A.ids.farmer, payload: { n: Math.random() }, actorId: A.adminId, ...extra });
    await client.query('COMMIT');
    return ev;
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}

test('canonical json sorts keys recursively', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[2,{"y":2,"z":1}]},"b":1}');
});

test('appends link to previous hash', async () => {
  const e1 = await append(A.orgId);
  const e2 = await append(A.orgId);
  assert.equal(e2.prev_hash, e1.hash);
  assert.equal(Number(e2.seq), Number(e1.seq) + 1);
  assert.match(e2.signature, /^[0-9a-f]{64}$/);
});

test('update is rejected by database', async () => {
  const e = await append(A.orgId);
  await assert.rejects(pool.query(`UPDATE events SET payload='{}' WHERE id=$1`, [e.id]));
  await assert.rejects(pool.query(`DELETE FROM events WHERE id=$1`, [e.id]));
});

test('same id appended twice returns one event', async () => {
  const id = randomUUID();
  const a = await append(A.orgId, { id });
  const b = await append(A.orgId, { id });
  assert.equal(a.hash, b.hash);
  const { rows } = await pool.query('SELECT count(*)::int n FROM events WHERE id=$1', [id]);
  assert.equal(rows[0].n, 1);
});

test('correction references original', async () => {
  const orig = await append(A.orgId);
  const fix = await append(A.orgId, { corrects: orig.id });
  assert.equal(fix.corrects, orig.id);
});

test('20 concurrent appends form one valid chain', async () => {
  const before = await verifyChain(B.orgId);
  await Promise.all(Array.from({ length: 20 }, () => append(B.orgId)));
  const res = await verifyChain(B.orgId);
  assert.equal(res.valid, true);
  assert.equal(res.count, before.count + 20);
  const { rows } = await pool.query('SELECT seq FROM events WHERE org_id=$1 ORDER BY seq', [B.orgId]);
  assert.deepEqual(rows.map(r => Number(r.seq)), Array.from({ length: rows.length }, (_, i) => i + 1));
});

test('chains are per organisation', async () => {
  const a = await verifyChain(A.orgId);
  const b = await verifyChain(B.orgId);
  assert.ok(a.valid && b.valid);
  const { rows } = await pool.query(`SELECT DISTINCT prev_hash FROM events WHERE seq=1`);
  assert.ok(rows.every(r => r.prev_hash === 'GENESIS'));
});

test('verify detects tampered payload', async () => {
  const e = await append(A.orgId);
  await pool.query('ALTER TABLE events DISABLE TRIGGER events_no_update_delete');
  await pool.query(`UPDATE events SET payload='{"n":"forged"}' WHERE id=$1`, [e.id]);
  await pool.query('ALTER TABLE events ENABLE TRIGGER events_no_update_delete');
  const res = await verifyChain(A.orgId);
  assert.equal(res.valid, false);
  assert.equal(res.brokenAtSeq, Number(e.seq));
});

test('verify endpoint and events endpoint are org scoped', async () => {
  const v = await request().get('/api/ledger/verify').set('Authorization', `Bearer ${B.adminToken}`);
  assert.equal(v.status, 200);
  assert.equal(v.body.valid, true);
  const list = await request().get(`/api/ledger/events?entity=farmer&entity_id=${A.ids.farmer}`).set('Authorization', `Bearer ${B.adminToken}`);
  assert.equal(list.status, 200);
  assert.ok(list.body.every(e => e.org_id === B.orgId));
});

test('recording a spray writes a ledger event', async () => {
  const res = await request().post('/api/farm-ops/applications').set('Authorization', `Bearer ${A.adminToken}`)
    .send({ crop_cycle_id: A.ids.cycle, input_id: A.ids.input, applied_at: new Date().toISOString() });
  assert.equal(res.status, 201);
  const ev = await request().get(`/api/ledger/events?entity=application&entity_id=${res.body.id}`).set('Authorization', `Bearer ${A.adminToken}`);
  const types = ev.body.map((e) => e.type).sort();
  assert.deepEqual(types, ['compliance.checked', 'spray.recorded'], 'the spray and its compliance decision are both ledgered');
});

test('registering a farmer and granting consent write ledger events', async () => {
  const f = await request().post('/api/farmers').set('Authorization', `Bearer ${A.adminToken}`).send({ name: 'Ledger Farmer' });
  const c = await request().post(`/api/farmers/${f.body.id}/consent`).set('Authorization', `Bearer ${A.adminToken}`).send({ scope: 'records' });
  await request().delete(`/api/farmers/${f.body.id}/consent/${c.body.id}`).set('Authorization', `Bearer ${A.adminToken}`);
  const ev = await request().get(`/api/ledger/events?entity_id=${f.body.id}`).set('Authorization', `Bearer ${A.adminToken}`);
  const types = ev.body.map(e => e.type).sort();
  assert.deepEqual(types, ['consent.granted', 'consent.revoked', 'farmer.registered']);
});
