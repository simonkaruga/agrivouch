import { test, before, after } from 'node:test';
import { guardPool } from './helpers/guard.js';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { pool } = await import('./helpers/db.js');
const { runMigrations } = await import('../src/db/migrator.js');
const { seedRulePacks, seedOrg } = await import('../src/db/fixtures.js');
const { request } = await import('./helpers/app.js');

before(async () => {
  await guardPool(pool);
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await runMigrations(pool, { until: '006' });
});
after(() => pool.end());

test('migration converts v1 packs to v2 substances', async () => {
  const v1 = {
    banned_chemicals: [{ active_ingredient: 'chlorpyrifos', reason: 'EU banned from 2020', eu_mrl_mg_kg: 0.01 }],
    mrls: [{ active_ingredient: 'abamectin', eu_mrl_mg_kg: 0.02, phi_days: 3 }],
    country_overlays: { FR: { suspended_substances: [{ active_ingredient: 'mancozeb', reason: 'FR suspension' }] } },
    verification_status: 'unverified',
  };
  await pool.query(`INSERT INTO rule_packs (crop, destination, version, effective_from, rules) VALUES ('french_beans','EU','old.1','2025-01-01',$1)`, [JSON.stringify(v1)]);
  await runMigrations(pool);
  const { rows: [p] } = await pool.query(`SELECT * FROM rule_packs WHERE version='old.1'`);
  const chl = p.rules.substances.find((s) => s.active_ingredient === 'chlorpyrifos');
  assert.equal(chl.status, 'banned');
  assert.equal(chl.mrl_mg_kg, 0.01);
  assert.equal(chl.effective_from, '2025-01-01');
  const aba = p.rules.substances.find((s) => s.active_ingredient === 'abamectin');
  assert.equal(aba.status, 'approved');
  assert.equal(aba.phi_days, 3);
  assert.equal(p.rules.banned_chemicals, undefined);
  assert.equal(p.rules.mrls, undefined);
  assert.equal(p.rules.default_mrl_mg_kg, 0.01);
  assert.equal(p.rules.country_overlays.FR.suspended_substances[0].effective_from, '2025-01-01');
  assert.equal(p.verification_status, 'unverified');
});

test('seeded packs are unverified', async () => {
  await pool.query('DELETE FROM rule_packs');
  await seedRulePacks(pool);
  const { rows } = await pool.query('SELECT verification_status, rules FROM rule_packs');
  assert.ok(rows.length >= 4);
  for (const r of rows) {
    assert.equal(r.verification_status, 'unverified');
    assert.ok(Array.isArray(r.rules.substances) && r.rules.substances.length > 0);
    assert.ok(r.rules.substances.every((s) => s.source && s.effective_from));
  }
});

test('crop cycle, lot and consignment accept destination_country', async () => {
  const A = await seedOrg(pool, { name: 'RV2', adminEmail: 'rv2@test.local', password: 'Password1!' });
  const h = { Authorization: `Bearer ${A.adminToken}` };
  const c = await request().post('/api/farm-ops/cycles').set(h).send({ plot_id: A.ids.plot, crop: 'french_beans', destination: 'EU', destination_country: 'FR' });
  assert.equal(c.status, 201);
  assert.equal(c.body.destination_country, 'FR');
  const bad = await request().post('/api/farm-ops/cycles').set(h).send({ plot_id: A.ids.plot, crop: 'french_beans', destination: 'EU', destination_country: 'France' });
  assert.equal(bad.status, 422);
  const l = await request().post('/api/traceability/lots').set(h).send({ lot_code: 'RV2-L1', crop: 'french_beans', destination: 'EU', destination_country: 'NL' });
  assert.equal(l.body.destination_country, 'NL');
  const k = await request().post('/api/traceability/consignments').set(h).send({ consignment_code: 'RV2-C1', destination: 'EU', destination_country: 'DE' });
  assert.equal(k.body.destination_country, 'DE');
});

test('pcpb_registrations table exists with unique key', async () => {
  await pool.query(`INSERT INTO pcpb_registrations (active_ingredient, crop, registered, reg_no) VALUES ('abamectin','french_beans',true,'PCPB(CR)0001')`);
  await assert.rejects(pool.query(`INSERT INTO pcpb_registrations (active_ingredient, crop, registered, reg_no) VALUES ('abamectin','french_beans',true,'PCPB(CR)0001')`));
});
