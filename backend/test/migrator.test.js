import { test, before, after } from 'node:test';
import { guardPool } from './helpers/guard.js';
import assert from 'node:assert/strict';
import pool from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrator.js';

before(async () => {
  await guardPool(pool);
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
});
after(() => pool.end());

test('applies all migrations on empty db', async () => {
  const applied = await runMigrations(pool);
  assert.equal(applied[0], '001_initial');
  const { rows } = await pool.query(`SELECT to_regclass('public.farmers') AS t`);
  assert.equal(rows[0].t, 'farmers');
});

test('is idempotent', async () => {
  assert.deepEqual(await runMigrations(pool), []);
});
