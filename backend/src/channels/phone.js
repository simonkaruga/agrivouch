// Kenyan numbers in E.164 (+254 followed by 9 digits starting 1 or 7). Anything else is null.
export function normalisePhone(raw) {
  if (raw === null || raw === undefined) return null;
  let d = String(raw).replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.startsWith('254')) d = d.slice(3);
  else if (d.startsWith('0')) d = d.slice(1);
  return /^[17]\d{8}$/.test(d) ? `+254${d}` : null;
}
