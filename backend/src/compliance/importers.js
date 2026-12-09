// CSV importers for rule packs (destination MRLs) and the PCPB register. All-or-nothing: any invalid
// row rejects the whole file, listing 1-based line numbers (the header is line 1).
import { parse } from 'csv-parse/sync';
import { normaliseAi, normaliseCrop, splitAi } from './normalise.js';

export class ImportError extends Error {
  constructor(rows) {
    super('Import rejected');
    this.name = 'ImportError';
    this.rows = rows;
    this.status = 422;
  }
}

const STATUSES = new Set(['approved', 'banned', 'not_approved']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const num = (s) => (s !== '' && Number.isFinite(Number(s)) ? Number(s) : NaN);

function readCsv(text, required) {
  let records;
  try {
    records = parse(String(text ?? ''), { columns: (h) => h.map((c) => c.trim().toLowerCase()), skip_empty_lines: true, trim: true, info: true, bom: true });
  } catch (e) {
    throw new ImportError([{ row: e.lines ?? 1, message: `Unreadable CSV: ${e.message}` }]);
  }
  const header = records[0] ? Object.keys(records[0].record) : String(text ?? '').split(/\r?\n/)[0].split(',').map((c) => c.trim().toLowerCase());
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length) throw new ImportError([{ row: 1, message: `Missing column(s): ${missing.join(', ')}` }]);
  if (!records.length) throw new ImportError([{ row: 2, message: 'No data rows' }]);
  return records.map(({ record, info }) => ({ r: record, row: info.lines }));
}

/** @returns {{ substances: object[] }} */
export function parseMrlCsv(text) {
  const rows = readCsv(text, ['active_ingredient', 'status', 'mrl_mg_kg', 'phi_days', 'source', 'source_url', 'effective_from']);
  const errors = [];
  const seen = new Map();
  const substances = [];
  for (const { r, row } of rows) {
    const problems = [];
    const ai = normaliseAi(r.active_ingredient);
    const status = String(r.status || '').toLowerCase();
    if (!ai) problems.push('active_ingredient is required');
    else if (splitAi(r.active_ingredient).length > 1) problems.push('active_ingredient must name one substance per row (mixtures are judged by their parts)');
    if (!STATUSES.has(status)) problems.push(`status must be approved, banned or not_approved (got "${r.status}")`);
    const mrl = r.mrl_mg_kg === '' ? null : num(r.mrl_mg_kg);
    if (status === 'approved' && (mrl === null || Number.isNaN(mrl))) problems.push('mrl_mg_kg must be a number for approved substances');
    else if (Number.isNaN(mrl) || (mrl !== null && mrl < 0)) problems.push('mrl_mg_kg must be a non-negative number');
    const phi = r.phi_days === '' ? null : num(r.phi_days);
    if (phi !== null && (!Number.isInteger(phi) || phi < 0)) problems.push('phi_days must be a whole number of days or empty');
    if (!r.source) problems.push('source is required (regulation or list the limit comes from)');
    if (!isDate(r.effective_from)) problems.push('effective_from must be a date as YYYY-MM-DD');
    if (ai && seen.has(ai)) problems.push(`duplicate of line ${seen.get(ai)} (${ai})`);
    if (ai && !seen.has(ai)) seen.set(ai, row);
    if (problems.length) { errors.push({ row, message: problems.join('; ') }); continue; }
    substances.push({ active_ingredient: ai, status, mrl_mg_kg: mrl, phi_days: phi, source: r.source, source_url: r.source_url || null, effective_from: r.effective_from });
  }
  if (errors.length) throw new ImportError(errors);
  return { substances };
}

const YES = new Set(['yes', 'true', 'y', '1']);
const NO = new Set(['no', 'false', 'n', '0']);

/** @returns {{active_ingredient, crop, registered, reg_no, trade_name}[]} */
export function parsePcpbCsv(text) {
  const rows = readCsv(text, ['active_ingredient', 'crop', 'registered', 'reg_no', 'trade_name']);
  const errors = [];
  const seen = new Map();
  const out = [];
  for (const { r, row } of rows) {
    const problems = [];
    const ai = normaliseAi(r.active_ingredient);
    const crop = normaliseCrop(r.crop);
    const reg = String(r.registered || '').toLowerCase();
    if (!ai) problems.push('active_ingredient is required');
    if (!crop) problems.push('crop is required');
    if (!YES.has(reg) && !NO.has(reg)) problems.push(`registered must be yes/no/true/false (got "${r.registered}")`);
    const key = `${ai}|${crop}|${r.reg_no}`;
    if (ai && crop && seen.has(key)) problems.push(`duplicate of line ${seen.get(key)}`);
    else seen.set(key, row);
    if (problems.length) { errors.push({ row, message: problems.join('; ') }); continue; }
    out.push({ active_ingredient: ai, crop, registered: YES.has(reg), reg_no: r.reg_no || '', trade_name: r.trade_name || null });
  }
  if (errors.length) throw new ImportError(errors);
  return out;
}
