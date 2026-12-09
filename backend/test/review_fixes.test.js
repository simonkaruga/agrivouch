// Regression tests for the Round 1 final review findings.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request, loginAs } = await import('./helpers/app.js');
const { seedOrg } = await import('../src/db/fixtures.js');
const { verifyChain } = await import('../src/ledger/ledger.js');
const { listRoutes } = await import('./helpers/routeInventory.js');
const { createApp } = await import('../src/app.js');

let A, B, bManager;
before(async () => {
  await resetTestDb();
  A = await seedOrg(pool, { name: 'RF A', adminEmail: 'rfa@test.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'RF B', adminEmail: 'rfb@test.local', password: 'Password1!' });
  bManager = await loginAs('exporter_manager', B.orgId);
});
after(() => pool.end());

const auth = (t) => ({ Authorization: `Bearer ${t}` });

// C1
test('sync cannot write into or read another org\'s records', async () => {
  const before = (await pool.query('SELECT row_to_json(a)::text j FROM application_records a WHERE id=$1', [A.ids.application])).rows[0].j;
  const res = await request().post('/api/farm-ops/sync').set(auth(bManager.token)).send({
    applications: [{ id: A.ids.application, crop_cycle_id: B.ids.cycle, input_id: B.ids.input, applied_at: new Date().toISOString() }],
    harvests: [{ id: randomUUID(), crop_cycle_id: A.ids.cycle, harvested_at: new Date().toISOString(), quantity_kg: 5 }],
  });
  const text = JSON.stringify(res.body);
  assert.ok(!text.includes(A.ids.cycle), 'A cycle id not echoed');
  const after = (await pool.query('SELECT row_to_json(a)::text j FROM application_records a WHERE id=$1', [A.ids.application])).rows[0].j;
  assert.equal(after, before, 'A application unchanged');
  const { rows } = await pool.query('SELECT count(*)::int n FROM harvest_records WHERE crop_cycle_id=$1', [A.ids.cycle]);
  assert.equal(rows[0].n, 1, 'no harvest added to A cycle');
  assert.ok(!text.match(/violates|constraint|column/i), 'no raw DB errors');
});

test('sync writes ledger events and is idempotent on replay', async () => {
  const id = randomUUID();
  const body = { harvests: [{ id, crop_cycle_id: B.ids.cycle, harvested_at: new Date().toISOString(), quantity_kg: 7 }] };
  const r1 = await request().post('/api/farm-ops/sync').set(auth(bManager.token)).send(body);
  const r2 = await request().post('/api/farm-ops/sync').set(auth(bManager.token)).send(body);
  assert.equal(r1.status, 200); assert.equal(r2.status, 200);
  const ev = await pool.query(`SELECT count(*)::int n FROM events WHERE entity='harvest' AND entity_id=$1`, [id]);
  assert.equal(ev.rows[0].n, 1);
  const h = await pool.query('SELECT count(*)::int n FROM harvest_records WHERE id=$1', [id]);
  assert.equal(h.rows[0].n, 1);
});

// C2
test('api key cannot read another org\'s lot compliance', async () => {
  const k = await request().post('/api/open/keys').set(auth(B.adminToken)).send({ name: 'partner', scopes: ['read'] });
  assert.equal(k.status, 201);
  const res = await request().get(`/api/open/v1/compliance/${A.ids.lot}`).set('x-api-key', k.body.key);
  assert.equal(res.status, 404);
  const own = await request().get(`/api/open/v1/compliance/${B.ids.lot}`).set('x-api-key', k.body.key);
  assert.equal(own.status, 200);
});

// C3
test('ledger verifies high-precision GPS and uppercase uuids', async () => {
  const h = await request().post('/api/farm-ops/harvests').set(auth(A.adminToken))
    .send({ crop_cycle_id: A.ids.cycle, harvested_at: new Date().toISOString(), quantity_kg: 3, geo_lat: -1.29212345678, geo_lng: 36.82194567891 });
  assert.equal(h.status, 201);
  const c = await request().post(`/api/farmers/${A.ids.farmer.toUpperCase()}/consent`).set(auth(A.adminToken)).send({ scope: 'records' });
  assert.equal(c.status, 201);
  const v = await verifyChain(A.orgId);
  assert.equal(v.valid, true, `chain broken at ${v.brokenAtSeq}`);
});

// I4
test('list endpoints without params never return another org\'s data', async () => {
  // give A some data the list endpoints would show
  await pool.query(`INSERT INTO audit_log (actor_id, actor_role, action, entity, entity_id, payload) VALUES ($1,'admin','create','farmer',$2,'{}')`, [A.adminId, A.ids.farmer]);
  // input_products and agrovet_products are shared catalogues, not org data
  const aIds = [A.orgId, ...Object.entries(A.ids).filter(([k]) => !['input', 'agrovetProduct'].includes(k)).map(([, v]) => v)];
  const failures = [];
  const routes = listRoutes(createApp()).filter(r => r.method === 'GET' && r.path.startsWith('/api') && !r.path.includes(':') && !r.path.startsWith('/api/open/v1'));
  for (const r of routes) {
    const res = await request().get(r.path).set(auth(B.adminToken));
    const text = JSON.stringify(res.body);
    const leaked = aIds.filter(id => text.includes(id));
    if (leaked.length) failures.push(`${r.path} leaked ${leaked.length}`);
  }
  assert.deepEqual(failures, []);
});

// I5
test('concurrent wrong passwords still lock the account', async () => {
  const u = await loginAs('admin');
  await Promise.all(Array.from({ length: 20 }, () => request().post('/api/auth/login').send({ email: u.email, password: 'wrong-pass' })));
  const res = await request().post('/api/auth/login').send({ email: u.email, password: u.password });
  assert.equal(res.status, 423);
});

// I6
test('a just-rotated refresh token used by a second tab does not log both out', async () => {
  const u = await loginAs('admin');
  const { body } = await request().post('/api/auth/login').send({ email: u.email, password: u.password });
  const tab1 = await request().post('/api/auth/refresh').send({ refreshToken: body.refreshToken });
  const tab2 = await request().post('/api/auth/refresh').send({ refreshToken: body.refreshToken });
  assert.equal(tab1.status, 200);
  assert.equal(tab2.status, 200, 'second tab within grace window gets a session');
  const again = await request().post('/api/auth/refresh').send({ refreshToken: tab1.body.refreshToken });
  assert.equal(again.status, 200, 'first tab still works');
});

// I7
test('refresh is not throttled by the login rate limiter', async () => {
  process.env.RATE_LIMIT_TEST = '1';
  const supertest = (await import('supertest')).default;
  const app = createApp();
  delete process.env.RATE_LIMIT_TEST;
  let last;
  for (let i = 0; i < 12; i++) last = await supertest(app).post('/api/auth/refresh').send({ refreshToken: 'nope' });
  assert.equal(last.status, 401);
});

// I8
test('only org admins and managers can create or revoke api keys', async () => {
  const fo = await loginAs('field_officer', B.orgId);
  const res = await request().post('/api/open/keys').set(auth(fo.token)).send({ name: 'x', scopes: ['admin'] });
  assert.equal(res.status, 403);
  const del = await request().delete(`/api/open/keys/${B.ids.apiKey}`).set(auth(fo.token));
  assert.equal(del.status, 403);
});

// I9
test('invalid captured_at is a 400, not a 500', async () => {
  const res = await request().post('/api/farm-ops/harvests').set(auth(A.adminToken))
    .send({ crop_cycle_id: A.ids.cycle, harvested_at: new Date().toISOString(), quantity_kg: 3, captured_at: 'garbage' });
  assert.equal(res.status, 400);
});
