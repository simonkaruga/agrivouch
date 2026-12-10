// Africa's Talking USSD callback. Public (no login): the caller is verified by the shared key in the
// callback URL, and a farmer only ever sees their own records, found by the phone that dialled.
import { Router } from 'express';
import express from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { timingSafeEqual } from 'node:crypto';
import pool from '../../db/pool.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { menu } from '../../channels/ussd.js';
import { normalisePhone } from '../../channels/phone.js';
import { logMessage } from '../../channels/messages.js';
import { evaluateForCycle } from '../m3_compliance/engine.js';
import { farmDay } from '../../compliance/evaluateSpray.js';

const keyOk = (given) => {
  const want = process.env.USSD_CALLBACK_KEY;
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given); const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

// Every real call comes from Africa's Talking's few addresses, so an IP bucket would make all farmers
// share one limit. Calls carrying the right key are limited per farmer phone; anything else per IP.
export const ussdLimitKey = (req) => {
  const phone = keyOk(req.query?.key) ? normalisePhone(req.body?.phoneNumber) : null;
  return phone ? `phone:${phone}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
};

const router = Router();
router.use(express.urlencoded({ extended: false, limit: '8kb' }));
if (process.env.NODE_ENV !== 'test' || process.env.RATE_LIMIT_TEST === '1') {
  // 30 hits a minute is several full sessions for one farmer; 120 a minute per IP for unverified callers.
  router.use(rateLimit({ windowMs: 60_000, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: ussdLimitKey,
    limit: (req) => (ussdLimitKey(req).startsWith('phone:') ? 30 : 120) }));
}

const data = {
  sprays: async (f) => (await pool.query(
    `SELECT ar.applied_at, COALESCE(ip.active_ingredient, ip.trade_name) AS ai, cc2.verdict
     FROM application_records ar
     JOIN crop_cycles cc ON cc.id = ar.crop_cycle_id JOIN plots p ON p.id = cc.plot_id JOIN farms fm ON fm.id = p.farm_id
     LEFT JOIN input_products ip ON ip.id = ar.input_id
     LEFT JOIN compliance_checks cc2 ON cc2.application_id = ar.id
     WHERE fm.farmer_id = $1 AND fm.org_id = $2 ORDER BY ar.applied_at DESC LIMIT 3`, [f.id, f.org_id]))
    .rows.map((r) => ({ day: farmDay(r.applied_at), ai: r.ai, verdict: r.verdict })),
  lastDelivery: async (f) => {
    const { rows: [d] } = await pool.query(
      `SELECT delivered_at, quantity_kg, receipt_code, payment_status FROM delivery_receipts
       WHERE farmer_id=$1 AND org_id=$2 ORDER BY delivered_at DESC LIMIT 1`, [f.id, f.org_id]);
    return d && { day: farmDay(d.delivered_at), kg: Number(d.quantity_kg), code: d.receipt_code, payment: d.payment_status ?? '—' };
  },
  checkProduct: async (f, name) => {
    const { rows: [cycle] } = await pool.query(
      `SELECT cc.* FROM crop_cycles cc JOIN plots p ON p.id = cc.plot_id JOIN farms fm ON fm.id = p.farm_id
       WHERE fm.farmer_id=$1 AND fm.org_id=$2 ORDER BY cc.created_at DESC LIMIT 1`, [f.id, f.org_id]);
    return cycle ? evaluateForCycle(cycle, { activeIngredient: name.slice(0, 80), appliedAt: new Date() }) : null;
  },
  consents: async (f) => (await pool.query(
    'SELECT DISTINCT scope FROM consents WHERE farmer_id=$1 AND is_active ORDER BY scope', [f.id])).rows.map((r) => r.scope),
  revokePublic: (f) => withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE consents SET is_active=false, revoked_at=NOW() WHERE farmer_id=$1 AND scope='public_profile' AND is_active RETURNING id`, [f.id]);
    if (rows.length) {
      await appendEvent(client, { orgId: f.org_id, type: 'consent.revoked', entity: 'farmer', entityId: f.id,
        payload: { scope: 'public_profile', consent_ids: rows.map((r) => r.id), via: 'ussd' } });
    }
  }),
  setLanguage: (f, lang) => pool.query('UPDATE farmers SET language=$2 WHERE id=$1', [f.id, lang]),
};

router.post('/', async (req, res) => {
  if (!keyOk(req.query.key)) return res.status(403).type('text/plain').send('Forbidden');
  const phone = normalisePhone(req.body.phoneNumber);
  const text = String(req.body.text ?? '').slice(0, 200);
  const farmers = phone ? (await pool.query(
    `SELECT f.id, f.org_id, f.language, o.name AS org_name FROM farmers f JOIN organisations o ON o.id = f.org_id
     WHERE right(regexp_replace(f.phone, '\\D', '', 'g'), 9) = $1 ORDER BY o.name, f.created_at`, [phone.slice(-9)])).rows : [];
  const { reply, farmer } = await menu({ text, farmers, data });

  const orgId = farmer?.org_id ?? (farmers.length === 1 ? farmers[0].org_id
    : (await pool.query(`SELECT id FROM organisations WHERE type='agrivouch' ORDER BY created_at LIMIT 1`)).rows[0]?.id);
  if (orgId) {
    await logMessage(pool, { orgId, farmerId: farmer?.id ?? null, channel: 'ussd', direction: 'in', from: phone ?? req.body.phoneNumber,
      to: req.body.serviceCode, body: text, template: reply, status: 'received', entity: 'ussd_session' });
  }
  res.type('text/plain').send(reply);
});

export default router;
