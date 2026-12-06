import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createSnapshotSource } from '../src/dashboard/snapshot.js';
import { createActions } from '../src/dashboard/actions.js';
import { startDashboard } from '../src/dashboard/start.js';
import { fixture, outputs } from './fakes.js';
import { catalog } from '../hub/src/catalog.js';
import { catalogPrices, estimate } from '../hub/src/pricing.js';

test('live catalog combines Slovak catalog prices with preset medians from the full seller ledger', async t => {
  const d = fixture(t);
  d.run = async () => ({code:0,stdout:'ok',stderr:''});
  const ts = d.now().toISOString();
  const call = (issue, role, bytes, apiEquivalentUsd) => ({ kind:'agent', ts, provider:'codex', preset:'web', issue, role, bytes, apiEquivalentUsd,
    breakdown:{input:100 * issue, cachedInput:30 * issue, output:2 * issue} });
  d.store.readLedger = () => [
    call(1, 'execute', 600, 0.5), call(1, 'verify', 600, 1.5),
    call(2, 'execute', 1000, 3), call(2, 'verify', 1000, 1),
    call(3, 'execute', 1000, 99),
    { ...call(4, 'verify', 600, 99), preset: null },
    call(5, 'execute', null, 50), call(5, 'verify', null, 50),
    call(6, 'execute', 1000000, null), call(6, 'verify', 1000000, 1),
    ...Array.from({ length: 300 }, () => ({ kind:'event', ts })),
  ];
  const snapshot = await createSnapshotSource(d)();
  assert.ok(Array.isArray(snapshot.catalog));
  assert.equal(snapshot.catalog.length, 10);
  const quote = size => estimate({preset:'web', brief:'', files:[{size}]}).estApiUsd;
  const quotedUsd = (quote(600) + quote(1000)) / 2;
  for (const [i, price] of catalogPrices().entries()) {
    const { id, weekendCents, expressCents, sellerCents } = price;
    const { title, unit } = catalog.find(p => p.id === id).sk;
    const measured = id === 'web' ? {n:2, actualUsd:3, quotedUsd, tokens:{input:300, cached:90, output:6}}
      : {n:0, actualUsd:null, quotedUsd:null, tokens:null};
    assert.deepEqual(snapshot.catalog[i], { id, title, unit, weekendCents, expressCents, sellerCents, measured });
  }
});

test('live snapshot contract, complete aggregates and independent caches across a gh outage', async t => {
  const d = fixture(t, {body:'### Zákazník\n\nFirma', labels:['sw:delivered','sw:rush','op:rush'], state:'CLOSED'});
  d.gh.issues.push({...d.issue(),number:2,body:'customer: Other',labels:['op:quoted'],state:'OPEN'});
  let current = +d.now(); d.now = () => new Date(current);
  const ts = d.now().toISOString();
  const events = Array.from({length:302},(_,issue)=>({kind:'event',ts,issue}));
  events.unshift({kind:'agent', issue:1,provider:'claude',durationMs:37,costUsd:0.25,ts,rateLimited:true},
    {kind:'delivered', issue:1, price:40, currency:'EUR',ts}, {kind:'quote',issue:2,price:15,currency:'EUR',size:'S',ts});
  d.store.readLedger = () => events;
  const dir = path.join(d.cfg.workspace.root,'1'); fs.mkdirSync(dir,{recursive:true});
  for (const [f,value] of Object.entries({'triage.json':outputs.triage,'verify-0.json':outputs.verify,'result.json':{rounds:1,verdict:'pass',prUrl:'pr'}}))
    fs.writeFileSync(path.join(dir,f),JSON.stringify(value));
  let cliCalls = 0, ghCalls = 0;
  d.platform = 'win32'; d.run = async cmd => { if (cmd !== 'schtasks') cliCalls++; return {code:0,stdout:'ok',stderr:''}; };
  const list = d.gh.listIssues.bind(d.gh);
  d.gh.listIssues = opts => { ghCalls++; return list(opts); };
  const get = createSnapshotSource(d), s = await get();
  const demo = JSON.parse(fs.readFileSync(new URL('../dashboard/demo/snapshot.json',import.meta.url)));
  const keys = o => Object.keys(o).sort();
  for (const [actual, sample] of [[s,demo],[s.github,demo.github],[s.runner,demo.runner],[s.money,demo.money],
    [s.tasks[0],demo.tasks[0]],[s.providers[0],demo.providers[0]],[s.usage,demo.usage],[s.pricing,demo.pricing]]) {
    assert.deepEqual(keys(actual),keys(sample));
  }
  assert.equal(s.mode,'live'); assert.equal(s.github.user,'owner'); assert.equal(s.runner.scheduler,'registered');
  assert.equal(s.ledger.length,300); assert.equal(s.ledger[0].issue,301);
  const task = s.tasks.find(row=>row.number===1);
  assert.deepEqual(task.flags, ['rush']);
  assert.equal(task.customer,'Firma'); assert.equal(task.price,40); assert.equal(task.prUrl,'pr');
  assert.equal(task.verify.verdict,'pass'); assert.equal(task.agentMs,37);
  assert.equal(s.tasks.find(row=>row.number===2).customer,'Other');
  assert.equal(s.money.deliveredTotal,40); assert.equal(s.money.quotedOpen,15); assert.equal(s.money.byMonth.length,6);
  assert.equal(s.money.byMonth.at(-1).delivered,40); assert.equal(s.money.deliveredThisMonth,40);
  assert.ok(s.money.byCustomer.some(r=>r.customer==='Firma' && r.delivered===40 && r.tasks===1));
  assert.equal(s.usage.byDay.length,30); assert.equal(s.usage.verifyFirstPassRate,1);
  assert.deepEqual(s.usage.totals.claude,{calls:1,ms:37,costUsd:0.25});
  assert.deepEqual(s.usage.byDay.at(-1).claude,s.usage.totals.claude);
  assert.deepEqual(s.usage.rateLimitEvents,[{ts,provider:'claude'}]);
  const count = ghCalls; await get(); assert.equal(ghCalls,count); assert.equal(cliCalls,3);
  current += 31000; d.gh.listIssues = async () => { throw Error('offline'); };
  const cached = await get(); assert.deepEqual(cached.tasks,s.tasks); assert.equal(cached.github.ok,false);
  assert.match(cached.github.error,/offline/); assert.equal(cliCalls,3);
  current += 600000; await get(); assert.equal(cliCalls,6);
});

test('actions validate transitions, adjust flags, record events and detach once only when unlocked', async t => {
  const d = fixture(t); const launched = [];
  d.spawn = (cmd,args,opts) => { launched.push({cmd,args,opts}); return {unref:()=>launched.push('unref')}; };
  const act = createActions(d);
  assert.equal((await act({action:'approve',issue:1})).ok,false);
  for (const state of ['quoted','needs-info']) {
    d.gh.find(1).labels = ['op:'+state]; assert.equal((await act({action:'approve',issue:1})).ok,true);
    assert.equal(d.state(),'op:approved');
  }
  d.gh.find(1).labels = ['op:review']; await act({action:'deliver',issue:1}); assert.ok(d.issue().labels.includes('op:deliver'));
  d.gh.find(1).labels = ['sw:failed','sw:needs-human']; await act({action:'retry',issue:1}); assert.deepEqual(d.issue().labels,['op:approved']);
  await act({action:'reject',issue:1}); assert.equal(d.state(),'op:rejected'); assert.equal(d.issue().state,'CLOSED');
  assert.equal((await act({action:'reject',issue:1})).ok,false);
  await act({action:'pause',provider:'codex'}); assert.equal(d.store.loadState().paused.codex,true);
  await act({action:'resume',provider:'codex'}); assert.ok(!d.store.loadState().paused.codex);
  const release = d.store.acquireLock();
  assert.equal((await act({action:'run-once'})).ok,false); release();
  assert.equal((await act({action:'run-once'})).ok,true); assert.equal(launched[0].cmd,process.execPath);
  assert.equal(launched[0].args.at(-1),'once'); assert.ok(launched[0].opts.detached); assert.equal(launched[1],'unref');
  assert.equal(d.ledger('event').length,11);
});

test('dashboard builds a missing page, binds loopback and opens the printed URL with separate argv', async t => {
  const d = fixture(t); d.run = async () => ({code:0,stdout:'ok',stderr:''});
  const opened = []; d.platform = 'linux'; d.spawn = (cmd,args) => { opened.push([cmd,args]); return {unref(){}}; };
  const htmlPath = path.join(d.dir,'index.html');
  const server = await startDashboard(d,{port:0,open:true,htmlPath});
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(server.address().address,'127.0.0.1');
  const url = 'http://127.0.0.1:'+server.address().port;
  assert.ok(d.logs.some(s=>s.includes(url))); assert.deepEqual(opened,[['xdg-open',[url]]]); assert.ok(fs.existsSync(htmlPath));
});

test('first pass rate counts each verified task once even with missing round zero; snapshot windows use local time', async t => {
  const d = fixture(t); d.platform = 'linux'; d.run = async () => ({code:0,stdout:'ok',stderr:''});
  d.gh.issues.push({...d.issue(),number:2}, {...d.issue(),number:3});
  for (const [n,round] of [[1,0],[2,1]]) {
    const dir = path.join(d.cfg.workspace.root,String(n)); fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'verify-'+round+'.json'),JSON.stringify(outputs.verify));
  }
  d.cfg.providers.codex.windows = [{days:['fri'],from:'23:00',to:'03:00'}];
  const get = createSnapshotSource(d), s = await get();
  assert.equal(s.usage.verifyFirstPassRate,0.5); assert.equal(s.runner.scheduler,'unknown');
  assert.equal(s.providers[0].reason,'outside-window');
  assert.equal(s.providers[0].nextWindowStart,new Date(2026,11,4,23).toISOString());
  d.store.updateState(s => { s.paused.codex = true; });
  assert.equal((await get()).providers[0].reason,'paused');
});

test('concurrent reject and approve validate the second action against the resulting state', async t => {
  const d = fixture(t,{labels:['op:quoted']}); const act = createActions(d);
  const [reject,approve] = await Promise.all(['reject','approve'].map(action => act({action,issue:1})));
  assert.equal(reject.ok,true); assert.equal(approve.ok,false); assert.equal(d.state(),'op:rejected');
  assert.equal(d.issue().state,'CLOSED');
});

test('newest-first display ranks by timestamp even after a clock adjustment', async t => {
  const d = fixture(t); d.platform = 'linux'; d.run = async () => ({code:0,stdout:'ok',stderr:''});
  d.store.readLedger = () => ['2026-11-03','2026-11-05','2026-11-04'].map(ts => ({kind:'event',ts}));
  assert.deepEqual((await createSnapshotSource(d)()).ledger.map(e => e.ts),['2026-11-05','2026-11-04','2026-11-03']);
});

test('rejecting a working task while an agent runs preserves the owner decision and prevents publication', async t => {
  const d = fixture(t,{labels:['op:approved']});
  const act = createActions(d);
  const original = d.providers.codex.run;
  d.providers.codex.run = async opts => {
    const result = await original(opts);
    assert.equal((await act({action:'reject',issue:1})).ok,true);
    return result;
  };
  const {runOnce} = await import('../src/runner.js');
  await runOnce(d);
  assert.equal(d.state(),'op:rejected'); assert.equal(d.issue().state,'CLOSED');
  assert.equal(d.git.published.length,0); assert.deepEqual(d.calls.map(c=>c.role),['plan','execute']);
  assert.equal(d.ledger('agent').length,2);
});
