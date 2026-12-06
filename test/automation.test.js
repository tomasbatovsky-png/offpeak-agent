import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'yaml';

const file = name => fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const exists = name => fs.existsSync(new URL('../' + name, import.meta.url));
const pkg = JSON.parse(file('package.json'));
const seller = pkg.name === 'offpeak-agent';
test('package and lockfile agree on the CLI names for this repository', () => {
  const lock = JSON.parse(file('package-lock.json'));
  if (!seller) assert.equal(pkg.name, 'offpeak');
  assert.deepEqual(pkg.bin, seller ? {offpeak:'src/cli.js'} : {offpeak:'src/cli.js', sparework:'src/cli.js'});
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.packages[''].name, pkg.name);
  assert.deepEqual(lock.packages[''].bin, pkg.bin);
});
test('only the private repository ships issue intake and its Slovak form', () => {
  if (seller) {
    assert.equal(exists('.github/ISSUE_TEMPLATE'), false);
    assert.equal(exists('.github/workflows/intake.yml'), false);
    return;
  }
  const form = parse(file('.github/ISSUE_TEMPLATE/task.yml'));
  assert.ok(form.labels.includes('op:new')); assert.ok(form.body.some(f => f.type === 'textarea' && f.validations.required));
  assert.equal(parse(file('.github/ISSUE_TEMPLATE/config.yml')).blank_issues_enabled, false);
  const wf = parse(file('.github/workflows/intake.yml'));
  assert.deepEqual(wf.on.issues.types, ['opened']);
  assert.deepEqual(wf.permissions, { issues: 'write' });
  assert.match(wf.jobs.ack.if, /op:new/);
  const [ack] = wf.jobs.ack.steps;
  assert.equal(ack.uses, 'actions/github-script@v7'); assert.match(ack.with.script, /<!-- offpeak:ack -->/);
  assert.doesNotMatch(ack.with.script, /github\.event\.issue\.body/);
});
test('CI runs the repository test command on Windows and Linux under Node 22', () => {
  const wf = parse(file('.github/workflows/ci.yml'));
  for (const event of ['push', 'pull_request']) {
    const trigger = { branches: ['main'] };
    if (!seller) trigger['paths-ignore'] = ['deliveries/**'];
    assert.deepEqual(wf.on[event], trigger);
  }
  assert.equal(JSON.parse(file('package.json')).scripts.test, 'node --test test/');
  assert.equal(JSON.parse(file('package.json')).scripts['dashboard:build'], 'node dashboard/build.mjs');
  assert.match(file('.gitattributes'), /^deliveries\/\*\* -text$/m);
  if (seller) assert.equal(exists('.github/dependabot.yml'), false);
  else {
    const updates = parse(file('.github/dependabot.yml')).updates;
    assert.deepEqual(updates.map(u => u['package-ecosystem']).sort(), ['github-actions', 'npm']);
    assert.ok(updates.every(u => u.directory === '/' && u.schedule.interval === 'weekly'));
  }
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(wf.jobs.test.strategy.matrix.os, ['ubuntu-latest','windows-latest']);
  assert.ok(wf.jobs.test.steps.some(s => s.with?.['node-version'] === 22));
  const commands = wf.jobs.test.steps.filter(s => s.run).map(s => s.run);
  if (seller) {
    assert.match(commands.shift(), /LICENSE\.md/);
    assert.equal(wf.jobs.test.steps.find(s => s.uses?.startsWith('actions/checkout@')).with['persist-credentials'], false);
  }
  assert.deepEqual(commands, ['npm ci','npm test']);
  if (!seller) {
    // The private repository also tests the hub, which has its own lockfile.
    assert.equal(wf.jobs.hub.defaults.run['working-directory'], 'hub');
    assert.deepEqual(wf.jobs.hub.strategy.matrix.os, ['ubuntu-latest','windows-latest']);
    assert.deepEqual(wf.jobs.hub.steps.filter(s => s.run).map(s => s.run), ['npm ci --ignore-scripts','npm test']);
  }
});
