import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDb, pool } from './helpers/db.js';
import { request, loginAs } from './helpers/app.js';

let admin;
before(async () => { await resetTestDb(); admin = await loginAs('admin'); });
after(() => pool.end());

test('health returns ok', async () => {
  const res = await request().get('/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('ready checks database', async () => {
  const res = await request().get('/ready');
  assert.equal(res.status, 200);
  assert.equal(res.body.db, 'ok');
});

test('malformed uuid returns 400', async () => {
  const res = await request().get('/api/farmers/abc').set('Authorization', `Bearer ${admin.token}`);
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Invalid identifier');
});

test('unknown route returns 404 json', async () => {
  const res = await request().get('/api/nope');
  assert.equal(res.status, 404);
  assert.equal(typeof res.body.error, 'string');
});

test('server survives handler error', async () => {
  await request().get('/api/farmers/abc').set('Authorization', `Bearer ${admin.token}`);
  const res = await request().get('/health');
  assert.equal(res.status, 200);
});

test('every list route returns non-5xx for admin', async () => {
  const { listRoutes } = await import('./helpers/routeInventory.js');
  const { createApp } = await import('../src/app.js');
  const routes = listRoutes(createApp()).filter(r => r.method === 'GET' && r.path.startsWith('/api') && !r.path.includes(':'));
  assert.ok(routes.length > 40, `expected many routes, got ${routes.length}`);
  const failures = [];
  for (const r of routes) {
    const res = await request().get(r.path).set('Authorization', `Bearer ${admin.token}`);
    if (res.status >= 500) failures.push(`${r.path} -> ${res.status} ${JSON.stringify(res.body)}`);
  }
  assert.deepEqual(failures, []);
});
