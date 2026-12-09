import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');

let A, B, h;
const binary = (res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); };

before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'AUD A', adminEmail: 'auda@test.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'AUD B', adminEmail: 'audb@test.local', password: 'Password1!' });
  h = { Authorization: `Bearer ${A.adminToken}` };
  // Give A a judged spray and a recorded release decision so the pack has content.
  await request().post('/api/farm-ops/applications').set(h).send({ crop_cycle_id: A.ids.cycle, input_id: A.ids.input, applied_at: new Date().toISOString() });
  await request().post(`/api/traceability/lots/${A.ids.lot}/release`).set(h);
});
after(() => pool.end());

test('audit pack json contains sprays with verdicts and ledger proof', async () => {
  const res = await request().get('/api/certification/audit-pack?format=json').set(h);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body;
  assert.equal(d.org.name, 'AUD A');
  assert.equal(d.farms.length, 1);
  assert.equal(d.farms[0].plots[0].land_evidence, 'chiefs_letter');
  assert.ok(d.consents.length >= 1);
  const judged = d.sprays.find((s) => s.verdict);
  assert.ok(judged, 'a spray carries its stored verdict');
  assert.ok(judged.rule_pack_version);
  assert.ok(d.harvests.length >= 1);
  assert.ok(d.lots[0].release, 'lot carries latest release decision');
  assert.equal(d.recallDrill.farms_found, 1);
  assert.equal(d.ledger.valid, true);
  assert.match(d.ledger.headHash, /^[0-9a-f]{64}$/);
  assert.ok(d.ledger.count > 0);
});

test('audit pack pdf starts with %PDF and is logged with its hash', async () => {
  const res = await request().get('/api/certification/audit-pack').set(h).buffer(true).parse(binary);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/pdf');
  assert.match(res.headers['content-disposition'], /^attachment; filename="audit-pack-.+\.pdf"$/);
  assert.equal(res.body.subarray(0, 4).toString(), '%PDF');
  const sha = createHash('sha256').update(res.body).digest('hex');
  assert.equal(res.headers['x-document-sha256'], sha);
  const ev = await pool.query(`SELECT payload FROM events WHERE org_id=$1 AND type='document.audit_pack_generated' AND payload->>'sha256'=$2`, [A.orgId, sha]);
  assert.equal(ev.rows.length, 1);
});

test('document hash lookup finds generated pack', async () => {
  const pdf = await request().get('/api/certification/audit-pack').set(h).buffer(true).parse(binary);
  const sha = pdf.headers['x-document-sha256'];
  const found = await request().get(`/api/ledger/document/${sha}`).set(h);
  assert.equal(found.status, 200);
  assert.equal(found.body.type, 'document.audit_pack_generated');
  assert.equal(found.body.payload.sha256, sha);
  const otherOrg = await request().get(`/api/ledger/document/${sha}`).set({ Authorization: `Bearer ${B.adminToken}` });
  assert.equal(otherOrg.status, 404);
  const unknown = await request().get(`/api/ledger/document/${'0'.repeat(64)}`).set(h);
  assert.equal(unknown.status, 404);
  const bad = await request().get('/api/ledger/document/not-a-hash').set(h);
  assert.equal(bad.status, 400);
});

test('audit pack is org scoped', async () => {
  const res = await request().get(`/api/certification/audit-pack?format=json&farm_id=${B.ids.farm}`).set(h);
  assert.equal(res.status, 404);
  const own = await request().get(`/api/certification/audit-pack?format=json&farm_id=${A.ids.farm}`).set(h);
  assert.equal(own.status, 200);
  assert.ok(!JSON.stringify(own.body).includes(B.ids.farm));
  const badDate = await request().get('/api/certification/audit-pack?format=json&from=yesterday').set(h);
  assert.equal(badDate.status, 422);
});
