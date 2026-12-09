import pool from '../db/pool.js';

const SECRET_FIELDS = new Set(['password', 'pin', 'national_id', 'refreshToken', 'token']);
const redact = (body) => body && typeof body === 'object'
  ? Object.fromEntries(Object.entries(body).map(([k, v]) => [k, SECRET_FIELDS.has(k) ? '[REDACTED]' : v]))
  : body;

export function auditLog(action, entity) {
  return async (req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = async (body) => {
      if (res.statusCode < 400 && req.user) {
        try {
          await pool.query(
            `INSERT INTO audit_log (actor_id, actor_role, action, entity, entity_id, payload, ip_address)
             VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [
              req.user.id,
              req.user.role,
              action,
              entity,
              body?.id ?? req.params?.id ?? null,
              JSON.stringify(redact(req.body)),
              req.ip,
            ]
          );
        } catch (_) {}
      }
      return originalJson(body);
    };
    next();
  };
}
