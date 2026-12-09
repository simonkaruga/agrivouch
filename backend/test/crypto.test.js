import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
process.env.DATA_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
const { encrypt, decrypt } = await import('../src/lib/crypto.js');

test('crypto roundtrip', () => {
  const t = encrypt('12345678');
  assert.match(t, /^v1:/);
  assert.notEqual(encrypt('12345678'), t, 'random IV each time');
  assert.equal(decrypt(t), '12345678');
});

test('tampered ciphertext throws', () => {
  const parts = encrypt('12345678').split(':');
  const ct = Buffer.from(parts[3], 'base64'); ct[0] ^= 1; parts[3] = ct.toString('base64');
  assert.throws(() => decrypt(parts.join(':')));
});
