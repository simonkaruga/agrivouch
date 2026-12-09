// Vouched Release: a pure, explainable RELEASE / TEST_FIRST / HOLD decision for a lot (or a
// consignment at the shipping stage). No database, no clock beyond the `now` option.
import { evaluateSpray, farmDay } from './evaluateSpray.js';
import { normaliseAi, splitAi } from './normalise.js';
import { capKg } from './yieldCaps.js';

/** Score weights (sum 100). spray: worst spray verdict; lab: residue tests; intake: packhouse QC;
 *  records: share of harvests with GPS or photo evidence; consent: share of supplying farmers consenting. */
export const WEIGHTS = { spray: 40, lab: 20, intake: 15, records: 15, consent: 10 };
const INTAKE_SCORE = { accepted: 100, partially_accepted: 70, pending: 50, rejected: 0 };
const ORDER = { RELEASE: 0, TEST_FIRST: 1, HOLD: 2 };

const B = {
  no_lineage: () => ['No harvests are linked to this lot, so its origin cannot be shown.', 'Hakuna mavuno yaliyounganishwa na kundi hili; asili yake haiwezi kuonyeshwa.'],
  consent_revoked: (d) => [`${d.count} supplying farmer(s) have no active consent for their records to be used.`, `Wakulima ${d.count} hawana idhini hai ya kutumia rekodi zao.`],
  spray_red: (d) => [`A spray of ${d.active_ingredient} breaks the rules for this lot (${d.codes.join(', ')}).`, `Unyunyiziaji wa ${d.active_ingredient} unavunja kanuni za kundi hili (${d.codes.join(', ')}).`],
  lab_failed: () => ['A residue lab test for this lot failed.', 'Kipimo cha maabara cha mabaki kwa kundi hili kimeshindwa.'],
  intake_rejected: () => ['The latest packhouse intake QC rejected this lot.', 'Ukaguzi wa mwisho wa packhouse umekataa kundi hili.'],
  maturity_out_of_range: (d) => [`Dry matter ${d.dry_matter_pct}% is outside ${d.min}–${d.max}%.`, `Dry matter ${d.dry_matter_pct}% iko nje ya ${d.min}–${d.max}%.`],
  capacity_exceeded: (d) => [`${d.total_kg} kg harvested from ${d.area_ha} ha exceeds the plausible ${d.cap_kg} kg. Spot-check the source.`, `Kilo ${d.total_kg} kutoka hekta ${d.area_ha} zinazidi kiwango cha kuaminika cha kilo ${d.cap_kg}. Kagua chanzo.`],
  documents_incomplete: (d) => [d.missing.length ? `Export documents not ready: ${d.missing.join(', ')}.` : 'No export documents are recorded for this consignment.', d.missing.length ? `Nyaraka za kusafirisha hazijakamilika: ${d.missing.join(', ')}.` : 'Hakuna nyaraka za kusafirisha zilizorekodiwa.'],
};
const blocker = (code, detail = {}) => { const [message_en, message_sw] = B[code](detail); return { code, message_en, message_sw, detail }; };
const latest = (rows, key) => [...rows].sort((a, b) => String(b[key] ?? '').localeCompare(String(a[key] ?? '')))[0];

/**
 * @param facts LotFacts from gatherLot()
 * @returns {{decision, score, components, blockers, sprays, rulePackVersion, verified}}
 */
export function evaluateRelease(facts, { stage = 'packing', documents = null } = {}) {
  const { lot, harvests = [], sprays = [], pcpbByAi = {}, labSamples = [], intakes = [], pack, cycleHarvestTotals = [] } = facts;
  const blockers = [];

  if (!harvests.length) blockers.push(blocker('no_lineage'));

  const noConsent = [...new Map(harvests.map((h) => [h.farmer.id, h.farmer])).values()].filter((f) => !f.consentActive);
  if (noConsent.length) blockers.push(blocker('consent_revoked', { count: noConsent.length, farmer_ids: noConsent.map((f) => f.id) }));

  // Each spray is judged against the ACTUAL first harvest in this lot that followed it on the same cycle.
  const sprayVerdicts = [];
  for (const s of sprays) {
    const day = farmDay(s.applied_at);
    const after = harvests.filter((h) => h.crop_cycle_id === s.crop_cycle_id && farmDay(h.harvested_at) >= day)
      .map((h) => farmDay(h.harvested_at)).sort();
    if (!after.length) continue; // sprayed after every harvest in this lot: does not affect it
    const v = evaluateSpray({ activeIngredient: s.active_ingredient, crop: lot.crop, destination: facts.destination ?? lot.destination,
      destinationCountry: facts.destinationCountry, appliedAt: s.applied_at, plannedHarvestAt: after[0], pack,
      pcpb: splitAi(s.active_ingredient).flatMap((ai) => pcpbByAi[ai] ?? []) });
    sprayVerdicts.push({ application_id: s.application_id, active_ingredient: normaliseAi(s.active_ingredient), verdict: v.verdict,
      codes: v.reasons.filter((r) => r.severity !== 'info').map((r) => r.code), harvest_day: after[0] });
    if (v.verdict === 'red') {
      blockers.push(blocker('spray_red', { application_id: s.application_id, active_ingredient: normaliseAi(s.active_ingredient),
        codes: v.reasons.filter((r) => r.severity === 'critical' || r.severity === 'high').map((r) => r.code) }));
    }
  }

  const labFailed = labSamples.some((l) => l.status === 'failed');
  const labPassed = labSamples.some((l) => l.status === 'passed');
  if (labFailed) blockers.push(blocker('lab_failed'));

  const intake = latest(intakes, 'received_at');
  if (intake?.qc_status === 'rejected') blockers.push(blocker('intake_rejected'));
  const m = pack?.rules?.maturity;
  const dm = intake?.dry_matter_pct === null || intake?.dry_matter_pct === undefined ? null : Number(intake.dry_matter_pct);
  const maturityBad = lot.crop === 'avocado' && m && dm !== null && (dm < m.dry_matter_min_pct || dm > m.dry_matter_max_pct);
  if (maturityBad) blockers.push(blocker('maturity_out_of_range', { dry_matter_pct: dm, min: m.dry_matter_min_pct, max: m.dry_matter_max_pct }));

  for (const c of cycleHarvestTotals) {
    const cap = capKg(c.crop, c.plot_area_ha);
    if (cap !== null && Number(c.total_kg) > cap) {
      blockers.push(blocker('capacity_exceeded', { crop_cycle_id: c.crop_cycle_id, total_kg: Number(c.total_kg), cap_kg: cap, area_ha: Number(c.plot_area_ha) }));
    }
  }

  if (stage === 'shipping') {
    const docs = documents ?? [];
    const missing = docs.filter((d) => !['approved', 'submitted'].includes(d.status)).map((d) => d.doc_type);
    if (!docs.length || missing.length) blockers.push(blocker('documents_incomplete', { missing }));
  }

  const worst = sprayVerdicts.some((v) => v.verdict === 'red') ? 'red' : sprayVerdicts.some((v) => v.verdict === 'amber') ? 'amber' : 'green';
  const farmers = [...new Map(harvests.map((h) => [h.farmer.id, h.farmer])).values()];
  const components = {
    spray: { green: 100, amber: 60, red: 0 }[worst],
    lab: labFailed ? 0 : labPassed ? 100 : 50,
    intake: maturityBad ? 0 : intake ? INTAKE_SCORE[intake.qc_status] ?? 50 : 50,
    records: harvests.length ? Math.round((100 * harvests.filter((h) => h.hasEvidence).length) / harvests.length) : 0,
    consent: farmers.length ? Math.round((100 * farmers.filter((f) => f.consentActive).length) / farmers.length) : 0,
  };
  const score = Math.round(Object.entries(WEIGHTS).reduce((s, [k, w]) => s + (w * components[k]) / 100, 0));

  let decision = 'RELEASE';
  if (blockers.length) decision = 'HOLD';
  // No spray records and no passed lab test means nothing vouches for this lot's residues: test it first.
  else if (score < 80 || (worst === 'amber' && !labPassed) || (!sprays.length && !labPassed)) decision = 'TEST_FIRST';

  return { decision, score, components, blockers, sprays: sprayVerdicts, rulePackVersion: pack?.version ?? null, verified: pack?.verification_status === 'verified' };
}

/** Worst-of aggregation for a consignment's lots. */
export function aggregateReleases(results) {
  if (!results.length) {
    const b = blocker('no_lineage');
    return { decision: 'HOLD', score: 0, blockers: [b], lots: [] };
  }
  const decision = results.reduce((w, r) => (ORDER[r.result.decision] > ORDER[w] ? r.result.decision : w), 'RELEASE');
  return {
    decision,
    score: Math.min(...results.map((r) => r.result.score)),
    blockers: results.flatMap((r) => r.result.blockers.map((b) => ({ ...b, lot_id: r.lot.id, lot_code: r.lot.lot_code })))
      .filter((b, i, all) => b.code !== 'documents_incomplete' || all.findIndex((x) => x.code === 'documents_incomplete') === i),
    lots: results.map((r) => ({ lot_id: r.lot.id, lot_code: r.lot.lot_code, decision: r.result.decision, score: r.result.score })),
    rulePackVersion: [...new Set(results.map((r) => r.result.rulePackVersion).filter(Boolean))].join(', ') || null,
    verified: results.every((r) => r.result.verified),
  };
}
