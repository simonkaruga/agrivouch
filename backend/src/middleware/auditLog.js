import pool from '../db/pool.js';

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
              JSON.stringify(req.body),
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
