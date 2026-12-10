import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { can } from '../../auth/permissions.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';
import { encrypt, decrypt, mask } from '../../lib/crypto.js';

// national_id is stored only encrypted; detail views decrypt it, lists show a masked form.
function present(row, { full = false } = {}) {
  if (!row) return row;
  const { national_id_enc, national_id: _plain, ...rest } = row;
  const id = national_id_enc ? decrypt(national_id_enc) : null;
  return full ? { ...rest, national_id: id } : { ...rest, national_id_masked: mask(id) };
}

const router = Router();
router.use(authenticate);

// GET /api/farmers
router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT f.*, COUNT(fm.id) as farm_count
     FROM farmers f
     LEFT JOIN farms fm ON fm.farmer_id = f.id
     WHERE f.org_id=$1
     GROUP BY f.id ORDER BY f.name`,
    [req.user.org_id]
  );
  res.json(rows.map(r => present(r)));
});

// GET /api/farmers/:id/messages — SMS, USSD and WhatsApp history, newest first
router.get('/:id/messages', owns('farmer', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, org_id, farmer_id, channel, direction, to_addr, from_addr, body, template, status, error, entity, created_at
       FROM messages WHERE farmer_id=$1 AND org_id=$2
      ORDER BY created_at DESC LIMIT 200`,
    [req.params.id, req.user.org_id]
  );
  res.json(rows);
});

// GET /api/farmers/:id
router.get('/:id', owns('farmer', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT f.*, json_agg(json_build_object(
       'id', fm.id, 'name', fm.name, 'village', fm.village, 'county', fm.county
     )) FILTER (WHERE fm.id IS NOT NULL) as farms
     FROM farmers f
     LEFT JOIN farms fm ON fm.farmer_id = f.id
     WHERE f.id=$1 AND f.org_id=$2
     GROUP BY f.id`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(present(rows[0], { full: true }));
});

// POST /api/farmers
router.post('/',
  can('registry.write'),
  body('name').notEmpty(),
  body('phone').optional().isMobilePhone(),
  body('language').optional().isIn(['en','sw']),
  validate,
  auditLog('create', 'farmer'),
  async (req, res) => {
    const { name, phone, national_id, language = 'sw', location_name } = req.body;
    const farmer = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO farmers (org_id, name, phone, national_id_enc, language, location_name)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.user.org_id, name, phone, national_id ? encrypt(national_id) : null, language, location_name]
      );
      await appendEvent(client, { orgId: req.user.org_id, type: 'farmer.registered', entity: 'farmer', entityId: rows[0].id,
        payload: { name, language, location_name, has_phone: !!phone, has_national_id: !!national_id }, actorId: req.user.id, lat: req.body.geo_lat ?? req.body.lat, lng: req.body.geo_lng ?? req.body.lng, deviceId: req.get('x-device-id'), capturedAt: req.body.captured_at });
      return rows[0];
    });
    res.status(201).json(present(farmer, { full: true }));
  }
);

// PUT /api/farmers/:id
router.put('/:id', owns('farmer', 'id'),
  can('registry.write'),
  body('name').optional().isString().notEmpty(),
  body('phone').optional().isMobilePhone(),
  body('language').optional().isIn(['en','sw']),
  validate,
  auditLog('update', 'farmer'),
  async (req, res) => {
    const { name, phone, national_id, language, location_name } = req.body;
    const { rows } = await pool.query(
      `UPDATE farmers SET name=COALESCE($1,name), phone=COALESCE($2,phone),
       national_id_enc=COALESCE($3,national_id_enc), language=COALESCE($4,language),
       location_name=COALESCE($5,location_name)
       WHERE id=$6 AND org_id=$7 RETURNING *`,
      [name, phone, national_id ? encrypt(national_id) : null, language, location_name, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(present(rows[0], { full: true }));
  }
);

// POST /api/farmers/:id/consent
router.post('/:id/consent', owns('farmer', 'id'),
  can('registry.write'),
  body('scope').notEmpty(),
  validate,
  auditLog('grant_consent', 'consent'),
  async (req, res) => {
    const { scope, granted_to } = req.body;
    const consent = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO consents (farmer_id, granted_to, scope)
         VALUES ($1,$2,$3) RETURNING *`,
        [req.params.id, granted_to ?? req.user.org_id, scope]
      );
      await appendEvent(client, { orgId: req.user.org_id, type: 'consent.granted', entity: 'farmer', entityId: req.params.id,
        payload: { consent_id: rows[0].id, scope, granted_to: rows[0].granted_to }, actorId: req.user.id, lat: req.body.geo_lat ?? req.body.lat, lng: req.body.geo_lng ?? req.body.lng, deviceId: req.get('x-device-id'), capturedAt: req.body.captured_at });
      return rows[0];
    });
    res.status(201).json(consent);
  }
);

// DELETE /api/farmers/:id/consent/:consentId — revoke
router.delete('/:id/consent/:consentId', owns('farmer', 'id'), owns('consent', 'consentId'),
  auditLog('revoke_consent', 'consent'),
  async (req, res) => {
    const revoked = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE consents SET is_active=false, revoked_at=NOW()
         WHERE id=$1 AND farmer_id=$2 AND is_active=true RETURNING id, scope`,
        [req.params.consentId, req.params.id]
      );
      if (rows[0]) {
        await appendEvent(client, { orgId: req.user.org_id, type: 'consent.revoked', entity: 'farmer', entityId: req.params.id,
          payload: { consent_id: rows[0].id, scope: rows[0].scope }, actorId: req.user.id });
      }
      return rows[0];
    });
    if (!revoked) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Consent revoked' });
  }
);

export default router;
