import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
process.env.DATA_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request, loginAs } = await import('./helpers/app.js');

before(resetTestDb);
after(() => pool.end());

const login = (email, password) => request().post('/api/auth/login').send({ email, password });

test('login returns token and refreshToken', async () => {
  const u = await loginAs('admin');
  const res = await login(u.email, u.password);
  assert.equal(res.status, 200);
  assert.ok(res.body.token && res.body.refreshToken && res.body.user);
  assert.equal(res.body.user.password_hash, undefined);
  assert.equal(res.body.user.pin_hash, undefined);
});

test('access token expires in 15 minutes by default', async () => {
  const u = await loginAs('admin');
  const { body } = await login(u.email, u.password);
  const { exp, iat } = jwt.decode(body.token);
  assert.equal(exp - iat, 15 * 60);
});

test('refresh issues new access token', async () => {
  const u = await loginAs('admin');
  const { body } = await login(u.email, u.password);
  const res = await request().post('/api/auth/refresh').send({ refreshToken: body.refreshToken });
  assert.equal(res.status, 200);
  assert.ok(res.body.token);
  assert.notEqual(res.body.refreshToken, body.refreshToken);
  const me = await request().get('/api/farmers').set('Authorization', `Bearer ${res.body.token}`);
  assert.equal(me.status, 200);
});

test('refresh token reuse revokes family', async () => {
  const u = await loginAs('admin');
  const { body } = await login(u.email, u.password);
  const first = await request().post('/api/auth/refresh').send({ refreshToken: body.refreshToken });
  // Move the rotation outside the 30s two-tab grace window: this is now a genuine replay.
  await pool.query(`UPDATE refresh_tokens SET revoked_at = NOW() - interval '1 minute' WHERE revoked_reason='rotated'`);
  const reuse = await request().post('/api/auth/refresh').send({ refreshToken: body.refreshToken });
  assert.equal(reuse.status, 401);
  const after = await request().post('/api/auth/refresh').send({ refreshToken: first.body.refreshToken });
  assert.equal(after.status, 401, 'newer token in the family is revoked too');
});

test('logout revokes refresh token', async () => {
  const u = await loginAs('admin');
  const { body } = await login(u.email, u.password);
  await request().post('/api/auth/logout').send({ refreshToken: body.refreshToken });
  const res = await request().post('/api/auth/refresh').send({ refreshToken: body.refreshToken });
  assert.equal(res.status, 401);
});

test('pin login works for field officer', async () => {
  const fo = await loginAs('field_officer');
  await pool.query(`UPDATE users SET phone='+254700111222' WHERE id=$1`, [fo.user.id]);
  const set = await request().post('/api/auth/pin').set('Authorization', `Bearer ${fo.token}`).send({ pin: '4821' });
  assert.equal(set.status, 200);
  const res = await request().post('/api/auth/pin-login').send({ phone: '+254700111222', pin: '4821' });
  assert.equal(res.status, 200);
  assert.ok(res.body.token && res.body.refreshToken);
  const bad = await request().post('/api/auth/pin').set('Authorization', `Bearer ${fo.token}`).send({ pin: '12' });
  assert.equal(bad.status, 422);
});

test('five bad passwords lock account', async () => {
  const u = await loginAs('admin');
  for (let i = 0; i < 5; i++) assert.equal((await login(u.email, 'wrong-password')).status, 401);
  const res = await login(u.email, u.password);
  assert.equal(res.status, 423);
  assert.equal(res.body.error, 'Account temporarily locked');
});

test('national id stored encrypted', async () => {
  const u = await loginAs('admin');
  const res = await request().post('/api/farmers').set('Authorization', `Bearer ${u.token}`)
    .send({ name: 'Enc Farmer', national_id: '23456789' });
  assert.equal(res.status, 201);
  assert.equal(res.body.national_id, '23456789');
  const { rows } = await pool.query('SELECT national_id, national_id_enc FROM farmers WHERE id=$1', [res.body.id]);
  assert.equal(rows[0].national_id, null);
  assert.match(rows[0].national_id_enc, /^v1:/);
  const list = await request().get('/api/farmers').set('Authorization', `Bearer ${u.token}`);
  const row = list.body.find(f => f.id === res.body.id);
  assert.equal(row.national_id_masked, '*****789');
  assert.equal(row.national_id_enc, undefined);
  const one = await request().get(`/api/farmers/${res.body.id}`).set('Authorization', `Bearer ${u.token}`);
  assert.equal(one.body.national_id, '23456789');
});

test('login is rate limited after 10 attempts', async () => {
  process.env.RATE_LIMIT_TEST = '1';
  const { createApp } = await import('../src/app.js');
  const supertest = (await import('supertest')).default;
  const app = createApp();
  let last;
  for (let i = 0; i < 11; i++) last = await supertest(app).post('/api/auth/login').send({ email: 'nobody@test.local', password: 'x' });
  delete process.env.RATE_LIMIT_TEST;
  assert.equal(last.status, 429);
});

test('security headers are set', async () => {
  const res = await request().get('/health');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
});
