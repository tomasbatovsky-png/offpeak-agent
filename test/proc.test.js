import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { runProcess } from '../src/proc.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function child() {
  const proc = new EventEmitter();
  Object.assign(proc, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  return proc;
}
test('process port preserves argv, cwd, stdin, utf8 and exit code', async () => {
  const proc = child(), args = ['a & %x%', 'two words'];
  const result = runProcess(process.execPath, args, { input: 'payload', cwd: '/job', env: { KEY: 'one' } },
    (cmd, argv, opts) => {
      assert.equal(cmd, process.execPath); assert.deepEqual(argv, args);
      assert.equal(opts.cwd, '/job'); assert.equal(opts.shell, false); assert.equal(opts.env.KEY, 'one');
      return proc;
    });
  assert.equal(proc.stdin.read().toString(), 'payload');
  const buf = Buffer.from('ž'); proc.stdout.write(buf.subarray(0, 1)); proc.stdout.write(buf.subarray(1));
  proc.stderr.write('diagnostic'); proc.emit('close', 3);
  assert.deepEqual(await result, { code: 3, stdout: 'ž', stderr: 'diagnostic' });
});
test('timeout terminates the child and reports failure', async () => {
  const proc = child();
  proc.kill = () => proc.emit('close', null);
  const result = await runProcess(process.execPath, [], { timeoutMs: 2 }, () => proc);
  assert.notEqual(result.code, 0); assert.match(result.stderr, /timeout/i);
});
test('missing executable returns a nonzero result', async () => {
  const proc = child();
  const result = runProcess(process.execPath, [], {}, () => proc);
  proc.emit('error', new Error('ENOENT'));
  assert.match((await result).stderr, /ENOENT/);
});

test('executable lookup uses the owner PATH independently of the task working directory', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-lookup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin'), cwd = path.join(root, 'job');
  fs.mkdirSync(bin); fs.mkdirSync(cwd);
  const name = process.platform === 'win32' ? 'provider.cmd' : 'provider';
  for (const dir of [bin, cwd]) fs.writeFileSync(path.join(dir, name), '', { mode: 0o700 });
  let actual;
  const proc = child();
  const pending = runProcess('provider', [], { cwd, env: { PATH: bin } }, cmd => { actual = cmd; return proc; });
  proc.emit('close', 0);
  assert.equal((await pending).code, 0);
  // Windows CI temp dirs may be 8.3 short names (RUNNER~1); compare the resolved long paths.
  assert.equal(fs.realpathSync.native(actual), fs.realpathSync.native(path.join(bin, name)));
});

test('timeout terminates the process tree on Windows and uses SIGKILL on Unix', async () => {
  for (const platform of ['win32', 'linux']) {
    const proc = child(), calls = [];
    proc.pid = 123;
    proc.kill = signal => calls.push(signal);
    const spawn = (cmd, args, opts) => {
      if (!calls.length) { calls.push('started'); return proc; }
      assert.equal(opts.shell, false);
      calls.push([path.win32.basename(cmd).toLowerCase(), args]);
      const killer = child(); queueMicrotask(() => killer.emit('close', 0)); return killer;
    };
    const r = await runProcess(process.execPath, [], { timeoutMs: 2 }, spawn, platform);
    assert.equal(r.timedOut, true);
    if (platform === 'win32') {
      assert.match(calls[1][0], /^taskkill(?:\.exe)?$/);
      assert.deepEqual(calls[1][1], ['/pid','123','/T','/F']);
    } else assert.equal(calls[1], 'SIGKILL');
  }
});

test('a process-group child starts detached without a shell and its whole group is killed on Unix timeout', async () => {
  const proc = child(), spawned = [], killed = [];
  proc.pid = 4242;
  proc.kill = signal => killed.push(['child', signal]);
  const spawn = (cmd, args, opts) => { spawned.push(opts); return proc; };
  const r = await runProcess(process.execPath, ['--x'], { timeoutMs: 2, processGroup: true }, spawn, 'linux',
    (pid, signal) => killed.push([pid, signal]));
  assert.equal(r.timedOut, true);
  assert.deepEqual([spawned[0].shell, spawned[0].detached], [false, true]);
  assert.deepEqual(killed, [[-4242, 'SIGKILL']]);
  // Without the option nothing changes: no detached child, only the child itself is killed.
  const plain = child(), opts = [];
  plain.pid = 7; plain.kill = signal => killed.push(['plain', signal]);
  await runProcess(process.execPath, [], { timeoutMs: 2 }, (c, a, o) => { opts.push(o); return plain; }, 'linux', () => assert.fail('no group kill'));
  assert.equal(opts[0].detached, false);
  assert.deepEqual(killed.at(-1), ['plain', 'SIGKILL']);
  // A group that is already gone falls back to the child.
  const gone = child(); gone.pid = 9; gone.kill = signal => killed.push(['gone', signal]);
  await runProcess(process.execPath, [], { timeoutMs: 2, processGroup: true }, () => gone, 'linux', () => { throw new Error('ESRCH'); });
  assert.deepEqual(killed.at(-1), ['gone', 'SIGKILL']);
});

test('a failed taskkill launch falls back to terminating the provider child', async () => {
  const proc = child(); proc.pid = 123;
  let killed = false;
  proc.kill = () => { killed = true; proc.emit('close',null); };
  const spawn = cmd => {
    if (cmd === process.execPath) return proc;
    throw new Error('taskkill could not start');
  };
  const r = await runProcess(process.execPath,[],{timeoutMs:2},spawn,'win32');
  assert.equal(r.timedOut,true); assert.equal(killed,true);
});
