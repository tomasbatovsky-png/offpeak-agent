import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPolicy } from '../src/policy.js';

test('policy enforces maximum length, case-insensitive patterns and acceptance', () => {
  const cfg = { policy: { maxTaskChars: 10, blockedPatterns: ['phish'] } };
  assert.equal(checkPolicy('x'.repeat(11), cfg).ok, false);
  assert.match(checkPolicy('PHISH', cfg).reason, /phish/);
  assert.equal(checkPolicy('x'.repeat(10), cfg).ok, true);
});
