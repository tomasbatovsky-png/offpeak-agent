import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { childEnv, runProcess, stopActiveProcesses } from '../src/proc.js';
import { main } from '../src/cli.js';
import { startDashboard } from '../src/dashboard/start.js';
import { createActions } from '../src/dashboard/actions.js';
import { fixture } from './fakes.js';

test('provider and tool children never receive the desktop dashboard token or the run-as-node switch', () => {
  const env = { PATH: 'p', OFFPEAK_DASHBOARD_TOKEN: 'a'.repeat(48), offpeak_dashboard_token: 'b', OFFPEAK_HUB_TOKEN: 'x',
    ELECTRON_RUN_AS_NODE: '1' };
  assert.deepEqual(childEnv({ hub: { tokenEnv: 'OFFPEAK_HUB_TOKEN' } }, env), { PATH: 'p' });
});

test('on SIGTERM the agent can stop every running tool or provider child, grouped ones by process group', async () => {
  const make = pid => Object.assign(new EventEmitter(), { pid, stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), killed: [], kill(signal) { this.killed.push(signal); } });
  const plain = make(101), grouped = make(102);
  const first = runProcess(process.execPath, [], {}, () => plain, 'linux');
  const second = runProcess(process.execPath, [], { processGroup: true }, () => grouped, 'linux');
  const kills = [];
  stopActiveProcesses((pid, signal) => kills.push([pid, signal]));
  assert.deepEqual(plain.killed, ['SIGTERM']);
  assert.deepEqual(kills, [[-102, 'SIGKILL']]);
  plain.emit('close', null); grouped.emit('close', null);
  await Promise.all([first, second]);
  kills.length = 0; plain.killed.length = 0;
  stopActiveProcesses((pid, signal) => kills.push([pid, signal]));
  assert.deepEqual([kills, plain.killed], [[], []]);
});

test('in the desktop app a dashboard run-once pass stays attached, so stopping the dashboard stops it', async t => {
  const d = fixture(t); const launched = [];
  const proc = Object.assign(new EventEmitter(), { pid: 7, kill(signal) { launched.push(['kill', signal]); },
    unref() { launched.push('unref'); } });
  d.spawn = (cmd, args, opts) => { launched.push({ cmd, args, opts }); return proc; };
  const act = createActions({ ...d, attachedRunOnce: true });
  assert.equal((await act({ action: 'run-once' })).ok, true);
  assert.equal(launched[0].opts.detached, false);
  // Its output goes through the dashboard's own output into the app's redacted log.
  assert.deepEqual(launched[0].opts.stdio, ['ignore', 'inherit', 'inherit']);
  assert.equal(launched.includes('unref'), false);
  stopActiveProcesses(() => {});
  assert.deepEqual(launched.at(-1), ['kill', 'SIGTERM']);
  proc.emit('exit', 0);
  launched.length = 0;
  stopActiveProcesses(() => {});
  assert.deepEqual(launched, []);
});

test('dashboard rejects a malformed desktop token before starting a server', async t => {
  const d = fixture(t); d.error = d.log;
  for (const value of ['', 'short', 'g'.repeat(48), 'a'.repeat(47), 'a'.repeat(129)]) {
    d.logs.length = 0;
    d.env = { ...d.env, OFFPEAK_DASHBOARD_TOKEN: value };
    assert.equal(await main(['dashboard', '--port', '1'], d), 1, JSON.stringify(value));
    assert.ok(d.logs.some(s => s.includes('OFFPEAK_DASHBOARD_TOKEN')));
  }
});

test('startDashboard passes a desktop launch token through and gates the page with it', async t => {
  const d = fixture(t); d.run = async () => ({ code: 0, stdout: 'ok', stderr: '' });
  const htmlPath = path.join(d.dir, 'page.html');
  fs.writeFileSync(htmlPath, "<script>var SW_TOKEN = '__SW_TOKEN__';</script>");
  const token = 'c'.repeat(48);
  const server = await startDashboard(d, { port: 0, htmlPath, token, requirePageToken: true });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/')).status, 403);
  const page = await fetch(base + '/', { headers: { 'x-offpeak-token': token } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), new RegExp(token));
});
