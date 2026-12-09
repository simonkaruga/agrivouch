import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');

let A, code;
before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'PASS A Exporters', adminEmail: 'passa@test.local', password: 'Password1!' });
  await pool.query(`UPDATE lots SET destination_country='NL' WHERE id=$1`, [A.ids.lot]);
  await request().post(`/api/traceability/lots/${A.ids.lot}/release`).set({ Authorization: `Bearer ${A.adminToken}` });
  code = (await pool.query('SELECT passport_code FROM lots WHERE id=$1', [A.ids.lot])).rows[0].passport_code;
});
after(() => pool.end());

test('every lot gets a passport code, including new ones', async () => {
  assert.match(code, /^[A-Z2-7]{10}$/);
  const res = await request().post('/api/traceability/lots').set({ Authorization: `Bearer ${A.adminToken}` })
    .send({ lot_code: 'PASS-NEW', crop: 'french_beans', destination: 'EU' });
  assert.match(res.body.passport_code, /^[A-Z2-7]{10}$/);
  const detail = await request().get(`/api/traceability/lots/${res.body.id}`).set({ Authorization: `Bearer ${A.adminToken}` });
  assert.equal(detail.body.passport_code, res.body.passport_code);
  assert.equal(detail.body.passport_url, `/v/${res.body.passport_code}`);
});

test('passport shows lot status and release', async () => {
  const res = await request().get(`/api/public/v/${code}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.crop, 'french_beans');
  assert.equal(res.body.destination_country, 'NL');
  assert.equal(res.body.issued_by, 'PASS A Exporters');
  assert.ok(['RELEASE', 'HOLD', 'TEST_FIRST'].includes(res.body.release.decision));
  assert.ok(res.body.release.decided_at);
  assert.equal(res.body.ledger.verified, true);
  assert.ok(res.body.ledger.events >= 1, 'the release decision is a ledgered lot event');
  assert.equal(res.body.origin.length, 1);
  assert.equal(res.body.origin[0].county, 'Kirinyaga');
});

test('passport hides farmer identity without public_profile consent', async () => {
  const res = await request().get(`/api/public/v/${code}`);
  assert.equal(res.body.origin[0].farmer_name, undefined);
  assert.equal(res.body.origin[0].farm_name, undefined);
  assert.ok(!JSON.stringify(res.body).includes('John Kamau'));
});

test('passport shows farmer name with public_profile consent', async () => {
  const c = (await pool.query(`INSERT INTO consents (farmer_id, granted_to, scope) VALUES ($1,$2,'public_profile') RETURNING id`, [A.ids.farmer, A.orgId])).rows[0].id;
  const res = await request().get(`/api/public/v/${code}`);
  assert.equal(res.body.origin[0].farmer_name, 'John Kamau');
  assert.equal(res.body.origin[0].farm_name, 'Kamau Farm');
  await pool.query('UPDATE consents SET is_active=false, revoked_at=NOW() WHERE id=$1', [c]);
  const after = await request().get(`/api/public/v/${code}`);
  assert.equal(after.body.origin[0].farmer_name, undefined, 'revoking consent hides the name again');
});

test('passport never includes phone or coordinates', async () => {
  await pool.query(`INSERT INTO consents (farmer_id, granted_to, scope) VALUES ($1,$2,'public_profile')`, [A.ids.farmer, A.orgId]);
  const text = JSON.stringify((await request().get(`/api/public/v/${code}`)).body);
  for (const secret of ['+254711000001', '-0.4833', '37.2833', A.ids.farmer, A.ids.farm, A.ids.lot, A.orgId]) {
    assert.ok(!text.includes(secret), `passport leaks ${secret}`);
  }
});

test('unknown passport code is 404', async () => {
  const res = await request().get('/api/public/v/AAAAAAAAAA');
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Not found' });
  const junk = await request().get(`/api/public/v/${encodeURIComponent("' OR 1=1 --")}`);
  assert.equal(junk.status, 404);
});
