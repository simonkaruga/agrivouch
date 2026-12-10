// WhatsApp Cloud API. disabled: stored as 'logged'. sandbox (a Meta test number) and live use the Graph API.
import pool from '../db/pool.js';
import { normalisePhone } from './phone.js';
import { logMessage, modeOf } from './messages.js';

export const GRAPH = 'https://graph.facebook.com/v21.0';

export async function sendWhatsApp({ orgId, farmerId = null, to, text, template = null, entity = null, entityId = null },
  { db = pool, fetch = globalThis.fetch, env = process.env } = {}) {
  const base = { orgId, farmerId, channel: 'whatsapp', direction: 'out', body: text, template, entity, entityId };
  const phone = normalisePhone(to);
  if (!phone) return logMessage(db, { ...base, to: to ?? null, status: 'failed', error: 'no valid phone' });
  const mode = modeOf(env.WHATSAPP_MODE);
  if (mode === 'disabled') return logMessage(db, { ...base, to: phone, status: 'logged' });
  if (!env.WA_TOKEN || !env.WA_PHONE_ID) return logMessage(db, { ...base, to: phone, status: 'failed', error: 'credentials missing' });
  const payload = template
    ? { messaging_product: 'whatsapp', to: phone.slice(1), type: 'template', template: { name: template, language: { code: 'en' } } }
    : { messaging_product: 'whatsapp', to: phone.slice(1), type: 'text', text: { body: text } };
  try {
    const res = await fetch(`${GRAPH}/${env.WA_PHONE_ID}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.WA_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.messages?.[0]?.id) return logMessage(db, { ...base, to: phone, status: 'sent', providerId: data.messages[0].id });
    return logMessage(db, { ...base, to: phone, status: 'failed', error: String(data?.error?.message || `HTTP ${res.status}`).slice(0, 500) });
  } catch (e) {
    return logMessage(db, { ...base, to: phone, status: 'failed', error: String(e.message || e).slice(0, 500) });
  }
}
