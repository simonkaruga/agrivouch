// Field photos: JPEG only, at most 1 MB (the field app compresses to about 300 KB), stored once per
// content hash and served only to the organisation that uploaded it.
import { Router } from 'express';
import express from 'express';
import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pool from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';
import { can } from '../../auth/permissions.js';

const router = Router();
router.use(authenticate);
const dir = () => join(process.env.UPLOAD_DIR || 'uploads', 'photos');
const HASH = /^[0-9a-f]{64}$/;

router.post('/', can('farmops.write'), (req, res, next) => {
  if (!req.is('image/jpeg')) return res.status(415).json({ error: 'Photos must be JPEG' });
  next();
}, express.raw({ type: 'image/jpeg', limit: '1mb' }), async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return res.status(415).json({ error: 'Photos must be JPEG' });
  }
  const sha256 = createHash('sha256').update(buf).digest('hex');
  await mkdir(dir(), { recursive: true });
  await writeFile(join(dir(), `${sha256}.jpg`), buf, { flag: 'w' });
  await pool.query(
    `INSERT INTO photos (org_id, sha256, bytes, mime, created_by) VALUES ($1,$2,$3,'image/jpeg',$4) ON CONFLICT DO NOTHING`,
    [req.user.org_id, sha256, buf.length, req.user.id]);
  res.status(201).json({ url: `/api/photos/${sha256}`, sha256, bytes: buf.length });
});

router.get('/:hash', async (req, res) => {
  const { hash } = req.params;
  if (!HASH.test(hash)) return res.status(404).json({ error: 'Not found' });
  const { rows } = await pool.query('SELECT mime FROM photos WHERE org_id=$1 AND sha256=$2', [req.user.org_id, hash]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  let data;
  try { data = await readFile(join(dir(), `${hash}.jpg`)); } catch { return res.status(404).json({ error: 'Not found' }); }
  res.set('Cache-Control', 'private, max-age=31536000, immutable').type(rows[0].mime).send(data);
});

export default router;
