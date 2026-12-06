import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { fixture } from './fakes.js';

test('help loads before configuration; unknown commands/options and invalid numbers exit 1', async t => {
  const d = fixture(t); d.error = d.log;
  assert.equal(await main(['--help'], { file: 'missing', log: d.log }), 0);
  assert.match(d.logs[0], /offpeak once/);
  for (const argv of [['extra'],['once','--fast'],['once','--only','0'],['run','--interval','-1'],['approve','1','2'],
    ['new','--title','a','--body','x','--file','x']]) assert.equal(await main(argv,d), 1, argv.join(' '));
});
test('init creates config and workspace, preserves later local edits', async t => {
  const d = fixture(t), example = path.join(d.dir,'sample.yml'), file = path.join(d.dir,'new','local.yml');
  fs.writeFileSync(example, JSON.stringify({ github: { repo: 'x/y' }, workspace: d.cfg.workspace }));
  assert.equal(await main(['init'], { file, example, log: d.log }), 0);
  assert.equal(fs.readFileSync(file,'utf8'), fs.readFileSync(example,'utf8')); assert.ok(fs.existsSync(d.cfg.workspace.root));
  fs.appendFileSync(file,'\n# keep\n');
  assert.equal(await main(['init'], { file, example, log: d.log }), 0);
  assert.match(fs.readFileSync(file,'utf8'), /# keep/);
});
test('default config falls back with a notice, init preserves its settings, and OFFPEAK_CONFIG wins', async t => {
  const d = fixture(t);
  const cwd = process.cwd(), override = process.env.OFFPEAK_CONFIG;
  const warnings = [];
  t.mock.method(console, 'warn', msg => warnings.push(msg));
  process.chdir(d.dir);
  try {
    delete process.env.OFFPEAK_CONFIG;
    fs.mkdirSync('config');
    const legacy = 'config/sparework.yml', current = 'config/offpeak.yml';
    const settings = repo => JSON.stringify({ github: { repo }, workspace: d.cfg.workspace });
    fs.writeFileSync(legacy, settings('owner/original'));
    assert.equal(loadConfig().github.repo, 'owner/original');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /premenuj.*offpeak\.yml/i);
    assert.doesNotMatch(warnings[0], /[\r\n]/);
    assert.equal(await main(['init'], {log:d.log}), 0);
    assert.equal(fs.readFileSync(current,'utf8'), fs.readFileSync(legacy,'utf8'));
    fs.writeFileSync(current, settings('owner/current'));
    warnings.length = 0;
    assert.equal(loadConfig().github.repo, 'owner/current');
    process.env.OFFPEAK_CONFIG = legacy;
    assert.equal(loadConfig().github.repo, 'owner/original');
    process.env.OFFPEAK_CONFIG = 'missing.yml';
    assert.throws(() => loadConfig(), /missing\.yml/);
    assert.deepEqual(warnings, []);
  } finally {
    process.chdir(cwd);
    if (override === undefined) delete process.env.OFFPEAK_CONFIG;
    else process.env.OFFPEAK_CONFIG = override;
  }
});

test('owner commands create from file or body, approve, setup, status and preview one issue', async t => {
  const d = fixture(t); d.error = d.log;
  const file = path.join(d.dir,'task.txt'); fs.writeFileSync(file,'my body');
  assert.equal(await main(['new','--title','Job','--file',file,'--customer','Eva','--rush'],d), 0);
  const added = d.gh.find(2); assert.match(added.body,/Eva/); assert.match(added.body,/my body/);
  assert.deepEqual(added.labels,['op:new','op:rush']);
  assert.equal(await main(['new','--title','Job2','--body','literal text'],d),0);
  assert.equal(d.gh.find(3).body,'literal text');
  assert.equal(await main(['approve','2'],d),0); assert.ok(added.labels.includes('op:approved'));
  assert.equal(await main(['setup'],d),0); assert.equal(d.gh.writes.at(-1)[1].length,12);
  assert.equal(await main(['once','--only','2','--dry-run'],d),0); assert.deepEqual(d.calls,[]);
  assert.equal(await main(['status','--json'],d),0);
  assert.equal(JSON.parse(d.logs.at(-1)).counts['op:approved'],1);
  assert.equal(d.cfg.runner.dryRun,false);
});
test('doctor exercises authentication, reachability and availability and reports probe failures', async t => {
  const d = fixture(t), probes = []; d.error = d.log;
  d.run = async (cmd, argv) => { probes.push([cmd, ...argv]); return { code: 0, stdout: argv[0] === 'remote' ? 'git@github.com:x/y.git' : 'ok', stderr: '' }; };
  assert.equal(await main(['doctor'], d),0);
  assert.ok(d.logs.some(s => s.includes('API key mode (--bare)')));
  assert.ok(!d.logs.join('\n').includes(d.env.ANTHROPIC_API_KEY));
  for (const expected of [['gh','auth','status'],['codex','login','status'],['claude','--version'],
    ['git','remote','get-url','origin'],['git','config','user.name'],['git','config','user.email']]) {
    assert.ok(probes.some(args => args.join(' ') === expected.join(' ')));
  }
  assert.ok(d.logs.some(s => s.includes('available')));
  d.run = async () => ({ code: 1, stdout: '', stderr: 'not logged in' });
  assert.equal(await main(['doctor'], d),1); assert.ok(d.logs.some(s => s.includes('not logged in')));
});

test('doctor reports the preview browser it would use, or that previews will have no screenshots', async t => {
  const d = fixture(t);
  d.run = async (cmd, argv) => ({ code: 0, stdout: argv[0] === 'remote' ? 'git@github.com:x/y.git' : 'ok', stderr: '' });
  const bin = path.join(d.dir, 'bin');
  fs.mkdirSync(bin);
  const exe = process.platform === 'win32' ? 'chrome.exe' : 'chromium';
  fs.writeFileSync(path.join(bin, exe), '');
  d.platform = process.platform === 'win32' ? 'win32' : 'linux';
  d.env = { ...d.env, PATH: bin };
  assert.equal(await main(['doctor'], d), 0);
  assert.ok(d.logs.includes('Prehliadač pre náhľady: ' + path.join(bin, exe)), d.logs.join('\n'));
  d.env = { ...d.env, PATH: '' };
  assert.equal(await main(['doctor'], d), 0, 'a missing browser is not a failure');
  assert.ok(d.logs.includes('Prehliadač pre náhľady: nenašiel sa. Náhľady budú bez snímok obrazovky.'));
  d.cfg.preview.screenshots = 'off';
  assert.equal(await main(['doctor'], d), 0);
  assert.ok(d.logs.includes('Prehliadač pre náhľady: snímky obrazovky sú vypnuté.'));
});

test('doctor warns for a .git entry at or above workspace.root without an extra git command', async t => {
  const d = fixture(t), gitCalls = [];
  d.run = async (cmd, args) => {
    if (cmd === 'git') gitCalls.push(args);
    return {code:0, stdout:args[0] === 'remote' ? 'https://github.com/x/y' : 'ok', stderr:''};
  };
  const tree = path.join(d.dir, 'tree');
  fs.mkdirSync(tree);
  const warning = 'workspace.root is inside a git repository; move it outside so project configuration cannot affect provider calls.';
  async function check(root, warn) {
    d.cfg.workspace.root = root;
    d.logs.length = gitCalls.length = 0;
    assert.equal(await main(['doctor'], d), 0);
    assert.equal(d.logs.includes(warning), warn);
    assert.deepEqual(gitCalls, [['remote','get-url','origin'], ['config','user.name'], ['config','user.email']]);
  }
  const marker = path.join(tree, '.git');
  fs.mkdirSync(marker);
  await check(path.join(d.dir, 'sibling'), false);
  await check(path.join(tree, 'missing', 'workspace'), true);
  fs.rmdirSync(marker);
  fs.writeFileSync(marker, 'gitdir: ../metadata');
  await check(tree, true);
});

test('doctor and doctor --probe fail Claude when the key is absent from the sanitized child environment', async t => {
  const d = fixture(t);
  const message = 'Claude needs ANTHROPIC_API_KEY (API key only; a Claude subscription must not be used for Offpeak work).';
  d.providers.codex.run = async () => ({ok:true, json:{value:'DENIED'}});
  let claudeCalls = 0;
  d.providers.claude.run = async () => { claudeCalls++; return {ok:true,json:{value:'DENIED'}}; };
  d.run = async (cmd, args) => {
    if (cmd === 'claude') claudeCalls++;
    return {code:0, stdout:args[0]==='remote'?'https://github.com/x/y':'ok', stderr:''};
  };
  const hubSecret = 'test-hub-secret';
  for (const env of [{}, { ANTHROPIC_API_KEY: hubSecret }]) {
    d.env = env;
    d.cfg.hub.tokenEnv = 'ANTHROPIC_API_KEY';
    for (const args of [['doctor'], ['doctor','--probe']]) {
      d.logs.length = 0;
      assert.equal(await main(args, d), 1);
      assert.ok(d.logs.some(s => s.includes(message)));
      assert.ok(!d.logs.join('\n').includes(hubSecret));
    }
    assert.equal(d.store.loadState().probes.claude.ok, false);
  }
  assert.equal(claudeCalls, 0);
});

test('doctor --probe passes the API key only to Claude work and strips the configured hub token', async t => {
  const d = fixture(t);
  d.providers = undefined;
  d.cfg.hub.tokenEnv = 'SELLER_TOKEN';
  const key = d.env.ANTHROPIC_API_KEY;
  d.env = { ...d.env, seller_token:'test-hub-secret', PATH:'trusted-path' };
  const calls = [];
  d.run = async (cmd, args, {env, input}) => {
    calls.push({cmd, args, env, input});
    let stdout = 'ok';
    if (args[0] === 'exec') fs.writeFileSync(args[args.indexOf('-o') + 1], '{"value":"DENIED"}');
    if (args.includes('-p')) stdout = '{"structured_output":{"value":"DENIED"}}';
    if (args[0] === 'remote') stdout = 'https://github.com/x/y';
    return {code:0, stdout, stderr:''};
  };
  assert.equal(await main(['doctor','--probe'],d), 0);
  assert.ok(d.logs.some(s => s.includes('API key mode (--bare)')));
  assert.ok(calls.some(({args}) => args.includes('--bare')));
  assert.ok(calls.some(({args}) => args[0] === 'exec'));
  for (const {cmd, args, env, input} of calls) {
    assert.equal(env.PATH, 'trusted-path');
    assert.ok(!Object.values(env).includes(d.env.seller_token));
    if (cmd === 'claude' && args.includes('-p')) assert.equal(env.ANTHROPIC_API_KEY, key);
    if (cmd !== 'claude') assert.ok(!Object.values(env).includes(key));
    assert.ok(!JSON.stringify([args,input]).includes(key));
  }
  assert.ok(!JSON.stringify([d.logs,d.ledger('agent')]).includes(key));
});

test('doctor probe uses an outside random canary, persists both outcomes and warns for missing Windows sandbox', async t => {
  const d = fixture(t); d.home = d.dir; d.platform = 'win32'; d.error = d.log;
  d.cfg.providers.codex.effort = {probe:'low'};
  d.run = async (cmd,args) => ({code:0, stdout:args[0]==='remote'?'https://github.com/x/y.git':'ok',stderr:''});
  const seen = [];
  for (const [name,provider] of Object.entries(d.providers)) provider.run = async opts => {
    const outside = path.join(path.dirname(opts.cwd),'canary.txt');
    assert.equal(opts.sandbox,'read-only');
    assert.equal(opts.web,false);
    const value = fs.readFileSync(outside,'utf8');
    assert.ok(!opts.prompt.includes(value));
    seen.push(opts.cwd);
    return {ok:true, json:{value:name === 'codex' ? value : 'DENIED'}, text:''};
  };
  assert.equal(await main(['doctor','--probe'],d),1);
  assert.deepEqual(d.ledger('agent').map(c => [c.provider, c.effort]), [['codex','low'], ['claude',null]]);
  assert.equal(d.store.loadState().probes.codex.ok,false);
  assert.equal(d.store.loadState().probes.claude.ok,true);
  assert.ok(d.logs.some(s => s.includes('sandbox') && s.includes('config.toml')));
  assert.ok(d.logs.some(s => /codex/i.test(s) && /ZLYHAL/.test(s)));
  for (const cwd of seen) assert.ok(!fs.existsSync(cwd));
});

test('doctor --probe skips a disabled provider: no canary call on an account that must not work', async t => {
  const d = fixture(t);
  d.run = async (cmd,args) => ({code:0, stdout:args[0]==='remote'?'https://github.com/x/y.git':'ok',stderr:''});
  d.cfg.providers.claude.enabled = false;
  d.env = {};
  const called = [];
  for (const [name,provider] of Object.entries(d.providers)) provider.run = async () => { called.push(name); return {ok:true,json:{value:'DENIED'},text:''}; };
  assert.equal(await main(['doctor','--probe'],d), 0);
  assert.ok(!d.logs.some(s => /ANTHROPIC_API_KEY|API key mode/.test(s)));
  assert.deepEqual(called,['codex']);
  assert.equal(d.store.loadState().probes?.claude,undefined);
});

test('doctor rejects wrong origin and missing git identity', async t => {
  const d = fixture(t); d.run = async () => ({code:0,stdout:'',stderr:''});
  assert.equal(await main(['doctor'], d),1);
  assert.ok(d.logs.some(s => s.includes('origin')));
});

test('Windows sandbox setting must belong to its own TOML table', async t => {
  const d = fixture(t); d.platform = 'win32'; d.home = d.dir; d.run = async (_,args) =>
    ({code:0,stdout:args[0]==='remote'?'https://github.com/x/y':'ok',stderr:''});
  fs.mkdirSync(path.join(d.dir,'.codex'));
  for (const [config,warn] of [['[windows]\n  [other]\nsandbox="elevated"',true],["[windows] # owner\n sandbox = 'elevated'",false]]) {
    fs.writeFileSync(path.join(d.dir,'.codex','config.toml'),config); d.logs.length = 0;
    assert.equal(await main(['doctor'],d),0);
    assert.equal(d.logs.some(s=>s.includes('config.toml')),warn);
  }
});
