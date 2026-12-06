import test from 'node:test';
import assert from 'node:assert/strict';
import { GhCli, GhError } from '../src/github.js';

function fake(responses) {
  const calls = [];
  const gh = new GhCli({ repo: 'x/y', ghCommand: 'my-gh', run: async (cmd, argv, opts) => {
    assert.equal(cmd, 'my-gh'); calls.push({ argv, opts });
    return { code: 0, stdout: '', stderr: '', ...responses.shift() };
  } });
  return { gh, calls };
}
test('merges only a task branch with the exact squash and delete arguments', async () => {
  const {gh,calls} = fake([{}]);
  await gh.mergePR('task/27');
  await assert.rejects(async () => gh.mergePR('main'));
  assert.deepEqual(calls.map(c => c.argv), [['pr','merge','task/27','-R','x/y','--squash','--delete-branch']]);
});
test('gh lists and normalizes issues and comment authors; preserves queue timestamps', async () => {
  const issue = { number: 7, title: 'T', body: 'B', author: { login: 'me' }, labels: [{ name: 'op:new' }], createdAt: '2026-01-01' };
  const { gh, calls } = fake([{ stdout: JSON.stringify([issue]) }, { stdout: JSON.stringify({ ...issue,
    comments: [{ author: { login: 'customer' }, body: 'text', createdAt: 'time' }] }) }]);
  const [i] = await gh.listIssues({ label: 'op:new' });
  assert.equal(i.author, 'me'); assert.deepEqual(i.labels, ['op:new']); assert.equal(i.createdAt, issue.createdAt);
  assert.deepEqual(calls[0].argv, ['issue','list','-R','x/y','--state','open','--label','op:new','--limit','200','--json','number,title,body,labels,author,createdAt,updatedAt']);
  assert.deepEqual((await gh.getIssue(7)).comments, [{ author: 'customer', body: 'text', createdAt: 'time' }]);
});
test('mutations preserve literal titles and stdin bodies, use one label edit, skip empty edits', async () => {
  const { gh, calls } = fake([{}, {}, { stdout: 'https://github.com/x/y/issues/42\n' }, {}, {}, {}, { stdout: 'https://github.com/x/y/pull/3\n' }]);
  const body = 'a\n& %PATH%', title = 'title & test';
  await gh.comment(42, body); await gh.setLabels(42, {}); await gh.setLabels(42, { add: ['a','b'], remove: ['c'] });
  assert.equal(await gh.createIssue({ title, body, labels: ['op:new','op:rush'] }), 42);
  await gh.closeIssue(42, body); await gh.ensureLabels([{ name: 'a', color: 'ffffff', description: 'd' }]);
  assert.match(await gh.createPR({ branch: 'task/42', title, body }), /pull\/3$/);
  assert.deepEqual(calls[0], { argv: ['issue','comment','42','-R','x/y','--body-file','-'], opts: { input: body } });
  assert.deepEqual(calls[1].argv.slice(5), ['--add-label','a','--add-label','b','--remove-label','c']);
  assert.ok(calls[2].argv.includes(title)); assert.equal(calls[2].opts.input, body);
  assert.deepEqual(calls[5].argv, ['label','create','a','--color','ffffff','--description','d','--force','-R','x/y']);
  assert.equal(calls[6].opts.input, body);
});
test('missing PR is distinct from a CLI outage', async () => {
  const { gh } = fake([{ stdout: '{"state":"MERGED"}' }, { code: 1, stderr: 'no pull requests found for branch task/1' }, { code: 1, stderr: 'auth failed' }]);
  assert.equal(await gh.prState('task/1'), 'MERGED'); assert.equal(await gh.prState('task/1'), null);
  await assert.rejects(gh.prState('task/1'), err => err instanceof GhError && err.message.includes('auth failed'));
});

test('PR creation preserves a nonzero diagnostic including an existing delivery URL', async () => {
  const { gh } = fake([{ code: 1, stderr: 'a pull request for branch "task/1" into branch "main" already exists:\nhttps://github.com/x/y/pull/42' }]);
  await assert.rejects(gh.createPR({ branch: 'task/1', title: 'T', body: 'B' }),
    err => err instanceof GhError && err.message.includes('https://github.com/x/y/pull/42'));
});

test('caches authenticated login, lists closed issues, retrieves open PR URL and caps comments', async () => {
  const { gh, calls } = fake([{stdout:'owner'}, {stdout:'[]'}, {stdout:'{"state":"OPEN","url":"url"}'}, {}]);
  assert.deepEqual(await Promise.all([gh.login(), gh.login()]), ['owner','owner']);
  assert.deepEqual(calls[0].argv, ['api','user','--jq','.login']);
  await gh.listIssues({ label:'op:delivered', state:'all' });
  assert.equal(calls[1].argv[calls[1].argv.indexOf('--state') + 1], 'all');
  assert.equal(await gh.openPrUrl('task/1'), 'url');
  await gh.comment(1, 'a'.repeat(60100));
  assert.equal(calls.at(-1).opts.input.length, 60000);
});

test('a legacy hub issue body can be replaced using stdin',async()=>{
  const {gh,calls}=fake([{}]);
  await gh.setIssueBody(42,'Hub task: old');
  assert.deepEqual(calls,[{argv:['issue','edit','42','-R','x/y','--body-file','-'],opts:{input:'Hub task: old'}}]);
});

test('issue deletion confirms the number in the configured repository',async()=>{
  const {gh,calls}=fake([{}]);
  await gh.deleteIssue(42);
  assert.deepEqual(calls,[{argv:['issue','delete','42','-R','x/y','--yes'],opts:{}}]);
});
