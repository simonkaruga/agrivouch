// Public Vouched Lot passport: what a buyer or consumer sees when they scan a lot's QR code.
// No login. Shows only what a lot can safely say about itself: never phones, IDs, coordinates, prices
// or internal ids, and a farmer's name only with that farmer's public_profile consent.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import pool from '../../db/pool.js';
import { verifiedChain } from '../../ledger/verifyCache.js';

const router = Router();
if (process.env.NODE_ENV !== 'test' || process.env.RATE_LIMIT_TEST === '1') {
  router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests' } }));
}

const CODE = /^[A-Z2-7]{10}$/;

router.get('/v/:code', async (req, res) => {
  const code = String(req.params.code).toUpperCase();
  if (!CODE.test(code)) return res.status(404).json({ error: 'Not found' });
  const { rows: [lot] } = await pool.query(
    `SELECT l.id, l.org_id, l.lot_code, l.crop, l.destination, l.destination_country, l.status, l.vouch_score, o.name AS issued_by
     FROM lots l JOIN organisations o ON o.id = l.org_id WHERE l.passport_code=$1`, [code]);
  if (!lot) return res.status(404).json({ error: 'Not found' });

  const { rows: [release] } = await pool.query(
    `SELECT decision, decided_at FROM release_decisions WHERE lot_id=$1 ORDER BY decided_at DESC LIMIT 1`, [lot.id]);
  const { rows: origin } = await pool.query(
    `SELECT DISTINCT ON (fm.id) fm.county, f.name AS farmer_name, fm.name AS farm_name,
       EXISTS (SELECT 1 FROM consents c WHERE c.farmer_id = f.id AND c.scope='public_profile' AND c.is_active
               AND (c.granted_to = $2 OR c.granted_to IS NULL)) AS public_ok
     FROM lot_harvests lh JOIN harvest_records hr ON hr.id = lh.harvest_id JOIN crop_cycles cc ON cc.id = hr.crop_cycle_id
     JOIN plots p ON p.id = cc.plot_id JOIN farms fm ON fm.id = p.farm_id JOIN farmers f ON f.id = fm.farmer_id
     WHERE lh.lot_id=$1 ORDER BY fm.id`, [lot.id, lot.org_id]);
  const { rows: [{ n }] } = await pool.query(
    `SELECT count(*)::int n FROM events WHERE org_id=$1 AND entity='lot' AND entity_id=$2`, [lot.org_id, lot.id]);
  const chain = await verifiedChain(lot.org_id);

  res.set('Cache-Control', 'public, max-age=60');
  res.json({
    lot_code: lot.lot_code, crop: lot.crop, destination: lot.destination, destination_country: lot.destination_country,
    status: lot.status, vouch_score: lot.vouch_score,
    release: release ? { decision: release.decision, decided_at: release.decided_at } : null,
    origin: origin.map((o) => (o.public_ok ? { county: o.county, farmer_name: o.farmer_name, farm_name: o.farm_name } : { county: o.county })),
    ledger: { events: n, verified: chain.valid },
    issued_by: lot.issued_by,
  });
});

export default router;
