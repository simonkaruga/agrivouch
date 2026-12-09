import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request, loginAs, createOrg } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');
const { parseMrlCsv, parsePcpbCsv, ImportError } = await import('../src/compliance/importers.js');

const HEAD = 'active_ingredient,status,mrl_mg_kg,phi_days,source,source_url,effective_from';
const VALID = `${HEAD}
Abamectin 1.8EC,approved,0.02,3,EU Reg 2023/1234,https://eur-lex.europa.eu/x,2026-01-01
chlorpyrifos,banned,0.01,,EU Reg 2020/1085,,2020-11-13
spinosad,approved,0.5,,EU Reg 396/2005,,2025-01-01`;

let A, platform, pack;
const H = (t) => ({ Authorization: `Bearer ${t}` });
before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'IMP A', adminEmail: 'impa@test.local', password: 'Password1!' });
  platform = await loginAs('admin', await createOrg('Agrivouch Platform', 'agrivouch'));
  pack = (await pool.query(`SELECT * FROM rule_packs WHERE crop='french_beans' AND destination='EU'`)).rows[0];
});
after(() => pool.end());

test('parses valid mrl csv', () => {
  const { substances } = parseMrlCsv(VALID);
  assert.equal(substances.length, 3);
  assert.deepEqual(substances[0], { active_ingredient: 'abamectin', status: 'approved', mrl_mg_kg: 0.02, phi_days: 3,
    source: 'EU Reg 2023/1234', source_url: 'https://eur-lex.europa.eu/x', effective_from: '2026-01-01' });
  assert.equal(substances[1].phi_days, null);
  assert.equal(substances[1].source_url, null);
});

test('import rejects malformed rows atomically', async () => {
  const bad = `${HEAD}
abamectin,approved,0.02,3,EU,,2026-01-01
spinosad,approved,lots,3,EU,,2026-01-01
deltamethrin,approved,0.05,7,EU,,2026-01-01
Abamectin 1.8 EC,approved,0.02,3,EU,,2026-01-01
,approved,0.1,,EU,,2026-01-01`;
  assert.throws(() => parseMrlCsv(bad), (e) => {
    assert.ok(e instanceof ImportError);
    assert.deepEqual(e.rows.map((r) => r.row), [3, 5, 6]);
    return true;
  });
  const before = (await pool.query('SELECT count(*)::int n FROM rule_packs')).rows[0].n;
  const res = await request().post(`/api/compliance/rule-packs/${pack.id}/import`).set(H(platform.token)).send({ csv: bad });
  assert.equal(res.status, 422);
  assert.equal(res.body.error, 'Import rejected');
  assert.deepEqual(res.body.rows.map((r) => r.row), [3, 5, 6]);
  assert.equal((await pool.query('SELECT count(*)::int n FROM rule_packs')).rows[0].n, before);
});

test('mrl csv rejects unknown status, bad dates and missing source', () => {
  const csv = `${HEAD}
x,maybe,0.1,,EU,,2026-01-01
y,approved,0.1,,EU,,01/02/2026
z,approved,0.1,,,,2026-01-01
w,approved,0.1,-2,EU,,2026-01-01`;
  assert.throws(() => parseMrlCsv(csv), (e) => e.rows.length === 4);
  assert.throws(() => parseMrlCsv('foo,bar\n1,2'), (e) => e instanceof ImportError && e.rows[0].row === 1);
});

test('import creates new unverified version and closes old one', async () => {
  const res = await request().post(`/api/compliance/rule-packs/${pack.id}/import`).set({ ...H(platform.token), 'content-type': 'text/csv' }).send(VALID);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.match(res.body.version, /^2025\.1\+import\.\d{14}$/);
  assert.equal(res.body.verification_status, 'unverified');
  assert.equal(res.body.rules.substances.length, 3);
  assert.ok(res.body.rules.country_overlays.FR, 'overlays carried over');
  const old = (await pool.query('SELECT effective_to FROM rule_packs WHERE id=$1', [pack.id])).rows[0];
  assert.ok(old.effective_to, 'old pack closed');
  const ev = await pool.query(`SELECT org_id FROM events WHERE type='rulepack.imported' AND entity_id=$1`, [res.body.id]);
  assert.equal(ev.rows[0].org_id, platform.orgId);
  const exporter = await request().post(`/api/compliance/rule-packs/${pack.id}/import`).set(H(A.adminToken)).send({ csv: VALID });
  assert.equal(exporter.status, 403);
});

test('pcpb import upserts', async () => {
  const csv = `active_ingredient,crop,registered,reg_no,trade_name
Abamectin,french_beans,yes,PCPB(CR)1001,Dynamec 1.8EC
Abamectin,avocado,no,,
Mancozeb 80WP,french beans,true,PCPB(CR)2002,Ridomil`;
  const r1 = await request().post('/api/compliance/pcpb/import').set(H(platform.token)).send({ csv });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.imported, 3);
  const r2 = await request().post('/api/compliance/pcpb/import').set(H(platform.token))
    .send({ csv: csv.replace('Abamectin,french_beans,yes', 'Abamectin,french_beans,no') });
  assert.equal(r2.status, 200);
  const { rows } = await pool.query(`SELECT * FROM pcpb_registrations ORDER BY active_ingredient, crop`);
  assert.equal(rows.length, 3);
  const fb = rows.find((r) => r.active_ingredient === 'abamectin' && r.crop === 'french_beans');
  assert.equal(fb.registered, false);
  assert.ok(rows.find((r) => r.active_ingredient === 'mancozeb' && r.crop === 'french_beans'));
  const bad = await request().post('/api/compliance/pcpb/import').set(H(platform.token)).send({ csv: 'active_ingredient,crop,registered,reg_no,trade_name\nx,beans,maybe,,' });
  assert.equal(bad.status, 422);
});

test('verify marks pack verified', async () => {
  const no = await request().post(`/api/compliance/rule-packs/${pack.id}/verify`).set(H(A.adminToken));
  assert.equal(no.status, 403);
  const ok = await request().post(`/api/compliance/rule-packs/${pack.id}/verify`).set(H(platform.token));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.verification_status, 'verified');
  assert.equal(ok.body.verified_by, platform.user.id);
  assert.ok(ok.body.verified_at);
  const ev = await pool.query(`SELECT org_id FROM events WHERE type='rulepack.verified' AND entity_id=$1`, [pack.id]);
  assert.equal(ev.rows[0].org_id, platform.orgId);
});

test('guardrail uses newly imported version', async () => {
  const csv = `${HEAD}\nabamectin,banned,0.01,,EU Reg 2026/999 (test),,2026-06-01`;
  const imp = await request().post(`/api/compliance/rule-packs/${pack.id}/import`).set(H(platform.token)).send({ csv });
  assert.equal(imp.status, 201);
  const res = await request().post('/api/compliance/guardrail').set(H(A.adminToken)).send({ crop_cycle_id: A.ids.cycle, active_ingredient: 'abamectin' });
  assert.equal(res.body.verdict, 'red');
  assert.equal(res.body.rulePackVersion, imp.body.version);
  assert.equal(res.body.reasons.find((r) => r.code === 'banned').source, 'EU Reg 2026/999 (test)');
});
