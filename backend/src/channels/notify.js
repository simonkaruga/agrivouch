// Farmer notifications sent after the triggering transaction commits. Never throws into a request:
// failures are stored as failed message rows. settled() lets tests (and graceful shutdown) wait.
import pool from '../db/pool.js';
import { sendSms } from './sms.js';
import { farmDay } from '../compliance/evaluateSpray.js';

const pending = new Set();
const MAX_SMS = 459; // three segments

/** Run a notification in the background, keeping track of it. */
export function track(promise) {
  const p = Promise.resolve(promise).catch((e) => console.error('notify failed:', e?.message || e)).finally(() => pending.delete(p));
  pending.add(p);
  return p;
}
export const settled = () => Promise.allSettled([...pending]);

const crop = (c) => String(c ?? '').replace(/_/g, ' ');
const amount = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2, useGrouping: false });

export function receiptText({ language, quantity_kg, crop: c, delivered_at, receipt_code, total_amount }) {
  const qty = amount(quantity_kg);
  const day = farmDay(delivered_at);
  const hasTotal = total_amount !== null && total_amount !== undefined && Number(total_amount) > 0;
  return language === 'en'
    ? `Agrivouch: received ${qty} kg ${crop(c)} on ${day}. Receipt ${receipt_code}.${hasTotal ? ` Price KES ${amount(total_amount)}.` : ''}`
    : `Agrivouch: tumepokea kg ${qty} za ${crop(c)} tarehe ${day}. Risiti ${receipt_code}.${hasTotal ? ` Bei KES ${amount(total_amount)}.` : ''}`;
}

export async function notifyDeliveryReceipt(receipt, { db = pool, ...deps } = {}) {
  const { rows: [f] } = await db.query(
    `SELECT f.phone, f.language, cc.crop FROM farmers f LEFT JOIN crop_cycles cc ON cc.id = $2 WHERE f.id = $1`,
    [receipt.farmer_id, receipt.crop_cycle_id]);
  if (!f) return;
  const text = receiptText({ ...receipt, language: f.language, crop: f.crop }).slice(0, MAX_SMS);
  await sendSms({ orgId: receipt.org_id, farmerId: receipt.farmer_id, to: f.phone, text, entity: 'receipt', entityId: receipt.id }, { db, ...deps });
}

/** Send pending SMS alerts once each. The sent_at stamp claims an alert so a repeat call sends nothing. */
export async function notifyFarmerAlerts(alertIds, { db = pool, ...deps } = {}) {
  if (!alertIds?.length) return;
  const { rows } = await db.query(
    `UPDATE alerts a SET sent_at = NOW() FROM farmers f
     WHERE a.id = ANY($1::uuid[]) AND a.status = 'pending' AND a.sent_at IS NULL AND a.channel = 'sms' AND f.id = a.farmer_id
     RETURNING a.id, a.farmer_id, a.message_en, a.message_sw, f.phone, f.language, f.org_id`, [alertIds]);
  for (const a of rows) {
    const body = a.language === 'en' || !a.message_sw ? a.message_en : a.message_sw;
    const m = await sendSms({ orgId: a.org_id, farmerId: a.farmer_id, to: a.phone, text: `Agrivouch: ${body}`.slice(0, MAX_SMS), entity: 'alert', entityId: a.id }, { db, ...deps });
    await db.query('UPDATE alerts SET status=$2 WHERE id=$1', [a.id, m.status === 'failed' ? 'failed' : 'sent']);
  }
}
