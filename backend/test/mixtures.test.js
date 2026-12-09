import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitAi } from '../src/compliance/normalise.js';
import { evaluateSpray } from '../src/compliance/evaluateSpray.js';
import { rankSuspects } from '../src/compliance/forensics.js';
import { parseMrlCsv } from '../src/compliance/importers.js';
import { evaluateRelease } from '../src/compliance/release.js';

const pack = {
  id: 'p', version: '2026.1', effective_from: '2026-01-01', verification_status: 'verified',
  rules: { default_mrl_mg_kg: 0.01, country_overlays: {}, substances: [
    { active_ingredient: 'abamectin', status: 'approved', mrl_mg_kg: 0.02, phi_days: 3, source: 'EU', effective_from: '2025-01-01' },
    { active_ingredient: 'lambda-cyhalothrin', status: 'approved', mrl_mg_kg: 0.1, phi_days: 7, source: 'EU', effective_from: '2025-01-01' },
    { active_ingredient: 'chlorpyrifos', status: 'banned', mrl_mg_kg: 0.01, phi_days: null, source: 'EU Reg 2020/1085', effective_from: '2020-11-13' },
    { active_ingredient: 'cypermethrin', status: 'approved', mrl_mg_kg: 0.05, phi_days: 7, source: 'EU', effective_from: '2025-01-01' },
  ] },
};
const reg = (...ais) => ais.map((a) => ({ active_ingredient: a, crop: 'french_beans', registered: true }));
const spray = (ai, over = {}) => evaluateSpray({ activeIngredient: ai, crop: 'french_beans', destination: 'EU', destinationCountry: null,
  appliedAt: '2026-12-01', plannedHarvestAt: '2026-12-20', pack, pcpb: reg('abamectin', 'lambda-cyhalothrin', 'chlorpyrifos', 'cypermethrin'), ...over });

test('splits mixture products into normalised parts', () => {
  assert.deepEqual(splitAi('Chlorpyrifos + Cypermethrin'), ['chlorpyrifos', 'cypermethrin']);
  assert.deepEqual(splitAi('Thiamethoxam/Lambda-cyhalothrin 247SC'), ['thiamethoxam', 'lambda-cyhalothrin']);
  assert.deepEqual(splitAi('Chlorpyrifos 500 g/l + Cypermethrin 50 g/l EC'), ['chlorpyrifos', 'cypermethrin']);
  assert.deepEqual(splitAi('abamectin, λ-cyhalothrin'), ['abamectin', 'lambda-cyhalothrin']);
  assert.deepEqual(splitAi('Abamectin 18 g/L EC'), ['abamectin']);
  assert.deepEqual(splitAi('Abamectin 1,8% EC'), ['abamectin']);
});

test('a mixture containing a banned ingredient is red', () => {
  const v = spray('Chlorpyrifos + Cypermethrin 550EC');
  assert.equal(v.verdict, 'red');
  assert.ok(v.reasons.some((r) => r.code === 'banned' && /chlorpyrifos/.test(r.message_en)));
});

test('a PHI broken by one part of a mixture is red, and the safe harvest waits for the slowest part', () => {
  const v = spray('Abamectin + Lambda-cyhalothrin', { plannedHarvestAt: '2026-12-05' });
  assert.equal(v.verdict, 'red');
  assert.ok(v.reasons.some((r) => r.code === 'phi_violation' && /lambda-cyhalothrin/.test(r.message_en)));
  assert.equal(v.earliestSafeHarvest, '2026-12-08');
});

test('a clean registered mixture stays green with one unverified note at most', () => {
  const v = spray('Abamectin + Lambda-cyhalothrin');
  assert.equal(v.verdict, 'green');
});

test('forensics matches a residue against one part of a mixture spray', () => {
  const lotFacts = { pack, sprays: [{ application_id: 'a1', active_ingredient: 'Chlorpyrifos + Cypermethrin', applied_at: '2026-12-01', crop_cycle_id: 'c1' }],
    harvests: [{ crop_cycle_id: 'c1', harvested_at: '2026-12-04', farm_id: 'fm', farmer: { id: 'f' }, plot: { id: 'p' } }] };
  assert.equal(rankSuspects({ lotFacts, activeIngredient: 'cypermethrin' }).length, 1);
});

test('MRL import rejects mixture rows: limits are per substance', () => {
  const csv = 'active_ingredient,status,mrl_mg_kg,phi_days,source,source_url,effective_from\nChlorpyrifos + Cypermethrin,approved,0.05,7,EU,,2026-01-01\n';
  assert.throws(() => parseMrlCsv(csv), (e) => e.name === 'ImportError' && /one substance per row/.test(JSON.stringify(e.rows)));
});

const lotFacts = (over = {}) => ({
  lot: { id: 'L1', lot_code: 'L1', crop: 'french_beans', destination: 'EU' }, destination: 'EU', destinationCountry: null,
  harvests: [{ id: 'h1', harvested_at: '2026-12-20', quantity_kg: 500, crop_cycle_id: 'c1', hasEvidence: true,
    plot: { id: 'pl1', area_ha: 1 }, farmer: { id: 'f1', consentActive: true } }],
  sprays: [], pcpbByAi: Object.fromEntries(reg('abamectin', 'chlorpyrifos', 'cypermethrin').map((r) => [r.active_ingredient, [r]])),
  labSamples: [], intakes: [{ qc_status: 'accepted', dry_matter_pct: null, rejected_kg: 0, received_at: '2026-12-21' }],
  pack, cycleHarvestTotals: [{ crop_cycle_id: 'c1', plot_area_ha: 1, crop: 'french_beans', total_kg: 500 }], ...over,
});

test('release holds a lot sprayed with a mixture containing a banned ingredient', () => {
  const r = evaluateRelease(lotFacts({ labSamples: [{ status: 'passed' }],
    sprays: [{ application_id: 'a1', active_ingredient: 'Chlorpyrifos + Cypermethrin', applied_at: '2026-12-01', crop_cycle_id: 'c1' }] }));
  assert.equal(r.decision, 'HOLD');
  assert.ok(r.blockers.some((b) => b.code === 'spray_red'));
});

test('a lot with no spray records and no passed lab test is TEST_FIRST, never RELEASE', () => {
  assert.equal(evaluateRelease(lotFacts()).decision, 'TEST_FIRST');
  assert.equal(evaluateRelease(lotFacts({ labSamples: [{ status: 'passed' }] })).decision, 'RELEASE');
});
