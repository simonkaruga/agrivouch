// Collects everything evaluateRelease needs about one lot. Database only; no decisions here.
import pool from '../db/pool.js';
import { findActivePack } from '../modules/m3_compliance/engine.js';
import { splitAi } from './normalise.js';

export async function gatherLot(lotId, db = pool) {
  const { rows: [lot] } = await db.query('SELECT * FROM lots WHERE id=$1', [lotId]);
  if (!lot) return null;

  const { rows: harvestRows } = await db.query(
    `SELECT hr.id, hr.harvested_at, hr.quantity_kg, hr.crop_cycle_id, hr.geo_lat, hr.photo_url,
       p.id AS plot_id, p.area_ha, f.id AS farmer_id, fm.id AS farm_id,
       EXISTS (SELECT 1 FROM consents c WHERE c.farmer_id=f.id AND c.is_active AND c.granted_to=$2
                 AND c.scope <> 'public_profile') AS consent_active -- showing a name publicly is not consent to process records
     FROM lot_harvests lh
     JOIN harvest_records hr ON hr.id = lh.harvest_id
     JOIN crop_cycles cc ON cc.id = hr.crop_cycle_id
     JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE lh.lot_id=$1 ORDER BY hr.harvested_at`,
    [lotId, lot.org_id]
  );
  const harvests = harvestRows.map((h) => ({
    id: h.id, harvested_at: h.harvested_at, quantity_kg: Number(h.quantity_kg), crop_cycle_id: h.crop_cycle_id,
    hasEvidence: h.geo_lat !== null || !!h.photo_url,
    plot: { id: h.plot_id, area_ha: h.area_ha === null ? null : Number(h.area_ha) }, farm_id: h.farm_id,
    farmer: { id: h.farmer_id, consentActive: h.consent_active },
  }));
  const cycleIds = [...new Set(harvests.map((h) => h.crop_cycle_id))];

  const { rows: sprays } = await db.query(
    `SELECT ar.id AS application_id, COALESCE(ip.active_ingredient, ip.trade_name) AS active_ingredient, ar.applied_at, ar.crop_cycle_id
     FROM application_records ar LEFT JOIN input_products ip ON ip.id = ar.input_id
     WHERE ar.crop_cycle_id = ANY($1::uuid[]) ORDER BY ar.applied_at`,
    [cycleIds]
  );
  const ais = [...new Set(sprays.flatMap((s) => splitAi(s.active_ingredient)))];
  const { rows: pcpb } = await db.query(
    `SELECT active_ingredient, crop, registered, reg_no, imported_at FROM pcpb_registrations WHERE active_ingredient = ANY($1::text[])`, [ais]);
  const pcpbByAi = {};
  for (const r of pcpb) (pcpbByAi[r.active_ingredient] ||= []).push(r);

  const { rows: labSamples } = await db.query('SELECT status, results FROM lab_samples WHERE lot_id=$1', [lotId]);
  const { rows: intakes } = await db.query(
    'SELECT qc_status, dry_matter_pct, rejected_kg, received_at FROM packhouse_intake WHERE lot_id=$1 ORDER BY received_at', [lotId]);
  const { rows: cycleHarvestTotals } = await db.query(
    `SELECT cc.id AS crop_cycle_id, p.area_ha AS plot_area_ha, cc.crop, COALESCE(SUM(hr.quantity_kg),0) AS total_kg
     FROM crop_cycles cc JOIN plots p ON p.id = cc.plot_id LEFT JOIN harvest_records hr ON hr.crop_cycle_id = cc.id
     WHERE cc.id = ANY($1::uuid[]) GROUP BY cc.id, p.area_ha, cc.crop`,
    [cycleIds]
  );

  return {
    lot, destination: lot.destination, destinationCountry: lot.destination_country,
    harvests, sprays, pcpbByAi, labSamples,
    intakes: intakes.map((i) => ({ ...i, received_at: i.received_at?.toISOString?.() ?? i.received_at })),
    pack: await findActivePack(lot.crop, lot.destination, undefined, db),
    cycleHarvestTotals,
  };
}
