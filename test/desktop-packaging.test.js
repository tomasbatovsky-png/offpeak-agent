import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { strings } from '../desktop/src/strings.js';
import { missingImports, stageAgent } from '../desktop/scripts/stage-agent.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const json = name => JSON.parse(read(name));
// The public export (package name offpeak-agent) has the workflow at its root instead of under packaging/.
const seller = json('package.json').name === 'offpeak-agent';
const workflow = seller ? '.github/workflows/desktop.yml' : 'packaging/agent/files/.github/workflows/desktop.yml';

test('desktop dependencies are exact pins kept out of the agent core', () => {
  const pkg = json('desktop/package.json');
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['electron', 'electron-builder']);
  for (const version of Object.values(pkg.devDependencies)) assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.devDependencies.electron, '45.4.1');
  assert.deepEqual(pkg.dependencies, { yaml: json('package-lock.json').packages['node_modules/yaml'].version });
  const lock = json('desktop/package-lock.json');
  assert.equal(lock.packages['node_modules/electron'].version, pkg.devDependencies.electron);
  assert.equal(lock.packages['node_modules/electron-builder'].version, pkg.devDependencies['electron-builder']);
  const root = json('package.json');
  assert.deepEqual(Object.keys(root.dependencies).sort(), ['cross-spawn', 'yaml']);
  assert.equal(root.devDependencies, undefined);
});

test('electron-builder targets Windows NSIS x64, macOS dmg arm64+x64 and Linux AppImage, never publishing itself', () => {
  const { build, main, type } = json('desktop/package.json');
  assert.equal(main, 'main.js');
  assert.equal(type, 'module');
  assert.deepEqual(build.win.target, [{ target: 'nsis', arch: ['x64'] }]);
  assert.deepEqual(build.mac.target, [{ target: 'dmg', arch: ['arm64', 'x64'] }]);
  assert.deepEqual(build.linux.target, [{ target: 'AppImage', arch: ['x64'] }]);
  assert.equal(build.publish, null);
  assert.deepEqual(build.extraResources, [{ from: 'staging/agent', to: 'agent' }]);
  // runAsNode stays on: the agent runs as ELECTRON_RUN_AS_NODE children (docs/decisions.md, R11).
  assert.deepEqual(build.electronFuses, { runAsNode: true, enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false, onlyLoadAppFromAsar: true, enableEmbeddedAsarIntegrityValidation: true,
    enableCookieEncryption: true, grantFileProtocolExtraPrivileges: false });
  // Ad-hoc signature for Apple silicon; hardened runtime off because ad-hoc signing cannot satisfy library validation.
  assert.equal(build.mac.identity, '-');
  assert.equal(build.mac.hardenedRuntime, false);
  for (const file of ['main.js', 'preload.cjs']) assert.ok(build.files.includes(file));
  for (const icon of [build.win.icon, build.mac.icon, build.linux.icon]) assert.ok(fs.existsSync(path.join(root, 'desktop', icon)), icon);
  for (const ignore of seller ? ['.gitignore'] : ['.gitignore', 'packaging/agent/files/.gitignore']) {
    assert.match(read(ignore), /^desktop\/dist\/$/m);
    assert.match(read(ignore), /^desktop\/staging\/$/m);
  }
});

test('the main process keeps the documented window and process hardening', () => {
  const main = read('desktop/main.js');
  for (const needle of ['contextIsolation: true', 'sandbox: true', 'nodeIntegration: false', 'webSecurity: true',
    'allowRunningInsecureContent: false', 'webviewTag: false', 'setPermissionRequestHandler', 'setPermissionCheckHandler',
    'setWindowOpenHandler', "'will-navigate'", "'will-redirect'", "'will-attach-webview'", 'onBeforeRequest', 'app.enableSandbox()',
    "action: 'deny'", 'senderAllowed(event.senderFrame?.url)', 'event.sender !== wizardWindow?.webContents',
    "app.setAppUserModelId('com.offpeakwork.desktop')", "app.on('activate'", 'requestSingleInstanceLock', "'error'",
    'knownSecrets', 'dialog.showMessageBoxSync']) {
    assert.ok(main.includes(needle), needle);
  }
  for (const source of [main, ...fs.readdirSync(path.join(root, 'desktop/src')).map(n => read('desktop/src/' + n)), read('desktop/scripts/stage-agent.mjs')]) {
    assert.doesNotMatch(source, /shell:\s*true|nodeIntegration:\s*true|webSecurity:\s*false|contextIsolation:\s*false|sandbox:\s*false/);
    assert.doesNotMatch(source, /dangerously-bypass|bypassPermissions|execSync|(?<![.\w])exec\(/);
  }
  const renderer = read('desktop/renderer/wizard.js');
  assert.doesNotMatch(renderer, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|document\.write/);
  assert.match(read('desktop/renderer/wizard.html'), /Content-Security-Policy" content="default-src 'none'; script-src 'self'/);
  assert.doesNotMatch(read('desktop/renderer/wizard.html'), /<script>|\son\w+=|https?:/);
});

test('Slovak and English strings share keys and placeholders, and neither is empty', () => {
  const sk = strings.sk, en = strings.en;
  assert.deepEqual(Object.keys(sk).sort(), Object.keys(en).sort());
  const vars = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
  for (const key of Object.keys(sk)) {
    assert.ok(sk[key].trim() && en[key].trim(), key);
    assert.deepEqual(vars(sk[key]), vars(en[key]), key);
  }
  assert.match(Object.values(sk).join(' '), /[áäčďéíĺľňóôŕšťúýž]/);
  // Vykanie: no informal imperatives in the Slovak copy.
  assert.doesNotMatch(Object.values(sk).join(' '), /\b(?:Zadaj|Vyber|Skontroluj|Nastav|Klikni|Otvor)\b/);
  const renderer = read('desktop/renderer/wizard.js');
  for (const [, key] of renderer.matchAll(/S\('([\w.]+\w)'\s*[,)]/g)) assert.ok(Object.hasOwn(sk, key), key);
});

test('the public desktop workflow builds on desktop tags with pinned actions and minimal permissions', () => {
  const wf = parse(read(workflow));
  assert.deepEqual(wf.on, { push: { tags: ['desktop-v*'] } });
  assert.deepEqual(wf.permissions, { contents: 'read' });
  const steps = Object.values(wf.jobs).flatMap(job => job.steps);
  for (const step of steps.filter(s => s.uses)) {
    assert.match(step.uses, /^actions\/(?:checkout|setup-node|upload-artifact|download-artifact)@[0-9a-f]{40}$/, step.uses);
    if (step.uses.startsWith('actions/checkout@')) assert.equal(step.with['persist-credentials'], false);
    // No dependency cache in a release workflow: a poisoned cache could reach the installers.
    assert.equal(step.with?.cache, undefined, step.uses);
  }
  // Only the publish job can write, and it checks out and runs no project code.
  for (const [name, job] of Object.entries(wf.jobs)) {
    assert.deepEqual(job.permissions ?? { contents: 'read' }, name === 'publish' ? { contents: 'write' } : { contents: 'read' }, name);
  }
  const publish = wf.jobs.publish.steps;
  assert.ok(publish.every(s => !s.uses || s.uses.startsWith('actions/download-artifact@')));
  assert.doesNotMatch(publish.map(s => s.run ?? '').join('\n'), /npm|node /);
  const upload = wf.jobs.build.steps.find(s => s.uses?.startsWith('actions/upload-artifact@'));
  // Installers live only as long as the publish job needs them.
  assert.equal(upload.with['retention-days'], 1);
  assert.deepEqual(wf.jobs.build.strategy.matrix.include.map(m => m.os), ['windows-latest', 'macos-latest', 'ubuntu-latest']);
  const text = read(workflow);
  assert.match(text, /--draft/);
  assert.doesNotMatch(text, /pull_request_target|\$\{\{\s*github\.(?:event|head_ref)/);
  // Untrusted refs reach shell steps only through the environment.
  assert.doesNotMatch(steps.filter(s => s.run).map(s => s.run).join('\n'), /\$\{\{\s*github\.ref/);
});

test('the staged agent for the installer has its import closure, a built dashboard and no tests or hub server', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-stage-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  await stageAgent({ root, out, install: false, log: () => {} });
  assert.deepEqual(missingImports(out), []);
  for (const name of ['src/cli.js', 'dashboard/dist/index.html', 'config/offpeak.example.yml', 'hub/src/shared.js', 'prompts/plan.md']) {
    assert.ok(fs.existsSync(path.join(out, name)), name);
  }
  for (const name of ['test', 'hub/src/routes.js', 'desktop', 'site', 'docs']) assert.equal(fs.existsSync(path.join(out, name)), false, name);
  const pkg = JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg).sort(), ['dependencies', 'engines', 'name', 'private', 'type', 'version']);
});
