import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDashboardServer } from '../src/dashboard/server.js';
import { createSnapshotSource } from '../src/dashboard/snapshot.js';
import { fixture as runnerFixture } from './fakes.js';

const token = 'dashboard-test-token';
const snapshot = { repo: 'dielna/praca', providers: [{ name: 'codex' }] };
const csp = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'";

async function fixture(t, options = {}) {
  const actions = [];
  const server = createDashboardServer({
    html: "<script>var SW_TOKEN = '__SW_TOKEN__';</script>", token,
    getSnapshot: async () => snapshot,
    doAction: async body => { actions.push(body); return { ok: true, message: 'Hotovo.' }; },
    ...options,
  });
  server.listen(0);
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  const send = (path, method = 'GET', headers = {}, body) => new Promise((resolve, reject) => {
    const req = request({ host: address, port, path, method, headers }, res => {
      res.setEncoding('utf8');
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const auth = { 'X-Offpeak-Token': token };
  const post = (body, headers) => send('/api/action', 'POST', { ...auth, ...headers }, JSON.stringify(body));
  return { send, post, actions, auth, port };
}

test('root injects a per-server token and sets the specified headers', async t => {
  const { send } = await fixture(t, { token: undefined });
  const page = await send('/');
  assert.equal(page.status, 200);
  const secret = /SW_TOKEN = '([a-f0-9]{48})'/.exec(page.text)?.[1];
  assert.ok(secret);
  assert.equal(page.headers['content-security-policy'], csp);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal((await send('/api/state', 'GET', { 'X-Offpeak-Token': secret })).status, 200);
});

test('authenticates every API path and passes the snapshot through', async t => {
  const { send, auth, port } = await fixture(t);
  for (const path of ['/api/state', '/api/action', '/api/unknown']) {
    assert.equal((await send(path)).status, 403);
    assert.equal((await send(path, 'GET', { 'X-Offpeak-Token': 'incorrect' })).status, 403);
  }
  const state = await send('/api/state', 'GET', { ...auth, Host: 'localhost:' + port });
  assert.equal(state.status, 200);
  assert.deepEqual(JSON.parse(state.text), snapshot);
  assert.equal((await send('/api/unknown', 'GET', auth)).status, 404);
  assert.equal((await send('/other')).status, 404);
});

test('/api/state redacts all hub review strings and uses local TASK.md when the lease original is gone',async t=>{
  const d=runnerFixture(t,{title:'Renamed order',body:'Use a footer.'});
  d.run=async()=>({code:0,stdout:'ok',stderr:''});
  d.store.updateState(s=>{s.hubTasks={order:{id:'order',issue:1,originalBrief:'Name: Červená\nUse +421 900 123 456.'}};});
  const dir=join(d.cfg.workspace.root,'1');
  mkdirSync(dir,{recursive:true});
  const save=text=>writeFileSync(join(dir,'verify-0.json'),JSON.stringify({
    verdict:'pass',confidence:.9,criteria:[{id:text,met:true,evidence:'Footer: '+text}],
    hallucinationFlags:[{severity:'low',description:text}]
  }));
  save('Červená at tel:0900123456');
  const {send,auth}=await fixture(t,{getSnapshot:createSnapshotSource(d)});
  async function review() {
    const r=await send('/api/state','GET',auth);
    assert.equal(r.status,200);
    return JSON.parse(r.text).tasks[0].verify;
  }
  const first=await review();
  assert.equal(first.criteria[0].evidence,'Footer: [redacted] at tel:[redacted]');
  assert.doesNotMatch(JSON.stringify(first),/Červená|0900123456/);
  assert.equal(first.confidence,.9);
  assert.equal(first.criteria[0].met,true);
  d.store.updateState(s=>{delete s.hubTasks.order.originalBrief;});
  writeFileSync(join(dir,'TASK.md'),'<customer_task>\nUse a footer.\n</customer_task>');
  d.gh.find(1).body='This remote text is unrelated';
  save('Use a footer.');
  assert.equal((await review()).criteria[0].evidence,'Footer: [redacted]');
});

test('/api/state skips malformed JSONL and non-object records while retaining valid ledger entries', async t => {
  const d = runnerFixture(t);
  d.run = async () => ({code:0, stdout:'ok', stderr:''});
  d.store.addCustomer('Eva');
  d.store.changeCredit('Eva', 10, false, []);
  const file = join(d.dir, 'state', 'ledger.jsonl');
  appendFileSync(file, 'null\n42\n"line"\n[]\nfalse\n{invalid}\n');
  d.store.appendLedger({kind:'agent', issue:1, role:'execute', provider:'codex', preset:'web', bytes:600, apiEquivalentUsd:1});
  d.store.appendLedger({kind:'agent', issue:1, role:'verify', provider:'codex', preset:'web', bytes:600, apiEquivalentUsd:1});
  appendFileSync(file, '{"kind":');
  const {send, auth} = await fixture(t, {getSnapshot:createSnapshotSource(d)});
  const state = await send('/api/state', 'GET', auth);
  assert.equal(state.status, 200);
  const data = JSON.parse(state.text);
  assert.deepEqual(data.ledger.map(e => e.kind), ['agent', 'agent', 'credit']);
  assert.equal(data.catalog.find(p => p.id === 'web').measured.n, 1);
  assert.equal(data.customers[0].credit, 10);
});

test('checks the actual local host and POST origin before dispatch', async t => {
  const { send, post, port, actions } = await fixture(t);
  for (const host of ['remote.test:' + port, 'localhost:1', '127.0.0.1']) {
    assert.equal((await send('/', 'GET', { Host: host })).status, 403);
  }
  for (const origin of ['null', '', 'https://localhost:' + port, 'http://remote.test:' + port]) {
    assert.equal((await post({ action: 'run-once' }, { Origin: origin })).status, 403);
  }
  assert.deepEqual(actions, []);
  assert.equal((await post({ action: 'run-once' }, { Origin: 'http://localhost:' + port })).status, 200);
});

test('credit action requires an existing nick, finite bounded numeric amount and boolean pack', async t => {
  const {post, actions} = await fixture(t,{getSnapshot:async () => ({...snapshot, customers:[{nick:'Eva'}]})});
  const body = {action:'credit', customer:' eva ', amount:-10000, pack:false};
  for (const invalid of [{customer:'Other'}, {amount:10001}, {amount:-10001}, {amount:null},
    {amount:'20'}, {pack:'false'}, {pack:undefined}, {contact:'private'}]) {
    assert.equal((await post({...body,...invalid})).status,400);
  }
  assert.equal((await post(body)).status,200);
  assert.deepEqual(actions,[body]);
});

test('validates action names, issue numbers and configured providers', async t => {
  const { post, actions } = await fixture(t);
  for (const body of [null, [], {}, { action: 'constructor' }, { action: 'pause' },
    { action: 'resume', provider: 'unknown' }, { action: 'approve', issue: '1' },
    { action: 'reject', issue: 0 }, { action: 'retry', issue: 1.5 }, { action: 'deliver' },
    { action: 'run-once', force: true }, { action: 'pause', provider: 'codex', issue: 1 }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  const valid = ['approve', 'reject', 'retry', 'deliver'].map(action => ({ action, issue: 7 }))
    .concat(['pause', 'resume'].map(action => ({ action, provider: 'codex' })), { action: 'run-once' });
  for (const body of valid) {
    const result = await post(body);
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.text), { ok: true, message: 'Hotovo.' });
  }
  assert.deepEqual(actions, valid);
});

test('limits the streamed body in bytes and reports malformed JSON', async t => {
  const { send, auth, actions } = await fixture(t);
  const body = '{"action":"run-once"}'.padEnd(10 * 1024);
  const post = text => send('/api/action', 'POST', { ...auth, 'Transfer-Encoding': 'chunked' }, text);
  assert.equal((await post(body)).status, 200);
  assert.equal((await post(body + ' ')).status, 413);
  assert.equal((await post('ž'.repeat(6000))).status, 413);
  assert.equal((await post('{')).status, 400);
  assert.equal(actions.length, 1);
});

test('API failures return JSON without internal exception details', async t => {
  const { send, auth } = await fixture(t, { getSnapshot() { throw Error('private-detail'); } });
  const res = await send('/api/state', 'GET', auth);
  assert.equal(res.status, 500);
  assert.equal(JSON.parse(res.text).ok, false);
  assert.doesNotMatch(res.text, /private-detail|\bat fixture/);
});

test('rejects an oversized declared length before waiting for its payload', async t => {
  const { port, auth, actions } = await fixture(t);
  const status = await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/action', method: 'POST',
      headers: { ...auth, 'Content-Length': 10241 } }, res => {
      resolve(res.statusCode);
      req.destroy();
    });
    req.on('error', reject);
    req.setTimeout(1500, () => req.destroy(new Error('Server waited for the oversized payload')));
    req.flushHeaders();
  });
  assert.equal(status, 413);
  assert.deepEqual(actions, []);
});

test('desktop mode requires the launch token for the page itself, sent as a header and never in the URL', async t => {
  const { send, auth } = await fixture(t, { requirePageToken: true });
  assert.equal((await send('/')).status, 403);
  assert.equal((await send('/', 'GET', { 'X-Offpeak-Token': 'incorrect' })).status, 403);
  assert.equal((await send('/?token=' + token)).status, 403);
  const page = await send('/', 'GET', auth);
  assert.equal(page.status, 200);
  assert.match(page.text, /SW_TOKEN = 'dashboard-test-token'/);
  assert.equal((await send('/api/state', 'GET', auth)).status, 200);
});
