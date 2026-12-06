import test from 'node:test';
import assert from 'node:assert/strict';
import { stateOf, transition, LABEL_DEFS } from '../src/labels.js';

test('most advanced state wins; flags alone have no state', () => {
  assert.equal(stateOf({ labels: ['op:review', 'op:approved', 'op:rush'] }), 'op:review');
  assert.equal(stateOf({ labels: ['op:deliver'] }), null);
  assert.equal(LABEL_DEFS.length, 12);
});
test('transition changes all conflicting state labels in exactly one edit', async () => {
  const calls = [];
  const issue = { number: 7, labels: ['op:quoted', 'op:new', 'op:rush'] };
  await transition({ setLabels: (...args) => calls.push(args) }, issue, 'op:approved');
  assert.deepEqual(calls, [[7, { add: ['op:approved'], remove: ['op:quoted', 'op:new'] }]]);
});

test('mixed prefixes share precedence and transitions replace legacy states and flags in one edit', async () => {
  const issue = { number:9, labels:['op:new', 'sw:quoted', 'sw:rush', 'op:rush', 'sw:needs-human', 'customer'] };
  assert.equal(stateOf(issue), 'op:quoted');
  const calls = [];
  await transition({setLabels:(...args) => calls.push(args)}, issue, 'op:approved', ['sw:deliver']);
  assert.equal(calls.length, 1);
  const [number, {add, remove}] = calls[0];
  assert.equal(number, 9);
  assert.deepEqual(remove.sort(), ['op:new', 'sw:needs-human', 'sw:quoted', 'sw:rush']);
  assert.ok(add.includes('op:approved') && add.includes('op:needs-human'));
  assert.ok(add.every(l => l.startsWith('op:')));
  assert.deepEqual(issue.labels.sort(), ['customer', 'op:approved', 'op:deliver', 'op:needs-human', 'op:rush']);
});
