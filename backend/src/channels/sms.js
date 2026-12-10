// Africa's Talking SMS. disabled: stored as 'logged', nothing sent. sandbox/live: sent via the AT REST API.
import pool from '../db/pool.js';
import { normalisePhone } from './phone.js';
import { logMessage, modeOf } from './messages.js';

const HOST = { sandbox: 'https://api.sandbox.africastalking.com', live: 'https://api.africastalking.com' };

export async function sendSms({ orgId, farmerId = null, to, text, entity = null, entityId = null },
  { db = pool, fetch = globalThis.fetch, env = process.env } = {}) {
  const base = { orgId, farmerId, channel: 'sms', direction: 'out', body: text, entity, entityId, from: env.AT_SENDER_ID || null };
  const phone = normalisePhone(to);
  if (!phone) return logMessage(db, { ...base, to: to ?? null, status: 'failed', error: 'no valid phone' });
  const mode = modeOf(env.SMS_MODE);
  if (mode === 'disabled') return logMessage(db, { ...base, to: phone, status: 'logged' });
  if (!env.AT_USERNAME || !env.AT_API_KEY) return logMessage(db, { ...base, to: phone, status: 'failed', error: 'credentials missing' });

  const form = new URLSearchParams({ username: env.AT_USERNAME, to: phone, message: text });
  if (env.AT_SENDER_ID) form.set('from', env.AT_SENDER_ID);
  try {
    const res = await fetch(`${HOST[mode]}/version1/messaging`, {
      method: 'POST',
      headers: { apiKey: env.AT_API_KEY, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    const r = data?.SMSMessageData?.Recipients?.[0];
    if (res.ok && r?.status === 'Success') return logMessage(db, { ...base, to: phone, status: 'sent', providerId: r.messageId });
    const error = r?.status || data?.SMSMessageData?.Message || `HTTP ${res.status}`;
    return logMessage(db, { ...base, to: phone, status: 'failed', error: String(error).slice(0, 500) });
  } catch (e) {
    return logMessage(db, { ...base, to: phone, status: 'failed', error: String(e.message || e).slice(0, 500) });
  }
}
