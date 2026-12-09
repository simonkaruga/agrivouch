import { test } from 'node:test';
import assert from 'node:assert/strict';
import { day } from '../src/documents/auditPack.js';

test('audit pack prints Kenyan calendar days, matching the PHI the system computed', () => {
  assert.equal(day('2026-03-04T22:30:00Z'), '2026-03-05'); // 01:30 EAT on 5 March
  assert.equal(day('2026-03-05'), '2026-03-05');           // DATE columns pass through
  assert.equal(day(null), '—');
});
