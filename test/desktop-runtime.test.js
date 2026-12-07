import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createSecretStore } from '../desktop/src/secrets.js';
import { agentEnv, agentSpawn, backoffDelay, dashboardOriginFrom, freePort, stopArgs } from '../desktop/src/agent-process.js';
import { createLogWriter, redact } from '../desktop/src/logs.js';
import { attentionFrom, isIdle, jobEvents, providersToPause, trayStatus } from '../desktop/src/status.js';
import { loadSettings, saveSettings } from '../desktop/src/settings.js';
import { t } from '../desktop/src/strings.js';
import { scanText } from '../src/leakscan.js';

const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-desktop-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

function fakeSafeStorage({ available = true, backend } = {}) {
  return {
    isEncryptionAvailable: () => available,
    ...(backend && { getSelectedStorageBackend: () => backend }),
    encryptString: s => Buffer.from('enc:' + [...s].reverse().join('')),
    decryptString: b => { const s = b.toString(); if (!s.startsWith('enc:')) throw new Error('bad'); return [...s.slice(4)].reverse().join(''); },
  };
}

test('secrets are encrypted at rest with safeStorage and only known names are stored', t => {
  const file = path.join(temp(t), 'secrets.json');
  const store = createSecretStore({ safeStorage: fakeSafeStorage(), file, platform: 'win32' });
  assert.equal(store.available(), true);
  assert.equal(store.set('hubBearer', 'bearer-value-123456'), true);
  assert.equal(store.set('anthropicKey', 'key-value-1234567890'), true);
  assert.throws(() => store.set('other', 'x'));
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /bearer-value|key-value/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const again = createSecretStore({ safeStorage: fakeSafeStorage(), file, platform: 'win32' });
  assert.equal(again.get('hubBearer'), 'bearer-value-123456');
  assert.equal(again.has('anthropicKey'), true);
  again.delete('anthropicKey');
  assert.equal(again.get('anthropicKey'), null);
  assert.equal(again.status('anthropicKey'), 'missing');
  assert.equal(again.status('hubBearer'), 'stored');
  fs.writeFileSync(file, '{"hubBearer":"!!!"}');
  assert.equal(again.get('hubBearer'), null);
  // For example after a macOS update that denies the keychain item: stored but unreadable.
  assert.equal(again.status('hubBearer'), 'unreadable');
  assert.equal(createSecretStore({ safeStorage: fakeSafeStorage({ available: false }), file, platform: 'darwin' }).status('hubBearer'),
    'unavailable');
  fs.writeFileSync(file, 'not json');
  assert.equal(again.get('hubBearer'), null);
});

test('without encryption, or with the Linux plain-text backend, nothing is stored or read', t => {
  const dir = temp(t);
  for (const [options, platform] of [[{ available: false }, 'linux'], [{ backend: 'basic_text' }, 'linux'], [{ available: false }, 'darwin']]) {
    const file = path.join(dir, platform + String(options.available) + '.json');
    const store = createSecretStore({ safeStorage: fakeSafeStorage(options), file, platform });
    assert.equal(store.available(), false);
    assert.equal(store.set('hubBearer', 'bearer-value-123456'), false);
    assert.equal(fs.existsSync(file), false);
    assert.equal(store.get('hubBearer'), null);
    assert.equal(store.has('hubBearer'), false);
  }
  assert.equal(createSecretStore({ safeStorage: fakeSafeStorage({ backend: 'gnome_libsecret' }), file: path.join(dir, 'k.json'),
    platform: 'linux' }).available(), true);
});

test('agent children run the bundled runtime as Node with an argument array and no shell', () => {
  const spec = agentSpawn({ execPath: '/opt/Offpeak/offpeak', agentDir: '/opt/agent', cwd: '/data', command: 'dashboard', port: 41000, env: { A: '1' } });
  assert.equal(spec.file, '/opt/Offpeak/offpeak');
  assert.deepEqual(spec.args, [path.join('/opt/agent', 'src', 'cli.js'), 'dashboard', '--port', '41000']);
  assert.equal(spec.options.shell, false);
  assert.equal(spec.options.windowsHide, true);
  assert.equal(spec.options.cwd, '/data');
  assert.deepEqual(spec.options.env, { A: '1' });
  for (const [command, args] of [['run', ['run']], ['doctor', ['doctor']], ['probe', ['doctor', '--probe']]]) {
    assert.deepEqual(agentSpawn({ execPath: 'e', agentDir: 'a', cwd: 'c', command, env: {} }).args.slice(1), args);
  }
  for (const bad of [{ command: 'once --force' }, { command: 'dashboard', port: 0 }, { command: 'dashboard', port: '4777' },
    { command: 'dashboard', port: 70000 }, { command: '__proto__' }]) {
    assert.throws(() => agentSpawn({ execPath: 'e', agentDir: 'a', cwd: 'c', env: {}, ...bad }), JSON.stringify(bad));
  }
});

test('the agent environment is an allowlist plus exactly the secrets that child needs', () => {
  const base = { PATH: '/bin', Path: 'ignored-duplicate', HOME: '/home/user', APPDATA: 'x', HTTPS_PROXY: 'p', CODEX_HOME: 'c',
    AWS_SECRET_ACCESS_KEY: 'no', GH_TOKEN: 'no', OPENAI_API_KEY: 'no', ANTHROPIC_API_KEY: 'from-shell', OFFPEAK_HUB_TOKEN: 'from-shell',
    NODE_OPTIONS: '--require evil.js', ELECTRON_RUN_AS_NODE: '0', OFFPEAK_DASHBOARD_TOKEN: 'old' };
  const common = { base, configFile: '/data/offpeak.yml', homeDir: '/data/state', tokenEnv: 'OFFPEAK_HUB_TOKEN' };
  const runner = agentEnv({ ...common, secrets: { hubBearer: 'b'.repeat(20), anthropicKey: 'k'.repeat(30) } });
  assert.deepEqual(runner, { PATH: '/bin', HOME: '/home/user', APPDATA: 'x', HTTPS_PROXY: 'p', CODEX_HOME: 'c',
    ELECTRON_RUN_AS_NODE: '1', OFFPEAK_CONFIG: '/data/offpeak.yml', OFFPEAK_HOME: '/data/state',
    OFFPEAK_HUB_TOKEN: 'b'.repeat(20), ANTHROPIC_API_KEY: 'k'.repeat(30) });
  const dashboard = agentEnv({ ...common, secrets: {}, dashboardToken: 'd'.repeat(48) });
  assert.equal(dashboard.OFFPEAK_DASHBOARD_TOKEN, 'd'.repeat(48));
  assert.equal('ANTHROPIC_API_KEY' in dashboard, false);
  assert.equal('OFFPEAK_HUB_TOKEN' in dashboard, false);
  const custom = agentEnv({ ...common, tokenEnv: 'SELLER_TOKEN', secrets: { hubBearer: 'b'.repeat(20) } });
  assert.equal(custom.SELLER_TOKEN, 'b'.repeat(20));
  assert.throws(() => agentEnv({ ...common, tokenEnv: 'PATH', secrets: { hubBearer: 'x' } }));
});

test('on macOS the agent PATH also has the usual Homebrew and user tool folders, without duplicates', () => {
  const common = { configFile: 'c', homeDir: 'h', secrets: {} };
  const mac = agentEnv({ ...common, base: { PATH: '/usr/bin:/bin:/usr/local/bin' }, platform: 'darwin', home: '/home/user' });
  assert.equal(mac.PATH, ['/opt/homebrew/bin', '/home/user/.local/bin', '/home/user/.npm-global/bin', '/home/user/.volta/bin', '/usr/bin', '/bin', '/usr/local/bin']
    .join(':'));
  const bare = agentEnv({ ...common, base: {}, platform: 'darwin', home: '/home/user' });
  assert.equal(bare.PATH, '/opt/homebrew/bin:/usr/local/bin:/home/user/.local/bin:/home/user/.npm-global/bin:/home/user/.volta/bin');
  assert.equal(agentEnv({ ...common, base: { PATH: '/usr/bin' }, platform: 'linux', home: '/home/user' }).PATH, '/usr/bin');
  assert.equal(agentEnv({ ...common, base: { Path: 'x' }, platform: 'win32', home: 'h' }).Path, 'x');
});

test('a crashed dashboard restarts with growing, capped delays', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(backoffDelay), [5000, 15000, 60000, 300000, 900000, 900000]);
});

test('the dashboard origin comes only from the agent loopback line for the requested port; stopping uses taskkill args on Windows', async () => {
  assert.equal(dashboardOriginFrom('http://127.0.0.1:41000', 41000), 'http://127.0.0.1:41000');
  assert.equal(dashboardOriginFrom('  http://127.0.0.1:41000\r', 41000), 'http://127.0.0.1:41000');
  assert.equal(dashboardOriginFrom('http://127.0.0.1:41000', 41001), null);
  for (const line of ['http://example.test:41000', 'http://127.0.0.1:0', 'https://127.0.0.1:1', 'x http://127.0.0.1:41000', 'http://127.0.0.1:99999']) {
    assert.equal(dashboardOriginFrom(line, 41000), null, line);
  }
  assert.deepEqual(stopArgs(1234, 'win32', 'WINROOT'), { file: path.win32.join('WINROOT', 'System32', 'taskkill.exe'), args: ['/pid', '1234', '/T', '/F'] });
  assert.equal(stopArgs(1234, 'linux'), null);
  assert.throws(() => stopArgs('1234; rm', 'win32', 'WINROOT'));
  assert.throws(() => stopArgs(1234, 'win32', ''));
  const port = await freePort(net);
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
});

test('logs never contain the bearer, keys, the dashboard token or recognizable credentials', t => {
  const dir = temp(t);
  const secrets = ['bearer_value_abcdef123456', 'key-value-abcdefghijklmnop', 'e'.repeat(48)];
  const write = createLogWriter({ dir, now: () => new Date('2026-12-07T10:00:00Z'), secrets: () => secrets });
  write('runner', 'claimed with bearer_value_abcdef123456 and key-value-abcdefghijklmnop\n');
  // Built from parts so this file itself passes the public export's leak gate.
  const anthropic = 'sk-' + 'ant-', github = 'gh' + 'p_';
  write('dashboard', 'token ' + 'e'.repeat(48) + ' and ' + anthropic + 'a'.repeat(30) + ' ' + github + 'b'.repeat(30) + '\nAuthorization: Bearer abc.def\n');
  const file = path.join(dir, 'offpeak-2026-12-07.log');
  const text = fs.readFileSync(file, 'utf8');
  for (const value of [...secrets, anthropic, github, 'abc.def']) assert.equal(text.includes(value), false, value);
  assert.match(text, /^2026-12-07T10:00:00\.000Z \[runner\] claimed with \[redacted\]/m);
  assert.equal(scanText(text, 'offpeak.log', {}), null);
  assert.equal(redact('short', ['short']), 'short');
});

test('tray status maps the dashboard snapshot to idle, working, paused, outside hours and error', () => {
  const provider = { name: 'codex', enabled: true, paused: false, activeWindowEnd: '2026-12-07T23:59:00Z' };
  const snapshot = { runner: { locked: false }, providers: [provider], tasks: [{ number: 3, state: 'delivered' }] };
  assert.deepEqual(trayStatus({ snapshot }), { state: 'idle' });
  assert.deepEqual(trayStatus({ snapshot: { ...snapshot, tasks: [{ number: 7, state: 'working' }] } }), { state: 'working', job: '#7' });
  assert.deepEqual(trayStatus({ snapshot: { ...snapshot, runner: { locked: true } } }), { state: 'working' });
  assert.deepEqual(trayStatus({ snapshot: { ...snapshot, providers: [{ ...provider, activeWindowEnd: null }] } }), { state: 'outside' });
  assert.deepEqual(trayStatus({ snapshot: { ...snapshot, providers: [{ ...provider, paused: true }] } }), { state: 'outside' });
  assert.deepEqual(trayStatus({ snapshot, paused: true }), { state: 'paused' });
  assert.deepEqual(trayStatus({ snapshot, paused: true, pausing: true }), { state: 'pausing' });
  assert.deepEqual(trayStatus({ snapshot, error: true, paused: true }), { state: 'error' });
  assert.deepEqual(trayStatus({}), { state: 'starting' });
  assert.deepEqual(trayStatus({ setup: true }), { state: 'setup' });
  assert.equal(t('en', 'tray.working', { job: '#7' }), 'Offpeak is working on job #7');
  assert.equal(t('sk', 'tray.outside'), 'Mimo vašich hodín pre Offpeak');
});

test('pausing holds every active provider and stops the runner only once no pass is running', () => {
  const snapshot = { runner: { locked: true }, providers: [{ name: 'codex', paused: false }, { name: 'claude', paused: true },
    { name: 'extra', paused: false }] };
  assert.deepEqual(providersToPause(snapshot), ['codex', 'extra']);
  assert.deepEqual(providersToPause(null), []);
  assert.equal(isIdle(snapshot), false);
  assert.equal(isIdle({ ...snapshot, runner: { locked: false } }), true);
  assert.equal(isIdle(null), false);
});

test('notifications report delivered and failed jobs by number only, never on the first snapshot', () => {
  const before = { tasks: [{ number: 1, state: 'working', title: 'Logo for Červená' }, { number: 2, state: 'review' }] };
  const after = { tasks: [{ number: 1, state: 'delivered', title: 'Logo for Červená' }, { number: 2, state: 'failed' }, { number: 3, state: 'delivered' }] };
  assert.deepEqual(jobEvents(null, after), []);
  assert.deepEqual(jobEvents(before, after), [{ kind: 'delivered', job: '#1' }, { kind: 'failed', job: '#2' }]);
  assert.deepEqual(jobEvents(after, after), []);
});

test('agent log lines that need attention map to fixed notices without their text', () => {
  const cases = [
    ['New hub claims are blocked. Read the current seller terms, then set hub.termsVersion to v2.', 'terms'],
    ['Pred prevzatím úlohy prijmite aktuálne podmienky pre riešiteľov.', 'terms'],
    ['Check the seller credential. Redeem an invite with offpeak hub sync in a terminal.', 'credential'],
    ['Your acceptance rate is under review. You can continue claiming tasks.', 'probation'],
    ['Vašu mieru prijatia preveruje správca. Môžete ďalej preberať úlohy.', 'probation'],
    ['An administrator restricted new claims. 2026-12-01T00:00:00.000Z reason', 'restricted'],
    ['Správca obmedzil preberanie nových úloh.', 'restricted'],
    ['Hub task abc: delivered', null], ['', null],
  ];
  for (const [line, kind] of cases) assert.equal(attentionFrom(line), kind, line);
});

test('desktop settings survive a restart and a corrupt file falls back to defaults', t => {
  const file = path.join(temp(t), 'desktop.json');
  assert.deepEqual(loadSettings(file), { paused: false, wizard: null, pausedProviders: [] });
  saveSettings(file, { paused: true, wizard: { step: 'hub' }, pausedProviders: ['codex', '../bad'] });
  assert.deepEqual(loadSettings(file), { paused: true, wizard: { step: 'hub' }, pausedProviders: ['codex'] });
  fs.writeFileSync(file, '[1,2');
  assert.deepEqual(loadSettings(file), { paused: false, wizard: null, pausedProviders: [] });
  fs.writeFileSync(file, '{"paused":"yes","wizard":5}');
  assert.deepEqual(loadSettings(file), { paused: false, wizard: null, pausedProviders: [] });
});
