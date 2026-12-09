import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerifyCache } from '../src/ledger/verifyCache.js';

function harness() {
  const st = { calls: 0, head: { seq: 5, hash: 'h5' }, t: 0, result: { valid: true } };
  const cache = createVerifyCache({
    verify: async () => { st.calls++; return st.result; },
    head: async () => st.head,
    ttlMs: 600_000, now: () => st.t,
  });
  return { st, cache };
}

test('repeat scans reuse the verification while the ledger head is unchanged', async () => {
  const { st, cache } = harness();
  await cache('org'); await cache('org'); await cache('org');
  assert.equal(st.calls, 1);
});

test('a new event re-verifies', async () => {
  const { st, cache } = harness();
  await cache('org');
  st.head = { seq: 6, hash: 'h6' };
  await cache('org');
  assert.equal(st.calls, 2);
});

test('the cached result expires so in-place tampering is caught within the TTL', async () => {
  const { st, cache } = harness();
  await cache('org');
  st.result = { valid: false }; st.t = 600_001;
  assert.equal((await cache('org')).valid, false);
});

test('orgs are cached separately', async () => {
  const { st, cache } = harness();
  await cache('a'); await cache('b');
  assert.equal(st.calls, 2);
});
