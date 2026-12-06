import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { isInWindow } from '../src/capacity.js';

const root = new URL('../dashboard/', import.meta.url);
const demo = JSON.parse(await readFile(new URL('demo/snapshot.json', root), 'utf8'));
const files = ['00-core', '01-icons', '02-ui', '05-shell', '10-display', '20-overview', '30-tasks', '40-capacity', '97-demo'];
const sources = await Promise.all(files.map(name => readFile(new URL('src/js/' + name + '.js', root), 'utf8')));
const { VIEWS, capBand, capWeek, capSegments, chartLine, headHtml, swDemoApply, swMonthChart, swQuota, taskTable } = runInNewContext(
  sources.join('\n') + '\n;({ VIEWS, capBand, capWeek, capSegments, chartLine, headHtml, swDemoApply, swMonthChart, swQuota, taskTable })',
  { DEMO_SNAPSHOT: demo, document: { addEventListener() {} } });

test('the subtitle follows the title even when the detail header has a status badge', () => {
  const html = headHtml({ title: 'Skript', sub: 'Dielňa Brezový kruh', tag: '<span class="bdg">Ponuka</span>' });
  assert.match(html, /<h1>Skript<\/h1><div class="head-meta"><p>Dielňa Brezový kruh<\/p><span class="bdg">Ponuka/);
});

test('Codex week has seven labeled bands with a six-hour scale and one snapshot-time marker', () => {
  const codex = demo.providers.find(p => p.name === 'codex');
  const html = capWeek(codex, new Date(2026, 11, 11, 14, 30));
  const rows = Array.from(html.matchAll(/<th scope="row">([^<]+)<\/th>(.*?)<\/tr>/g),
    ([, day, band]) => [day, (band.match(/class="cap-band"/g) || []).length, band.includes('class="cap-segment"')]);
  assert.deepEqual(rows, ['po', 'ut', 'st', 'št', 'pi', 'so', 'ne'].map((day, i) => [day, 1, i >= 4]));
  assert.deepEqual(Array.from(html.matchAll(/<span>(\d\d)<\/span>/g), m => m[1]), ['00', '06', '12', '18', '24']);
  assert.equal((html.match(/class="cap-now"/g) || []).length, 1);
  assert.match(html, /class="cap-now" style="--start:870"/);
  assert.match(html, /pi[^<]*14:30/);
  assert.match(html.replace(/<[^>]+>/g, ''), /Koniec mesiaca: 29\.\s12\.\s2026 až 31\.\s12\.\s2026/);
});

test('November 30 is marked as month end in the row, accessible name and three-part legend', () => {
  const codex = demo.providers.find(p => p.name === 'codex');
  const html = capWeek(codex, new Date(2026, 11, 4));
  const monday = html.match(/<th scope="row">po<\/th>(.*?)<\/tr>/)[1];
  assert.match(monday, /class="cap-segment month-end"/);
  assert.doesNotMatch(monday, /class="cap-segment"/);
  assert.match(monday, /aria-label="[^"]*koniec mesiaca/i);
  assert.match(monday, />koniec mesiaca<\//);
  assert.equal((html.match(/class="cap-key\b/g) || []).length, 3);
  const friday = html.match(/<th scope="row">pi<\/th>(.*?)<\/tr>/)[1];
  assert.match(friday, /class="cap-segment"/);
  assert.doesNotMatch(friday, /month-end|koniec mesiaca/);
});

test('month end and a partial weekly window retain both meanings in the same daily band', () => {
  const date = new Date(2026, 10, 30, 12);
  const windows = [{ days: ['mon'], from: '09:00', to: '16:59' }, { lastDaysOfMonth: 1 }];
  for (const schedule of [windows, [...windows].reverse()]) {
    const band = capBand(schedule, date, date);
    assert.match(band, /class="cap-segment month-end"/);
    assert.match(band, /class="cap-segment" style="--start:540;--minutes:480"/);
    assert.match(band, /aria-label="[^"]*09:00[^"]*16:59/);
    assert.match(band, />koniec mesiaca</);
  }
});

test('bands match runner minutes across midnight, overlapping windows, leap month end and always-on schedules', () => {
  const windows = [{ days: ['sun'], from: '22:30', to: '02:00' },
    { days: ['mon'], from: '01:45', to: '02:20' }, { days: ['mon'], from: '06:07', to: '06:07' },
    { lastDaysOfMonth: 2 }];
  for (const schedule of [windows, [{ always: true }], []]) {
    for (let d = 25; d <= 30; d++) {
      const date = new Date(2024, 1, d);
      const { regular: ranges, monthEnd } = capSegments(schedule, date);
      assert.ok(ranges.every(([lo, hi], i) => lo < hi && (i === 0 || ranges[i - 1][1] < lo)));
      for (let minute = 0; minute < 1440; minute++) {
        date.setHours(0, minute);
        assert.equal(monthEnd || ranges.some(([lo, hi]) => minute >= lo && minute < hi),
          schedule.some(w => isInWindow(w, date)), date.toString());
      }
    }
  }
});

test('the task timetable and overview distinguish an unpriced task from a zero price', () => {
  const task = { ...demo.tasks[0], state: 'quoted' };
  const rows = [null, 0].map((price, i) => ({ ...task, number: 900 + i, price }));
  demo.tasks.push(...rows);
  try {
    for (const html of [taskTable(rows), VIEWS.prehlad().html]) {
      assert.match(html, /<span class="queue-price unpriced">bez ceny<\/span>/);
      assert.match(html, /<span class="queue-price num">0\s€<\/span>/);
    }
  } finally { demo.tasks.splice(-rows.length); }
});

test('overview renders one combined daily band and keeps provider quotas and task links', () => {
  const html = VIEWS.prehlad().html;
  assert.equal((html.match(/class="cap-band"/g) || []).length, 1);
  assert.equal((html.match(/class="cap-now"/g) || []).length, 1);
  assert.equal((html.match(/class="sw-quota"/g) || []).length, demo.providers.length + (demo.codexMeter ? 1 : 0));
  if (demo.codexMeter) assert.match(html, new RegExp('limit[^<]*</span><b class="num">' + demo.codexMeter.usedPercent));
  assert.match(html, /class="figures"/);
  assert.match(html, /href="#uloha\/12"/);
  assert.match(html, /Schváliť po platbe/);
  const table = VIEWS.ulohy().html;
  const headings = Array.from(table.matchAll(/<th\b[^>]*>([^<]+)<\/th>/g), m => m[1]);
  assert.deepEqual(headings.slice(0, 3), ['Cena', 'Názov', 'Stav']);
});

test('Kapacita teraz labels the combined band on a month-end Monday', () => {
  const generatedAt = demo.generatedAt;
  demo.generatedAt = new Date(2026, 10, 30, 12).toISOString();
  try {
    const html = VIEWS.prehlad().html;
    assert.match(html, /class="cap-segment month-end"/);
    assert.doesNotMatch(html, /class="cap-segment"/);
    assert.match(html, />koniec mesiaca<\//);
    assert.equal((html.match(/class="cap-key\b/g) || []).length, 3);
  } finally { demo.generatedAt = generatedAt; }
});

test('count axes use distinct equally spaced integers and cover every series', () => {
  for (const peak of [0, 1, 3, 6, 10, 37]) {
    const svg = chartLine({ labels: ['A', 'B'], series: [{ l: 'X', data: [0, 0] }, { l: 'Y', data: [0, peak] }] });
    const ticks = Array.from(svg.matchAll(/<text\b[^>]*text-anchor="end"[^>]*>(\d+)<\/text>/g), m => Number(m[1]));
    assert.equal(ticks[0], 0);
    const step = ticks[1] - ticks[0];
    assert.ok(step >= 1);
    assert.ok(ticks.every((value, index) => value === index * step));
    assert.ok(ticks.at(-1) >= peak);
    if (peak === 10) assert.deepEqual(ticks, [0, 2, 4, 6, 8, 10]);
  }
});

test('each month has two coloured bars and one label centred on the pair', () => {
  const svg = swMonthChart();
  const bars = Array.from(svg.matchAll(/<rect\b[^>]*>/g), ([rect]) => {
    const x = Number(/ x="([^"]+)"/.exec(rect)[1]);
    const width = Number(/ width="([^"]+)"/.exec(rect)[1]);
    return { x, width, colour: / fill="([^"]+)"/.exec(rect)[1] };
  });
  const labels = Array.from(svg.matchAll(/<text x="([^"]+)"[^>]*fill="var\(--mute\)"[^>]*>([^<]*)<\/text>/g));
  assert.equal(labels.length, demo.money.byMonth.length);
  assert.equal(bars.length, labels.length * 2);
  for (const [i, row] of demo.money.byMonth.entries()) {
    const [delivered, quoted] = bars.slice(2 * i, 2 * i + 2);
    assert.equal(delivered.colour, 'var(--accent-edge)');
    assert.equal(quoted.colour, 'var(--chart-secondary)');
    const gap = quoted.x - (delivered.x + delivered.width);
    assert.ok(gap >= 0);
    const next = bars[2 * i + 2];
    if (next) assert.ok(next.x - (quoted.x + quoted.width) > gap);
    const [, labelX, label] = labels[i];
    const [year, month] = row.month.split('-').map(Number);
    assert.equal(label, new Date(year, month - 1, 1).toLocaleDateString('sk-SK', { month: 'short', year: 'numeric' }));
    assert.ok(Math.abs(Number(labelX) - (delivered.x + quoted.x + quoted.width) / 2) < 0.1);
  }
});

test('quota bars use the accent tone only for available providers', () => {
  const quota = { windowTasks: 5, maxTasksPerWindow: 20 };
  assert.match(swQuota({ ...quota, available: true }), /class="prog accent" style="--v:25"/);
  assert.match(swQuota({ ...quota, available: false }), /class="prog" style="--v:25"/);
});

test('demo actions change the sample data with the same state rules as the live server and runner', () => {
  const data = structuredClone(demo);

  const byState = state => data.tasks.find(t => t.state === state);
  const quoted = byState('quoted'), review = byState('review'), failed = byState('failed');
  const ledger = data.ledger.length, money = demo.money;
  assert.match(swDemoApply(data, { action: 'approve', issue: quoted.number }), /schválené/);
  assert.equal(quoted.state, 'approved');
  assert.equal(data.money.quotedOpen, money.quotedOpen - quoted.price);
  assert.throws(() => swDemoApply(data, { action: 'approve', issue: quoted.number }), /nepovoľuje/);
  assert.match(swDemoApply(data, { action: 'deliver', issue: review.number }), /najbližšom kole/);
  assert.equal(review.state, 'review');
  assert.throws(() => swDemoApply(data, { action: 'deliver', issue: review.number }), /nepovoľuje/);
  assert.match(swDemoApply(data, { action: 'run-once' }), /doručená/);
  assert.equal(review.state, 'delivered');
  assert.equal(data.money.deliveredThisMonth, money.deliveredThisMonth + review.price);
  assert.equal(data.ledger.find(e => e.kind === 'delivered').issue, review.number);
  swDemoApply(data, { action: 'retry', issue: failed.number });
  assert.equal(failed.state, 'approved');
  assert.ok(!failed.flags.includes('needs-human'));
  assert.throws(() => swDemoApply(data, { action: 'reject', issue: review.number }), /nepovoľuje/);
  for (const p of data.providers) swDemoApply(data, { action: 'pause', provider: p.name });
  assert.match(swDemoApply(data, { action: 'run-once' }), /žiadny model/);
  assert.equal(data.providers[0].available, false);
  swDemoApply(data, { action: 'resume', provider: 'codex' });
  const newTask = byState('new');
  for (let i = 0; i < 10 && newTask.state === 'new'; i++) swDemoApply(data, { action: 'run-once' });
  assert.equal(newTask.state, 'quoted');
  assert.equal(newTask.price, data.pricing.sizes.M);
  const customer = data.customers[0], pack = data.pricing.creditPacks[0];
  swDemoApply(data, { action: 'credit', customer: customer.nick, amount: 10, pack: false });
  swDemoApply(data, { action: 'credit', customer: customer.nick, amount: pack.pay, pack: true });
  assert.equal(customer.credit, demo.customers[0].credit + 10 + pack.credit);
  assert.throws(() => swDemoApply(data, { action: 'credit', customer: customer.nick, amount: 7, pack: true }), /Balík/);
  assert.ok(data.ledger.length > ledger);
  assert.equal(demo.tasks.find(t => t.number === quoted.number).state, 'quoted');
});

test('a demo pass delivers every marked task even with paused models and settles quotes from credit', () => {
  const data = structuredClone(demo);
  const reviews = data.tasks.filter(t => t.state === 'review');
  for (const t of reviews) swDemoApply(data, { action: 'deliver', issue: t.number });
  for (const p of data.providers) swDemoApply(data, { action: 'pause', provider: p.name });
  const quoted = data.tasks.find(t => t.state === 'quoted' && !t.flags.includes('rush'));
  const customer = data.customers.find(c => c.nick === quoted.customer);
  customer.credit = quoted.price;
  const result = swDemoApply(data, { action: 'run-once' });
  assert.ok(reviews.length > 1 && reviews.every(t => t.state === 'delivered'), result);
  assert.equal(quoted.state, 'approved');
  assert.equal(customer.credit, 0);
  assert.match(result, /žiadny model/);
  const pack = data.pricing.creditPacks[0];
  swDemoApply(data, { action: 'credit', customer: customer.nick, amount: -pack.pay, pack: true });
  assert.equal(customer.credit, -pack.credit);
});

test('demo credit has no float noise and a credit-paid quote is logged in the credit ledger', () => {
  const data = structuredClone(demo);
  const quoted = data.tasks.find(t => t.state === 'quoted' && !t.flags.includes('rush'));
  const customer = data.customers.find(c => c.nick === quoted.customer);
  customer.credit = quoted.price - 30;
  swDemoApply(data, { action: 'credit', customer: customer.nick, amount: 29.99, pack: false });
  swDemoApply(data, { action: 'credit', customer: customer.nick, amount: 0.01, pack: false });
  assert.equal(customer.credit, quoted.price);
  swDemoApply(data, { action: 'run-once' });
  assert.equal(quoted.state, 'approved');
  const entry = data.ledger.find(e => e.kind === 'credit');
  assert.deepEqual([entry.amount, entry.balance], [-quoted.price, 0]);
});
