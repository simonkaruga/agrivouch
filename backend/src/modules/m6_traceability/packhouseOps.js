// Delivery receipts and intake QC, shared by the HTTP routes and the field app's offline sync.
// Both accept an optional client-generated id: a repeated id returns { created: false } and writes nothing.
import { v4 as uuidv4 } from 'uuid';
import { appendEvent } from '../../ledger/ledger.js';
import { HttpError } from '../../lib/tenancy.js';
import { capKg } from '../../compliance/yieldCaps.js';

/** ctx: { orgId, userId, deviceId } */
export async function createReceipt(client, b, ctx) {
  const { id = null, lot_id, farmer_id, crop_cycle_id, delivered_at, quantity_kg, grade, price_per_kg, total_amount, payment_due_at } = b;
  const receipt_code = `RCP-${Date.now().toString(36).toUpperCase()}-${uuidv4().slice(0, 4).toUpperCase()}`;
  const computed_total = total_amount ?? (price_per_kg && quantity_kg ? (parseFloat(price_per_kg) * parseFloat(quantity_kg)).toFixed(2) : null);

  // Lock the cycle so concurrent deliveries cannot both slip under the cap.
  const { rows: [cyc] } = await client.query(
    `SELECT cc.id, cc.crop, p.area_ha, fm.id AS farm_id, fm.farmer_id
     FROM crop_cycles cc JOIN plots p ON p.id = cc.plot_id JOIN farms fm ON fm.id = p.farm_id
     WHERE cc.id=$1 FOR UPDATE OF cc`, [crop_cycle_id]);
  if (!cyc || cyc.farmer_id !== farmer_id) throw new HttpError(422, 'Cycle does not belong to this farmer');

  const { rows: [{ prior }] } = await client.query(
    'SELECT COALESCE(SUM(quantity_kg),0)::float AS prior FROM delivery_receipts WHERE crop_cycle_id=$1', [crop_cycle_id]);
  const delivered_kg = Number(prior) + Number(quantity_kg);
  const cap_kg = capKg(cyc.crop, cyc.area_ha);
  const capacity_flag = cap_kg !== null && delivered_kg > cap_kg;
  const capacity_detail = cap_kg === null ? null : { delivered_kg, cap_kg, area_ha: Number(cyc.area_ha), crop: cyc.crop };

  const { rows: [r] } = await client.query(
    `INSERT INTO delivery_receipts
       (id, lot_id, farmer_id, crop_cycle_id, org_id, delivered_at, quantity_kg, grade, price_per_kg, total_amount,
        payment_due_at, receipt_code, capacity_flag, capacity_detail)
     VALUES (COALESCE($1::uuid, uuid_generate_v4()),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (id) DO NOTHING RETURNING *`,
    [id, lot_id ?? null, farmer_id, crop_cycle_id, ctx.orgId, delivered_at, quantity_kg, grade ?? null, price_per_kg ?? null,
      computed_total, payment_due_at ?? null, receipt_code, capacity_flag, capacity_detail && JSON.stringify(capacity_detail)]);
  if (!r) return { row: null, created: false };

  if (capacity_flag) {
    await client.query(
      `INSERT INTO spot_checks (org_id, farm_id, farmer_id, reason, status, passed, notes)
       VALUES ($1,$2,$3,'capacity_exceeded','scheduled',false,$4)`,
      [ctx.orgId, cyc.farm_id, farmer_id,
        `Deliveries of ${delivered_kg} kg exceed the plausible ${cap_kg} kg for ${cyc.area_ha} ha of ${cyc.crop}. Verify the source before paying or packing.`]);
  }
  await appendEvent(client, { id: id ?? undefined, orgId: ctx.orgId, type: 'delivery.received', entity: 'delivery', entityId: r.id, actorId: ctx.userId,
    payload: { receipt_code, farmer_id, crop_cycle_id, lot_id: lot_id ?? null, quantity_kg: Number(quantity_kg), capacity_flag, capacity_detail },
    deviceId: ctx.deviceId, capturedAt: b.captured_at });
  return { row: r, created: true };
}

export function qcStatusOf(accepted_kg, rejected_kg) {
  if (!(rejected_kg !== undefined && rejected_kg !== null && rejected_kg !== '' && accepted_kg !== undefined && accepted_kg !== null && accepted_kg !== '')) return 'pending';
  if (parseFloat(rejected_kg) === 0) return 'accepted';
  if (parseFloat(accepted_kg) === 0) return 'rejected';
  return 'partially_accepted';
}

export async function createIntake(client, b, ctx) {
  const { id = null, lot_id, received_at, gross_weight_kg, accepted_kg, rejected_kg, rejection_reason, dry_matter_pct, defect_pct, grade, notes } = b;
  const qc_status = qcStatusOf(accepted_kg, rejected_kg);
  const { rows: [row] } = await client.query(
    `INSERT INTO packhouse_intake
       (id, lot_id, org_id, received_by, received_at, gross_weight_kg, accepted_kg, rejected_kg, rejection_reason, dry_matter_pct, defect_pct, grade, qc_status, notes)
     VALUES (COALESCE($1::uuid, uuid_generate_v4()),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (id) DO NOTHING RETURNING *`,
    [id, lot_id, ctx.orgId, ctx.userId, received_at ?? new Date().toISOString(), gross_weight_kg, accepted_kg ?? null, rejected_kg ?? null,
      rejection_reason ?? null, dry_matter_pct ?? null, defect_pct ?? null, grade ?? null, qc_status, notes ?? null]);
  if (!row) return { row: null, created: false };
  if (qc_status === 'accepted' || qc_status === 'partially_accepted') await client.query(`UPDATE lots SET status='packed' WHERE id=$1`, [lot_id]);
  else if (qc_status === 'rejected') await client.query(`UPDATE lots SET status='rejected' WHERE id=$1`, [lot_id]);
  await appendEvent(client, { id: id ?? undefined, orgId: ctx.orgId, type: 'intake.recorded', entity: 'intake', entityId: row.id,
    payload: { lot_id, gross_weight_kg, accepted_kg, rejected_kg, rejection_reason, dry_matter_pct, defect_pct, grade, qc_status },
    actorId: ctx.userId, deviceId: ctx.deviceId, capturedAt: b.captured_at });
  return { row, created: true };
}
