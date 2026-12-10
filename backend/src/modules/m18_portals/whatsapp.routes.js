// WhatsApp Cloud API webhook. Public: Meta signs every POST with the app secret (X-Hub-Signature-256),
// checked over the raw body before anything is parsed or stored.
import { Router } from 'express';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { createHmac, timingSafeEqual } from 'node:crypto';
import pool from '../../db/pool.js';
import { normalisePhone } from '../../channels/phone.js';
import { sendWhatsApp } from '../../channels/whatsapp.js';
import { track } from '../../channels/notify.js';
import { answer } from '../../assistant/fallback.js';

const router = Router();
if (process.env.NODE_ENV !== 'test' || process.env.RATE_LIMIT_TEST === '1') {
  router.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));
}

const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

router.get('/', (req, res) => {
  const want = process.env.WA_VERIFY_TOKEN;
  if (want && req.query['hub.mode'] === 'subscribe' && same(req.query['hub.verify_token'] ?? '', want)) {
    return res.type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
  }
  res.sendStatus(403);
});

router.post('/', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const secret = process.env.WA_APP_SECRET;
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const sig = req.get('X-Hub-Signature-256') || '';
  if (!secret || !same(sig, `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`)) return res.sendStatus(403);
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return res.sendStatus(400); }

  const platform = (await pool.query(`SELECT id FROM organisations WHERE type='agrivouch' ORDER BY created_at LIMIT 1`)).rows[0]?.id ?? null;
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        const phone = normalisePhone(m.from);
        const text = m.type === 'text' ? String(m.text?.body ?? '').slice(0, 4000) : `[${m.type}]`;
        const { rows: [farmer] } = phone ? await pool.query(
          `SELECT id, org_id, language FROM farmers WHERE right(regexp_replace(phone, '\\D', '', 'g'), 9) = $1 ORDER BY created_at LIMIT 1`,
          [phone.slice(-9)]) : { rows: [] };
        const orgId = farmer?.org_id ?? platform;
        if (!orgId) continue;
        const { rows: [stored] } = await pool.query(
          `INSERT INTO messages (org_id, farmer_id, channel, direction, from_addr, body, status, provider_id)
           VALUES ($1,$2,'whatsapp','in',$3,$4,'received',$5)
           ON CONFLICT (channel, provider_id) WHERE direction = 'in' AND provider_id IS NOT NULL DO NOTHING RETURNING id`,
          [orgId, farmer?.id ?? null, phone ?? m.from, text, m.id ?? null]);
        if (!stored || !farmer || m.type !== 'text') continue; // duplicate delivery, unknown sender or non-text
        track(sendWhatsApp({ orgId, farmerId: farmer.id, to: phone, text: answer(text, farmer.language), entity: 'message', entityId: stored.id }));
      }
    }
  }
  res.sendStatus(200);
});

export default router;
