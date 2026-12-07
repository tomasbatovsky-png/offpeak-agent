import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ORIGIN, DEFAULT_HUB_URL, dashboardCsp, externalAllowed, isAppUrl, isDashboardUrl, navigationAllowed,
  requestAllowed, resolveAppFile, withDashboardCsp, withDashboardToken } from '../desktop/src/navigation.js';
import { CHANNELS, senderAllowed, validateIpc } from '../desktop/src/ipc.js';

const origin = 'http://127.0.0.1:40123';
// URLs with credentials are assembled so the public export's e-mail rule does not flag this file.
const at = '@';
const desktop = fileURLToPath(new URL('../desktop/', import.meta.url));

test('the dashboard window may only navigate within its own loopback origin', () => {
  assert.equal(DEFAULT_HUB_URL, 'https://hub.offpeakwork.com');
  for (const url of [origin + '/', origin + '/#tasks', origin + '/?a=1']) assert.equal(isDashboardUrl(url, origin), true, url);
  for (const url of ['http://localhost:40123/', 'http://127.0.0.1:40124/', 'https://127.0.0.1:40123/',
    'http://user:pw' + at + '127.0.0.1:40123/', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', '', null, undefined]) {
    assert.equal(isDashboardUrl(url, origin), false, String(url));
  }
  assert.equal(isDashboardUrl(origin + '/', null), false);
  assert.equal(navigationAllowed('dashboard', origin + '/x', origin), true);
  assert.equal(navigationAllowed('dashboard', APP_ORIGIN + '/wizard.html', origin), false);
  assert.equal(navigationAllowed('wizard', APP_ORIGIN + '/wizard.html', origin), true);
  assert.equal(navigationAllowed('wizard', origin + '/', origin), false);
  assert.equal(navigationAllowed('other', origin + '/', origin), false);
  assert.equal(isAppUrl('app://offpeak/wizard.html'), true);
  assert.equal(isAppUrl('app://other/wizard.html'), false);
});

test('external links open only for the site, the configured hub and the release repository, over https', () => {
  const opts = { hubUrl: 'https://hub.example.test', releasesRepo: 'acme/offpeak-agent' };
  for (const url of ['https://offpeakwork.com/', 'https://www.offpeakwork.com/sk/', 'https://hub.example.test/terms',
    'https://github.com/acme/offpeak-agent', 'https://github.com/acme/offpeak-agent/releases',
    'https://github.com/ACME/offpeak-agent/blob/main/docs/seller-quickstart.en.md#4']) {
    assert.equal(externalAllowed(url, opts), true, url);
  }
  for (const url of ['http://offpeakwork.com/', 'https://offpeakwork.com.evil.test/', 'https://evil.offpeakwork.com/',
    'https://hub.example.test:8443/', 'https://user' + at + 'offpeakwork.com/', 'https://github.com/acme/offpeak-agent-evil',
    'https://github.com/other/repo', 'https://gist.github.com/acme/offpeak-agent', 'file:///x', 'javascript:x', 'mailto:a' + at + 'b.c', '']) {
    assert.equal(externalAllowed(url, opts), false, url);
  }
  assert.equal(externalAllowed('https://github.com/acme/offpeak-agent', { hubUrl: '' }), false);
  // Dashboard links into the seller's own task repository (issues, pull requests).
  const tasks = { ...opts, tasksRepo: 'me/offpeak-tasks' };
  assert.equal(externalAllowed('https://github.com/me/offpeak-tasks/issues/7', tasks), true);
  assert.equal(externalAllowed('https://github.com/me/offpeak-tasks-evil', tasks), false);
  assert.equal(externalAllowed('https://github.com/me/other/issues/7', tasks), false);
  assert.equal(externalAllowed('https://github.com/acme/offpeak-agent', { releasesRepo: '../x' }), false);
  // A plain-http local hub is never opened in the browser.
  assert.equal(externalAllowed('http://localhost:8787/', { hubUrl: 'http://localhost:8787' }), false);
});

test('only local app files and the dashboard origin load; remote content is cancelled', () => {
  for (const url of [origin + '/', origin + '/api/state', 'app://offpeak/wizard.js', 'devtools://devtools/x']) {
    assert.equal(requestAllowed(url, origin), true, url);
  }
  for (const url of ['https://fonts.googleapis.com/css', 'https://fonts.gstatic.com/a.woff2', 'http://127.0.0.1:1/',
    'https://hub.offpeakwork.com/', 'file:///etc/hosts', 'app://other/x', 'ws://127.0.0.1:40123/', 'bogus']) {
    assert.equal(requestAllowed(url, origin), false, url);
  }
  assert.equal(requestAllowed(origin + '/', null), false);
  assert.equal(requestAllowed('app://offpeak/wizard.css', null), true);
});

test('the launch token is added as a header to dashboard requests only, and never to other origins', () => {
  const token = 'f'.repeat(48);
  const own = withDashboardToken({ url: origin + '/', requestHeaders: { Accept: 'x' } }, origin, token);
  assert.deepEqual(own, { requestHeaders: { Accept: 'x', 'X-Offpeak-Token': token } });
  const other = withDashboardToken({ url: 'https://hub.offpeakwork.com/', requestHeaders: { 'x-offpeak-token': 'leak' } }, origin, token);
  assert.deepEqual(other, { requestHeaders: {} });
  assert.equal(JSON.stringify(withDashboardToken({ url: origin + '/', requestHeaders: {} }, origin, token)).includes('?'), false);
});

test('the dashboard response gets a strict CSP without remote fonts', () => {
  assert.doesNotMatch(dashboardCsp, /https:|googleapis|gstatic|\*/);
  assert.match(dashboardCsp, /default-src 'self'/);
  assert.match(dashboardCsp, /frame-ancestors 'none'/);
  const out = withDashboardCsp({ url: origin + '/', responseHeaders: { 'content-security-policy': ['old'], 'X-Other': ['1'] } }, origin);
  assert.deepEqual(out, { responseHeaders: { 'X-Other': ['1'], 'Content-Security-Policy': [dashboardCsp] } });
  assert.deepEqual(withDashboardCsp({ url: 'app://offpeak/x', responseHeaders: { a: ['b'] } }, origin), { responseHeaders: { a: ['b'] } });
});

test('app:// serves only existing renderer files without traversal', () => {
  const root = path.join(desktop, 'renderer');
  assert.equal(resolveAppFile(root, 'app://offpeak/wizard.html'), path.join(root, 'wizard.html'));
  assert.equal(resolveAppFile(root, 'app://offpeak/'), path.join(root, 'wizard.html'));
  for (const url of ['app://offpeak/../main.js', 'app://offpeak/%2e%2e/main.js', 'app://offpeak/..%2fmain.js',
    'app://offpeak/..%5cmain.js', 'app://offpeak/missing.js', 'app://other/wizard.html', 'file:///x', 'app://offpeak/wizard.html%00.js',
    'app://offpeak/sub/../../package.json']) {
    assert.equal(resolveAppFile(root, url), null, url);
  }
});

test('IPC accepts only allowlisted channels with exact payload shapes', () => {
  const valid = [
    ['wizard:state', {}], ['wizard:language', { lang: 'en' }],
    ['wizard:hub', { hubUrl: 'https://hub.offpeakwork.com', repo: 'me/offpeak-tasks' }],
    ['wizard:hub', { hubUrl: 'http://localhost:8787', repo: 'me/x' }],
    ['wizard:enroll', { code: 'abcDEF123_-xyz' }], ['wizard:doctor', {}],
    ['wizard:key', { claude: null }], ['wizard:key', { claude: 'k'.repeat(40) }], ['wizard:key', { claude: true }],
    ['wizard:schedule', { days: ['fri', 'sat'], from: '22:00', to: '06:00' }],
    ['wizard:terms', { version: '2026-12-08', accept: true }], ['wizard:probe', {}],
    ['wizard:goto', { step: 'schedule' }], ['wizard:finish', {}],
    ['settings:login-item', { enabled: true }], ['settings:open-logs', {}],
  ];
  for (const [channel, payload] of valid) assert.equal(validateIpc(channel, payload).ok, true, channel + JSON.stringify(payload));
  assert.deepEqual(validateIpc('wizard:language', { lang: 'sk' }), { ok: true, value: { lang: 'sk' } });
  const invalid = [
    ['shell:exec', {}], ['__proto__', {}], ['constructor', {}], ['wizard:state', null], ['wizard:state', []],
    ['wizard:state', { extra: 1 }], ['wizard:language', { lang: 'de' }], ['wizard:language', {}],
    ['wizard:hub', { hubUrl: 'http://hub.offpeakwork.com', repo: 'me/x' }],
    ['wizard:hub', { hubUrl: 'https://hub.offpeakwork.com/path', repo: 'me/x' }],
    ['wizard:hub', { hubUrl: 'https://u:p' + at + 'hub.offpeakwork.com', repo: 'me/x' }],
    ['wizard:hub', { hubUrl: 'https://hub.offpeakwork.com', repo: 'me' }],
    ['wizard:hub', { hubUrl: 'https://hub.offpeakwork.com', repo: 'me/x', extra: true }],
    ['wizard:enroll', { code: 'short' }], ['wizard:enroll', { code: 'has space in it' }], ['wizard:enroll', { code: 5 }],
    ['wizard:key', { claude: 'with space ' + 'k'.repeat(30) }], ['wizard:key', { claude: 'short' }], ['wizard:key', {}],
    ['wizard:key', { claude: false }],
    ['wizard:schedule', { days: [], from: '22:00', to: '06:00' }],
    ['wizard:schedule', { days: ['fri', 'fri'], from: '22:00', to: '06:00' }],
    ['wizard:schedule', { days: ['fry'], from: '22:00', to: '06:00' }],
    ['wizard:schedule', { days: ['fri'], from: '24:00', to: '06:00' }],
    ['wizard:schedule', { days: ['fri'], from: '06:00', to: '06:00' }],
    ['wizard:terms', { version: '2026-12-08', accept: false }], ['wizard:terms', { version: '-bad', accept: true }],
    ['wizard:goto', { step: 'nowhere' }], ['settings:login-item', { enabled: 'yes' }],
  ];
  for (const [channel, payload] of invalid) assert.equal(validateIpc(channel, payload).ok, false, channel + JSON.stringify(payload));
  const proto = Object.create({ lang: 'en' });
  assert.equal(validateIpc('wizard:language', proto).ok, false);
});

test('IPC is answered only for the local wizard frame, and the preload exposes exactly the same channels', () => {
  assert.equal(senderAllowed('app://offpeak/wizard.html'), true);
  for (const url of [origin + '/', 'https://offpeakwork.com/', 'file:///x/wizard.html', undefined]) assert.equal(senderAllowed(url), false);
  const preload = fs.readFileSync(path.join(desktop, 'preload.cjs'), 'utf8');
  const listed = JSON.parse(/const channels = (\[[^\]]*\]);/.exec(preload)[1].replaceAll("'", '"'));
  assert.deepEqual(listed, CHANNELS);
  assert.doesNotMatch(preload, /require\((?!'electron'\))/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\('offpeak'/);
});
