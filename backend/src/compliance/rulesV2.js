// Rule pack JSON v2. Every substance carries its own status, source and effective date so a verdict
// can always say where a limit came from. `toV2` converts the v1 shape (banned_chemicals[] + mrls[]).
export const DEFAULT_MRL_MG_KG = 0.01; // EU default limit (Reg. 396/2005 Art. 18(1)(b))

// pg returns DATE columns as local-midnight Dates; format with local parts so the day never shifts.
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => (d instanceof Date ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : d ? String(d).slice(0, 10) : null);

export function toV2(rules = {}, effectiveFrom) {
  if (Array.isArray(rules.substances)) return rules; // already v2
  const eff = iso(effectiveFrom);
  const notes = rules.destination_notes || null;
  const {
    banned_chemicals = [], mrls = [], country_overlays = {}, verification_status,
    min_phi_days_before_harvest, ...rest
  } = rules;
  const substances = [
    ...banned_chemicals.map((b) => ({
      active_ingredient: b.active_ingredient, status: 'banned', mrl_mg_kg: b.eu_mrl_mg_kg ?? null, phi_days: null,
      source: b.source || b.reason || notes || 'Rule pack', source_url: b.source_url ?? null, effective_from: b.effective_from || eff,
    })),
    ...mrls.map((m) => ({
      active_ingredient: m.active_ingredient, status: 'approved', mrl_mg_kg: m.eu_mrl_mg_kg ?? m.mrl_mg_kg ?? null,
      phi_days: m.phi_days ?? null, source: m.source || notes || 'Rule pack', source_url: m.source_url ?? null,
      effective_from: m.effective_from || eff,
    })),
  ];
  const overlays = {};
  for (const [cc, o] of Object.entries(country_overlays || {})) {
    overlays[cc] = {
      ...o,
      suspended_substances: (o.suspended_substances || []).map((s) => ({
        ...s, source: s.source || s.reason || 'Country overlay', effective_from: s.effective_from || eff,
      })),
    };
  }
  return { default_mrl_mg_kg: DEFAULT_MRL_MG_KG, ...rest, substances, country_overlays: overlays };
}
