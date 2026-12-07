import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileLock, pidAlive, releaseOwnedLocks } from '../src/lock.js';
import { installStopHandlers } from '../src/signals.js';

const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-lock-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('a dead owner on this computer frees the run lock at once; elsewhere, unknown hosts and live owners keep the time rule', t => {
  const dir = temp(t), file = path.join(dir, 'run.lock');
  const clock = new Date('2026-12-07T10:00:00Z');
  let alive = true;
  const lock = fileLock(file, () => clock, () => alive);
  const owner = { pid: 424242, startedAt: clock.toISOString(), heartbeatAt: clock.toISOString(), token: 'x', host: os.hostname() };
  fs.writeFileSync(file, JSON.stringify(owner));
  assert.equal(lock.locked(), true);
  alive = false;
  assert.equal(lock.locked(), false);
  lock.acquire()();
  for (const other of [{ ...owner, host: 'other-computer' }, { ...owner, host: undefined }]) {
    fs.writeFileSync(file, JSON.stringify(other));
    assert.equal(lock.locked(), true, String(other.host));
  }
  // A new lock records this computer's name.
  fs.rmSync(file);
  const release = lock.acquire();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).host, os.hostname());
  release();
});

test('releaseOwnedLocks frees exactly the locks this process holds', t => {
  const dir = temp(t);
  const now = () => new Date();
  const a = fileLock(path.join(dir, 'a.lock'), now), b = fileLock(path.join(dir, 'b.lock'), now);
  a.acquire();
  const releaseB = b.acquire();
  releaseB();
  fs.writeFileSync(path.join(dir, 'c.lock'), JSON.stringify({ pid: 1, token: 'someone-else', host: 'other-computer' }));
  releaseOwnedLocks();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['c.lock']);
  releaseOwnedLocks();
});

test('SIGTERM, SIGINT and SIGHUP stop children, release locks and exit with the conventional code', () => {
  const target = new EventEmitter();
  const calls = [];
  installStopHandlers(target, { stop: () => calls.push('stop'), release: () => calls.push('release'), exit: code => calls.push(code) });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) target.emit(signal);
  assert.deepEqual(calls, ['stop', 'release', 143, 'stop', 'release', 130, 'stop', 'release', 129]);
});

// A real agent-like process: it holds the run lock and runs a tool child through runProcess, then receives SIGTERM
// (delivered by the OS on Unix; emitted in-process on Windows, which has no catchable SIGTERM).
test('a stopped agent process releases its run lock and stops the tool it started', async t => {
  const dir = temp(t);
  const src = new URL('../src/', import.meta.url).href;
  const script = path.join(dir, 'agent.mjs');
  fs.writeFileSync(script, `
import fs from 'node:fs';
import path from 'node:path';
import { fileLock } from ${JSON.stringify(src + 'lock.js')};
import { runProcess } from ${JSON.stringify(src + 'proc.js')};
import { installStopHandlers } from ${JSON.stringify(src + 'signals.js')};
const dir = process.argv[2];
installStopHandlers();
fileLock(path.join(dir, 'run.lock'), () => new Date()).acquire();
runProcess(process.execPath, ['-e', "require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)",
  path.join(dir, 'tool.pid')]);
const wait = setInterval(() => {
  if (!fs.existsSync(path.join(dir, 'tool.pid'))) return;
  clearInterval(wait);
  if (process.platform === 'win32') process.emit('SIGTERM'); else console.log('ready');
}, 50);
setInterval(() => {}, 1000);
`);
  const child = spawn(process.execPath, [script, dir], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  if (process.platform !== 'win32') {
    child.stdout.on('data', chunk => { if (String(chunk).includes('ready')) child.kill('SIGTERM'); });
  }
  const code = await new Promise(resolve => child.once('exit', (c, signal) => resolve(c ?? signal)));
  assert.equal(code, 143);
  assert.equal(fs.existsSync(path.join(dir, 'run.lock')), false);
  const toolPid = Number(fs.readFileSync(path.join(dir, 'tool.pid'), 'utf8'));
  for (let i = 0; i < 50 && pidAlive(toolPid); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(pidAlive(toolPid), false);
});
