// Public passport scans must not re-hash an organisation's whole ledger on every request.
// The verification result is reused while the ledger head (latest seq + hash) is unchanged, and
// expires after ttlMs so an in-place edit of an old row is still caught within that window.
import pool from '../db/pool.js';
import { verifyChain } from './ledger.js';

export function createVerifyCache({ verify, head, ttlMs = 10 * 60_000, now = Date.now, max = 1000 }) {
  const cache = new Map();
  return async function verified(orgId) {
    const h = await head(orgId);
    const key = h ? `${h.seq}:${h.hash}` : 'empty';
    const hit = cache.get(orgId);
    if (hit && hit.key === key && now() - hit.at <= ttlMs) return hit.result;
    const result = await verify(orgId);
    if (cache.size >= max) cache.delete(cache.keys().next().value);
    cache.set(orgId, { key, at: now(), result });
    return result;
  };
}

export const verifiedChain = createVerifyCache({
  verify: (orgId) => verifyChain(orgId),
  head: async (orgId) => (await pool.query(
    'SELECT seq, hash FROM events WHERE org_id=$1 ORDER BY seq DESC LIMIT 1', [orgId])).rows[0] ?? null,
});
