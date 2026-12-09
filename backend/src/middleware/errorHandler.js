const PG_ERRORS = {
  '22P02': [400, 'Invalid identifier'],
  '23505': [409, 'Already exists'],
  '23503': [400, 'Referenced record does not exist'],
  '23514': [400, 'Value not allowed'],
  '23502': [400, 'Missing required value'],
  '22007': [400, 'Invalid date'],
  '22008': [400, 'Invalid date'],
};

export function errorHandler(err, req, res, _next) {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  if (err.name === 'ImportError') return res.status(422).json({ error: 'Import rejected', rows: err.rows });
  const mapped = PG_ERRORS[err.code];
  if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.expose ? err.message : 'Bad request' });
  (req.log ?? console).error({ err, reqId: req.id }, 'Unhandled error');
  res.status(500).json({ error: 'Internal server error' });
}
