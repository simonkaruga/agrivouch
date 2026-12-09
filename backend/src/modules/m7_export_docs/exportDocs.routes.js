import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { query } from 'express-validator';
import { createHash } from 'node:crypto';
import { owns } from '../../lib/tenancy.js';
import { can } from '../../auth/permissions.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { farmDay } from '../../compliance/evaluateSpray.js';
import { buildNhtsExport, nhtsCsvFiles, recordCounts } from '../../documents/nhtsExport.js';
import { zip } from '../../documents/zip.js';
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

// ─── NHTS (AFA national traceability) export ─────────────────────────────────
// GET /api/export-docs/nhts?from=&to=&format=json|zip — every generation is recorded as 'generated'
router.get('/nhts',
  can('compliance.manage'),
  query('from').optional().isISO8601({ strict: true }),
  query('to').optional().isISO8601({ strict: true }),
  query('format').optional().isIn(['json', 'zip']),
  validate,
  async (req, res) => {
    const to = req.query.to?.slice(0, 10) ?? farmDay(new Date());
    const from = req.query.from?.slice(0, 10) ?? `${to.slice(0, 8)}01`;
    if (from > to) return res.status(422).json({ error: '"from" must be on or before "to"' });
    const format = req.query.format ?? 'json';
    const exp = await buildNhtsExport({ orgId: req.user.org_id, from, to });
    const file = format === 'zip' ? zip(nhtsCsvFiles(exp)) : Buffer.from(JSON.stringify(exp));
    const sha256 = createHash('sha256').update(file).digest('hex');
    const counts = recordCounts(exp);
    const submission = await withTransaction(async (client) => {
      const { rows: [s] } = await client.query(
        `INSERT INTO nhts_submissions (org_id, period_from, period_to, file_format, file_sha256, record_counts, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [req.user.org_id, from, to, format, sha256, JSON.stringify(counts), req.user.id]);
      await appendEvent(client, { orgId: req.user.org_id, type: 'nhts.export_generated', entity: 'nhts_submission', entityId: s.id,
        actorId: req.user.id, payload: { sha256, format, from, to, record_counts: counts } });
      return s;
    });
    if (format === 'zip') {
      res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="nhts-${from}-${to}.zip"`,
        'X-Document-SHA256': sha256, 'X-Submission-Id': submission.id,
        'Access-Control-Expose-Headers': 'X-Document-SHA256, X-Submission-Id, Content-Disposition' });
      return res.send(file);
    }
    res.json({ export: exp, submission });
  }
);

// GET /api/export-docs/nhts/submissions
router.get('/nhts/submissions', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.*, u.name AS created_by_name FROM nhts_submissions s LEFT JOIN users u ON u.id = s.created_by
     WHERE s.org_id=$1 ORDER BY s.created_at DESC LIMIT 200`, [req.user.org_id]);
  res.json(rows);
});

// PATCH /api/export-docs/nhts/submissions/:id — a person records what happened at AFA
router.patch('/nhts/submissions/:id', owns('nhtsSubmission', 'id'),
  can('compliance.manage'),
  body('status').isIn(['submitted', 'acknowledged', 'rejected']),
  body('reference').optional({ values: 'null' }).isString().isLength({ max: 200 }),
  body('notes').optional({ values: 'null' }).isString().isLength({ max: 2000 }),
  validate,
  async (req, res) => {
    const row = await withTransaction(async (client) => {
      const { rows: [old] } = await client.query('SELECT status FROM nhts_submissions WHERE id=$1 FOR UPDATE', [req.params.id]);
      const { rows: [s] } = await client.query(
        `UPDATE nhts_submissions SET status=$1, reference=COALESCE($2, reference), notes=COALESCE($3, notes), updated_at=NOW()
         WHERE id=$4 RETURNING *`, [req.body.status, req.body.reference ?? null, req.body.notes ?? null, req.params.id]);
      await appendEvent(client, { orgId: req.user.org_id, type: 'nhts.status_changed', entity: 'nhts_submission', entityId: s.id,
        actorId: req.user.id, payload: { from: old.status, to: s.status, reference: s.reference } });
      return s;
    });
    res.json(row);
  }
);

export default router;
