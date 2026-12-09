import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

// Required documents per destination
const REQUIRED_DOCS = {
  EU: ['phytosanitary', 'certificate_of_origin', 'commercial_invoice', 'packing_list', 'health_certificate'],
  UK: ['phytosanitary', 'certificate_of_origin', 'commercial_invoice', 'packing_list', 'health_certificate'],
  UAE: ['phytosanitary', 'certificate_of_origin', 'commercial_invoice', 'packing_list'],
  KE: ['commercial_invoice', 'packing_list'],
};

// POST /api/export-docs/consignments/:id/initialise — create required doc checklist
router.post('/consignments/:id/initialise', owns('consignment', 'id'),
  authorize('admin', 'exporter_manager', 'compliance_manager'),
  async (req, res) => {
    const { rows: conRows } = await pool.query(
      `SELECT * FROM consignments WHERE id=$1 AND org_id=$2`,
      [req.params.id, req.user.org_id]
    );
    const con = conRows[0];
    if (!con) return res.status(404).json({ error: 'Consignment not found' });

    const required = REQUIRED_DOCS[con.destination] ?? REQUIRED_DOCS.EU;

    // Check if coffee lot — add EUDR
    const { rows: lotRows } = await pool.query(
      `SELECT DISTINCT l.crop FROM consignment_lots cl
       JOIN lots l ON l.id = cl.lot_id
       WHERE cl.consignment_id=$1`,
      [con.id]
    );
    const hasCoffee = lotRows.some(l => l.crop === 'coffee');
    if (hasCoffee) required.push('eudr_declaration');

    const created = [];
    for (const doc_type of required) {
      const { rows } = await pool.query(
        `INSERT INTO export_documents (org_id, consignment_id, doc_type)
         VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING RETURNING *`,
        [req.user.org_id, con.id, doc_type]
      );
      if (rows[0]) created.push(rows[0]);
    }
    res.status(201).json({ created: created.length, documents: created });
  }
);

router.get('/consignments/:id/documents', owns('consignment', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ed.*, c.consignment_code, c.destination
     FROM export_documents ed
     JOIN consignments c ON c.id = ed.consignment_id
     WHERE ed.consignment_id=$1 AND ed.org_id=$2
     ORDER BY ed.doc_type`,
    [req.params.id, req.user.org_id]
  );
  res.json(rows);
});

router.get('/documents', async (req, res) => {
  const { consignment_id, status } = req.query;
  let q = `SELECT ed.*, c.consignment_code, c.destination
   FROM export_documents ed
   JOIN consignments c ON c.id = ed.consignment_id
   WHERE ed.org_id=$1`;
  const params = [req.user.org_id];
  if (consignment_id) { q += ` AND ed.consignment_id=$${params.length + 1}`; params.push(consignment_id); }
  if (status) { q += ` AND ed.status=$${params.length + 1}`; params.push(status); }
  q += ` ORDER BY c.created_at DESC, ed.doc_type`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.patch('/documents/:id', owns('document', 'id'),
  authorize('admin', 'exporter_manager', 'compliance_manager'),
  auditLog('update', 'export_document'),
  async (req, res) => {
    const { status, reference_no, issued_by, issued_at, expires_at, file_url, notes } = req.body;
    const { rows } = await pool.query(
      `UPDATE export_documents
       SET status=COALESCE($1, status),
           reference_no=COALESCE($2, reference_no),
           issued_by=COALESCE($3, issued_by),
           issued_at=COALESCE($4, issued_at),
           expires_at=COALESCE($5, expires_at),
           file_url=COALESCE($6, file_url),
           notes=COALESCE($7, notes)
       WHERE id=$8 AND org_id=$9 RETURNING *`,
      [status, reference_no, issued_by, issued_at, expires_at, file_url, notes,
       req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// GET /api/export-docs/readiness/:consignmentId — export readiness check
router.get('/readiness/:consignmentId', owns('consignment', 'consignmentId'), async (req, res) => {
  const { rows: docs } = await pool.query(
    `SELECT ed.*, c.destination FROM export_documents ed
     JOIN consignments c ON c.id = ed.consignment_id
     WHERE ed.consignment_id=$1 AND ed.org_id=$2`,
    [req.params.consignmentId, req.user.org_id]
  );

  const total = docs.length;
  const approved = docs.filter(d => d.status === 'approved').length;
  const missing = docs.filter(d => d.status === 'required');
  const rejected = docs.filter(d => d.status === 'rejected');
  const ready = total > 0 && missing.length === 0 && rejected.length === 0;

  res.json({
    ready,
    total,
    approved,
    missing: missing.map(d => d.doc_type),
    rejected: rejected.map(d => d.doc_type),
    documents: docs
  });
});

export default router;
