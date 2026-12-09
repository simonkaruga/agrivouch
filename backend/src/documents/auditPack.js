// Audit pack: everything an auditor asks for in one file, compiled from stored records plus proof that
// the underlying event history has not been rewritten (ledger verification and head hash).
import pool from '../db/pool.js';
import { verifyChain } from '../ledger/ledger.js';
import { farmDay } from '../compliance/evaluateSpray.js';
import { createDoc, header, section, para, table, footers, toBuffer } from './pdf.js';

/** Kenyan calendar day, as the compliance engine counts it. */
export const day = (d) => farmDay(d) ?? '—';

export async function buildAuditPackData({ orgId, farmId = null, from, to }, db = pool) {
  const { rows: [org] } = await db.query('SELECT id, name FROM organisations WHERE id=$1', [orgId]);
  const farmFilter = farmId ? 'AND fm.id = $2' : '';
  const fp = farmId ? [orgId, farmId] : [orgId];

  const { rows: farms } = await db.query(
    `SELECT fm.id, fm.name, fm.county, fm.village, f.id AS farmer_id, f.name AS farmer_name,
       COALESCE(json_agg(json_build_object('id', p.id, 'name', p.name, 'area_ha', p.area_ha, 'land_evidence', p.land_evidence,
         'trust_level', p.trust_level) ORDER BY p.name) FILTER (WHERE p.id IS NOT NULL), '[]') AS plots
     FROM farms fm JOIN farmers f ON f.id = fm.farmer_id LEFT JOIN plots p ON p.farm_id = fm.id
     WHERE fm.org_id=$1 ${farmFilter} GROUP BY fm.id, f.id ORDER BY fm.name`, fp);
  const farmIds = farms.map((f) => f.id);
  const farmerIds = [...new Set(farms.map((f) => f.farmer_id))];

  const { rows: consents } = await db.query(
    `SELECT c.id, c.farmer_id, f.name AS farmer_name, c.scope, c.granted_at FROM consents c JOIN farmers f ON f.id = c.farmer_id
     WHERE c.is_active AND c.granted_to=$1 AND c.farmer_id = ANY($2::uuid[]) ORDER BY f.name`, [orgId, farmerIds]);

  const { rows: sprays } = await db.query(
    `SELECT ar.id, ar.applied_at, fm.name AS farm_name, cc.crop, ip.trade_name, ip.active_ingredient, ar.rate_per_ha, ar.unit,
       chk.verdict, chk.status, chk.rule_pack_version, chk.verified
     FROM application_records ar JOIN crop_cycles cc ON cc.id = ar.crop_cycle_id JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id LEFT JOIN input_products ip ON ip.id = ar.input_id
     LEFT JOIN compliance_checks chk ON chk.application_id = ar.id
     WHERE fm.id = ANY($1::uuid[]) AND (ar.applied_at AT TIME ZONE 'Africa/Nairobi')::date BETWEEN $2 AND $3 ORDER BY ar.applied_at`, [farmIds, from, to]);

  const { rows: harvests } = await db.query(
    `SELECT hr.id, hr.harvested_at, hr.quantity_kg, hr.grade, fm.name AS farm_name, cc.crop
     FROM harvest_records hr JOIN crop_cycles cc ON cc.id = hr.crop_cycle_id JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     WHERE fm.id = ANY($1::uuid[]) AND (hr.harvested_at AT TIME ZONE 'Africa/Nairobi')::date BETWEEN $2 AND $3 ORDER BY hr.harvested_at`, [farmIds, from, to]);

  const { rows: lots } = await db.query(
    `SELECT l.id, l.lot_code, l.crop, l.destination, l.destination_country, l.status, l.vouch_score,
       (SELECT json_build_object('decision', rd.decision, 'score', rd.score, 'decided_at', rd.decided_at, 'rule_pack_version', rd.rule_pack_version)
        FROM release_decisions rd WHERE rd.lot_id = l.id ORDER BY rd.decided_at DESC LIMIT 1) AS release
     FROM lots l
     WHERE l.org_id=$1 AND EXISTS (SELECT 1 FROM lot_harvests lh JOIN harvest_records hr ON hr.id = lh.harvest_id
       JOIN crop_cycles cc ON cc.id = hr.crop_cycle_id JOIN plots p ON p.id = cc.plot_id
       WHERE lh.lot_id = l.id AND p.farm_id = ANY($2::uuid[]))
     ORDER BY l.created_at`, [orgId, farmIds]);

  const { rows: [recallDrill] } = await db.query(
    `SELECT rd.started_at, rd.elapsed_ms, rd.farms_found, l.lot_code FROM recall_drills rd JOIN lots l ON l.id = rd.lot_id
     WHERE rd.org_id=$1 ORDER BY rd.started_at DESC LIMIT 1`, [orgId]);

  const chain = await verifyChain(orgId, db);
  const { rows: [head] } = await db.query('SELECT last_seq, last_hash FROM ledger_heads WHERE org_id=$1', [orgId]);

  return {
    org, period: { from, to }, farmId, generatedAt: new Date().toISOString(),
    farms, consents, sprays, harvests, lots, recallDrill: recallDrill ?? null,
    ledger: { valid: chain.valid, count: chain.count, brokenAtSeq: chain.brokenAtSeq, headSeq: head ? Number(head.last_seq) : 0, headHash: head?.last_hash ?? null },
  };
}

export async function renderAuditPackPdf(d) {
  const doc = createDoc(`Audit pack — ${d.org.name}`);
  header(doc, `Audit pack: ${d.org.name}`, `Period ${d.period.from} to ${d.period.to}${d.farmId ? ' · single farm' : ''}`);

  section(doc, 'Record integrity');
  para(doc, `Event ledger ${d.ledger.valid ? 'VERIFIED' : `BROKEN at event ${d.ledger.brokenAtSeq}`}: ${d.ledger.count} events re-hashed and signature-checked. `
    + `Head event #${d.ledger.headSeq}, hash ${d.ledger.headHash ?? '—'}. Records cannot be edited or deleted without breaking this chain.`);

  section(doc, `Farms and plots (${d.farms.length})`);
  table(doc, [
    { label: 'Farm', key: 'farm', width: 0.22 }, { label: 'Farmer', key: 'farmer', width: 0.2 }, { label: 'County', key: 'county', width: 0.14 },
    { label: 'Plot', key: 'plot', width: 0.14 }, { label: 'Area ha', key: 'area', width: 0.1 }, { label: 'Land evidence', key: 'ev', width: 0.12 },
    { label: 'Trust', key: 'trust', width: 0.08 },
  ], d.farms.flatMap((f) => (f.plots.length ? f.plots : [{}]).map((p) => ({
    farm: f.name, farmer: f.farmer_name, county: f.county, plot: p.name, area: p.area_ha, ev: p.land_evidence, trust: p.trust_level }))));

  section(doc, `Active consents (${d.consents.length})`);
  table(doc, [{ label: 'Farmer', key: 'farmer_name', width: 0.4 }, { label: 'Scope', key: 'scope', width: 0.3 }, { label: 'Granted', key: (c) => day(c.granted_at), width: 0.3 }], d.consents);

  section(doc, `Spray records (${d.sprays.length})`);
  table(doc, [
    { label: 'Date', key: (s) => day(s.applied_at), width: 0.12 }, { label: 'Farm', key: 'farm_name', width: 0.18 },
    { label: 'Product', key: 'trade_name', width: 0.18 }, { label: 'Active ingredient', key: 'active_ingredient', width: 0.18 },
    { label: 'Verdict', key: (s) => (s.verdict ? s.verdict.toUpperCase() : 'not checked'), width: 0.12 },
    { label: 'Rule pack', key: (s) => `${s.rule_pack_version ?? '—'}${s.verified === false ? ' (unverified)' : ''}`, width: 0.22 },
  ], d.sprays);

  section(doc, `Harvests (${d.harvests.length})`);
  table(doc, [{ label: 'Date', key: (x) => day(x.harvested_at), width: 0.2 }, { label: 'Farm', key: 'farm_name', width: 0.3 },
    { label: 'Crop', key: 'crop', width: 0.2 }, { label: 'kg', key: 'quantity_kg', width: 0.15 }, { label: 'Grade', key: 'grade', width: 0.15 }], d.harvests);

  section(doc, `Lots and release decisions (${d.lots.length})`);
  table(doc, [{ label: 'Lot', key: 'lot_code', width: 0.2 }, { label: 'Crop', key: 'crop', width: 0.15 },
    { label: 'Destination', key: (l) => `${l.destination}${l.destination_country ? `/${l.destination_country}` : ''}`, width: 0.15 },
    { label: 'Release', key: (l) => l.release?.decision ?? 'not decided', width: 0.15 }, { label: 'Score', key: (l) => l.release?.score ?? l.vouch_score, width: 0.1 },
    { label: 'Decided', key: (l) => day(l.release?.decided_at), width: 0.25 }], d.lots);

  section(doc, 'Latest mock recall');
  para(doc, d.recallDrill
    ? `Lot ${d.recallDrill.lot_code} traced to ${d.recallDrill.farms_found} farm(s) in ${d.recallDrill.elapsed_ms} ms on ${day(d.recallDrill.started_at)}.`
    : 'No mock recall has been run yet.');

  footers(doc, d.generatedAt);
  return toBuffer(doc);
}
