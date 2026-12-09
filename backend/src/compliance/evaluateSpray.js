// Deterministic pre-spray guardrail. Pure: no database, no clock. The engine never invents a limit:
// every reason names the rule-pack (or register) source it came from and the date it took effect.
import { normaliseAi, normaliseCrop, splitAi } from './normalise.js';

export const FARM_TZ = 'Africa/Nairobi';
const RED = new Set(['banned', 'country_suspension', 'not_registered_kenya', 'phi_violation']);
const AMBER = new Set(['no_rule_pack', 'no_registration_data', 'phi_unknown', 'default_mrl']);
const DAY = 86_400_000;
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: FARM_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Calendar day (YYYY-MM-DD) in Kenya. Plain dates pass through unchanged. */
export function farmDay(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : dayFmt.format(d);
}
const dayNum = (day) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / DAY;
const addDays = (day, n) => new Date((dayNum(day) + n) * DAY).toISOString().slice(0, 10);
const fmtDate = (d) => farmDay(d);

const MSG = {
  no_rule_pack: (c) => [
    `No rule pack for ${c.crop} to ${c.dest}. Limits cannot be checked; confirm with your compliance manager.`,
    `Hakuna kanuni za ${c.crop} kwenda ${c.dest}. Viwango haviwezi kukaguliwa; thibitisha na meneja wa uzingatiaji.`],
  banned: (c) => [
    `${c.ai} is ${c.status === 'banned' ? 'banned' : 'not approved'} for ${c.dest}. Do not use it on this crop.`,
    `${c.ai} ${c.status === 'banned' ? 'imepigwa marufuku' : 'haijaidhinishwa'} kwa soko la ${c.dest}. Usiitumie kwenye zao hili.`],
  country_suspension: (c) => [
    `${c.ai} is suspended for imports into ${c.country}${c.reason ? ` (${c.reason})` : ''}.`,
    `${c.ai} imesimamishwa kwa bidhaa zinazoingia ${c.country}${c.reason ? ` (${c.reason})` : ''}.`],
  not_registered_kenya: (c) => [
    `${c.ai} is not registered by PCPB for ${c.crop} in Kenya.`,
    `${c.ai} haijasajiliwa na PCPB kwa ${c.crop} nchini Kenya.`],
  no_registration_data: (c) => [
    `No PCPB registration data for ${c.ai}. Check the product label for ${c.crop}.`,
    `Hakuna taarifa za usajili wa PCPB kwa ${c.ai}. Angalia lebo ya bidhaa kwa ${c.crop}.`],
  phi_violation: (c) => [
    `Wait ${c.n} more days: ${c.ai} needs ${c.phi} days before harvest for ${c.dest}.`,
    `Subiri siku ${c.n} zaidi: ${c.ai} inahitaji siku ${c.phi} kabla ya kuvuna kwa soko la ${c.dest}.`],
  phi_unknown: (c) => [
    `The pre-harvest interval for ${c.ai} is not in the rule pack. Follow the label and confirm before harvest.`,
    `Muda wa kusubiri kabla ya kuvuna kwa ${c.ai} haupo kwenye kanuni. Fuata lebo na thibitisha kabla ya kuvuna.`],
  default_mrl: (c) => [
    `${c.ai} has no specific limit for ${c.dest}; the default limit of ${c.mrl} mg/kg applies, so residues must be near zero.`,
    `${c.ai} haina kiwango maalum kwa ${c.dest}; kiwango cha kawaida cha ${c.mrl} mg/kg kinatumika, mabaki yawe karibu sifuri.`],
  unverified_rules: () => [
    'These rules have not yet been verified by a compliance specialist.',
    'Kanuni hizi bado hazijathibitishwa na mtaalamu wa uzingatiaji.'],
};
const SEVERITY = { banned: 'critical', country_suspension: 'critical', not_registered_kenya: 'high', phi_violation: 'high',
  no_rule_pack: 'medium', no_registration_data: 'medium', phi_unknown: 'medium', default_mrl: 'medium', unverified_rules: 'info' };

function reason(code, ctx, source, effective_from) {
  const [message_en, message_sw] = MSG[code](ctx);
  return { code, severity: SEVERITY[code], message_en, message_sw, source: source || 'Unspecified', effective_from: fmtDate(effective_from) };
}

/**
 * @returns {{verdict:'green'|'amber'|'red', reasons:object[], earliestSafeHarvest:string|null,
 *            rulePackId:string|null, rulePackVersion:string|null, verified:boolean}}
 */
export function evaluateSpray(input) {
  const parts = splitAi(input.activeIngredient);
  if (parts.length <= 1) return evaluateOne(input);
  // Mixture: every ingredient is judged on its own; the worst verdict wins and the safe harvest waits for the slowest part.
  const results = parts.map((ai) => evaluateOne({ ...input, activeIngredient: ai }));
  const rank = { green: 0, amber: 1, red: 2 };
  const verdict = results.reduce((w, r) => (rank[r.verdict] > rank[w] ? r.verdict : w), 'green');
  const seen = new Set();
  const reasons = results.flatMap((r) => r.reasons).filter((r) => {
    const k = `${r.code}|${r.message_en}`; if (seen.has(k)) return false; seen.add(k); return true;
  });
  const days = results.map((r) => r.earliestSafeHarvest).filter(Boolean).sort();
  return { ...results[0], verdict, reasons, earliestSafeHarvest: days.at(-1) ?? null, ingredients: parts };
}

function evaluateOne({ activeIngredient, crop, destination, destinationCountry, appliedAt, plannedHarvestAt, pack, pcpb = [] }) {
  const ai = normaliseAi(activeIngredient);
  const cropKey = normaliseCrop(crop);
  const country = destinationCountry ? String(destinationCountry).toUpperCase() : null;
  const ctx = { ai, crop: cropKey, dest: country || destination, country };
  const reasons = [];
  let earliestSafeHarvest = null;
  const applied = farmDay(appliedAt);
  const planned = farmDay(plannedHarvestAt);

  if (!pack) {
    reasons.push(reason('no_rule_pack', ctx, 'Agrivouch rule-pack registry', null));
  } else {
    const rules = pack.rules || {};
    const sub = (rules.substances || []).find((s) => normaliseAi(s.active_ingredient) === ai);
    if (!sub) {
      const mrl = rules.default_mrl_mg_kg ?? 0.01;
      reasons.push(reason('default_mrl', { ...ctx, mrl }, rules.default_mrl_source || 'EU Reg. 396/2005 Art. 18(1)(b) default MRL', pack.effective_from));
    } else {
      const banned = sub.status === 'banned' || sub.status === 'not_approved';
      if (banned) reasons.push(reason('banned', { ...ctx, status: sub.status }, sub.source, sub.effective_from));
      if (sub.phi_days !== null && sub.phi_days !== undefined && applied) {
        earliestSafeHarvest = addDays(applied, Number(sub.phi_days));
        if (planned) {
          const gap = dayNum(planned) - dayNum(applied);
          if (gap < sub.phi_days) {
            reasons.push(reason('phi_violation', { ...ctx, n: sub.phi_days - gap, phi: sub.phi_days }, sub.source, sub.effective_from));
          }
        }
      } else if (!banned && (sub.phi_days === null || sub.phi_days === undefined)) {
        reasons.push(reason('phi_unknown', ctx, sub.source, sub.effective_from));
      }
    }
    const overlay = country ? rules.country_overlays?.[country] : null;
    const susp = overlay?.suspended_substances?.find((s) => normaliseAi(s.active_ingredient) === ai);
    if (susp) reasons.push(reason('country_suspension', { ...ctx, reason: susp.reason }, susp.source || susp.reason, susp.effective_from));
  }

  const rows = (pcpb || []).filter((r) => normaliseAi(r.active_ingredient) === ai);
  if (rows.length === 0) {
    reasons.push(reason('no_registration_data', ctx, 'PCPB register (imported)', null));
  } else if (!rows.some((r) => r.registered && normaliseCrop(r.crop) === cropKey)) {
    const latest = rows.map((r) => r.imported_at).filter(Boolean).sort().at(-1) ?? null;
    reasons.push(reason('not_registered_kenya', ctx, 'PCPB register (imported)', latest));
  }

  if (pack && pack.verification_status !== 'verified') {
    reasons.push(reason('unverified_rules', ctx, 'Agrivouch rule-pack registry', pack.effective_from));
  }

  const verdict = reasons.some((r) => RED.has(r.code)) ? 'red' : reasons.some((r) => AMBER.has(r.code)) ? 'amber' : 'green';
  return {
    verdict, reasons, earliestSafeHarvest,
    rulePackId: pack?.id ?? null, rulePackVersion: pack?.version ?? null,
    verified: pack?.verification_status === 'verified',
  };
}
