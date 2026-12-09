import { Router } from 'express';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';

const router = Router();
router.use(authenticate, authorize('admin', 'auditor', 'buyer', 'compliance_manager', 'exporter_manager'));

// GET /api/portals/supplier/:orgId — supplier profile (consent-gated)
router.get('/supplier/:orgId', owns('org', 'orgId'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       o.name as org_name, o.type, o.country,
       COUNT(DISTINCT fm.id) as total_farms,
       COUNT(DISTINCT f.id) as total_farmers,
       COUNT(DISTINCT l.id) as total_lots,
       COUNT(DISTINCT c.id) as total_consignments,
       AVG(l.vouch_score)::integer as avg_vouch_score,
       COUNT(CASE WHEN c.status='rejected' THEN 1 END) as rejected_consignments
     FROM organisations o
     LEFT JOIN farms fm ON fm.org_id = o.id
     LEFT JOIN farmers f ON f.org_id = o.id
     LEFT JOIN lots l ON l.org_id = o.id
     LEFT JOIN consignments c ON c.org_id = o.id
     WHERE o.id=$1
     GROUP BY o.id`,
    [req.params.orgId]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// GET /api/portals/consignment/:id — full consignment view for auditor/buyer
router.get('/consignment/:id', owns('consignment', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.*,
       json_agg(DISTINCT jsonb_build_object(
         'lot_code', l.lot_code, 'crop', l.crop,
         'quantity_kg', l.quantity_kg, 'vouch_score', l.vouch_score, 'status', l.status
       )) FILTER (WHERE l.id IS NOT NULL) as lots,
       json_agg(DISTINCT jsonb_build_object(
         'doc_type', ed.doc_type, 'status', ed.status, 'reference_no', ed.reference_no
       )) FILTER (WHERE ed.id IS NOT NULL) as documents
     FROM consignments c
     LEFT JOIN consignment_lots cl ON cl.consignment_id = c.id
     LEFT JOIN lots l ON l.id = cl.lot_id
     LEFT JOIN export_documents ed ON ed.consignment_id = c.id
     WHERE c.id=$1
     GROUP BY c.id`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// GET /api/portals/farm/:id — farm compliance summary for auditor
router.get('/farm/:id', owns('farm', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT fm.*, f.name as farmer_name,
       AVG(cc.vouch_score)::integer as avg_vouch_score,
       COUNT(DISTINCT ar.id) as total_applications,
       COUNT(CASE WHEN cc.status='fail' THEN 1 END) as failed_checks,
       COUNT(DISTINCT hr.id) as total_harvests,
       json_agg(DISTINCT jsonb_build_object(
         'id', p.id, 'name', p.name, 'area_ha', p.area_ha,
         'land_evidence', p.land_evidence, 'trust_level', p.trust_level
       )) FILTER (WHERE p.id IS NOT NULL) as plots
     FROM farms fm
     JOIN farmers f ON f.id = fm.farmer_id
     LEFT JOIN plots p ON p.farm_id = fm.id
     LEFT JOIN crop_cycles cyc ON cyc.plot_id = p.id
     LEFT JOIN application_records ar ON ar.crop_cycle_id = cyc.id
     LEFT JOIN compliance_checks cc ON cc.application_id = ar.id
     LEFT JOIN harvest_records hr ON hr.crop_cycle_id = cyc.id
     WHERE fm.id=$1
     GROUP BY fm.id, f.name`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

export default router;
