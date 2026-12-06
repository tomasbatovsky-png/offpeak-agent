import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runOnce, runLoop } from '../src/runner.js';
import { manualReviewFixture as fixture } from './fakes.js';

test('one pass triages, handles reply, and resets interrupted work under the lock', async t => {
  const d = fixture(t, { labels: ['op:working'] });
  d.gh.issues.push({ ...d.issue(), number: 2, labels: ['op:new'] },
    { ...d.issue(), number: 3, labels: ['op:needs-info'], comments: [{ author: 'client', body: 'PDF' }] });
  await runOnce(d);
  assert.equal(d.state(), 'op:review');
  assert.equal(d.gh.find(2).labels[0], 'op:quoted'); assert.equal(d.gh.find(3).labels[0], 'op:quoted');
  assert.ok(d.issue().comments.some(c => c.body.includes('interrupted')));
  d.store.acquireLock()();
});
test('rush then oldest first, only filters every stage, pass respects task limit', async t => {
  const d = fixture(t, { labels: ['op:approved'] });
  d.gh.issues.push({ ...d.issue(), number: 2, labels: ['op:approved','op:rush'], createdAt: '2026-03-01' },
    { ...d.issue(), number: 3, labels: ['op:approved','op:rush'], createdAt: '2026-02-01' });
  await runOnce(d); assert.equal(d.git.published[0].issue.number, 3);
  assert.equal(d.gh.find(2).labels[0], 'op:approved');
  await runOnce(d, { only: 1 }); assert.equal(d.git.published[1].issue.number, 1);
});
test('force bypasses calendar only, preserves exhaustion', async t => {
  const d = fixture(t, { labels: ['op:approved'] }); d.cfg.roles.execute = ['codex'];
  for (const p of Object.values(d.cfg.providers)) p.windows = [];
  await runOnce(d); assert.equal(d.state(), 'op:approved'); assert.equal(d.calls.length, 0);
  const state = d.store.loadState(); state.exhausted.codex = { until: new Date(+d.now() + 3600000).toISOString() };
  d.store.saveState(state);
  await runOnce(d, { force: true }); assert.equal(d.calls.length, 0);
  d.store.saveState({ exhausted: {}, windowCounts: {} }); await runOnce(d, { force: true });
  assert.equal(d.state(), 'op:review');
});
test('a provider window closing between plan and execute defers without spending', async t => {
  const d = fixture(t, { labels: ['op:approved'] });
  let time = d.now(); d.now = () => time;
  d.cfg.providers.codex.windows = [{ days: ['fri'], from: '12:00', to: '12:00' }];
  const run = d.providers.claude.run;
  d.providers.claude.run = async opts => { const r = await run(opts); time = new Date(+time + 61000); return r; };
  await runOnce(d);
  assert.deepEqual(d.calls.map(c => c.role), ['plan']); assert.equal(d.state(), 'op:approved');
});
test('dry-run traverses all stages with no GitHub, Git, workspace, store or provider writes', async t => {
  const d = fixture(t);
  d.gh.issues.push({ ...d.issue(), number: 2, labels: ['op:approved'] },
    { ...d.issue(), number: 3, labels: ['op:review','op:deliver'] });
  d.cfg.runner.dryRun = true;
  await runOnce(d); assert.deepEqual(d.gh.writes, []); assert.deepEqual(d.git.published, []);
  assert.deepEqual(d.calls, []); assert.deepEqual(d.store.readLedger(), []);
  assert.equal(fs.existsSync(d.cfg.workspace.root), false);
  assert.equal(fs.existsSync(path.join(d.dir,'state')), false);
  assert.match(d.logs.join('\n'), /triage/); assert.match(d.logs.join('\n'), /execute/);
});
test('one broken issue is ledgered, next proceeds; conflicting state labels honor precedence', async t => {
  const d = fixture(t);
  d.gh.issues.push({ ...d.issue(), number: 2, labels: ['op:new','op:approved'] });
  const get = d.gh.getIssue.bind(d.gh);
  d.gh.getIssue = async n => { if (n === 1) throw new Error('one failed'); return get(n); };
  await runOnce(d);
  assert.ok(d.ledger('event').some(e => e.issue === 1 && e.message.includes('one failed')));
  assert.equal(d.gh.find(2).labels[0], 'op:review');
});
test('loop sleeps between passes and forwards force', async t => {
  const d = fixture(t, { labels: ['op:approved'] });
  for (const p of Object.values(d.cfg.providers)) p.windows = [];
  d.sleep = async ms => { assert.equal(ms, 120000); throw new Error('end test'); };
  await assert.rejects(runLoop(d, { intervalMinutes: 2, force: true }), /end test/);
  assert.equal(d.state(), 'op:review');
});

test('a pass completes an interrupted delivery close without billing or commenting twice', async t => {
  const d = fixture(t, { labels: ['op:delivered'],
    comments: [{ author: 'owner', body: '<!-- sparework:delivered -->\nDoručené' }] });
  d.store.appendLedger({ kind: 'delivered', issue: 1, price: 15, currency: 'EUR' });
  await runOnce(d);
  assert.equal(d.issue().state, 'CLOSED'); assert.equal(d.ledger('delivered').length, 1);
  assert.deepEqual(d.gh.writes, [['close',1]]); assert.equal(d.calls.length, 0);
});

test('the queue discovers legacy issues and charges the rush price before replacing their labels', async t => {
  const d = fixture(t, {labels:['sw:new', 'sw:rush', 'customer']});
  await runOnce(d);
  assert.deepEqual(d.issue().labels.sort(), ['customer','op:quoted','op:rush']);
  assert.equal(d.ledger('quote')[0].price, Math.round(d.cfg.pricing.sizes.S * d.cfg.pricing.rushMultiplier));
  assert.match(d.issue().comments[0].body, /^<!-- offpeak:triage -->[\s\S]*<!-- offpeak:data /);
});
