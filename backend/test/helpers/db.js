import { execFileSync } from 'node:child_process';
import pool from '../../src/db/pool.js';

export async function resetTestDb() {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  execFileSync(process.execPath, ['src/db/migrate.js'], { env: { ...process.env, NODE_ENV: 'test' }, stdio: 'pipe' });
}

export { pool };
