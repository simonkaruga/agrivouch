import pool from '../db/pool.js';

/** Store one message row and return it. */
export async function logMessage(db = pool, m) {
  const { rows: [row] } = await db.query(
    `INSERT INTO messages (org_id, farmer_id, channel, direction, to_addr, from_addr, body, template, status, provider_id, error, entity, entity_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [m.orgId, m.farmerId ?? null, m.channel, m.direction, m.to ?? null, m.from ?? null, m.body ?? null, m.template ?? null,
      m.status, m.providerId ?? null, m.error ?? null, m.entity ?? null, m.entityId ?? null]);
  return row;
}

/** Adapter mode from env: disabled (default) | sandbox | live. */
export const modeOf = (value) => (['sandbox', 'live'].includes(value) ? value : 'disabled');
