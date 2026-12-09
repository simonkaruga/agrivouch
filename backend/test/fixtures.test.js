import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDb, pool } from './helpers/db.js';
import { seedOrg } from '../src/db/fixtures.js';

before(resetTestDb);
after(() => pool.end());

test('seedOrg creates every org-owned entity', async () => {
  const fx = await seedOrg(pool, { name: 'Fixture Org', adminEmail: 'fx@test.local', password: 'Password1!' });
  assert.ok(fx.adminToken);
  const { rows: tables } = await pool.query(
    `SELECT table_name FROM information_schema.columns
     WHERE column_name='org_id' AND table_schema='public' ORDER BY 1`
  );
  const missing = [];
  for (const { table_name } of tables) {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table_name} WHERE org_id=$1`, [fx.orgId]);
    if (rows[0].n === 0) missing.push(table_name);
  }
  assert.deepEqual(missing, []);
});

test('seedOrg can run twice for different orgs', async () => {
  const a = await seedOrg(pool, { name: 'A', adminEmail: 'a@test.local', password: 'Password1!' });
  const b = await seedOrg(pool, { name: 'B', adminEmail: 'b@test.local', password: 'Password1!' });
  assert.notEqual(a.ids.farmer, b.ids.farmer);
});
