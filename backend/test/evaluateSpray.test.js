import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseAi } from '../src/compliance/normalise.js';
import { evaluateSpray } from '../src/compliance/evaluateSpray.js';

const pack = (over = {}) => ({
  id: 'pack-1', version: '2026.1', effective_from: '2026-01-01', verification_status: 'verified',
  rules: {
    default_mrl_mg_kg: 0.01,
    substances: [
      { active_ingredient: 'abamectin', status: 'approved', mrl_mg_kg: 0.02, phi_days: 3, source: 'EU Reg 396/2005', effective_from: '2025-01-01' },
      { active_ingredient: 'lambda-cyhalothrin', status: 'approved', mrl_mg_kg: 0.1, phi_days: 7, source: 'EU Reg 396/2005', effective_from: '2025-01-01' },
      { active_ingredient: 'chlorpyrifos', status: 'banned', mrl_mg_kg: 0.01, phi_days: null, source: 'EU Reg 2020/1085', effective_from: '2020-11-13' },
      { active_ingredient: 'mancozeb', status: 'approved', mrl_mg_kg: 0.05, phi_days: 14, source: 'EU Reg 396/2005', effective_from: '2025-01-01' },
      { active_ingredient: 'spinosad', status: 'approved', mrl_mg_kg: 0.5, phi_days: null, source: 'EU Reg 396/2005', effective_from: '2025-01-01' },
    ],
    country_overlays: { FR: { suspended_substances: [{ active_ingredient: 'Mancozeb', reason: 'Arrêté Jan 2026', source: 'FR Arrêté 2026-01', effective_from: '2026-01-05' }] } },
  },
  ...over,
});
const reg = (ai, crop = 'french_beans', registered = true) => [{ active_ingredient: ai, crop, registered }];
const base = (over = {}) => ({
  activeIngredient: 'abamectin', crop: 'french_beans', destination: 'EU', destinationCountry: null,
  appliedAt: '2026-12-01', plannedHarvestAt: '2026-12-10', pack: pack(), pcpb: reg('abamectin'), ...over,
});
const codes = (v) => v.reasons.map((r) => r.code);

test('normalises active ingredient names', () => {
  assert.equal(normaliseAi('Lambda-Cyhalothrin 50EC'), 'lambda-cyhalothrin');
  assert.equal(normaliseAi(' λ cyhalothrin'), 'lambda-cyhalothrin');
  assert.equal(normaliseAi('λ-cyhalothrin'), 'lambda-cyhalothrin');
  assert.equal(normaliseAi('lambda cyhalothrin '), 'lambda-cyhalothrin');
  assert.equal(normaliseAi('Abamectin 1.8% EC'), 'abamectin');
  assert.equal(normaliseAi('Mancozeb 80 WP'), 'mancozeb');
  assert.equal(normaliseAi('thiophanate_methyl'), 'thiophanate-methyl');
});

test('banned substance is red', () => {
  const v = evaluateSpray(base({ activeIngredient: 'Chlorpyrifos 48EC', pcpb: reg('chlorpyrifos') }));
  assert.equal(v.verdict, 'red');
  assert.ok(codes(v).includes('banned'));
});

test('france overlay applies only to FR', () => {
  const fr = evaluateSpray(base({ activeIngredient: 'mancozeb', destinationCountry: 'FR', pcpb: reg('mancozeb'), plannedHarvestAt: '2026-12-30' }));
  assert.equal(fr.verdict, 'red');
  assert.ok(codes(fr).includes('country_suspension'));
  const de = evaluateSpray(base({ activeIngredient: 'mancozeb', destinationCountry: 'DE', pcpb: reg('mancozeb'), plannedHarvestAt: '2026-12-30' }));
  assert.ok(!codes(de).includes('country_suspension'));
  assert.equal(de.verdict, 'green');
});

test('phi violation is red with earliest safe harvest', () => {
  const v = evaluateSpray(base({ activeIngredient: 'lambda cyhalothrin', pcpb: reg('lambda-cyhalothrin'), appliedAt: '2026-12-01', plannedHarvestAt: '2026-12-05' }));
  assert.equal(v.verdict, 'red');
  assert.ok(codes(v).includes('phi_violation'));
  assert.equal(v.earliestSafeHarvest, '2026-12-08');
  const r = v.reasons.find((x) => x.code === 'phi_violation');
  assert.match(r.message_en, /Wait 3 more days/);
  assert.match(r.message_sw, /Subiri siku 3 zaidi/);
});

test('unknown substance uses default mrl and is amber', () => {
  const v = evaluateSpray(base({ activeIngredient: 'fluopyram', pcpb: reg('fluopyram') }));
  assert.equal(v.verdict, 'amber');
  const r = v.reasons.find((x) => x.code === 'default_mrl');
  assert.ok(r);
  assert.match(r.message_en, /0\.01/);
});

test('unregistered in kenya is red', () => {
  const v = evaluateSpray(base({ pcpb: reg('abamectin', 'avocado') }));
  assert.equal(v.verdict, 'red');
  assert.ok(codes(v).includes('not_registered_kenya'));
  const v2 = evaluateSpray(base({ pcpb: reg('abamectin', 'french_beans', false) }));
  assert.ok(codes(v2).includes('not_registered_kenya'));
});

test('missing registration data is amber', () => {
  const v = evaluateSpray(base({ pcpb: [] }));
  assert.equal(v.verdict, 'amber');
  assert.ok(codes(v).includes('no_registration_data'));
});

test('approved, registered, phi met is green', () => {
  const v = evaluateSpray(base());
  assert.equal(v.verdict, 'green');
  assert.equal(v.earliestSafeHarvest, '2026-12-04');
  assert.equal(v.rulePackId, 'pack-1');
  assert.equal(v.rulePackVersion, '2026.1');
  assert.equal(v.verified, true);
});

test('unknown phi is amber', () => {
  const v = evaluateSpray(base({ activeIngredient: 'spinosad', pcpb: reg('spinosad') }));
  assert.equal(v.verdict, 'amber');
  assert.ok(codes(v).includes('phi_unknown'));
  assert.equal(v.earliestSafeHarvest, null);
});

test('unverified pack sets verified false without changing verdict', () => {
  const v = evaluateSpray(base({ pack: pack({ verification_status: 'unverified' }) }));
  assert.equal(v.verdict, 'green');
  assert.equal(v.verified, false);
  assert.equal(v.reasons.find((r) => r.code === 'unverified_rules').severity, 'info');
});

test('no pack is amber', () => {
  const v = evaluateSpray(base({ pack: null }));
  assert.equal(v.verdict, 'amber');
  assert.ok(codes(v).includes('no_rule_pack'));
  assert.equal(v.rulePackId, null);
  assert.equal(v.verified, false);
});

test('reasons carry source and effective_from', () => {
  const v = evaluateSpray(base({ activeIngredient: 'mancozeb', destinationCountry: 'FR', pcpb: reg('mancozeb'), plannedHarvestAt: '2026-12-02' }));
  for (const r of v.reasons) {
    assert.ok(r.source, `${r.code} has source`);
    assert.ok('effective_from' in r, `${r.code} has effective_from`);
    assert.ok(r.message_en && r.message_sw, `${r.code} has both languages`);
  }
  assert.equal(v.reasons.find((r) => r.code === 'country_suspension').effective_from, '2026-01-05');
  assert.equal(v.reasons.find((r) => r.code === 'phi_violation').effective_from, '2025-01-01');
});

test('timestamps are judged by the Kenyan calendar day', () => {
  // 01:30 in Nairobi on 1 Dec is 22:30 UTC on 30 Nov; PHI counts from 1 Dec.
  const v = evaluateSpray(base({ activeIngredient: 'lambda-cyhalothrin', pcpb: reg('lambda-cyhalothrin'), appliedAt: '2026-11-30T22:30:00Z', plannedHarvestAt: '2026-12-08' }));
  assert.equal(v.earliestSafeHarvest, '2026-12-08');
  assert.equal(v.verdict, 'green');
});
