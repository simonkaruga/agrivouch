import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDb, pool } from './helpers/db.js';
import { request, loginAs, createOrg } from './helpers/app.js';
import { seedOrg } from '../src/db/fixtures.js';
import { ROLES, PERMISSIONS } from '../src/auth/permissions.js';

let fx;
before(async () => {
  await resetTestDb();
  fx = await seedOrg(pool, { name: 'Perm Org', adminEmail: 'perm@test.local', password: 'Password1!' });
});
after(() => pool.end());

const pack = { crop: 'mango', destination: 'UK', version: 't1', effective_from: '2026-01-01', rules: { banned_chemicals: [], mrls: [] } };

test('every PERMISSIONS role exists in ROLES', () => {
  for (const [perm, roles] of Object.entries(PERMISSIONS)) for (const r of roles) assert.ok(ROLES.includes(r), `${perm}: ${r}`);
});

test('aggregator role can be created by an org admin', async () => {
  const res = await request().post('/api/admin/users').set('Authorization', `Bearer ${fx.adminToken}`)
    .send({ name: 'Agg', email: 'agg@test.local', password: 'Password1!', role: 'aggregator' });
  assert.equal(res.status, 201);
  assert.equal(res.body.role, 'aggregator');
});

test('field officer cannot manage rule packs', async () => {
  const fo = await loginAs('field_officer', fx.orgId);
  const res = await request().post('/api/compliance/rule-packs').set('Authorization', `Bearer ${fo.token}`).send(pack);
  assert.equal(res.status, 403);
});

test('exporter admin cannot change global reference data', async () => {
  const res = await request().post('/api/compliance/rule-packs').set('Authorization', `Bearer ${fx.adminToken}`).send(pack);
  assert.equal(res.status, 403);
});

test('platform admin can manage rule packs', async () => {
  const platformOrg = await createOrg('Agrivouch Platform', 'agrivouch');
  const pa = await loginAs('admin', platformOrg);
  const res = await request().post('/api/compliance/rule-packs').set('Authorization', `Bearer ${pa.token}`).send(pack);
  assert.equal(res.status, 201);
});

test('spray provider can record application', async () => {
  const sp = await loginAs('spray_provider', fx.orgId);
  const res = await request().post('/api/farm-ops/applications').set('Authorization', `Bearer ${sp.token}`)
    .send({ crop_cycle_id: fx.ids.cycle, input_id: fx.ids.input, applied_at: new Date().toISOString() });
  assert.equal(res.status, 201);
});
