import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { ConfigError, EXAMPLE, loadConfig, REPO_DIR } from '../src/config.js';

function config(t, overrides = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sw-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.yml');
  writeFileSync(file, JSON.stringify({ github: { repo: 'x/y' }, workspace: { root: dir }, ...overrides }));
  return loadConfig(file);
}

test('overrides merge with independent defaults; arrays replace defaults', t => {
  const cfg = config(t, { roles: { triage: ['claude'] } });
  assert.equal(cfg.github.ghCommand, 'gh');
  assert.deepEqual(cfg.pricing.sizes, {S:19,M:49,L:119});
  assert.deepEqual(cfg.roles.triage, ['claude']);
  assert.deepEqual(cfg.roles.plan, ['claude', 'codex']);
  assert.equal(cfg.providers.codex.windows.length, 2);
});

test('ConfigError collects independent errors, including unsafe workspace', t => {
  assert.throws(() => config(t, { github: { repo: '' }, runner: { maxFixRounds: -1 },
    workspace: { root: path.join(REPO_DIR, 'nested') }, roles: { execute: ['unknown'] },
    providers: { codex: { windows: [{ days: ['Monday'], from: '25:00', to: '12:00' }] } }
  }), err => {
    assert.ok(err instanceof ConfigError);
    for (const part of ['github.repo', 'runner.maxFixRounds', 'workspace.root', 'roles.execute', 'days', 'from']) {
      assert.ok(err.message.includes(part), part);
    }
    return true;
  });
});

test('Codex effort is opt-in per role, including for configs predating the example profile', t => {
  const effort = {triage:'low', plan:'medium', execute:'medium', verify:'high', probe:'low'};
  const {providers} = parse(readFileSync(EXAMPLE, 'utf8'));
  assert.deepEqual(config(t, {providers}).providers.codex.effort, effort);
  assert.equal(config(t).providers.codex.effort?.execute, undefined);
  const partial = {verify:'xhigh', probe:'medium'};
  assert.deepEqual(config(t, {providers:{codex:{effort:partial}}}).providers.codex.effort, partial);
  assert.deepEqual(config(t, {providers:{codex:{effort:{}}}}).providers.codex.effort, {});
});

test('Codex effort requires a map of known roles to exact effort levels', t => {
  for (const effort of [null, [], 'medium', {review:'low'}, {execute:'HIGH'}, {plan:null}, {probe:42}]) {
    assert.throws(() => config(t, {providers:{codex:{effort}}}), /providers\.codex\.effort/);
  }
});

test('workspace may not resolve back into checkout through a directory link', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sw-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(REPO_DIR, path.join(dir, 'repo'), 'junction');
  assert.throws(() => config(t, { workspace: { root: path.join(dir, 'repo', 'future') } }), /workspace.root/);
});

test('provider arguments cannot override the sandbox, tools or prompt', t => {
  const extraArgs = ['--bare', '--no-session-persistence', '--bare'];
  assert.deepEqual(config(t, { providers: { claude: { extraArgs } } }).providers.claude.extraArgs, extraArgs);
  assert.throws(() => config(t, { providers: { codex: { extraArgs: ['--bare'] } } }), /extraArgs/);
  for (const extraArgs of [['--dangerously-bypass-approvals-and-sandbox'], ['--allowedTools=Bash'], ['-s', 'danger-full-access']]) {
    assert.throws(() => config(t, { providers: { codex: { extraArgs } } }), /extraArgs/);
  }
  assert.throws(() => config(t, { providers: { claude: { model: '--permission-mode' } } }), /model/);
});
test('budget defaults and all invalid limits are reported', t => {
  assert.deepEqual(config(t).runner.budget, {maxAgentCallsPerTask:12,maxAgentMinutesPerTask:120,maxAgentCallsPerDay:60});
  assert.throws(() => config(t,{runner:{budget:{maxAgentCallsPerTask:-1,maxAgentMinutesPerTask:0,maxAgentCallsPerDay:0}}}),
    err => err.problems.filter(s => s.includes('runner.budget')).length === 3);
});

test('invalid credit packs, automation switches, confidence and subscription prices are reported together', t => {
  assert.throws(() => config(t, {runner:{autoDeliver:{enabled:1,minConfidence:1.01}},
    pricing:{autoApproveFromCredit:'yes',creditPacks:[{pay:100,credit:-1}]}, subscriptions:{codex:{monthly:-1}}}),
  err => ['autoDeliver.enabled','minConfidence','autoApproveFromCredit','creditPacks','subscriptions.codex.monthly']
    .every(field => err.message.includes(field)));
});

test('hub configuration rejects inline secrets and malformed YAML diagnostics omit their contents', t=>{
  const secret='test-secret-that-must-not-be-printed';
  assert.throws(()=>config(t,{hub:{token:secret}}),err=>!err.message.includes(secret) && /hub/.test(err.message));
  const dir=mkdtempSync(path.join(tmpdir(),'offpeak-config-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'bad.yml');
  writeFileSync(file,'hub:\n  token: ['+secret+'\n');
  assert.throws(()=>loadConfig(file),err=>err instanceof ConfigError && !err.message.includes(secret));
});

test('remote seller hubs require HTTPS and local HTTP requires an exact loopback host',t=>{
  for(const host of ['hub.example','localhost.example','127.0.0.2','[::2]']) {
    assert.throws(()=>config(t,{hub:{url:'http://'+host}}),/hub.url/);
  }
  for(const url of ['https://hub.example','http://localhost:4790','http://127.0.0.1','http://[::1]']) {
    assert.equal(config(t,{hub:{url,termsVersion:'v1'}}).hub.url,url);
  }
});

test('hub terms are explicitly configured and workspace retention is between one and ninety days',t=>{
  const url='https://hub.example.test';
  for(const termsVersion of [undefined,'']) assert.equal(config(t,{hub:{url,termsVersion}}).hub.termsVersion,'');
  for(const termsVersion of [null,23,' v1','v\n1']) {
    assert.throws(()=>config(t,{hub:{url,termsVersion}}),/hub\.termsVersion/);
  }
  // Preview-first work (paid only if the buyer pays) is accepted unless the seller opts out.
  assert.equal(config(t,{hub:{url}}).hub.acceptPreviewFirst,true);
  assert.equal(config(t,{hub:{url,acceptPreviewFirst:false}}).hub.acceptPreviewFirst,false);
  for(const acceptPreviewFirst of ['no',0,null]) assert.throws(()=>config(t,{hub:{url,acceptPreviewFirst}}),/hub\.acceptPreviewFirst/);
  const {root,retentionDays}=config(t).workspace;
  assert.equal(retentionDays,7);
  for(const retentionDays of [0,91,1.5,'7',null]) {
    assert.throws(()=>config(t,{workspace:{root,retentionDays}}),/workspace\.retentionDays/);
  }
  for(const retentionDays of [1,90]) assert.equal(config(t,{workspace:{root,retentionDays}}).workspace.retentionDays,retentionDays);
});

test('preview settings default to automatic screenshots within the hub cap and reject unknown values',t=>{
  assert.deepEqual(config(t).preview,{screenshots:'auto',browserPath:'',maxBytes:3145728});
  const browserPath=path.resolve(tmpdir(),'chrome');
  assert.equal(config(t,{preview:{screenshots:'off',browserPath}}).preview.browserPath,browserPath);
  for(const [preview,field] of [[{screenshots:'on'},'preview.screenshots'],[{browserPath:'chrome'},'preview.browserPath'],
    [{browserPath:browserPath+'\n'},'preview.browserPath'],[{maxBytes:3145729},'preview.maxBytes'],[{maxBytes:1000},'preview.maxBytes'],
    [{extra:true},'preview'],[[],'preview']]) {
    assert.throws(()=>config(t,{preview}),new RegExp('Invalid '+field.replace('.','\\.')+'(\\n|$)'));
  }
});
