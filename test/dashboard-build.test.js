import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog } from '../hub/src/catalog.js';
import { catalogPrices } from '../hub/src/pricing.js';
import { previewSvg } from '../hub/src/previews.js';

const root = fileURLToPath(new URL('../dashboard/', import.meta.url));
const previews = Object.fromEntries(catalog.map(p => [p.id, previewSvg(p.preview)]));

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'offpeak-dashboard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function build(dir, output, strict = true) {
  const logfile = output + '.log';
  const fd = openSync(logfile, 'w');
  try {
    const run = spawnSync(process.execPath, [join(dir, 'build.mjs'), '--out', output, ...(strict ? ['--strict'] : [])],
      { stdio: ['ignore', fd, fd], windowsHide: true });
    if (run.error) throw run.error;
    return { status: run.status, stdout: readFileSync(logfile, 'utf8') };
  } finally { closeSync(fd); }
}

test('strict build produces one Slovak HTML with inline sources, fixture and token', async t => {
  const output = join(await temp(t), 'index.html');
  const run = build(root, output);
  assert.equal(run.status, 0, run.stdout);
  assert.match(run.stdout.trimEnd(), /Upozornenia: 0$/);
  const html = await readFile(output, 'utf8');
  const demo = JSON.parse(await readFile(join(root, 'demo', 'snapshot.json'), 'utf8'));
  assert.match(html, /<html lang="sk">/);
  assert.match(html, /var SW_TOKEN = '__SW_TOKEN__';/);
  assert.deepEqual(JSON.parse(/var DEMO_SNAPSHOT = (.+?);\n/.exec(html)[1]), demo);
  const embedded = /var SW_PREVIEWS = (.+?);\n/.exec(html);
  assert.ok(embedded, 'the standalone dashboard embeds the catalog previews');
  assert.equal(Object.keys(previews).length, 10);
  assert.deepEqual(JSON.parse(embedded[1]), previews);
  assert.match(html, /\.pv-accent\s*\{\s*fill:\s*var\(--accent\)/);
  assert.doesNotMatch(html, /[\u2013\u2014]|<script[^>]+src=/i);
  assert.ok(html.trimEnd().split('\n').length <= 300);
  assert.equal(demo.mode, 'demo');
  assert.equal(demo.repo, 'seller-demo/offpeak-tasks');
  for (const task of demo.tasks) {
    assert.equal(task.url, 'https://github.com/' + demo.repo + '/issues/' + task.number);
    if (task.prUrl) assert.ok(task.prUrl.startsWith('https://github.com/' + demo.repo + '/pull/'));
  }
  assert.match(html, /<title>Offpeak<\/title>/);
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=Archivo:wdth,wght@62\.\.125,400\.\.800&amp;family=Public\+Sans:wght@400;500;600/);
  assert.match(html, /prefers-color-scheme:\s*dark/);
  assert.match(html, /Offpeak<\/a>/);
  assert.equal(demo.providers.length, 2);
  assert.equal(new Set(demo.tasks.map(t => t.state)).size, 9);
  assert.equal(demo.money.byMonth.length, 3);
  assert.equal(demo.money.deliveredTotal, demo.ledger.filter(e => e.kind === 'delivered').reduce((n, e) => n + e.price, 0));
});

test('build reports section violations and duplicates, and rejects broken JS', async t => {
  const repo = await temp(t);
  const dir = join(repo, 'dashboard');
  await mkdir(join(repo, 'hub/src'), { recursive: true });
  await writeFile(join(repo, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const file of ['src/catalog.js', 'src/previews.js']) {
    await cp(join(root, '../hub', file), join(repo, 'hub', file));
  }
  for (const path of ['src/js', 'src/css', 'demo']) await mkdir(join(dir, path), { recursive: true });
  await cp(join(root, 'build.mjs'), join(dir, 'build.mjs'));
  await writeFile(join(dir, 'demo', 'snapshot.json'), '{}');
  await writeFile(join(dir, 'src/js/00-base.js'), "var thing = 1, twice = 0; var again = 2;\nACT['key'] = () => {};\n");
  const section = join(dir, 'src/js/20-page.js');
  await writeFile(section, "var twice = 3, again = 4;\nACT.key = () => setTimeout(() => {}, 1);\n");
  await writeFile(join(dir, 'src/css/10-test.css'), '/* \u2014 */\n'.padEnd(330, '\n'));
  const output = join(dir, 'index.html');
  const warnings = build(dir, output);
  assert.equal(warnings.status, 1);
  assert.match(warnings.stdout, /Upozornenia: 6\b/);
  assert.equal(build(dir, output, false).status, 0);
  await writeFile(section, 'var items = [1]\nvar next = {}\nitems[0]++\nnext.value = items[0]\n');
  const valid = build(dir, output, false);
  assert.equal(valid.status, 0, valid.stdout);
  await writeFile(output, 'predošlé zostavenie');
  await writeFile(section, 'var broken = (');
  assert.equal(build(dir, output, false).status, 1);
  assert.equal(await readFile(output, 'utf8'), 'predošlé zostavenie');
});

async function demoPages() {
  const dir = join(root, 'src/js');
  const files = (await readdir(dir)).filter(f => /^(?:0[0125]|[1-8]\d)-.*\.js$/.test(f)).sort();
  const demo = JSON.parse(await readFile(join(root, 'demo/snapshot.json'), 'utf8'));
  const sources = await Promise.all(files.map(f => readFile(join(dir, f), 'utf8')));
  return runInNewContext(sources.join('\n') + '\n;({VIEWS, NAVB, NAV, demo: S.data})',
    { DEMO_SNAPSHOT: demo, SW_PREVIEWS: previews, URL, document: { addEventListener() {} } });
}

test('all page renderers produce demo HTML without needing a DOM', async () => {
  const { VIEWS, NAVB, demo } = await demoPages();
  const pages = ['prehlad', 'ulohy', 'uloha', 'zakaznici', 'kapacita', 'okna', 'spotreba', 'zarobky', 'cennik', 'agenti', 'rozhrania', 'dennik', 'nastavenia'];
  assert.deepEqual(Object.keys(VIEWS).sort(), pages.sort());
  for (const page of pages) {
    const model = VIEWS[page](String(demo.tasks[0].number));
    assert.ok(model.title && model.html, page);
    assert.doesNotMatch(model.html, /NaN|\bundefined\b/, page);
  }
  for (const task of demo.tasks) {
    const model = VIEWS.uloha(String(task.number));
    assert.match(model.act, /data-a="sw-action"|class="act-idle">[^<]+</, task.state);
    assert.doesNotMatch(model.act, /disabled/, task.state);
    if (task.state === 'quoted') assert.match(model.act, /Schváliť/);
    assert.ok(model.html.includes(task.summary));
  }
  assert.equal(demo.customers.length, 4);
  assert.match(VIEWS.zakaznici().html, /Pridať kredit/);
  assert.match(VIEWS.zarobky().html, /Balíky kreditu/);
  assert.match(VIEWS.prehlad().html, /Pokrytie predplatného/);
  assert.match(VIEWS.prehlad().html, /ukážkové/i);
  assert.match(VIEWS.nastavenia().html, /Automatické doručenie/);
  demo.money.coverageThisMonth = null;
  assert.match(VIEWS.prehlad().html, /Nezadané.*doplňte subscriptions v configu/is);
  assert.equal(NAVB.ulohy(), demo.tasks.filter(t => ['review', 'quoted', 'failed'].includes(t.state) || t.flags.includes('needs-human')).length);
});

function catalogText(html) {
  return html.replace(/<[^>]+>/g, '').replaceAll('\u00a0', ' ').trim();
}

test('Cenník compares all ten catalog prices, previews and ledger medians in one table', async () => {
  const { VIEWS, NAV, demo } = await demoPages();
  assert.equal(NAV[NAV.findIndex(n => n.k === 'zarobky') + 1].k, 'cennik');
  const page = VIEWS.cennik();
  assert.equal(page.title, 'Cenník');
  assert.equal(page.sub, 'Takto vidia ceny kupujúci. Vy dostanete 80 %.');
  assert.doesNotMatch(page.html, /NaN|\bundefined\b/);
  assert.equal((page.html.match(/<section\b/g) || []).length, 1);
  assert.equal((page.html.match(/<table\b/g) || []).length, 1);
  const headings = [...page.html.matchAll(/<th\b[^>]*>(.*?)<\/th>/gs)].map(m => catalogText(m[1]));
  assert.deepEqual(headings, ['Úloha', 'Kupujúci platí', 'Vy dostanete', 'Merania', 'Skutočnosť / odhad']);
  const rows = page.html.split('<tbody>')[1].match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g);
  assert.equal(rows.length, 10);
  assert.equal(demo.catalog.length, 10);
  let warnings = 0;
  for (const [i, price] of catalogPrices().entries()) {
    const { id, weekendCents, expressCents, sellerCents } = price;
    const { measured, ...preset } = demo.catalog[i];
    const { title, unit } = catalog.find(p => p.id === id).sk;
    assert.deepEqual(preset, { id, title, unit, weekendCents, expressCents, sellerCents });
    const cells = [...rows[i].matchAll(/<td\b[^>]*>(.*?)<\/td>/gs)].map(m => m[1]);
    assert.equal(cells.length, headings.length, id);
    const [task, buyer, seller, count, comparison] = cells;
    assert.ok(task.includes(previews[id]) && catalogText(task).includes(title + unit), id);
    const eur = cents => (cents / 100).toFixed(2).replace('.', ',') + ' €';
    assert.equal(catalogText(buyer), eur(weekendCents) + 'expres ' + eur(expressCents), id);
    assert.match(buyer, /<small class="t2">expres /);
    assert.doesNotMatch(buyer, /aria-hidden="true"|\shidden\b/);
    assert.equal(catalogText(seller), 'vy ' + eur(sellerCents), id);
    assert.equal(catalogText(count), measured.n ? String(measured.n) : '—', id);
    if (measured.n) {
      const usd = value => value.toFixed(2).replace('.', ',');
      assert.ok(catalogText(comparison).startsWith('Merania ' + measured.n + ' · '
        + usd(measured.actualUsd) + ' / ' + usd(measured.quotedUsd) + ' USD'), id);
      for (const key of ['input', 'cached', 'output']) assert.ok(Number.isInteger(measured.tokens?.[key]), id);
      assert.match(comparison, /<small class="t2"[^>]*>[^<]*tokenov<\/small>/);
    } else {
      assert.equal(catalogText(comparison), '—', id);
    }
    const warn = measured.n > 0 && measured.actualUsd != null && measured.quotedUsd != null
      && Math.max(measured.actualUsd, measured.quotedUsd) > 2 * Math.min(measured.actualUsd, measured.quotedUsd);
    assert.equal(comparison.includes('class="bdg warn"'), warn, id);
    if (warn) {
      assert.match(comparison, /title="[^"]*dvojnásobok odhadu[^"]*"/);
      assert.ok(catalogText(comparison).includes('Odchýlka'));
      warnings++;
    }
  }
  assert.equal(warnings, 1);
});

test('Cenník totals the median input and output once even when some input was cached', async () => {
  const { VIEWS, demo } = await demoPages();
  const preset = demo.catalog[0];
  demo.catalog = [preset];
  preset.measured = {n:2, actualUsd:2, quotedUsd:2, tokens:{input:1300000, cached:800000, output:20000}};
  assert.match(catalogText(VIEWS.cennik().html), /1,32 M tokenov/);
  preset.measured.tokens = null;
  assert.match(VIEWS.cennik().html, /<small class="t2">Tokeny nezmerané<\/small>/);
});

test('Cenník summarizes the cheapest preset, the web preset and the average weekend price above the table', async () => {
  const { VIEWS, demo } = await demoPages();
  const web = demo.catalog.find(p => p.id === 'web');
  const edit = demo.catalog.find(p => p.id === 'web-edit');
  demo.catalog = [{ ...edit, weekendCents: 25 }, { ...web, weekendCents: 115 }];
  const beforeTable = VIEWS.cennik().html.split('<table')[0];
  assert.ok(catalogText(beforeTable).includes('Najlacnejšie od 0,25 € · web od 1,15 € · priemer 0,70 €'));
});

test('Cenník flags differences in either direction only beyond twice the other median', async () => {
  const { VIEWS, demo } = await demoPages();
  const preset = demo.catalog[0];
  demo.catalog = [preset];
  for (const [actualUsd, quotedUsd, warn] of [[2, 1, false], [1, 2, false], [1, 2.01, true], [2.01, 1, true], [1, null, false], [0, 0, false]]) {
    preset.measured = { n: 1, actualUsd, quotedUsd };
    assert.equal(VIEWS.cennik().html.includes('class="bdg warn"'), warn);
  }
});
