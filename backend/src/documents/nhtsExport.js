// National Horticulture Traceability System (AFA) export in an INTERIM format: AFA has not published a
// file specification, so this is clearly labelled and every field name is ours. Nothing here claims the
// file was submitted; submission status only changes when a user records it.
import pool from '../db/pool.js';
import { toCsv } from './csv.js';

export const NHTS_FORMAT = 'agrivouch-nhts-interim-v1';
export const NHTS_NOTICE = 'Agrivouch interim format: AFA specification pending';
const num = (v) => (v === null || v === undefined ? null : Number(v));

export async function buildNhtsExport({ orgId, from, to }, db = pool) {
  const { rows: [org] } = await db.query('SELECT id, name FROM organisations WHERE id=$1', [orgId]);

  const { rows: farms } = await db.query(
    `SELECT fm.id AS farm_ref, fm.name AS farm_name, f.name AS farmer_name, fm.county, fm.village,
       p.id AS plot_ref, p.name AS plot_name, p.area_ha AS plot_area_ha, p.centroid_lat, p.centroid_lng, p.land_evidence, p.trust_level
     FROM farms fm JOIN farmers f ON f.id = fm.farmer_id LEFT JOIN plots p ON p.farm_id = fm.id
     WHERE fm.org_id=$1 ORDER BY fm.name, p.name`, [orgId]);

  const { rows: cycles } = await db.query(
    `SELECT cc.id AS cycle_ref, p.farm_id AS farm_ref, cc.plot_id AS plot_ref, cc.crop, cc.variety, cc.destination, cc.destination_country,
       cc.planted_at, cc.expected_harvest_at, cc.status
     FROM crop_cycles cc JOIN plots p ON p.id = cc.plot_id JOIN farms fm ON fm.id = p.farm_id
     WHERE fm.org_id=$1 AND (cc.planted_at IS NULL OR cc.planted_at <= $3)
       AND (cc.expected_harvest_at IS NULL OR cc.expected_harvest_at >= $2 OR cc.status='active')
     ORDER BY cc.planted_at NULLS LAST`, [orgId, from, to]);
  const { rows: sprays } = await db.query(
    `SELECT ar.crop_cycle_id AS cycle_ref, ar.id AS spray_ref, ar.applied_at, ip.trade_name, ip.active_ingredient, ip.pcpb_reg_no,
       ar.rate_per_ha, ar.unit, chk.verdict, chk.rule_pack_version
     FROM application_records ar JOIN crop_cycles cc ON cc.id = ar.crop_cycle_id JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id LEFT JOIN input_products ip ON ip.id = ar.input_id
     LEFT JOIN compliance_checks chk ON chk.application_id = ar.id
     WHERE fm.org_id=$1 AND (ar.applied_at AT TIME ZONE 'Africa/Nairobi')::date BETWEEN $2 AND $3 ORDER BY ar.applied_at`, [orgId, from, to]);
  const production = cycles.map((c) => ({ ...c, sprays: sprays.filter((s) => s.cycle_ref === c.cycle_ref) }));

  const { rows: harvests } = await db.query(
    `SELECT hr.id AS harvest_ref, hr.crop_cycle_id AS cycle_ref, p.farm_id AS farm_ref, hr.harvested_at, hr.quantity_kg, hr.grade, cc.crop
     FROM harvest_records hr JOIN crop_cycles cc ON cc.id = hr.crop_cycle_id JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     WHERE fm.org_id=$1 AND (hr.harvested_at AT TIME ZONE 'Africa/Nairobi')::date BETWEEN $2 AND $3 ORDER BY hr.harvested_at`, [orgId, from, to]);

  const { rows: lots } = await db.query(
    `SELECT l.id AS lot_ref, l.lot_code, l.crop, l.destination, l.destination_country, l.quantity_kg, l.status, l.created_at,
       COALESCE(array_agg(lh.harvest_id) FILTER (WHERE lh.harvest_id IS NOT NULL), '{}') AS harvest_refs
     FROM lots l LEFT JOIN lot_harvests lh ON lh.lot_id = l.id
     WHERE l.org_id=$1 AND (l.created_at AT TIME ZONE 'Africa/Nairobi')::date BETWEEN $2 AND $3 GROUP BY l.id ORDER BY l.created_at`, [orgId, from, to]);

  const { rows: dispatches } = await db.query(
    `SELECT c.id AS dispatch_ref, c.consignment_code, c.destination, c.destination_country, c.flight_ref, c.departure_at, c.status,
       COALESCE(json_agg(json_build_object('lot_ref', l.id, 'lot_code', l.lot_code)) FILTER (WHERE l.id IS NOT NULL), '[]') AS lots
     FROM consignments c LEFT JOIN consignment_lots cl ON cl.consignment_id = c.id LEFT JOIN lots l ON l.id = cl.lot_id
     WHERE c.org_id=$1 AND (COALESCE(c.departure_at, c.created_at) AT TIME ZONE 'Africa/Nairobi')::date BETWEEN $2 AND $3
     GROUP BY c.id ORDER BY COALESCE(c.departure_at, c.created_at)`, [orgId, from, to]);

  return {
    format: NHTS_FORMAT, notice: NHTS_NOTICE, generated_at: new Date().toISOString(), period: { from, to },
    exporter: { name: org.name, ref: org.id },
    farms: farms.map((f) => ({ ...f, plot_area_ha: num(f.plot_area_ha), centroid_lat: num(f.centroid_lat), centroid_lng: num(f.centroid_lng) })),
    production,
    harvests: harvests.map((x) => ({ ...x, quantity_kg: num(x.quantity_kg) })),
    lots: lots.map((l) => ({ ...l, quantity_kg: num(l.quantity_kg) })),
    dispatches,
  };
}

export const recordCounts = (e) => ({ farms: new Set(e.farms.map((f) => f.farm_ref)).size, plots: e.farms.filter((f) => f.plot_ref).length,
  cycles: e.production.length, sprays: e.production.reduce((n, c) => n + c.sprays.length, 0), harvests: e.harvests.length,
  lots: e.lots.length, dispatches: e.dispatches.length });

/** One CSV per section, plus a README carrying the interim notice. */
export function nhtsCsvFiles(e) {
  return [
    { name: 'README.txt', content: `${NHTS_NOTICE}\r\nFormat: ${NHTS_FORMAT}\r\nExporter: ${e.exporter.name}\r\nPeriod: ${e.period.from} to ${e.period.to}\r\nGenerated: ${e.generated_at}\r\n` },
    { name: 'farms.csv', content: toCsv(['farm_ref', 'farm_name', 'farmer_name', 'county', 'village', 'plot_ref', 'plot_name', 'plot_area_ha', 'centroid_lat', 'centroid_lng', 'land_evidence', 'trust_level'], e.farms) },
    { name: 'production.csv', content: toCsv(['cycle_ref', 'farm_ref', 'plot_ref', 'crop', 'variety', 'destination', 'destination_country', 'planted_at', 'expected_harvest_at', 'spray_ref', 'applied_at', 'trade_name', 'active_ingredient', 'pcpb_reg_no', 'rate_per_ha', 'unit', 'verdict', 'rule_pack_version'],
      e.production.flatMap((c) => (c.sprays.length ? c.sprays : [{}]).map((s) => ({ ...c, ...s, cycle_ref: c.cycle_ref })))) },
    { name: 'harvests.csv', content: toCsv(['harvest_ref', 'cycle_ref', 'farm_ref', 'crop', 'harvested_at', 'quantity_kg', 'grade'], e.harvests) },
    { name: 'lots.csv', content: toCsv(['lot_ref', 'lot_code', 'crop', 'destination', 'destination_country', 'quantity_kg', 'status', 'harvest_refs'], e.lots.map((l) => ({ ...l, harvest_refs: l.harvest_refs.join(' ') }))) },
    { name: 'dispatches.csv', content: toCsv(['dispatch_ref', 'consignment_code', 'destination', 'destination_country', 'flight_ref', 'departure_at', 'status', 'lot_codes'], e.dispatches.map((d) => ({ ...d, lot_codes: d.lots.map((l) => l.lot_code).join(' ') }))) },
  ];
}
