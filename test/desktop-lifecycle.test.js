import test from 'node:test';
import assert from 'node:assert/strict';
import { createLifecycle, pauseAgent, waitIdle } from '../desktop/src/lifecycle.js';
import { bearerFingerprint, resolveBearer } from '../desktop/src/bearer.js';

/** A waitIdle whose answers the test releases one by one. */
function gate() {
  const waiting = [];
  return { waiting, wait: () => new Promise(resolve => waiting.push(resolve)), open: (idle = true) => waiting.shift()(idle) };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('a newer restart wins over a pending stop: re-completing setup leaves the agent running', async () => {
  const idle = gate();
  const calls = [];
  let complete = false;
  const life = createLifecycle({ waitIdle: idle.wait, stopAll: async () => { calls.push('stop'); }, start: () => calls.push('start'),
    isComplete: () => complete });
  const stopping = life.stopIfIncomplete();
  await tick();
  // Meanwhile the seller enrolls at the new hub and finishes setup again.
  complete = true;
  const restarting = life.restart();
  await tick();
  idle.open(); idle.open();
  assert.equal(await stopping, 'superseded');
  assert.equal(await restarting, 'restarted');
  assert.deepEqual(calls, ['stop', 'start']);
});

test('a stop still happens when setup stays incomplete, and is skipped if setup was completed meanwhile', async () => {
  const idle = gate();
  const calls = [];
  let complete = false;
  const life = createLifecycle({ waitIdle: idle.wait, stopAll: async () => { calls.push('stop'); }, start: () => calls.push('start'),
    isComplete: () => complete });
  let pending = life.stopIfIncomplete();
  await tick(); idle.open();
  assert.equal(await pending, 'stopped');
  pending = life.stopIfIncomplete();
  await tick(); complete = true; idle.open();
  assert.equal(await pending, 'superseded');
  assert.deepEqual(calls, ['stop']);
});

test('restart waits through idle timeouts and never stops a busy agent', async () => {
  const idle = gate();
  const calls = [];
  const life = createLifecycle({ waitIdle: idle.wait, stopAll: async () => { calls.push('stop'); }, start: () => calls.push('start'),
    isComplete: () => true });
  const pending = life.restart();
  await tick(); idle.open(false);
  await tick(); idle.open(false);
  assert.deepEqual(calls, []);
  await tick(); idle.open(true);
  assert.equal(await pending, 'restarted');
  assert.deepEqual(calls, ['stop', 'start']);
});

test('waitIdle needs a fresh snapshot without a running pass; a missing dashboard is never taken as idle; it times out', async () => {
  let clock = 0;
  const sleep = async ms => { clock += ms; };
  const states = [null, { runner: { locked: true } }, { runner: { locked: false } }];
  assert.equal(await waitIdle({ fetchState: async () => states.shift(), sleep, now: () => clock, timeoutMs: 60000, interval: 5000 }), true);
  assert.equal(clock, 10000);
  clock = 0;
  assert.equal(await waitIdle({ fetchState: async () => null, sleep, now: () => clock, timeoutMs: 20000, interval: 5000 }), false);
});

test('pause holds the providers, records them and stops the runner once idle', async () => {
  const actions = [], calls = [];
  const result = await pauseAgent({ isPaused: () => true, fetchState: async () => ({ providers: [{ name: 'codex', paused: false },
    { name: 'claude', paused: true }] }), act: async (action, name) => { actions.push([action, name]); return true; },
  record: names => calls.push(['record', names]), waitIdle: async () => true, stopRunner: async () => calls.push('stop') });
  assert.equal(result, 'stopped');
  assert.deepEqual(actions, [['pause', 'codex']]);
  assert.deepEqual(calls, [['record', ['codex']], 'stop']);
});

test('a quick resume during pause gives the providers back and records nothing; a dashboard that stays down never kills the runner', async () => {
  let paused = true;
  const actions = [], calls = [];
  const result = await pauseAgent({ isPaused: () => paused, fetchState: async () => ({ providers: [{ name: 'codex', paused: false }] }),
    act: async (action, name) => { actions.push([action, name]); paused = false; return true; },
    record: names => calls.push(['record', names]), waitIdle: async () => true, stopRunner: async () => calls.push('stop') });
  assert.equal(result, 'resumed');
  assert.deepEqual(actions, [['pause', 'codex'], ['resume', 'codex']]);
  assert.deepEqual(calls, []);
  let waits = 0;
  paused = true;
  const down = await pauseAgent({ isPaused: () => paused, fetchState: async () => null, act: async () => false,
    record: () => {}, waitIdle: async () => { if (++waits === 3) paused = false; return false; }, stopRunner: async () => calls.push('stop') });
  assert.equal(down, 'resumed');
  assert.deepEqual(calls, []);
});

test('an environment bearer is used only if it is the one issued for the configured hub', () => {
  const issued = 'bearer_test_hub_a_123456';
  const fingerprint = bearerFingerprint(issued);
  assert.match(fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(fingerprint.includes(issued), false);
  assert.deepEqual(resolveBearer({ stored: 'stored_value', envValue: issued, fingerprint }), { bearer: 'stored_value', mismatch: false });
  assert.deepEqual(resolveBearer({ stored: null, envValue: issued, fingerprint }), { bearer: issued, mismatch: false });
  assert.deepEqual(resolveBearer({ stored: null, envValue: 'bearer_test_hub_b_999999', fingerprint }), { bearer: null, mismatch: true });
  assert.deepEqual(resolveBearer({ stored: null, envValue: issued, fingerprint: '' }), { bearer: null, mismatch: true });
  assert.deepEqual(resolveBearer({ stored: null, envValue: undefined, fingerprint }), { bearer: null, mismatch: false });
});
