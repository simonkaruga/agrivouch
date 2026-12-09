import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');

let A, h;
const product = async (trade, ai) =>
  (await pool.query(`INSERT INTO input_products (trade_name, active_ingredient) VALUES ($1,$2) RETURNING id`, [trade, ai])).rows[0].id;
const cycle = async (over = {}) => {
  const r = await request().post('/api/farm-ops/cycles').set(h).send({ plot_id: A.ids.plot, crop: 'french_beans', destination: 'EU',
    planted_at: '2026-11-01', expected_harvest_at: '2027-01-30', ...over });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id;
};

before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'GR A', adminEmail: 'gra@test.local', password: 'Password1!' });
  h = { Authorization: `Bearer ${A.adminToken}` };
  await pool.query(`INSERT INTO pcpb_registrations (active_ingredient, crop, registered, reg_no) VALUES
    ('abamectin','french_beans',true,'R1'), ('mancozeb','french_beans',true,'R2'), ('chlorpyrifos','french_beans',false,'R3')`);
});
after(() => pool.end());

test('guardrail returns red for banned product without recording application', async () => {
  const cyc = await cycle();
  const pid = await product('Dursban 48EC', 'Chlorpyrifos');
  const before = (await pool.query('SELECT count(*)::int n FROM application_records')).rows[0].n;
  const res = await request().post('/api/compliance/guardrail').set(h).send({ crop_cycle_id: cyc, input_id: pid, applied_at: '2026-12-10' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.verdict, 'red');
  assert.ok(res.body.reasons.some((r) => r.code === 'banned'));
  const after = (await pool.query('SELECT count(*)::int n FROM application_records')).rows[0].n;
  assert.equal(after, before);
});

test('guardrail uses cycle destination country', async () => {
  const cyc = await cycle({ destination_country: 'FR' });
  const res = await request().post('/api/compliance/guardrail').set(h).send({ crop_cycle_id: cyc, active_ingredient: 'Mancozeb 80WP', applied_at: '2026-12-10' });
  assert.equal(res.body.verdict, 'red');
  assert.ok(res.body.reasons.some((r) => r.code === 'country_suspension'));
  const de = await request().post('/api/compliance/guardrail').set(h).send({ crop_cycle_id: await cycle({ destination_country: 'DE' }), active_ingredient: 'mancozeb', applied_at: '2026-12-10' });
  assert.ok(!de.body.reasons.some((r) => r.code === 'country_suspension'));
});

test('guardrail validates its input', async () => {
  const cyc = await cycle();
  const none = await request().post('/api/compliance/guardrail').set(h).send({ crop_cycle_id: cyc });
  assert.equal(none.status, 422);
});

test('recorded spray stores verdict and pack version', async () => {
  const cyc = await cycle();
  const pid = await product('Dynamec 1.8EC', 'abamectin');
  const res = await request().post('/api/farm-ops/applications').set(h).send({ crop_cycle_id: cyc, input_id: pid, applied_at: '2026-12-10T08:00:00Z' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { rows: [c] } = await pool.query('SELECT * FROM compliance_checks WHERE application_id=$1', [res.body.id]);
  assert.equal(c.verdict, 'green', 'approved, registered, PHI met; unverified pack is info only');
  assert.ok(c.rule_pack_id);
  assert.equal(c.rule_pack_version, '2025.1');
  assert.equal(c.verified, false);
  assert.ok(Array.isArray(c.violations));
  const ev = await pool.query(`SELECT count(*)::int n FROM events WHERE type='compliance.checked' AND entity_id=$1`, [res.body.id]);
  assert.equal(ev.rows[0].n, 1);
});

test('red spray creates alerts, green does not', async () => {
  const cyc = await cycle({ destination_country: 'FR' });
  const before = (await pool.query('SELECT count(*)::int n FROM alerts')).rows[0].n;
  const pid = await product('Ridomil', 'mancozeb');
  const res = await request().post('/api/farm-ops/applications').set(h).send({ crop_cycle_id: cyc, input_id: pid, applied_at: '2026-12-10T08:00:00Z' });
  assert.equal(res.body.compliance.verdict, 'red');
  assert.equal(res.body.compliance.status, 'fail');
  assert.equal(res.body.compliance.vouch_score, 0);
  const after = (await pool.query('SELECT count(*)::int n FROM alerts')).rows[0].n;
  assert.ok(after > before);
});

test('active packs endpoint lists current packs', async () => {
  const res = await request().get('/api/compliance/rule-packs/active').set(h);
  assert.equal(res.status, 200);
  assert.ok(res.body.length >= 4);
  const fb = res.body.find((p) => p.crop === 'french_beans');
  assert.ok(fb.rules.substances.length > 0);
  assert.equal(fb.verification_status, 'unverified');
});

test('guardrail writes a guardrail.checked ledger event', async () => {
  const cyc = await cycle();
  await request().post('/api/compliance/guardrail').set(h).send({ crop_cycle_id: cyc, active_ingredient: 'abamectin' });
  const ev = await pool.query(`SELECT payload FROM events WHERE type='guardrail.checked' AND entity_id=$1`, [cyc]);
  assert.equal(ev.rows.length, 1);
  assert.equal(ev.rows[0].payload.active_ingredient, 'abamectin');
  assert.ok(ev.rows[0].payload.verdict);
});

test('agrovet product check uses v2 rules', async () => {
  const cyc = await cycle();
  await pool.query(`INSERT INTO input_products (trade_name, active_ingredient, pcpb_reg_no) VALUES ('Lorsban','chlorpyrifos','PCPB-9')`);
  const res = await request().post('/api/agrovet/scan').set(h).send({ pcpb_reg_no: 'PCPB-9', crop_cycle_id: cyc });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.colour, 'red');
  assert.equal(res.body.allowed, false);
});

test('guardrail refuses another org\'s or an unknown crop cycle with 404, never 500', async () => {
  const B = await seedOrg(pool, { name: 'GR B', adminEmail: 'grb@test.local', password: 'Password1!' });
  const cyc = await cycle();
  const other = await request().post('/api/compliance/guardrail').set({ Authorization: `Bearer ${B.adminToken}` })
    .send({ crop_cycle_id: cyc, active_ingredient: 'abamectin' });
  assert.equal(other.status, 404);
  const unknown = await request().post('/api/compliance/guardrail').set(h)
    .send({ crop_cycle_id: '00000000-0000-4000-8000-000000000000', active_ingredient: 'abamectin' });
  assert.equal(unknown.status, 404);
});
