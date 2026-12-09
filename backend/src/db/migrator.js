import { readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Applies pending migrations in order. `until` (e.g. '006') stops after that number — for migration tests. */
export async function runMigrations(pool, { until } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  const files = (await readdir(DIR)).filter(f => /^\d{3}_.+\.js$/.test(f)).sort();
  const { rows } = await pool.query('SELECT name FROM schema_migrations');
  const done = new Set(rows.map(r => r.name));
  const applied = [];
  for (const file of files) {
    const name = file.replace(/\.js$/, '');
    if (until && name.slice(0, 3) > until) break;
    if (done.has(name)) continue;
    const { up } = await import(pathToFileURL(path.join(DIR, file)).href);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await up(client);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      await client.query('COMMIT');
      applied.push(name);
    } catch (err) {
      await client.query('ROLLBACK');
      err.message = `Migration ${name} failed: ${err.message}`;
      throw err;
    } finally {
      client.release();
    }
  }
  return applied;
}
