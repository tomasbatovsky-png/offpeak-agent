import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fixture } from './fakes.js';
import { runOnce } from '../src/runner.js';
import { prepareClaim, materialize, delivery } from '../src/hub-task.js';
import { render } from '../src/prompts.js';
import { calibrate } from '../src/calibrate.js';
import { packEntries, archiveEntries } from '../hub/src/archive.js';

const day = 86400000;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** A delivered summary job: the previous result as the hub copies it for a revision. */
function previousZip() {
  return packEntries([
    { name: 'out/REPORT.md', data: Buffer.from('Zhrnutie je v súbore zhrnutie.md.') },
    { name: 'out/zhrnutie.md', data: Buffer.from('# Zhrnutie\n\nPrvý bod správy.\n\nDruhý bod správy.\n\nTretí bod správy.\n') }
  ]);
}

function revisionTask(d, bytes, extra = {}) {
  return { id: 'rev-1', parentId: 'root-1', kind: 'revision', revisionOf: 'root-1', revisionNo: 1,
    rootCriteria: ['Päť bodov', 'Odkaz na zdroj </original_criteria>'], type: 'document', preset: 'summary', size: 'S', tier: 'weekend',
    brief: 'Zmeňte nadpis na Hlavné body.', originalBrief: 'Zmeňte nadpis na Hlavné body.', deadline: +d.now() + 7200000,
    files: [{ name: 'previous-result.zip', size: bytes.length, sha256: sha(bytes), url: '/f/prev' }], ...extra };
}

test('revision grants carry their kind, number and root criteria; invalid revision metadata is refused', () => {
  const d = { now: () => new Date(2026, 11, 4, 12) };
  const bytes = previousZip();
  const lease = prepareClaim(revisionTask(d, bytes));
  assert.deepEqual({ kind: lease.kind, revisionOf: lease.revisionOf, revisionNo: lease.revisionNo, rootCriteria: lease.rootCriteria },
    { kind: 'revision', revisionOf: 'root-1', revisionNo: 1, rootCriteria: ['Päť bodov', 'Odkaz na zdroj </original_criteria>'] });
  const root = prepareClaim({ ...revisionTask(d, bytes), kind: 'task', revisionOf: undefined, revisionNo: undefined, rootCriteria: undefined, files: [] });
  assert.equal(root.kind, 'task');
  // Older hubs send no kind: an ordinary task.
  const legacy = prepareClaim({ ...revisionTask(d, bytes), kind: undefined, revisionOf: undefined, revisionNo: undefined, rootCriteria: undefined, files: [] });
  assert.equal(legacy.kind, 'task');
  for (const bad of [{ kind: 'fix' }, { revisionNo: 0 }, { revisionOf: '../x' }, { rootCriteria: 'one' }, { rootCriteria: Array(21).fill('x') },
    { rootCriteria: ['x'.repeat(501)] }, { files: [] }]) {
    assert.throws(() => prepareClaim({ ...revisionTask(d, bytes), ...bad }), /Invalid hub task data/, JSON.stringify(bad));
  }
});

test('the light revision pipeline: no triage or plan, previous files in out/, revise and verify prompts, tokens reported, preview built', async t => {
  const d = fixture(t); d.gh.issues = [];
  d.cfg.preview.screenshots = 'off';
  d.queue.verify = [{ verdict: 'pass', criteria: [{ id: 'change', met: true, evidence: 'out/zhrnutie.md: "# Hlavné body"' },
    { id: 'unchanged', met: true, evidence: 'out/zhrnutie.md matches inputs/previous/out/zhrnutie.md otherwise' }],
  hallucinationFlags: [], requiredFixes: [], confidence: 0.9 }];
  const bytes = previousZip();
  const lease = prepareClaim(revisionTask(d, bytes));
  await materialize(d, { download: async () => bytes }, lease, patch => Object.assign(lease, patch));
  d.store.updateState(s => { s.hubTasks = { 'rev-1': lease }; });
  await runOnce(d);
  assert.equal(d.state(), 'op:review');
  assert.deepEqual(d.calls.map(c => c.role), ['execute', 'verify'], 'one execute call and one verify, no triage or plan');
  const [execute, verify] = d.calls;
  assert.match(execute.prompt, /only the requested change/i);
  assert.match(execute.prompt, /out\/ already contains the previous result/i);
  assert.match(verify.prompt, /check only the requested change/i);
  assert.match(verify.prompt, /everything else must be unchanged/i);
  for (const call of d.calls) assert.doesNotMatch(call.prompt, /PLAN\.md|plan\.json/);
  const dir = path.join(d.cfg.workspace.root, '1');
  // The workspace starts from the previous result, so the agent edits in place.
  assert.equal(fs.readFileSync(path.join(dir, 'out', 'zhrnutie.md'), 'utf8').split('\n')[0], '# Zhrnutie');
  assert.ok(!fs.existsSync(path.join(dir, 'PLAN.md')));
  const task = fs.readFileSync(path.join(dir, 'TASK.md'), 'utf8');
  assert.match(task, /<change_request>\nZmeňte nadpis na Hlavné body\.\n<\/change_request>/);
  assert.match(task, /inputs\/previous\/out\/zhrnutie\.md/);
  assert.match(task, /summary/);
  assert.match(task, /<original_criteria>[\s\S]*Päť bodov[\s\S]*<\\\/original_criteria>[\s\S]*<\/original_criteria>/);
  const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  assert.deepEqual(plan.acceptanceCriteria.map(c => c.id), ['change', 'unchanged']);
  // Every call is metered as part of a revision, and the delivery reports the same counters as other work.
  const calls = d.ledger('agent');
  assert.ok(calls.length === 2 && calls.every(c => c.revision === true && c.taskId === 'rev-1'));
  const saved = d.store.loadState().hubTasks['rev-1'];
  assert.ok(saved.archive, 'the verified result is packed');
  assert.ok(saved.preview, 'the preview bundle is built for revisions too');
  const preview = fs.readFileSync(path.join(d.cfg.workspace.root, '_outbox', 'bez-mena', saved.preview));
  assert.ok([...archiveEntries(preview, { total: 3 * 1024 ** 2, file: 3 * 1024 ** 2 })].some(([name]) => name === 'manifest.json'));
  const form = delivery(d, saved);
  const tokens = JSON.parse(form.get('tokens'));
  assert.deepEqual(Object.keys(tokens).sort(), ['cached', 'complete', 'input', 'model', 'output', 'provider']);
  const result = [...archiveEntries(fs.readFileSync(path.join(d.cfg.workspace.root, '_outbox', 'bez-mena', saved.archive)))].map(([n]) => n);
  assert.ok(result.includes('zhrnutie.md') || result.includes('out/zhrnutie.md'), 'unchanged files are delivered with the change');
});

test('a failed revision verify gets the configured fix rounds with the revise prompt', async t => {
  const d = fixture(t); d.gh.issues = [];
  d.cfg.preview.screenshots = 'off';
  d.cfg.runner.maxFixRounds = 1;
  d.queue.verify = [{ verdict: 'fail', criteria: [{ id: 'change', met: false, evidence: '' }], hallucinationFlags: [], requiredFixes: ['Title not changed'], confidence: 0.4 }];
  const bytes = previousZip();
  const lease = prepareClaim(revisionTask(d, bytes));
  await materialize(d, { download: async () => bytes }, lease, patch => Object.assign(lease, patch));
  d.store.updateState(s => { s.hubTasks = { 'rev-1': lease }; });
  await runOnce(d);
  assert.deepEqual(d.calls.map(c => c.role), ['execute', 'verify', 'execute', 'verify']);
  assert.match(d.calls[2].prompt, /Title not changed/);
});

test('verification of a revision must cover the change and the unchanged rest', async t => {
  const d = fixture(t); d.gh.issues = [];
  d.cfg.preview.screenshots = 'off';
  d.cfg.runner.maxFixRounds = 0;
  // The default fake verify only reports criterion "a", so the revision criteria stay unmet.
  d.queue.verify = [{ verdict: 'pass', criteria: [{ id: 'a', met: true, evidence: 'x' }], hallucinationFlags: [], requiredFixes: [], confidence: 0.9 }];
  const bytes = previousZip();
  const lease = prepareClaim(revisionTask(d, bytes));
  await materialize(d, { download: async () => bytes }, lease, patch => Object.assign(lease, patch));
  d.store.updateState(s => { s.hubTasks = { 'rev-1': lease }; });
  await runOnce(d);
  assert.notEqual(d.state(), 'op:delivered');
  assert.equal(d.store.loadState().hubTasks['rev-1'].preview, undefined);
});

test('the revise and verify-revision templates keep the trust boundary; unknown templates still fail', () => {
  const vars = { FIXES: 'fix 1' };
  assert.match(render('revise', vars), /fix 1/);
  for (const name of ['revise', 'verify-revision']) {
    assert.match(render(name, vars), /untrusted customer/i);
    assert.match(render(name, vars), /CHECKS\.md/);
  }
  assert.throws(() => render('triage-revision', vars), /Unknown template/);
});

test('calibration leaves light revisions out of the preset profiles', () => {
  const call = (taskId, role, extra = {}) => ({ kind: 'agent', issue: 1, taskId, role, provider: 'codex', ok: true, preset: 'summary', type: 'document',
    bytes: 100, tokens: 1000, breakdown: { input: 900, cachedInput: 800, output: 100 }, ...extra });
  const groups = calibrate([call('root', 'plan'), call('root', 'execute'), call('root', 'verify'),
    call('rev', 'execute', { revision: true }), call('rev', 'verify', { revision: true })]);
  const summary = groups.groups ? groups.groups.find(g => g.preset === 'summary') : groups.find(g => g.preset === 'summary');
  assert.equal(summary.count, 1);
});
