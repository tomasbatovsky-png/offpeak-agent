import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { fixture, outputs } from './fakes.js';
import { main } from '../src/cli.js';
import { runOnce } from '../src/runner.js';
import { createPipeline } from '../src/pipeline.js';
import { createActions } from '../src/dashboard/actions.js';
import { createSnapshotSource } from '../src/dashboard/snapshot.js';

const cli = (d, ...args) => main(args, {...d, error:d.log});
const contact = 'local-only@example.test';
async function fund(d, amount = '100') {
  assert.equal(await cli(d, 'customer', 'add', ' Eva ', '--contact', contact, '--note', 'private note'), 0);
  assert.equal(await cli(d, 'credit', 'eVA', amount), 0);
}
function directory(d) {
  return JSON.parse(fs.readFileSync(path.join(d.dir, 'state/customers.json'), 'utf8')).customers;
}

test('customer CLI persists local metadata, packs and signed corrections, and rejects duplicate or unknown accounts', async t => {
  const d = fixture(t);
  await fund(d, '0.5');
  assert.equal(await cli(d, 'credit', 'EVA', '100', '--pack'), 0);
  assert.equal(await cli(d, 'credit', 'eva', '-1.5'), 0);
  for (const args of [['customer','add','eVa'],['credit','unknown','1'],['credit','eva','Infinity'],
    ['credit','eva','123','--pack']]) assert.equal(await cli(d, ...args), 1);
  assert.deepEqual(Object.values(directory(d)), [{nick:'Eva', contact, note:'private note', credit:109, createdAt:d.now().toISOString()}]);
  assert.deepEqual(d.ledger('credit').map(({amount,paid,balance}) => [amount,paid,balance]),
    [[0.5,0.5,0.5],[110,100,110.5],[-1.5,-1.5,109]]);
  assert.equal(await cli(d, 'customers', '--json'), 0);
  assert.match(d.logs.at(-1), /"Eva"/);
  assert.doesNotMatch(JSON.stringify([d.logs,d.ledger('credit')]), /local-only|private note/);
  assert.deepEqual(d.gh.writes, []);
});

// Walk the central directory and check each corresponding stored local entry and CRC.
function unzipStored(file) {
  const zip = fs.readFileSync(file);
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  let pos = zip.readUInt32LE(end + 16);
  const entries = new Map();
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    assert.equal(zip.readUInt32LE(pos), 0x02014b50);
    const local = zip.readUInt32LE(pos + 42), nameSize = zip.readUInt16LE(pos + 28);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    assert.equal(zip.readUInt16LE(local + 8), 0);
    const name = zip.toString('utf8', pos + 46, pos + 46 + nameSize);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const content = zip.subarray(start, start + zip.readUInt32LE(pos + 24));
    assert.equal(zip.readUInt32LE(pos + 16), crc32(content));
    entries.set(name, content);
    pos += 46 + nameSize + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
  }
  assert.equal(pos, end);
  return entries;
}

test('prepaid express task runs off-window, merges and closes once, exports verified bytes, keeps contacts local', async t => {
  const d = fixture(t, {body:'### Zákazník\r\n\r\n eva \r\n\r\ncustomer: Other', labels:['op:new','op:rush']});
  await fund(d);
  for (const provider of Object.values(d.cfg.providers)) provider.windows = [];
  await runOnce(d);
  await runOnce(d);
  assert.equal(d.state(), 'op:delivered');
  assert.equal(d.issue().state, 'CLOSED');
  assert.equal(d.ledger('delivered').length, 1);
  assert.deepEqual(d.gh.writes.filter(([op]) => op === 'merge'), [['merge','task/1']]);
  assert.deepEqual(d.ledger('credit').map(e => [e.amount,e.balance,e.issue]), [[100,100,undefined],[-29,71,1]]);
  assert.match(d.issue().comments[0].body, /Express.*do 48 h/s);
  assert.match(d.issue().comments[0].body, /Uhradené z kreditu \(−29 €, zostatok 71 €\)/);
  assert.doesNotMatch(JSON.stringify([d.issue(),d.gh.prs,d.calls,d.store.readLedger(),d.logs]), /local-only|private note/);
  const archive = path.join(d.cfg.workspace.root, '_outbox/Eva/1-make-a-report.zip');
  assert.equal(unzipStored(archive).get('out/REPORT.md').toString(), 'done');
  assert.doesNotMatch(fs.readFileSync(path.join(d.cfg.workspace.root,'1/TASK.md'),'utf8'), /local-only|private note/);
});

test('insufficient credit leaves a weekend quote; topping up settles it once at its quoted price', async t => {
  const d = fixture(t, {body:'### Zákazník\n\n_No response_\n\ncustomer: eVa'});
  await fund(d, '18');
  for (const provider of Object.values(d.cfg.providers)) provider.windows = [];
  await runOnce(d);
  assert.equal(d.state(), 'op:quoted');
  assert.match(d.issue().comments[0].body, /Weekend.*do pondelka/s);
  assert.match(d.issue().comments[0].body, /doplniť kredit/i);
  d.cfg.pricing.sizes.S = 80;
  await cli(d, 'credit', 'eva', '1');
  await runOnce(d);
  await runOnce(d);
  assert.equal(d.state(), 'op:approved');
  assert.equal(d.ledger('credit').at(-1).amount, -19);
  assert.equal(d.ledger('credit').length, 3);
  assert.deepEqual(d.calls.map(c => c.role), ['triage']);
});

test('disabled auto-approval keeps funded accounts quoted and dry-run leaves balances unchanged', async t => {
  const d = fixture(t, {body:'customer: Eva'});
  await fund(d);
  d.cfg.pricing.autoApproveFromCredit = false;
  await runOnce(d);
  assert.equal(d.state(), 'op:quoted');
  d.cfg.pricing.autoApproveFromCredit = true;
  d.cfg.runner.dryRun = true;
  await runOnce(d);
  await cli(d, 'credit', 'Eva', '50');
  assert.equal(directory(d).eva.credit, 100);
  assert.equal(d.state(), 'op:quoted');
});

test('interrupted paid triage resumes the recorded price and notice without another charge or agent call', async t => {
  const d = fixture(t,{body:'customer: Eva'});
  await fund(d);
  const labels = d.gh.setLabels.bind(d.gh);
  d.gh.setLabels = async () => { throw Error('offline'); };
  await createPipeline(d).triageIssue(d.issue());
  assert.equal(d.state(),'op:new');
  assert.equal(directory(d).eva.credit,81);
  d.gh.setLabels = labels;
  d.cfg.pricing.sizes.S = 119;
  await createPipeline(d).triageIssue(d.issue());
  assert.equal(d.state(),'op:approved');
  assert.deepEqual(d.ledger('quote').map(e => e.price),[19]);
  assert.equal(d.calls.length,1);
  assert.equal(d.issue().comments.filter(c => c.body.includes('Uhradené z kreditu')).length,1);
  assert.equal(directory(d).eva.credit,81);
});

test('retries use the original debit after a refund and wait when the balance was spent elsewhere', async t => {
  const d = fixture(t,{body:'customer: Eva'});
  await fund(d,'19');
  d.queue.plan = [{},{}];
  await runOnce(d);
  assert.equal(d.state(),'op:failed');
  await cli(d,'credit','Eva','-10');
  await createActions(d)({action:'retry',issue:1});
  await runOnce(d);
  assert.equal(d.state(),'op:quoted');
  assert.deepEqual(d.calls.map(c=>c.role),['triage','plan','plan']);
  await cli(d,'credit','Eva','10');
  await runOnce(d);
  assert.equal(d.state(),'op:delivered');
  assert.equal(directory(d).eva.credit,0);
});

test('a replaced triage artifact cannot smuggle unchecked nested data in a recovered payment notice', async t => {
  const d = fixture(t,{body:'customer: Eva'});
  await fund(d);
  const pipeline = createPipeline(d);
  await pipeline.triageIssue(d.issue());
  d.gh.find(1).labels = ['op:new'];
  d.gh.find(1).comments = [];
  const bad = {...outputs.triage,extra:{secret:'ghp_'+'a'.repeat(24)}};
  fs.writeFileSync(path.join(d.cfg.workspace.root,'1/triage.json'),JSON.stringify(bad));
  await pipeline.triageIssue(d.issue());
  for (const comment of d.issue().comments) {
    const encoded = comment.body.match(/offpeak:data ([A-Za-z0-9+/=]+) -->/)?.[1];
    if (encoded) assert.doesNotMatch(Buffer.from(encoded,'base64').toString(),/ghp_|"extra"/);
  }
  assert.equal(d.ledger('credit').filter(e=>e.amount<0).length,1);
});

test('explicit approval after a refunded retry accepts separate payment without charging credit again', async t => {
  const d = fixture(t,{body:'customer: Eva'});
  await fund(d,'19');
  d.queue.plan = [{},{}];
  await runOnce(d);
  d.cfg.pricing.autoApproveFromCredit = false;
  await createActions(d)({action:'retry',issue:1});
  await runOnce(d);
  assert.equal(d.state(),'op:quoted');
  await cli(d,'approve','1');
  await runOnce(d);
  assert.equal(d.state(),'op:delivered');
  assert.equal(directory(d).eva.credit,19);
});

test('an archive write error after creating the PR holds the issue and the debit for human review', async t => {
  const d = fixture(t,{body:'customer: Eva'});
  await fund(d,'19');
  fs.mkdirSync(d.cfg.workspace.root);
  fs.writeFileSync(path.join(d.cfg.workspace.root,'_outbox'),'occupied');
  await runOnce(d);
  assert.equal(d.gh.prs.length,1);
  assert.equal(d.state(),'op:review');
  assert.ok(d.issue().labels.includes('op:needs-human'));
  assert.equal(directory(d).eva.credit,0);
  assert.ok(!d.gh.writes.some(([op])=>op==='merge'));
});

test('failed and rejected charges refund once to the charged account even if the body changes', async t => {
  for (const terminal of ['failed','rejected','external']) {
    const d = fixture(t, {body:'customer: EVA'});
    await fund(d);
    const p = createPipeline(d);
    await p.triageIssue(d.issue());
    assert.equal(d.state(), 'op:approved');
    d.gh.find(1).body = 'customer: Other';
    if (terminal === 'failed') {
      d.queue.plan = [{},{}];
      await p.runApproved(d.issue());
    } else if (terminal === 'rejected') {
      assert.equal((await createActions(d)({action:'reject',issue:1})).ok, true);
    } else {
      d.gh.find(1).labels = ['op:rejected'];
      d.gh.find(1).state = 'CLOSED';
    }
    await runOnce(d);
    await runOnce(d);
    assert.equal(directory(d).eva.credit, 100);
    assert.deepEqual(d.ledger('credit').map(e => e.amount), [100,-19,19]);
  }
});

test('below threshold, disabled delivery, late human hold and missing or conflicting PR retain review and ZIP', async t => {
  for (const mode of ['confidence','off','late','conflict','missing']) {
    const d = fixture(t, {labels:['op:approved']});
    if (mode === 'confidence') d.queue.verify = [{...outputs.verify, confidence:0.849}];
    if (mode === 'off') d.cfg.runner.autoDeliver.enabled = false;
    if (mode === 'late') {
      const create = d.gh.createPR.bind(d.gh);
      d.gh.createPR = pr => { d.gh.find(1).labels.push('op:needs-human'); return create(pr); };
    }
    if (mode === 'conflict') d.gh.mergePR = async () => { throw Error('merge failed'); };
    if (mode === 'missing') d.gh.prStatus = null;
    await runOnce(d);
    assert.equal(d.state(), 'op:review', mode);
    assert.ok(d.issue().labels.includes('op:needs-human'), mode);
    assert.equal(d.ledger('delivered').length, 0);
    assert.equal(unzipStored(path.join(d.cfg.workspace.root,'_outbox/bez-mena/1-make-a-report.zip')).get('out/REPORT.md').toString(),'done');
  }
});

test('express preserves exhaustion, pause, failed execution probe and budget', async t => {
  for (const guard of ['exhausted','paused','probe','budget']) {
    const d = fixture(t,{labels:['op:approved','op:rush']});
    d.cfg.roles.execute = ['codex'];
    for (const provider of Object.values(d.cfg.providers)) provider.windows = [];
    d.store.updateState(s => {
      if (guard === 'exhausted') s.exhausted.codex = {until:new Date(+d.now()+60000).toISOString()};
      if (guard === 'paused') s.paused.codex = true;
      if (guard === 'probe') s.probes = {codex:{ok:false}};
    });
    if (guard === 'budget') {
      d.cfg.runner.budget.maxAgentCallsPerDay = 1;
      d.store.appendLedger({kind:'agent',issue:2});
    }
    await runOnce(d);
    assert.deepEqual(d.calls, [], guard);
  }
});

test('ZIP is confined to the outbox for an unsafe nick, and a linked outbox is held for review', async t => {
  const d = fixture(t,{labels:['op:approved'],body:'customer: ../escape'});
  d.queue.verify = [{...outputs.verify,confidence:0.85}];
  const run = d.providers.codex.run;
  d.providers.codex.run = async job => {
    const r = await run(job);
    const nested = path.join(job.cwd,'out','prílohy');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested,'tlač.bin'),Buffer.from([0,255,1,2]));
    return r;
  };
  await runOnce(d);
  assert.equal(d.state(),'op:delivered');
  const outbox = path.join(d.cfg.workspace.root,'_outbox');
  const [folder] = fs.readdirSync(outbox);
  assert.deepEqual(unzipStored(path.join(outbox,folder,'1-make-a-report.zip')).get('out/prílohy/tlač.bin'),Buffer.from([0,255,1,2]));
  assert.ok(!fs.existsSync(path.join(d.cfg.workspace.root,'escape')));
  const linked = fixture(t,{labels:['op:approved']});
  fs.mkdirSync(linked.cfg.workspace.root);
  fs.symlinkSync(linked.dir,path.join(linked.cfg.workspace.root,'_outbox'),'junction');
  await runOnce(linked);
  assert.equal(linked.state(),'op:review');
  assert.ok(linked.issue().labels.includes('op:needs-human'));
  assert.ok(!fs.existsSync(path.join(linked.dir,'bez-mena')));
  assert.ok(!linked.gh.writes.some(([op])=>op==='merge'));
});

test('delivery resumes after a close failure without another merge, payment or delivered ledger entry', async t => {
  const d = fixture(t,{body:'customer: Eva'});
  await fund(d);
  const close = d.gh.closeIssue.bind(d.gh);
  d.gh.closeIssue = async () => { throw Error('offline'); };
  await runOnce(d);
  assert.equal(d.state(),'op:review');
  d.gh.closeIssue = close;
  await runOnce(d);
  assert.equal(d.issue().state,'CLOSED');
  assert.equal(d.gh.writes.filter(([op])=>op==='merge').length,1);
  assert.equal(d.ledger('delivered').length,1);
  assert.equal(d.ledger('credit').length,2);
});

test('snapshot covers subscriptions and registered customers, excludes private fields and separates credit from revenue', async t => {
  const d = fixture(t,{body:'customer: EVA',state:'CLOSED',labels:['op:delivered']});
  d.run = async () => ({code:0,stdout:'ok',stderr:''});
  await fund(d);
  d.store.appendLedger({kind:'delivered',issue:1,price:49,currency:'EUR'});
  const get = createSnapshotSource(d);
  const before = await get();
  assert.equal(before.money.subscriptionsMonthly, null);
  assert.equal(before.money.coverageThisMonth, null);
  d.cfg.subscriptions.codex.monthly = 25;
  d.cfg.subscriptions.claude.monthly = 15;
  const act = createActions(d);
  assert.equal((await act({action:'credit', customer:' eva ', amount:250, pack:true})).ok,true);
  const s = await get();
  assert.deepEqual(s.customers, [{nick:'Eva',credit:385,tasks:1,delivered:1}]);
  assert.equal(s.money.subscriptionsMonthly, 40);
  assert.equal(s.money.coverageThisMonth, 49/40);
  assert.equal(s.pricing.autoApproveFromCredit,true);
  assert.deepEqual(s.pricing.autoDeliver,{enabled:true,minConfidence:0.85});
  assert.deepEqual(s.pricing.creditPacks.map(p=>p.credit),[110,285,600]);
  assert.doesNotMatch(JSON.stringify(s), /local-only|private note/);
});
