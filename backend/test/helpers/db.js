import pool from '../../src/db/pool.js';
import { runMigrations } from '../../src/db/migrator.js';
import { guardPool } from './guard.js';

export async function resetTestDb() {
  await guardPool(pool);
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await runMigrations(pool);
}

export { pool };
