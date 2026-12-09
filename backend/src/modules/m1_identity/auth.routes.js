import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/auth.js';

const router = Router();

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function publicUser(u) {
  const { password_hash, pin_hash, failed_attempts, locked_until, ...safe } = u;
  return safe;
}

async function issueTokens(user, familyId = randomUUID(), db = pool) {
  const token = jwt.sign(
    { id: user.id, org_id: user.org_id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '15m' }
  );
  const refreshToken = randomBytes(32).toString('base64url');
  const days = Number(process.env.JWT_REFRESH_DAYS || 30);
  await db.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
     VALUES ($1,$2,$3,NOW() + ($4 || ' days')::interval)`,
    [user.id, familyId, sha256(refreshToken), String(days)]
  );
  return { token, refreshToken };
}

/** Checks a secret against a user row with lockout. Returns 'ok' | 'bad' | 'locked'. */
const REFRESH_GRACE_MS = 30_000;

async function checkSecret(user, secret, hashField) {
  if (!user) return 'bad';
  if (user.locked_until && new Date(user.locked_until) > new Date()) return 'locked';
  const ok = user[hashField] && (await bcrypt.compare(secret, user[hashField]));
  if (ok) {
    await pool.query(`UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=$1`, [user.id]);
    return 'ok';
  }
  // Single atomic statement: concurrent failures cannot overwrite each other's count.
  await pool.query(
    `UPDATE users SET failed_attempts = failed_attempts + 1,
       locked_until = CASE WHEN failed_attempts + 1 >= $1::int THEN NOW() + ($2 || ' minutes')::interval ELSE locked_until END
     WHERE id=$3`,
    [MAX_ATTEMPTS, String(LOCK_MINUTES), user.id]
  );
  return 'bad';
}

async function respondWithLogin(res, user, result) {
  if (result === 'locked') return res.status(423).json({ error: 'Account temporarily locked' });
  if (result !== 'ok') return res.status(401).json({ error: 'Invalid credentials' });
  const tokens = await issueTokens(user);
  res.json({ ...tokens, user: publicUser(user) });
}

const USER_SQL = `SELECT u.*, o.name AS org_name, o.type AS org_type FROM users u
  JOIN organisations o ON o.id = u.org_id WHERE u.is_active=true AND `;

// POST /api/auth/register — create org + first manager user
router.post('/register',
  body('org_name').notEmpty(),
  body('org_type').isIn(['exporter', 'cooperative', 'association', 'large_farm']),
  body('name').notEmpty(),
  body('email').isEmail(),
  body('password').isLength({ min: 8 }),
  validate,
  async (req, res) => {
    const { org_name, org_type, name, email, password } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const orgId = (await client.query(
        `INSERT INTO organisations (name, type) VALUES ($1,$2) RETURNING id`, [org_name, org_type]
      )).rows[0].id;
      const hash = await bcrypt.hash(password, 10);
      const user = (await client.query(
        `INSERT INTO users (org_id, name, email, password_hash, role)
         VALUES ($1,$2,$3,$4,'exporter_manager') RETURNING id, org_id, name, email, role`,
        [orgId, name, email, hash]
      )).rows[0];
      const tokens = await issueTokens(user, undefined, client);
      await client.query('COMMIT');
      res.status(201).json({ ...tokens, user });
    } catch (err) {
      await client.query('ROLLBACK');
      if (err.code === '23505') return res.status(409).json({ error: 'Email already registered' });
      throw err;
    } finally {
      client.release();
    }
  }
);

// POST /api/auth/login
router.post('/login', body('email').isEmail(), body('password').notEmpty(), validate, async (req, res) => {
  const { rows } = await pool.query(USER_SQL + 'u.email=$1', [req.body.email]);
  const user = rows[0];
  await respondWithLogin(res, user, await checkSecret(user, req.body.password, 'password_hash'));
});

// POST /api/auth/pin-login — shared field devices
router.post('/pin-login', body('phone').notEmpty(), body('pin').matches(/^\d{4,6}$/), validate, async (req, res) => {
  const { rows } = await pool.query(USER_SQL + 'u.phone=$1', [req.body.phone]);
  const user = rows[0];
  await respondWithLogin(res, user, await checkSecret(user, req.body.pin, 'pin_hash'));
});

// POST /api/auth/pin — set own PIN
router.post('/pin', authenticate, body('pin').matches(/^\d{4,6}$/), validate, async (req, res) => {
  await pool.query(`UPDATE users SET pin_hash=$1 WHERE id=$2`, [await bcrypt.hash(req.body.pin, 10), req.user.id]);
  res.json({ message: 'PIN set' });
});

// POST /api/auth/refresh — rotate refresh token; reuse of a revoked token revokes the whole family
router.post('/refresh', body('refreshToken').isString().notEmpty(), validate, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE`, [sha256(req.body.refreshToken)]
    );
    const rt = rows[0];
    if (!rt) { await client.query('ROLLBACK'); return res.status(401).json({ error: 'Invalid refresh token' }); }
    const expired = new Date(rt.expires_at) < new Date();
    const inGrace = rt.revoked_at && rt.revoked_reason === 'rotated'
      && Date.now() - new Date(rt.revoked_at).getTime() < REFRESH_GRACE_MS;
    let familyLive = false;
    if (inGrace && !expired) {
      const { rows: live } = await client.query(
        `SELECT 1 FROM refresh_tokens WHERE family_id=$1 AND revoked_at IS NULL AND expires_at > NOW() LIMIT 1`, [rt.family_id]);
      familyLive = live.length > 0;
    }
    if (expired || (rt.revoked_at && !(inGrace && familyLive))) {
      await client.query(
        `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at, NOW()), revoked_reason=COALESCE(revoked_reason, 'reuse') WHERE family_id=$1`,
        [rt.family_id]);
      await client.query('COMMIT');
      return res.status(401).json({ error: 'Invalid refresh token' });
    }
    const user = (await client.query(USER_SQL + 'u.id=$1', [rt.user_id])).rows[0];
    if (!user) { await client.query('ROLLBACK'); return res.status(401).json({ error: 'Invalid refresh token' }); }
    // A token used again inside the grace window gets a sibling in the same family; it is not re-revoked.
    if (!rt.revoked_at) await client.query(`UPDATE refresh_tokens SET revoked_at=NOW(), revoked_reason='rotated' WHERE id=$1`, [rt.id]);
    const tokens = await issueTokens(user, rt.family_id, client);
    await client.query('COMMIT');
    res.json({ ...tokens, user: publicUser(user) });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// POST /api/auth/logout
router.post('/logout', body('refreshToken').isString().notEmpty(), validate, async (req, res) => {
  await pool.query(`UPDATE refresh_tokens SET revoked_at=NOW(), revoked_reason='logout' WHERE token_hash=$1 AND revoked_at IS NULL`, [sha256(req.body.refreshToken)]);
  res.json({ message: 'Logged out' });
});

export default router;
