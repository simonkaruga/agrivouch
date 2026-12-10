import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
process.env.WA_VERIFY_TOKEN = 'verify-me';
process.env.WA_APP_SECRET = 'app-secret';
delete process.env.WHATSAPP_MODE;
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg } = await import('../src/db/fixtures.js');
const { answer } = await import('../src/assistant/fallback.js');
const { settled } = await import('../src/channels/notify.js');

let A;
before(async () => {
  await resetTestDb();
  A = await seedOrg(pool, { name: 'WA A', adminEmail: 'wa@test.local', password: 'Password1!' });
  await pool.query(`INSERT INTO organisations (name, type) VALUES ('Agrivouch Platform','agrivouch')`);
});
after(() => pool.end());

const inbound = (from, text, id = `wamid.${Math.random()}`) => JSON.stringify({ object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp',
    contacts: [{ wa_id: from }], messages: [{ from, id, timestamp: '1765350000', type: 'text', text: { body: text } }] } }] }] });
const sign = (raw, secret = 'app-secret') => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
const post = (raw, sig = sign(raw)) => {
  const r = request().post('/api/channels/whatsapp').set('Content-Type', 'application/json');
  if (sig) r.set('X-Hub-Signature-256', sig);
  return r.send(raw);
};
const count = async () => (await pool.query(`SELECT count(*)::int n FROM messages WHERE channel='whatsapp'`)).rows[0].n;

test('verification handshake echoes challenge', async () => {
  const res = await request().get('/api/channels/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '12345' });
  assert.equal(res.status, 200);
  assert.equal(res.text, '12345');
});

test('wrong verify token is 403', async () => {
  const res = await request().get('/api/channels/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' });
  assert.equal(res.status, 403);
});

test('forged signature is rejected', async () => {
  const before = await count();
  const raw = inbound('254711000001', 'dawa gani?');
  assert.equal((await post(raw, sign(raw, 'wrong'))).status, 403);
  assert.equal((await post(raw, null)).status, 403);
  assert.equal((await post(raw.replace('dawa', 'DAWA'), sign(raw))).status, 403); // body changed after signing
  assert.equal(await count(), before);
});

test("signed text message is logged and answered in the farmer's language", async () => {
  const res = await post(inbound('254711000001', 'Nitumie dawa gani?'));
  assert.equal(res.status, 200);
  await settled();
  const { rows } = await pool.query(`SELECT * FROM messages WHERE channel='whatsapp' AND farmer_id=$1 ORDER BY created_at`, [A.ids.farmer]);
  const inRow = rows.find((r) => r.direction === 'in');
  const outRow = rows.find((r) => r.direction === 'out');
  assert.equal(inRow.body, 'Nitumie dawa gani?');
  assert.equal(inRow.status, 'received');
  assert.equal(inRow.from_addr, '+254711000001');
  assert.equal(outRow.status, 'logged');
  assert.equal(outRow.to_addr, '+254711000001');
  assert.equal(outRow.body, answer('Nitumie dawa gani?', 'sw'));
  assert.match(outRow.body, /PCPB/);
});

test('unknown sender is logged, not answered', async () => {
  const res = await post(inbound('254799999999', 'hello'));
  assert.equal(res.status, 200);
  await settled();
  const { rows } = await pool.query(`SELECT * FROM messages WHERE channel='whatsapp' AND from_addr='+254799999999'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].farmer_id, null);
  const { rows: out } = await pool.query(`SELECT * FROM messages WHERE channel='whatsapp' AND to_addr='+254799999999'`);
  assert.equal(out.length, 0);
});

test('the same message id delivered twice is handled once', async () => {
  const raw = inbound('254711000001', 'mrl ni nini', 'wamid.DUP1');
  await post(raw); await post(raw);
  await settled();
  const { rows } = await pool.query(`SELECT count(*)::int n FROM messages WHERE channel='whatsapp' AND provider_id='wamid.DUP1'`);
  assert.equal(rows[0].n, 1);
});

test('assistant fallback keeps current answers', () => {
  assert.equal(answer('when to spray?', 'en'), 'Only use PCPB-registered pesticides. Always observe the Pre-Harvest Interval (PHI) before harvesting.');
  assert.equal(answer('MRL limits', 'en'), 'MRL is the Maximum Residue Level allowed. Follow label rates and PHI to stay compliant.');
  assert.match(answer('eudr rules', 'en'), /EUDR requires proof/);
  assert.equal(answer('habari', 'sw'), 'Asante kwa swali lako. Tafadhali wasiliana na afisa wako wa shamba kwa ushauri zaidi.');
});
