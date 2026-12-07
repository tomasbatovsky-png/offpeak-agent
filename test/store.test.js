import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createStore, LockedError } from '../src/store.js';

test('atomic state, ordered JSONL ledger and stale lock ownership', t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'sw-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let clock = new Date('2026-01-01T10:00:00Z');
  let alive = true;
  const store = createStore({ dir, now: () => clock, pidAlive: () => alive });
  const state = store.loadState();
  assert.deepEqual(state, { paused: {}, exhausted: {}, windowCounts: {} });
  state.windowCounts.a = 1;
  store.saveState(state);
  assert.deepEqual(store.loadState(), state);
  assert.deepEqual(store.readLedger(), []);
  store.appendLedger({ kind: 'event', issue: 1, message: 'two\nlines' });
  assert.equal(store.readLedger()[0].ts, clock.toISOString());
  const release = store.acquireLock();
  assert.throws(() => store.acquireLock(), LockedError);
  clock = new Date(+clock + 3 * 3600000 + 1);
  assert.throws(() => store.acquireLock(), LockedError);
  store.heartbeat();
  const lock = path.join(dir, 'run.lock');
  const owner = JSON.parse(fs.readFileSync(lock));
  assert.equal(owner.heartbeatAt, clock.toISOString());
  // A dead owner on another computer (a shared state folder) is reclaimed only by time.
  fs.writeFileSync(lock, JSON.stringify({ ...owner, host: 'other-computer' }));
  alive = false;
  clock = new Date(+clock + 55 * 60000);
  assert.throws(() => store.acquireLock(40), LockedError);
  clock = new Date(+clock + 1);
  fs.writeFileSync(lock + '.' + Date.parse(owner.startedAt), JSON.stringify(owner));
  const release2 = store.acquireLock(40);
  release();
  assert.throws(() => store.acquireLock(), LockedError);
  release2();
  store.acquireLock()();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['ledger.jsonl', 'state.json']);
});
test('default store moves the complete legacy directory once and preserves both when the destination exists', t => {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), 'offpeak-migration-'));
  t.after(() => fs.rmSync(cwd, { recursive:true, force:true }));
  const legacy = path.join(cwd, '.sparework'), current = path.join(cwd, '.offpeak');
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, 'ledger.jsonl'), '{"issue":12}\n');
  fs.writeFileSync(path.join(legacy, 'run.lock'), 'old lock');
  const notices = [];
  const options = { cwd, env:{}, log:msg => notices.push(msg) };
  const store = createStore(options);
  assert.ok(!fs.existsSync(legacy));
  assert.deepEqual(store.readLedger(), [{issue:12}]);
  assert.equal(fs.readFileSync(path.join(current, 'run.lock'), 'utf8'), 'old lock');
  assert.equal(notices.length, 1);
  fs.mkdirSync(legacy);
  createStore(options);
  assert.ok(fs.existsSync(legacy));
  assert.equal(notices.length, 1);
});

test('OFFPEAK_HOME takes precedence over SPAREWORK_HOME and both bypass default migration', t => {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), 'offpeak-homes-'));
  t.after(() => fs.rmSync(cwd, { recursive:true, force:true }));
  fs.mkdirSync(path.join(cwd, '.sparework'));
  const env = { SPAREWORK_HOME:path.join(cwd,'old-home') };
  createStore({cwd, env}).appendLedger({ issue:1 });
  env.OFFPEAK_HOME = path.join(cwd, 'new-home');
  createStore({cwd, env}).appendLedger({ issue:2 });
  for (const [dir, issue] of [[env.SPAREWORK_HOME,1], [env.OFFPEAK_HOME,2]]) {
    assert.deepEqual(createStore({dir}).readLedger().map(e => e.issue), [issue]);
  }
  assert.ok(fs.existsSync(path.join(cwd, '.sparework')));
  assert.ok(!fs.existsSync(path.join(cwd, '.offpeak')));
});

test('read-only access to fresh home creates no files', t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'sw-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStore({ dir: path.join(dir, 'missing') });
  store.loadState();
  store.readLedger();
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('an empty v1 guard cannot strand a dead legacy owner; live lock and guard PIDs are protected', t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'sw-legacy-lock-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const clock = new Date('2026-03-01T10:00:00Z');
  const store = createStore({dir, now:() => clock, pidAlive:pid => pid === 20});
  const lock = path.join(dir,'run.lock'), startedAt = new Date(+clock-7200000).toISOString();
  const guard = lock + '.' + Date.parse(startedAt);
  fs.writeFileSync(lock,JSON.stringify({pid:10,startedAt}));
  fs.writeFileSync(guard,'');
  store.acquireLock(40)();
  fs.writeFileSync(lock,JSON.stringify({pid:10,startedAt,heartbeatAt:startedAt}));
  fs.writeFileSync(guard,JSON.stringify({pid:20,startedAt,heartbeatAt:startedAt}));
  assert.throws(() => store.acquireLock(40),LockedError);
});
