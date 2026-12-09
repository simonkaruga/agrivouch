// Precision rejection forensics: given a lot and the residue that was detected, rank the spray records
// in its lineage most likely to have caused it. Pure: works on LotFacts from gatherLot().
import { farmDay } from './evaluateSpray.js';
import { normaliseAi, splitAi } from './normalise.js';

const DAY = 86_400_000;
const dayNum = (d) => Date.parse(`${d}T00:00:00Z`) / DAY;

/**
 * Score = 100 if the spray broke its PHI before the actual harvest, else 50; plus a recency bonus of
 * 0–20 (20 minus days between spray and harvest, floored at 0): residues are highest soon after spraying.
 * @returns {{farmer_id, farm_id, plot_id, application_id, applied_at, days_before_harvest, phi_days, phi_broken, score}[]}
 */
export function rankSuspects({ lotFacts, activeIngredient, detectedMgKg = null }) {
  const ai = normaliseAi(activeIngredient);
  const sub = (lotFacts.pack?.rules?.substances || []).find((s) => normaliseAi(s.active_ingredient) === ai);
  const phi = sub?.phi_days ?? null;
  const suspects = [];
  for (const s of lotFacts.sprays || []) {
    if (!splitAi(s.active_ingredient).includes(ai)) continue; // a mixture matches if any part matches
    const sprayDay = farmDay(s.applied_at);
    const next = (lotFacts.harvests || []).filter((h) => h.crop_cycle_id === s.crop_cycle_id && farmDay(h.harvested_at) >= sprayDay)
      .sort((a, b) => farmDay(a.harvested_at).localeCompare(farmDay(b.harvested_at)))[0];
    if (!next) continue; // sprayed after this lot's harvest from that cycle
    const days = dayNum(farmDay(next.harvested_at)) - dayNum(sprayDay);
    const phiBroken = phi !== null && days < phi;
    suspects.push({
      farmer_id: next.farmer.id, farm_id: next.farm_id, plot_id: next.plot.id, application_id: s.application_id,
      applied_at: s.applied_at, harvested_at: next.harvested_at, days_before_harvest: days, phi_days: phi, phi_broken: phiBroken,
      detected_mg_kg: detectedMgKg, mrl_mg_kg: sub?.mrl_mg_kg ?? null,
      score: (phiBroken ? 100 : 50) + Math.max(0, 20 - days),
    });
  }
  return suspects.sort((a, b) => b.score - a.score || a.days_before_harvest - b.days_before_harvest);
}

/** Lineage farms with no application of the ingredient at all. */
export function clearedFarms(lotFacts, suspects) {
  const suspectFarms = new Set(suspects.map((s) => s.farm_id));
  const seen = new Map();
  for (const h of lotFacts.harvests || []) if (!suspectFarms.has(h.farm_id)) seen.set(h.farm_id, { farm_id: h.farm_id, farmer_id: h.farmer.id });
  return [...seen.values()];
}
