import { createHash, createHmac, randomUUID } from 'node:crypto';
import pool from '../db/pool.js';
import { canonicalJson } from './canonical.js';
import { HttpError } from '../lib/tenancy.js';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
function sign(hash) {
  const key = process.env.LEDGER_SIGNING_KEY;
  if (!key) throw new Error('LEDGER_SIGNING_KEY is not set');
  return createHmac('sha256', key).update(hash).digest('hex');
}

const iso = (d) => (d ? new Date(d).toISOString() : null);
// Values are normalised to exactly what Postgres stores (NUMERIC(9,6), lowercase uuid),
// so a hash computed at write time matches the hash recomputed from the stored row.
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(Number(v).toFixed(6)));
const uid = (v) => (v ? String(v).toLowerCase() : null);

function hashOf(prevHash, seq, e) {
  const body = canonicalJson({
    type: e.type, entity: e.entity ?? null, entityId: uid(e.entityId), payload: e.payload ?? {},
    actorId: uid(e.actorId), deviceId: e.deviceId ?? null, capturedAt: iso(e.capturedAt),
    lat: num(e.lat), lng: num(e.lng), corrects: uid(e.corrects),
  });
  return sha256(`${prevHash}|${seq}|${body}`);
}

async function findExisting(client, id, orgId) {
  const { rows } = await client.query('SELECT * FROM events WHERE id=$1 AND org_id=$2', [id, orgId]);
  return rows[0];
}

/**
 * Appends one event to the organisation's hash chain. Must be called inside the caller's
 * transaction (client in BEGIN). Idempotent on id: replaying the same id returns the stored row.
 */
export async function appendEvent(client, e) {
  const id = e.id ?? randomUUID();
  if (e.id) {
    const existing = await findExisting(client, id, e.orgId);
    if (existing) return existing;
  }
  await client.query(`INSERT INTO ledger_heads (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, [e.orgId]);
  const { rows: [head] } = await client.query('SELECT * FROM ledger_heads WHERE org_id=$1 FOR UPDATE', [e.orgId]);
  if (e.id) {
    const existing = await findExisting(client, id, e.orgId);
    if (existing) return existing;
  }
  const seq = Number(head.last_seq) + 1;
  const capturedAt = e.capturedAt ? new Date(e.capturedAt) : new Date();
  if (Number.isNaN(capturedAt.getTime())) throw new HttpError(400, 'Invalid captured_at');
  for (const [k, v] of [['lat', e.lat], ['lng', e.lng]]) {
    if (v !== undefined && v !== null && v !== '' && !Number.isFinite(Number(v))) throw new HttpError(400, `Invalid ${k}`);
  }
  const hash = hashOf(head.last_hash, seq, { ...e, capturedAt });
  const { rows: [row] } = await client.query(
    `INSERT INTO events (id, org_id, seq, type, entity, entity_id, payload, actor_id, device_id,
       captured_at, lat, lng, corrects, prev_hash, hash, signature)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [id, e.orgId, seq, e.type, e.entity ?? null, uid(e.entityId), JSON.stringify(e.payload ?? {}),
     uid(e.actorId), e.deviceId ?? null, capturedAt, num(e.lat), num(e.lng), uid(e.corrects),
     head.last_hash, hash, sign(hash)]
  );
  await client.query('UPDATE ledger_heads SET last_seq=$1, last_hash=$2 WHERE org_id=$3', [seq, hash, e.orgId]);
  return row;
}

/** Re-walks an organisation's chain, recomputing every hash and signature. */
export async function verifyChain(orgId, db = pool) {
  const { rows } = await db.query('SELECT * FROM events WHERE org_id=$1 ORDER BY seq', [orgId]);
  let prev = 'GENESIS';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const expected = hashOf(prev, i + 1, {
      type: r.type, entity: r.entity, entityId: r.entity_id, payload: r.payload, actorId: r.actor_id,
      deviceId: r.device_id, capturedAt: r.captured_at, lat: r.lat, lng: r.lng, corrects: r.corrects,
    });
    if (Number(r.seq) !== i + 1 || r.prev_hash !== prev || r.hash !== expected || r.signature !== sign(expected)) {
      return { valid: false, count: rows.length, brokenAtSeq: Number(r.seq) };
    }
    prev = r.hash;
  }
  return { valid: true, count: rows.length, brokenAtSeq: null };
}

/** Runs fn(client) inside a transaction and returns its result. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
