import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { assertTaskRef, GitDelivery } from '../src/git.js';

function setup(t, pushFailure = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-git-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const src = path.join(root, 'out');
  fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'REPORT.md'), 'real content');
  const calls = [];
  let worktree;
  const git = new GitDelivery({ repoDir: root, run: async (cmd, argv, { cwd }) => {
    assert.equal(cmd, 'git'); calls.push(argv);
    if (argv[0] === 'symbolic-ref') return { code: pushFailure ? 1 : 0, stdout: 'refs/remotes/origin/trunk\n', stderr: '' };
    if (argv[0] === 'worktree' && argv[1] === 'add') {
      worktree = argv[4]; fs.mkdirSync(worktree, { recursive: true });
    }
    if (argv[0] === 'commit') {
      assert.equal(cwd, worktree);
      assert.equal(fs.readFileSync(path.join(cwd, 'deliveries', '5-example', 'REPORT.md'), 'utf8'), 'real content');
    }
    return { code: pushFailure && argv[0] === 'push' ? 1 : 0, stdout: '', stderr: 'push failed' };
  } });
  return { git, src, calls, publish: () => git.publish({ issue: { number: 5, title: 'T & %X%' }, slug: 'example', sourceDir: src }) };
}
test('isolated worktree uses remote default branch, literal commit title and force-with-lease', async t => {
  const { calls, publish, src } = setup(t);
  fs.mkdirSync(path.join(src, 'docs'));
  fs.writeFileSync(path.join(src, 'docs', 'AGENTS.md'), 'nested instructions');
  assert.deepEqual(await publish(), { branch: 'task/5' });
  assert.deepEqual(calls[0], ['fetch','origin']);
  assert.equal(calls[2].at(-1), 'origin/trunk');
  assert.deepEqual(calls[3], ['add','deliveries/5-example']);
  assert.deepEqual(calls[4], ['commit','-m','delivery: #5 T & %X%']);
  assert.deepEqual(calls[5], ['push','-u','origin','task/5','--force-with-lease']);
  assert.deepEqual(calls.at(-1).slice(0,3), ['worktree','remove','--force']);
});
test('failed push uses main fallback and always cleans up', async t => {
  const { calls, publish } = setup(t, true);
  await assert.rejects(publish(), /push failed/);
  assert.equal(calls[2].at(-1), 'origin/main');
  assert.equal(fs.existsSync(calls[2][4]), false);
  assert.equal(calls.at(-1)[1], 'remove');
});

test('cleanup after failed worktree creation preserves the original error', async t => {
  const { git, publish } = setup(t);
  const run = git.run;
  git.run = async (cmd, argv, opts) => argv[0] === 'worktree'
    ? { code: 1, stderr: argv[1] === 'add' ? 'cannot create worktree' : 'unregistered path' }
    : run(cmd, argv, opts);
  await assert.rejects(publish(), /cannot create worktree/);
});
test('rejects links out of deliveries and nested Git metadata', async t => {
  const { src, publish, calls } = setup(t);
  const link = path.join(src, 'link');
  fs.symlinkSync(path.dirname(src), link, 'junction');
  await assert.rejects(publish(), /link/i); fs.unlinkSync(link);
  fs.mkdirSync(path.join(src, '.git'));
  await assert.rejects(publish(), /\.git/i);
  assert.equal(calls.some(args => args[0] === 'push'), false);
});

test('only task refs can be pushed', () => {
  for (const ref of ['main', 'task/-1', 'task/1:main', 'task/1\n', 'refs/heads/task/1']) assert.throws(() => assertTaskRef(ref));
  assert.doesNotThrow(() => assertTaskRef('task/12'));
});

test('Git delivery rejects provider configuration before staging, including without a scan callback', async t => {
  for (const [name, type] of [['site/.claude/settings.json', /claude-config/], ['.mcp.json', /claude-config/],
    ['site/.codex/config.toml', /codex-config/], ['AGENTS.md', /codex-config/]]) {
    const { src, publish, calls } = setup(t);
    const file = path.join(src, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}');
    await assert.rejects(publish(), type);
    assert.ok(!calls.some(args => args[0] === 'add' || args[0] === 'push'));
  }
});

test('publication validates the copied bytes after git fetch, before staging or pushing', async t => {
  const {git, src, calls} = setup(t);
  const checkOutput = dir => {
    assert.notEqual(dir,src); assert.equal(fs.readFileSync(path.join(dir,'REPORT.md'),'utf8'),'real content');
    throw new Error('withheld');
  };
  await assert.rejects(git.publish({issue:{number:5,title:'T'},slug:'example',sourceDir:src,checkOutput}),/withheld/);
  assert.ok(!calls.some(args => args[0] === 'add' || args[0] === 'push'));
});
