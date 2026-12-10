import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
process.env.USSD_CALLBACK_KEY = 'ussd-test-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');

let A;
const PHONE = '+254711000001'; // every seeded farmer uses this number
before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'Ussd Exporter A', adminEmail: 'ua@test.local', password: 'Password1!' });
});
after(() => pool.end());

const dial = (text, { phone = PHONE, key = 'ussd-test-key', session = 'S1' } = {}) =>
  request().post(`/api/channels/ussd?key=${key}`).type('form')
    .send({ sessionId: session, serviceCode: '*384*1#', phoneNumber: phone, text });

test('wrong key is 403', async () => {
  const res = await dial('', { key: 'nope' });
  assert.equal(res.status, 403);
});

test('unknown phone gets not registered', async () => {
  const res = await dial('', { phone: '+254799999999' });
  assert.equal(res.status, 200);
  assert.match(res.text, /^END /);
  assert.match(res.text, /Number not registered/);
  assert.match(res.text, /Namba haijasajiliwa/);
});

test('root menu in Swahili by default', async () => {
  const res = await dial('');
  assert.equal(res.type, 'text/plain');
  assert.equal(res.text, 'CON Agrivouch\n1. Rekodi zangu\n2. Mzigo na malipo ya mwisho\n3. Kagua dawa\n4. Idhini\n5. Kiswahili/English');
});

test('1 shows last sprays', async () => {
  const res = await dial('1');
  assert.match(res.text, /^END /);
  assert.match(res.text, /abamectin/);
});

test('2 shows last delivery', async () => {
  const res = await dial('2');
  assert.match(res.text, /^END /);
  assert.match(res.text, /RCP-/);
  assert.match(res.text, /100/);
});

test('3 asks for a product, 3*chlorpyrifos is red for EU french beans', async () => {
  assert.match((await dial('3')).text, /^CON /);
  const res = await dial('3*chlorpyrifos');
  assert.match(res.text, /^END /);
  assert.match(res.text, /HATARI/);
  assert.match(res.text, /chlorpyrifos/i);
});

test('4*1 revokes public profile and is ledgered', async () => {
  await pool.query(`INSERT INTO consents (farmer_id, granted_to, scope) VALUES ($1,$2,'public_profile')`, [A.ids.farmer, A.orgId]);
  assert.match((await dial('4')).text, /public_profile/);
  const res = await dial('4*1');
  assert.match(res.text, /^END /);
  const { rows } = await pool.query(`SELECT count(*)::int n FROM consents WHERE farmer_id=$1 AND scope='public_profile' AND is_active`, [A.ids.farmer]);
  assert.equal(rows[0].n, 0);
  const { rows: ev } = await pool.query(`SELECT payload FROM events WHERE type='consent.revoked' AND entity_id=$1 AND org_id=$2`, [A.ids.farmer, A.orgId]);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].payload.via, 'ussd');
  const { rows: still } = await pool.query(`SELECT count(*)::int n FROM consents WHERE farmer_id=$1 AND scope='records' AND is_active`, [A.ids.farmer]);
  assert.equal(still[0].n, 1);
});

test('5 switches language and later choices stay in that language', async () => {
  const res = await dial('5');
  assert.match(res.text, /^CON Agrivouch\n1\. My records/);
  const { rows: [f] } = await pool.query('SELECT language FROM farmers WHERE id=$1', [A.ids.farmer]);
  assert.equal(f.language, 'en');
  const next = await dial('5*3');
  assert.match(next.text, /^CON Enter/);
  const { rows: [g] } = await pool.query('SELECT language FROM farmers WHERE id=$1', [A.ids.farmer]);
  assert.equal(g.language, 'en'); // not toggled back
  await pool.query(`UPDATE farmers SET language='sw' WHERE id=$1`, [A.ids.farmer]);
});

test('every session hit is logged', async () => {
  await dial('2', { session: 'LOG1' });
  const { rows } = await pool.query(`SELECT * FROM messages WHERE channel='ussd' AND body='2' AND org_id=$1 ORDER BY created_at DESC LIMIT 1`, [A.orgId]);
  assert.equal(rows[0].direction, 'in');
  assert.equal(rows[0].status, 'received');
  assert.equal(rows[0].from_addr, PHONE);
  assert.equal(rows[0].farmer_id, A.ids.farmer);
  assert.match(rows[0].template, /RCP-/);
});

test('phone in two orgs must choose org', async () => {
  const B = await seedOrg(pool, { name: 'Ussd Exporter B', adminEmail: 'ub@test.local', password: 'Password1!' });
  await pool.query(`UPDATE delivery_receipts SET quantity_kg=777 WHERE id=$1`, [B.ids.receipt]);
  const root = await dial('');
  assert.match(root.text, /^CON /);
  assert.match(root.text, /Ussd Exporter A/);
  assert.match(root.text, /Ussd Exporter B/);
  assert.doesNotMatch(root.text, /RCP-|abamectin/);
  const menu = await dial('2');
  assert.match(menu.text, /^CON Agrivouch/);
  const res = await dial('2*2');
  assert.match(res.text, /777/);
});

test('rate limit buckets are per farmer phone for verified calls, per IP otherwise', async () => {
  const { ussdLimitKey } = await import('../src/modules/m18_portals/ussd.routes.js');
  process.env.USSD_CALLBACK_KEY ||= 'test-ussd-key';
  const key = process.env.USSD_CALLBACK_KEY;
  const at = (phoneNumber, k = key) => ({ ip: '52.48.1.10', query: { key: k }, body: { phoneNumber } });
  assert.notEqual(ussdLimitKey(at('+254711000001')), ussdLimitKey(at('+254722000002')), 'two farmers via the same AT address get separate buckets');
  assert.equal(ussdLimitKey(at('0711 000 001')), ussdLimitKey(at('+254711000001')), 'same phone, any format, same bucket');
  assert.equal(ussdLimitKey(at('+254711000001', 'wrong')), ussdLimitKey(at('+254722000002', 'wrong')), 'unverified calls share the IP bucket');
});
