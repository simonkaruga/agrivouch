import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg } = await import('../src/db/fixtures.js');
const { normalisePhone } = await import('../src/channels/phone.js');
const { sendSms } = await import('../src/channels/sms.js');

let A, B;
before(async () => {
  await resetTestDb();
  A = await seedOrg(pool, { name: 'CH A', adminEmail: 'cha@test.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'CH B', adminEmail: 'chb@test.local', password: 'Password1!' });
});
after(() => pool.end());

const spy = (response, ok = true) => {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return { ok, status: ok ? 201 : 500, json: async () => response, text: async () => JSON.stringify(response) }; };
  fn.calls = calls;
  return fn;
};
const AT_OK = { SMSMessageData: { Recipients: [{ status: 'Success', messageId: 'ATXid_1', number: '+254712345678' }] } };
const msg = (over = {}) => ({ orgId: A.orgId, farmerId: A.ids.farmer, to: '0712 345 678', text: 'Hello', entity: 'test', entityId: null, ...over });

test('normalises Kenyan phone numbers', () => {
  for (const raw of ['0712 345 678', '254712345678', '+254 712-345-678', '712345678']) assert.equal(normalisePhone(raw), '+254712345678', raw);
  assert.equal(normalisePhone('0110 123 456'), '+254110123456');
  assert.equal(normalisePhone('12345'), null);
  assert.equal(normalisePhone(''), null);
  assert.equal(normalisePhone(null), null);
});

test('disabled mode logs and does not call the provider', async () => {
  const f = spy(AT_OK);
  const row = await sendSms(msg(), { db: pool, fetch: f, env: {} });
  assert.equal(row.status, 'logged');
  assert.equal(row.channel, 'sms');
  assert.equal(row.direction, 'out');
  assert.equal(row.to_addr, '+254712345678');
  assert.equal(f.calls.length, 0);
});

test("sandbox posts to the Africa's Talking sandbox", async () => {
  const f = spy(AT_OK);
  const row = await sendSms(msg(), { db: pool, fetch: f, env: { SMS_MODE: 'sandbox', AT_USERNAME: 'sandbox', AT_API_KEY: 'k' } });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, 'https://api.sandbox.africastalking.com/version1/messaging');
  const form = new URLSearchParams(f.calls[0].init.body);
  assert.equal(form.get('username'), 'sandbox');
  assert.equal(form.get('to'), '+254712345678');
  assert.equal(form.get('message'), 'Hello');
  assert.equal(f.calls[0].init.headers.apiKey, 'k');
  assert.equal(row.status, 'sent');
  assert.equal(row.provider_id, 'ATXid_1');
});

test("provider failure marks failed with the provider's message", async () => {
  const f = spy({ SMSMessageData: { Message: 'InvalidSenderId', Recipients: [{ status: 'InvalidSenderId', number: '+254712345678' }] } });
  const row = await sendSms(msg(), { db: pool, fetch: f, env: { SMS_MODE: 'live', AT_USERNAME: 'u', AT_API_KEY: 'k' } });
  assert.equal(f.calls[0].url, 'https://api.africastalking.com/version1/messaging');
  assert.equal(row.status, 'failed');
  assert.match(row.error, /InvalidSenderId/);
});

test("missing credentials in sandbox marks failed 'credentials missing'", async () => {
  const f = spy(AT_OK);
  const row = await sendSms(msg(), { db: pool, fetch: f, env: { SMS_MODE: 'sandbox' } });
  assert.equal(row.status, 'failed');
  assert.equal(row.error, 'credentials missing');
  assert.equal(f.calls.length, 0);
});

test("invalid phone marks failed 'no valid phone' and never calls fetch", async () => {
  const f = spy(AT_OK);
  const row = await sendSms(msg({ to: null }), { db: pool, fetch: f, env: { SMS_MODE: 'live', AT_USERNAME: 'u', AT_API_KEY: 'k' } });
  assert.equal(row.status, 'failed');
  assert.equal(row.error, 'no valid phone');
  assert.equal(f.calls.length, 0);
});

test('network error marks failed instead of throwing', async () => {
  const f = async () => { throw new Error('ECONNRESET'); };
  const row = await sendSms(msg(), { db: pool, fetch: f, env: { SMS_MODE: 'live', AT_USERNAME: 'u', AT_API_KEY: 'k' } });
  assert.equal(row.status, 'failed');
  assert.match(row.error, /ECONNRESET/);
});

test('farmer messages list is org-scoped', async () => {
  await pool.query(`INSERT INTO messages (org_id, farmer_id, channel, direction, from_addr, body, status, created_at)
    VALUES ($1,$2,'ussd','in','+254711000001','1','received', NOW() + interval '1 minute')`, [A.orgId, A.ids.farmer]);
  const res = await request().get(`/api/farmers/${A.ids.farmer}/messages`).set({ Authorization: `Bearer ${A.adminToken}` });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.length >= 2);
  assert.ok(res.body.every((m) => m.org_id === A.orgId && m.farmer_id === A.ids.farmer));
  assert.equal(res.body[0].channel, 'ussd', 'newest first');
  const cross = await request().get(`/api/farmers/${A.ids.farmer}/messages`).set({ Authorization: `Bearer ${B.adminToken}` });
  assert.equal(cross.status, 404);
});
