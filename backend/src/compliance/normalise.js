// Canonical form for active-ingredient names so spelling variants match the same rule:
// "Lambda-Cyhalothrin 50EC", " λ cyhalothrin", "lambda_cyhalothrin" → "lambda-cyhalothrin".
const FORMULATION = /\s+\d[\d.,]*\s*(%|[a-z]{1,3}(\/[a-z]{1,2})?)?(\s*(ec|sc|wp|wg|sl|ew|cs|od|gr|dp|sp|me|se|fs|ws))?$|\s+(ec|sc|wp|wg|sl|ew|cs|od|gr|dp|sp|me|se|fs|ws)$/;

export function normaliseAi(name) {
  let s = String(name ?? '').toLowerCase().replace(/λ/g, 'lambda ').trim();
  for (let prev = null; prev !== s;) { prev = s; s = s.replace(FORMULATION, '').trim(); }
  return s.replace(/[\s_-]+/g, '-').replace(/^-|-$/g, '');
}

export const normaliseCrop = (c) => String(c ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');

// Combination products ("Chlorpyrifos + Cypermethrin", "Thiamethoxam/Lambda-cyhalothrin 247SC") are judged
// part by part. Separators: + & ; "and", a comma before a name (not a decimal comma), and a slash between
// names (after concentrations such as "500 g/l" have been stripped from each part).
const MIX_SEP = /\s*(?:\+|&|;|,(?=\s*[a-zλ])|\band\b)\s*/;
export function splitAi(name) {
  const parts = String(name ?? '').toLowerCase().split(MIX_SEP)
    .map(normaliseAi).flatMap((p) => p.split('/')).map((p) => p.replace(/^-+|-+$/g, '')).filter(Boolean);
  return [...new Set(parts)];
}
