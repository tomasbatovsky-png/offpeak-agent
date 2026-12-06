import test from 'node:test';
import assert from 'node:assert/strict';
import { isInWindow, activeWindow, windowEnd, providerAvailability, markExhausted, countTask } from '../src/capacity.js';

const fri = { days: ['fri'], from: '22:30', to: '02:00' };
const date = s => new Date(s);
const windows = [fri];
const cfg = { providers: { codex: { windows, enabled: true, maxTasksPerWindow: 1 } } };
test('local weekday, inclusive minute, overnight start date and exclusive end', () => {
  const saturday = date('2026-12-05T02:00:59');
  assert.equal(isInWindow({ ...fri, from: '01:00' }, saturday), false);
  assert.equal(isInWindow({ ...fri, from: '10:00', to: '12:00' }, date('2026-12-04T11:00')), true);
  assert.equal(isInWindow(fri, date('2026-12-04T22:29')), false);
  assert.equal(isInWindow(fri, date('2026-12-05T02:01')), false);
  assert.deepEqual(activeWindow({ windows }, saturday), { index: 0, key: '0@2026-12-04' });
  assert.equal(+windowEnd(fri, saturday), +date('2026-12-05T02:01'));
});
test('month tail covers leap February and a single occurrence through month end; always covers today', () => {
  for (const [year, day] of [[2028, 27], [2027, 26]]) {
    const win = { lastDaysOfMonth: 3 };
    const now = new Date(year, 1, day, 3);
    assert.equal(isInWindow(win, new Date(year, 1, day - 1)), false);
    assert.equal(activeWindow({ windows: [win] }, now).key, '0@' + year + '-02-' + day);
    assert.equal(+windowEnd(win, now), +new Date(year, 2, 1));
    assert.equal(isInWindow({ always: true }, now), true);
  }
});
test('exhaustion and quota survive force; counts renew with window occurrence', () => {
  const state = { exhausted: {}, windowCounts: {} };
  const now = date('2026-12-04T23:00'), later = date('2026-12-11T23:00');
  const avail = (time, opts) => providerAvailability('codex', cfg, state, time, opts);
  countTask(state, 'codex', cfg, now);
  assert.equal(avail(now, { ignoreWindows: true }).reason, 'window-quota-reached');
  assert.equal(avail(later).ok, true);
  markExhausted(state, 'codex', cfg, now);
  assert.equal(state.exhausted.codex.until, windowEnd(fri, now).toISOString());
  assert.match(avail(now, { ignoreWindows: true }).reason, /^exhausted-until-/);
  const outside = date('2026-12-05T12:00');
  assert.equal(avail(outside).reason, 'outside-window');
  markExhausted(state, 'codex', cfg, outside);
  assert.equal(Date.parse(state.exhausted.codex.until) - outside, 5 * 3600000);
});
