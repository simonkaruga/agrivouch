import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
process.env.LEDGER_SIGNING_KEY ||= 'test-ledger-key';
const { resetTestDb, pool } = await import('./helpers/db.js');
const { request, loginAs } = await import('./helpers/app.js');
const { seedOrg, seedRulePacks } = await import('../src/db/fixtures.js');

let A, B, h;
const binary = (res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date()); // Kenyan calendar day
const period = `from=2026-01-01&to=${today}`;

/** Minimal reader for the zip we write: returns { name: text } using the central directory. */
function unzip(buf) {
  const out = {};
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString();
    const lnlen = buf.readUInt16LE(local + 26);
    const lelen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lnlen + lelen, local + 30 + lnlen + lelen + csize);
    out[name] = (method === 8 ? inflateRawSync(data) : data).toString();
    p += 46 + nlen + elen + clen;
  }
  return out;
}

before(async () => {
  await resetTestDb();
  await seedRulePacks(pool);
  A = await seedOrg(pool, { name: 'NHTS A', adminEmail: 'nhtsa@test.local', password: 'Password1!' });
  B = await seedOrg(pool, { name: 'NHTS B', adminEmail: 'nhtsb@test.local', password: 'Password1!' });
  h = { Authorization: `Bearer ${A.adminToken}` };
  await pool.query(`UPDATE consignments SET destination_country='NL', flight_ref='KQ112', departure_at=NOW() WHERE id=$1`, [A.ids.consignment]);
  await request().post('/api/farm-ops/applications').set(h).send({ crop_cycle_id: A.ids.cycle, input_id: A.ids.input, applied_at: new Date().toISOString() });
});
after(() => pool.end());

test('nhts export contains farms, harvests and dispatches for period', async () => {
  const res = await request().get(`/api/export-docs/nhts?${period}`).set(h);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.export;
  assert.equal(d.farms.length, 1);
  assert.equal(d.farms[0].county, 'Kirinyaga');
  assert.equal(d.farms[0].land_evidence, 'chiefs_letter');
  assert.equal(d.farms[0].plot_area_ha, 0.5);
  assert.ok(d.harvests.length >= 1);
  assert.ok(d.production.length >= 1);
  assert.ok(d.production[0].sprays.some((s) => s.verdict), 'sprays carry verdicts');
  assert.ok(d.lots.some((l) => l.lot_code.startsWith('LOT-')));
  const disp = d.dispatches.find((x) => x.flight_ref === 'KQ112');
  assert.equal(disp.destination_country, 'NL');
  assert.ok(disp.lots.length >= 1);
  assert.ok(!JSON.stringify(d).includes('+254'), 'no farmer phone numbers in the government file');
});

test('nhts export carries interim notice', async () => {
  const res = await request().get(`/api/export-docs/nhts?${period}`).set(h);
  assert.equal(res.body.export.format, 'agrivouch-nhts-interim-v1');
  assert.equal(res.body.export.notice, 'Agrivouch interim format: AFA specification pending');
  const zip = await request().get(`/api/export-docs/nhts?${period}&format=zip`).set(h).buffer(true).parse(binary);
  assert.equal(zip.status, 200);
  assert.equal(zip.headers['content-type'], 'application/zip');
  const files = unzip(zip.body);
  assert.deepEqual(Object.keys(files).sort(), ['README.txt', 'dispatches.csv', 'farms.csv', 'harvests.csv', 'lots.csv', 'production.csv']);
  assert.match(files['README.txt'], /Agrivouch interim format: AFA specification pending/);
  assert.match(files['farms.csv'].split('\n')[0], /^farm_ref,/);
  assert.equal(createHash('sha256').update(zip.body).digest('hex'), zip.headers['x-document-sha256']);
});

test('generating export records submission as generated', async () => {
  const res = await request().get(`/api/export-docs/nhts?${period}`).set(h);
  const sub = res.body.submission;
  assert.equal(sub.status, 'generated');
  assert.match(sub.file_sha256, /^[0-9a-f]{64}$/);
  assert.equal(sub.record_counts.farms, 1);
  const ev = await pool.query(`SELECT payload FROM events WHERE type='nhts.export_generated' AND entity_id=$1`, [sub.id]);
  assert.equal(ev.rows[0].payload.sha256, sub.file_sha256);
  const list = await request().get('/api/export-docs/nhts/submissions').set(h);
  const listed = list.body.find((s) => s.id === sub.id);
  assert.ok(listed);
  // DATE columns come back as the calendar day requested, never shifted by timezone
  const q = new URLSearchParams(period);
  assert.equal(sub.period_from, q.get('from'));
  assert.equal(listed.period_to, q.get('to'));
});

test('status changes only via patch and are ledgered', async () => {
  const { body: { submission } } = await request().get(`/api/export-docs/nhts?${period}`).set(h);
  const bad = await request().patch(`/api/export-docs/nhts/submissions/${submission.id}`).set(h).send({ status: 'generated' });
  assert.equal(bad.status, 422);
  const ok = await request().patch(`/api/export-docs/nhts/submissions/${submission.id}`).set(h).send({ status: 'submitted', reference: 'AFA-2026-001', notes: 'Uploaded via portal' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, 'submitted');
  assert.equal(ok.body.reference, 'AFA-2026-001');
  const ev = await pool.query(`SELECT payload FROM events WHERE type='nhts.status_changed' AND entity_id=$1`, [submission.id]);
  assert.deepEqual([ev.rows[0].payload.from, ev.rows[0].payload.to], ['generated', 'submitted']);
  const fo = await loginAs('field_officer', A.orgId);
  const denied = await request().patch(`/api/export-docs/nhts/submissions/${submission.id}`).set({ Authorization: `Bearer ${fo.token}` }).send({ status: 'acknowledged' });
  assert.equal(denied.status, 403);
});

test('nhts export is org scoped', async () => {
  const res = await request().get(`/api/export-docs/nhts?${period}`).set(h);
  const text = JSON.stringify(res.body);
  for (const id of [B.ids.farm, B.ids.lot, B.ids.consignment, B.ids.harvest]) assert.ok(!text.includes(id));
  const { body: { submission } } = res;
  const other = await request().patch(`/api/export-docs/nhts/submissions/${submission.id}`).set({ Authorization: `Bearer ${B.adminToken}` }).send({ status: 'submitted' });
  assert.equal(other.status, 404);
  const badPeriod = await request().get('/api/export-docs/nhts?from=2026-02-30').set(h);
  assert.equal(badPeriod.status, 422);
});
