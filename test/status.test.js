import test from 'node:test';
import assert from 'node:assert/strict';
import { statusReport, formatStatus } from '../src/status.js';
import { fixture } from './fakes.js';

test('status counts each open issue once and keeps money in separate currencies', async t => {
  const d = fixture(t, { labels: ['op:new','op:quoted'] });
  for (const [kind, price, currency] of [['quote',40,'EUR'],['quote',9,'USD'],['delivered',20,'EUR']]) {
    d.store.appendLedger({ kind, issue: 1, price, currency });
  }
  const r = await statusReport(d);
  assert.equal(r.counts['op:new'], 0); assert.equal(r.counts['op:quoted'], 1);
  assert.deepEqual(r.quoted, { EUR: 40, USD: 9 }); assert.deepEqual(r.delivered, { EUR: 20 });
  assert.equal(r.providers.codex.ok, true); assert.equal(r.github.ok, true);
  assert.match(formatStatus(r), /40 EUR/);
});
test('offline status still reports local capacity and ledger; queue counts are unknown', async t => {
  const d = fixture(t);
  d.gh.listIssues = async () => { throw new Error('gh unavailable'); };
  const r = await statusReport(d);
  assert.equal(r.github.ok, false); assert.equal(r.counts, null);
  assert.equal(r.providers.claude.ok, true); assert.match(formatStatus(r), /gh unavailable/);
});
