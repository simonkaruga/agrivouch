// Canonical form for active-ingredient names so spelling variants match the same rule:
// "Lambda-Cyhalothrin 50EC", " λ cyhalothrin", "lambda_cyhalothrin" → "lambda-cyhalothrin".
const FORMULATION = /\s+\d[\d.,]*\s*(%|[a-z]{1,3}(\/[a-z]{1,2})?)?(\s*(ec|sc|wp|wg|sl|ew|cs|od|gr|dp|sp|me|se|fs|ws))?$|\s+(ec|sc|wp|wg|sl|ew|cs|od|gr|dp|sp|me|se|fs|ws)$/;

export function normaliseAi(name) {
  let s = String(name ?? '').toLowerCase().replace(/λ/g, 'lambda ').trim();
  for (let prev = null; prev !== s;) { prev = s; s = s.replace(FORMULATION, '').trim(); }
  return s.replace(/[\s_-]+/g, '-').replace(/^-|-$/g, '');
}

export const normaliseCrop = (c) => String(c ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');
