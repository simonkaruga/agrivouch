import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertTestDatabase } from './helpers/guard.js';

test('destructive test setup refuses any database not named *_test', () => {
  assert.throws(() => assertTestDatabase('agrivouch'), /Refusing to reset/);
  assert.throws(() => assertTestDatabase('agrivouch_testing'), /Refusing to reset/);
  assert.doesNotThrow(() => assertTestDatabase('agrivouch_test'));
});
