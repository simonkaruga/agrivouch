import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { evaluateRelease, WEIGHTS } = await import('../src/compliance/release.js');

const PACK = {
  id: 'p1', version: '2026.1', effective_from: '2026-01-01', verification_status: 'verified',
  rules: {
    default_mrl_mg_kg: 0.01,
    substances: [
      { active_ingredient: 'abamectin', status: 'approved', mrl_mg_kg: 0.02, phi_days: 3, source: 'EU', effective_from: '2025-01-01' },
      { active_ingredient: 'lambda-cyhalothrin', status: 'approved', mrl_mg_kg: 0.1, phi_days: 7, source: 'EU', effective_from: '2025-01-01' },
      { active_ingredient: 'spinosad', status: 'approved', mrl_mg_kg: 0.5, phi_days: null, source: 'EU', effective_from: '2025-01-01' },
    ],
    country_overlays: {},
    maturity: { dry_matter_min_pct: 20, dry_matter_max_pct: 24 },
  },
};
const PCPB = { abamectin: [{ active_ingredient: 'abamectin', crop: 'french_beans', registered: true }],
  'lambda-cyhalothrin': [{ active_ingredient: 'lambda-cyhalothrin', crop: 'french_beans', registered: true }],
  spinosad: [{ active_ingredient: 'spinosad', crop: 'french_beans', registered: true }] };

function facts(over = {}) {
  return {
    lot: { id: 'L1', lot_code: 'L1', crop: 'french_beans', destination: 'EU' },
    destination: 'EU', destinationCountry: null,
    harvests: [{ id: 'h1', harvested_at: '2026-12-20', quantity_kg: 500, crop_cycle_id: 'c1', hasEvidence: true,
      plot: { id: 'pl1', area_ha: 1 }, farmer: { id: 'f1', consentActive: true } }],
    sprays: [{ application_id: 'a1', active_ingredient: 'abamectin', applied_at: '2026-12-01', crop_cycle_id: 'c1' }],
    pcpbByAi: PCPB,
    labSamples: [],
    intakes: [{ qc_status: 'accepted', dry_matter_pct: null, rejected_kg: 0, received_at: '2026-12-21' }],
    pack: PACK,
    cycleHarvestTotals: [{ crop_cycle_id: 'c1', plot_area_ha: 1, crop: 'french_beans', total_kg: 500 }],
    ...over,
  };
}
const codes = (r) => r.blockers.map((b) => b.code);

describe('evaluateRelease (pure)', () => {
  test('clean lot is RELEASE', () => {
    const r = evaluateRelease(facts());
    assert.equal(r.decision, 'RELEASE');
    assert.deepEqual(r.blockers, []);
    assert.equal(r.rulePackVersion, '2026.1');
    assert.equal(r.verified, true);
  });

  test('release holds lot when actual harvest breaks PHI', () => {
    const f = facts({
      sprays: [{ application_id: 'a1', active_ingredient: 'lambda-cyhalothrin', applied_at: '2026-12-01', crop_cycle_id: 'c1' }],
      harvests: [{ ...facts().harvests[0], harvested_at: '2026-12-04' }],
    });
    const r = evaluateRelease(f);
    assert.equal(r.decision, 'HOLD');
    assert.ok(codes(r).includes('spray_red'));
    assert.equal(r.components.spray, 0);
  });

  test('a spray after every lot harvest does not hold the lot', () => {
    const f = facts({ sprays: [{ application_id: 'a9', active_ingredient: 'lambda-cyhalothrin', applied_at: '2026-12-22', crop_cycle_id: 'c1' }] });
    assert.ok(!codes(evaluateRelease(f)).includes('spray_red'));
  });

  test('release holds lot when a supplying farmer revoked consent', () => {
    const r = evaluateRelease(facts({ harvests: [{ ...facts().harvests[0], farmer: { id: 'f1', consentActive: false } }] }));
    assert.equal(r.decision, 'HOLD');
    assert.ok(codes(r).includes('consent_revoked'));
  });

  test('no lineage holds lot', () => {
    const r = evaluateRelease(facts({ harvests: [], sprays: [], cycleHarvestTotals: [] }));
    assert.equal(r.decision, 'HOLD');
    assert.ok(codes(r).includes('no_lineage'));
  });

  test('failed lab holds lot', () => {
    const r = evaluateRelease(facts({ labSamples: [{ status: 'passed' }, { status: 'failed', results: {} }] }));
    assert.equal(r.decision, 'HOLD');
    assert.ok(codes(r).includes('lab_failed'));
    assert.equal(r.components.lab, 0);
  });

  test('rejected intake holds lot', () => {
    const r = evaluateRelease(facts({ intakes: [
      { qc_status: 'accepted', received_at: '2026-12-20' }, { qc_status: 'rejected', received_at: '2026-12-21' }] }));
    assert.ok(codes(r).includes('intake_rejected'));
  });

  test('avocado dry matter out of range holds lot', () => {
    const f = facts({ lot: { id: 'L2', lot_code: 'L2', crop: 'avocado', destination: 'EU' }, sprays: [],
      intakes: [{ qc_status: 'accepted', dry_matter_pct: 18.5, received_at: '2026-12-21' }],
      cycleHarvestTotals: [{ crop_cycle_id: 'c1', plot_area_ha: 1, crop: 'avocado', total_kg: 500 }] });
    const r = evaluateRelease(f);
    assert.equal(r.decision, 'HOLD');
    assert.ok(codes(r).includes('maturity_out_of_range'));
    const ok = evaluateRelease({ ...f, intakes: [{ qc_status: 'accepted', dry_matter_pct: 22, received_at: '2026-12-21' }] });
    assert.ok(!codes(ok).includes('maturity_out_of_range'));
  });

  test('capacity exceeded holds lot', () => {
    const r = evaluateRelease(facts({ cycleHarvestTotals: [{ crop_cycle_id: 'c1', plot_area_ha: 0.5, crop: 'french_beans', total_kg: 9000 }] }));
    assert.equal(r.decision, 'HOLD');
    const b = r.blockers.find((x) => x.code === 'capacity_exceeded');
    assert.ok(b);
    assert.equal(b.detail.cap_kg, 7500);
  });

  test('amber spray without lab is TEST_FIRST', () => {
    const f = facts({ sprays: [{ application_id: 'a1', active_ingredient: 'spinosad', applied_at: '2026-12-01', crop_cycle_id: 'c1' }] });
    const r = evaluateRelease(f);
    assert.equal(r.decision, 'TEST_FIRST');
    assert.equal(r.components.spray, 60);
    const withLab = evaluateRelease({ ...f, labSamples: [{ status: 'passed' }] });
    assert.equal(withLab.decision, 'RELEASE');
  });

  test('shipping stage requires documents', () => {
    const missing = evaluateRelease(facts(), { stage: 'shipping', documents: [{ doc_type: 'phytosanitary', status: 'required' }] });
    assert.equal(missing.decision, 'HOLD');
    assert.ok(codes(missing).includes('documents_incomplete'));
    const none = evaluateRelease(facts(), { stage: 'shipping', documents: [] });
    assert.ok(codes(none).includes('documents_incomplete'));
    const ok = evaluateRelease(facts(), { stage: 'shipping', documents: [{ doc_type: 'phytosanitary', status: 'approved' }, { doc_type: 'packing_list', status: 'submitted' }] });
    assert.equal(ok.decision, 'RELEASE');
    assert.ok(!codes(evaluateRelease(facts(), { stage: 'packing' })).includes('documents_incomplete'));
  });

  test('score components sum to score', () => {
    for (const f of [facts(), facts({ labSamples: [{ status: 'passed' }] }), facts({ harvests: [{ ...facts().harvests[0], hasEvidence: false }] })]) {
      const r = evaluateRelease(f);
      const sum = Math.round(Object.entries(WEIGHTS).reduce((s, [k, w]) => s + (w * r.components[k]) / 100, 0));
      assert.equal(r.score, sum);
    }
    assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
  });

  test('blockers explain themselves in both languages', () => {
    const r = evaluateRelease(facts({ labSamples: [{ status: 'failed' }] }));
    for (const b of r.blockers) assert.ok(b.message_en && b.message_sw);
  });
});

describe('release API', () => {
  let A, B, pool, request, h;
  before(async () => {
    const db = await import('./helpers/db.js');
    pool = db.pool;
    ({ request } = await import('./helpers/app.js'));
    const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');
    await db.resetTestDb();
    await seedRulePacks(pool);
    A = await seedOrg(pool, { name: 'REL A', adminEmail: 'rela@test.local', password: 'Password1!' });
    B = await seedOrg(pool, { name: 'REL B', adminEmail: 'relb@test.local', password: 'Password1!' });
    h = { Authorization: `Bearer ${A.adminToken}` };
  });
  after(() => pool.end());

  test('GET release for fixture lot returns decision', async () => {
    const res = await request().get(`/api/traceability/lots/${A.ids.lot}/release`).set(h);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(['RELEASE', 'HOLD', 'TEST_FIRST'].includes(res.body.decision));
    assert.equal(typeof res.body.score, 'number');
    assert.ok(res.body.components && Array.isArray(res.body.blockers));
    const other = await request().get(`/api/traceability/lots/${B.ids.lot}/release`).set(h);
    assert.equal(other.status, 404);
  });

  test('a remaining public_profile consent does not count as consent to use records', async () => {
    await pool.query(`UPDATE consents SET is_active=false WHERE farmer_id=$1`, [B.ids.farmer]);
    await pool.query(`INSERT INTO consents (farmer_id, granted_to, scope) VALUES ($1,$2,'public_profile')`, [B.ids.farmer, B.orgId]);
    const res = await request().get(`/api/traceability/lots/${B.ids.lot}/release`).set({ Authorization: `Bearer ${B.adminToken}` });
    assert.equal(res.status, 200);
    assert.ok(res.body.blockers.some((b) => b.code === 'consent_revoked'), JSON.stringify(res.body.blockers));
    assert.notEqual(res.body.decision, 'RELEASE');
  });

  test('POST release stores decision and ledger event', async () => {
    const res = await request().post(`/api/traceability/lots/${A.ids.lot}/release`).set(h);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { rows: [d] } = await pool.query('SELECT * FROM release_decisions WHERE id=$1', [res.body.id]);
    assert.equal(d.stage, 'packing');
    assert.equal(d.lot_id, A.ids.lot);
    assert.equal(d.org_id, A.orgId);
    const ev = await pool.query(`SELECT payload FROM events WHERE type='lot.release_decided' AND entity_id=$1`, [A.ids.lot]);
    assert.equal(ev.rows.length, 1);
    assert.equal(ev.rows[0].payload.decision, d.decision);
    const lot = (await pool.query('SELECT vouch_score FROM lots WHERE id=$1', [A.ids.lot])).rows[0];
    assert.equal(lot.vouch_score, d.score);
  });

  test('field officers cannot record release decisions', async () => {
    const { loginAs } = await import('./helpers/app.js');
    const fo = await loginAs('field_officer', A.orgId);
    const res = await request().post(`/api/traceability/lots/${A.ids.lot}/release`).set({ Authorization: `Bearer ${fo.token}` });
    assert.equal(res.status, 403);
  });

  test('consignment release takes worst lot', async () => {
    // A second lot in the consignment with no harvests → HOLD (no_lineage) must win.
    const lot2 = (await pool.query(`INSERT INTO lots (org_id, lot_code, crop, destination) VALUES ($1,'REL-EMPTY','french_beans','EU') RETURNING id`, [A.orgId])).rows[0].id;
    await pool.query('INSERT INTO consignment_lots (consignment_id, lot_id) VALUES ($1,$2)', [A.ids.consignment, lot2]);
    const res = await request().get(`/api/traceability/consignments/${A.ids.consignment}/release`).set(h);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.decision, 'HOLD');
    assert.ok(res.body.blockers.some((b) => b.code === 'no_lineage' && b.lot_code === 'REL-EMPTY'));
    assert.ok(res.body.blockers.some((b) => b.code === 'documents_incomplete'));
    assert.equal(res.body.lots.length, 2);
    const post = await request().post(`/api/traceability/consignments/${A.ids.consignment}/release`).set(h);
    assert.equal(post.status, 201);
    const { rows: [d] } = await pool.query('SELECT * FROM release_decisions WHERE id=$1', [post.body.id]);
    assert.equal(d.stage, 'shipping');
    assert.equal(d.decision, 'HOLD');
  });
});
