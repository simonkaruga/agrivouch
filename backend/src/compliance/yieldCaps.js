// Plausible-yield ceilings in kg per hectare per crop cycle, used ONLY to flag deliveries and lots for a
// spot check (capacity-locked provenance). They are adjustable defaults, not agronomic facts: the
// compliance specialist should tune them per region and variety. Override with env YIELD_CAPS_JSON,
// e.g. YIELD_CAPS_JSON='{"french_beans":18000}'. null means "no cap for this crop".
export const DEFAULT_YIELD_CAPS = { french_beans: 15000, snow_peas: 10000, avocado: 30000, coffee: 12000, flowers: null };

function load() {
  try {
    return { ...DEFAULT_YIELD_CAPS, ...(process.env.YIELD_CAPS_JSON ? JSON.parse(process.env.YIELD_CAPS_JSON) : {}) };
  } catch {
    return { ...DEFAULT_YIELD_CAPS };
  }
}
export const YIELD_CAPS_KG_PER_HA_PER_CYCLE = load();

/** Cap in kg for a plot, or null when the crop has no cap or the area is unknown. */
export function capKg(crop, areaHa, caps = YIELD_CAPS_KG_PER_HA_PER_CYCLE) {
  const perHa = caps[crop];
  if (perHa === null || perHa === undefined || !areaHa || Number(areaHa) <= 0) return null;
  return Math.round(Number(areaHa) * perHa);
}
