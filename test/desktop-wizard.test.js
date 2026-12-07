import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { advance, canEnter, finish, goto, initialWizard, restoreWizard, STEPS } from '../desktop/src/wizard.js';
import { configSummary, desktopConfig } from '../desktop/src/config-file.js';
import { currentTerms, enroll, EnrollError } from '../desktop/src/enroll.js';
import { doctorReport } from '../desktop/src/doctor-report.js';
import { createWizardActions } from '../desktop/src/wizard-actions.js';
import { loadConfig } from '../src/config.js';

const example = fs.readFileSync(new URL('../config/offpeak.example.yml', import.meta.url), 'utf8');
const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-desktop-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('wizard steps run in order; later steps need their prerequisites', () => {
  assert.deepEqual(STEPS, ['language', 'hub', 'invite', 'providers', 'keys', 'schedule', 'terms', 'test', 'done']);
  let s = initialWizard();
  assert.equal(s.step, 'language');
  assert.equal(s.hubUrl, 'https://hub.offpeakwork.com');
  for (const step of ['invite', 'providers', 'keys', 'schedule', 'terms', 'test', 'done']) assert.equal(canEnter(s, step), false, step);
  assert.throws(() => goto(s, 'terms'));
  assert.throws(() => advance(s, 'hub'));
  s = advance(s, 'language', { lang: 'en' });
  assert.equal(s.step, 'hub');
  s = advance(s, 'hub', { hubSaved: true, repo: 'me/tasks' });
  assert.equal(s.step, 'invite');
  assert.equal(canEnter(s, 'terms'), false);
  s = advance(s, 'invite', { enrolled: true, currentTerms: 'v2' });
  for (const step of ['providers', 'keys', 'schedule']) s = advance(s, step);
  assert.equal(s.step, 'terms');
  assert.equal(canEnter(s, 'done'), false);
  assert.throws(() => finish(s));
  s = advance(s, 'terms', { termsVersion: 'v2' });
  assert.equal(s.step, 'test');
  s = finish(s);
  assert.equal(s.complete, true);
  assert.equal(s.step, 'done');
});

test('every step is re-runnable from settings and returns to settings when saved', () => {
  let s = finish({ ...initialWizard(), hubSaved: true, enrolled: true, termsVersion: 'v1', currentTerms: 'v1', step: 'test' });
  for (const step of STEPS) {
    const opened = goto(s, step);
    assert.equal(opened.step, step);
    if (step !== 'done') assert.equal(advance(opened, step).step, 'done');
  }
  s = goto(s, 'schedule');
  s = advance(s, 'schedule', { schedule: { days: ['mon'], from: '20:00', to: '23:00' } });
  assert.equal(s.step, 'done');
  assert.equal(s.returnTo, null);
  assert.deepEqual(s.schedule.days, ['mon']);
});

test('a corrupt saved wizard falls back to safe defaults', () => {
  assert.deepEqual(restoreWizard(null), initialWizard());
  assert.deepEqual(restoreWizard({ step: 'nowhere', lang: 'xx', complete: 'yes', hubUrl: 5 }), initialWizard());
  const kept = restoreWizard({ ...initialWizard(), lang: 'en', step: 'keys', hubSaved: true, repo: 'a/b' });
  assert.equal(kept.lang, 'en'); assert.equal(kept.step, 'keys'); assert.equal(kept.repo, 'a/b');
  assert.equal(restoreWizard({ ...initialWizard(), step: 'terms' }).step, 'language');
});

test('the desktop config is the example with the wizard answers, and the agent loads it', t => {
  const dir = temp(t);
  const text = desktopConfig(example, { hubUrl: 'https://hub.offpeakwork.com', repo: 'me/offpeak-tasks',
    workspaceRoot: path.join(dir, 'work'), claude: false });
  let cfg = parse(text);
  assert.equal(cfg.hub.url, 'https://hub.offpeakwork.com');
  assert.equal(cfg.github.repo, 'me/offpeak-tasks');
  assert.equal(cfg.hub.tokenEnv, 'OFFPEAK_HUB_TOKEN');
  assert.equal(cfg.providers.claude.enabled, false);
  assert.match(text, /# After reading the seller terms/);
  const next = desktopConfig(text, { schedule: { days: ['fri', 'sat'], from: '22:00', to: '06:00' }, claude: true, termsVersion: '2026-12-08' });
  cfg = parse(next);
  for (const name of ['codex', 'claude']) assert.deepEqual(cfg.providers[name].windows, [{ days: ['fri', 'sat'], from: '22:00', to: '06:00' }]);
  assert.equal(cfg.providers.claude.enabled, true);
  assert.equal(cfg.hub.termsVersion, '2026-12-08');
  assert.equal(cfg.workspace.root, path.join(dir, 'work'));
  const file = path.join(dir, 'offpeak.yml');
  fs.writeFileSync(file, next);
  const loaded = loadConfig(file, path.join(dir, 'agent'));
  assert.equal(loaded.github.repo, 'me/offpeak-tasks');
  assert.deepEqual(configSummary(next), { hubUrl: 'https://hub.offpeakwork.com', repo: 'me/offpeak-tasks', tokenEnv: 'OFFPEAK_HUB_TOKEN',
    termsVersion: '2026-12-08', claude: true, schedule: { days: ['fri', 'sat'], from: '22:00', to: '06:00' } });
  assert.throws(() => desktopConfig(example, { unknown: 1 }));
});

function hub(routes) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, ...options });
    const route = routes[(options.method ?? 'GET') + ' ' + new URL(url).pathname];
    if (!route) return new Response('{}', { status: 404 });
    const [status, body] = route(options);
    return new Response(JSON.stringify(body), { status });
  };
  return { fetch, calls };
}

test('enrollment exchanges an invite once, accepts an already active bearer, and never follows redirects', async () => {
  const now = () => new Date('2026-12-07T10:00:00Z');
  const invite = hub({
    'GET /api/seller/balance': () => [403, { error: 'forbidden' }],
    'POST /api/seller/hello': () => [200, { id: 's1', token: 'bearer_test_hub_123456', currentTermsVersion: 'v9', termsRequired: true }],
  });
  assert.deepEqual(await enroll({ fetch: invite.fetch, hubUrl: 'https://hub.example.test', code: 'invite-code-1', now }),
    { bearer: 'bearer_test_hub_123456', currentTerms: 'v9' });
  const hello = invite.calls[1];
  assert.equal(hello.url, 'https://hub.example.test/api/seller/hello');
  assert.equal(hello.headers.authorization, 'Bearer invite-code-1');
  assert.deepEqual(JSON.parse(hello.body), { providers: [], probe: { ok: false, ts: '2026-12-07T10:00:00.000Z' } });
  assert.ok(invite.calls.every(c => c.redirect === 'error' && c.signal));
  const active = hub({ 'GET /api/seller/balance': () => [200, { balanceCents: 0, currentTermsVersion: 'v9' }] });
  assert.deepEqual(await enroll({ fetch: active.fetch, hubUrl: 'https://hub.example.test', code: 'active-bearer-1', now }),
    { bearer: 'active-bearer-1', currentTerms: 'v9' });
  assert.equal(active.calls.length, 1);
  const spent = hub({ 'GET /api/seller/balance': () => [403, {}], 'POST /api/seller/hello': () => [403, {}] });
  await assert.rejects(enroll({ fetch: spent.fetch, hubUrl: 'https://hub.example.test', code: 'spent-code-1', now }),
    err => err instanceof EnrollError && err.reason === 'invalid');
  const odd = hub({ 'GET /api/seller/balance': () => [403, {}], 'POST /api/seller/hello': () => [200, { token: 'bad token' }] });
  await assert.rejects(enroll({ fetch: odd.fetch, hubUrl: 'https://hub.example.test', code: 'some-code-1', now }), EnrollError);
  const down = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(enroll({ fetch: down, hubUrl: 'https://hub.example.test', code: 'some-code-1', now }),
    err => err.reason === 'network' && !err.message.includes('some-code-1'));
  assert.equal(await currentTerms({ fetch: active.fetch, hubUrl: 'https://hub.example.test', bearer: 'b' }), 'v9');
});

test('doctor output becomes plain checks with guidance keys; info lines are not failures', () => {
  const stdout = ['Konfigurácia: OK', 'Seller terms: New hub claims are blocked. Read the current seller terms, then set hub.termsVersion to v2.',
    'GitHub prihlásenie: OK', 'me/tasks: OK', 'Codex: Command not found on PATH: codex', 'Claude auth: API key mode (--bare)',
    'Claude: OK', 'git origin: Adresa nezodpovedá repozitáru me/tasks', 'git user.name: OK', 'git user.email: Chýba hodnota user.email',
    'Prehliadač pre náhľady: nenašiel sa.', 'codex sandbox: ZLYHAL: izoláciu sa nepodarilo overiť.', 'codex: outside-window'].join('\n');
  const report = doctorReport({ code: 1, stdout, stderr: '' }, 'me/tasks');
  assert.equal(report.ok, false);
  assert.deepEqual(report.checks.map(c => [c.id, c.ok]), [['terms', false], ['gh', true], ['repo', true], ['codex', false],
    ['claudeKey', true], ['claudeCli', true], ['gitOrigin', false], ['gitIdentity', true], ['gitIdentity', false], ['sandbox', false]]);
  assert.equal(report.checks.find(c => c.id === 'codex').help, 'help.codex');
  const broken = doctorReport({ code: 1, stdout: '', stderr: 'Invalid github.repo' }, '');
  assert.deepEqual(broken.checks.map(c => [c.id, c.ok, c.help]), [['config', false, 'help.config']]);
  assert.equal(doctorReport({ code: 0, stdout: 'Konfigurácia: OK\nCodex: OK', stderr: '' }, 'a/b').ok, true);
});

function actionsFixture(t, { keychain = true, hubRoutes, agent, env = {}, packaged = false, platform = 'win32', unreadable = [] } = {}) {
  const dir = temp(t);
  let saved = null;
  const vault = new Map();
  const secrets = {
    available: () => keychain,
    status: k => !keychain ? 'unavailable' : unreadable.includes(k) ? 'unreadable' : vault.has(k) ? 'stored' : 'missing',
    set: (k, v) => { if (!keychain) return false; vault.set(k, v); return true; },
    get: k => keychain ? vault.get(k) ?? null : null,
    has: k => keychain && vault.has(k),
    delete: k => { vault.delete(k); },
  };
  const runs = [];
  const finished = [];
  const changes = [];
  const fake = hub(hubRoutes ?? {
    'GET /api/seller/balance': o => o.headers.authorization === 'Bearer bearer_test_hub_123456'
      ? [200, { balanceCents: 0, currentTermsVersion: 'v9' }] : [403, {}],
    'POST /api/seller/hello': () => [200, { id: 's1', token: 'bearer_test_hub_123456', currentTermsVersion: 'v9' }],
  });
  const exampleFile = path.join(dir, 'example.yml');
  fs.writeFileSync(exampleFile, example);
  const handle = createWizardActions({
    paths: { configFile: path.join(dir, 'data', 'offpeak.yml'), exampleFile, workspaceRoot: path.join(dir, 'work') },
    loadWizard: () => saved, saveWizard: s => { saved = structuredClone(s); },
    secrets, fetch: fake.fetch, now: () => new Date('2026-12-07T10:00:00Z'), env,
    runAgent: async command => { runs.push(command); return agent?.(command) ?? { code: 0, stdout: 'Konfigurácia: OK\nCodex: OK', stderr: '' }; },
    appInfo: { version: '0.1.0', releasesRepo: 'acme/offpeak-agent', packaged, platform },
    loginItem: { supported: true, get: () => false, set: v => runs.push('login:' + v) },
    openLogs: () => runs.push('logs'), onFinish: s => finished.push(s), onLanguage: () => {},
    onChange: () => changes.push(true),
  });
  return { dir, handle, vault, runs, finished, changes, calls: fake.calls, saved: () => saved,
    config: () => parse(fs.readFileSync(path.join(dir, 'data', 'offpeak.yml'), 'utf8')) };
}

test('the wizard actions write config, keep secrets out of every view and finish into the app', async t => {
  const f = actionsFixture(t);
  let view = await f.handle('wizard:state', {});
  assert.equal(view.step, 'language');
  assert.equal(view.strings['wizard.title'], 'Nastavenie Offpeaku');
  assert.equal(view.releasesUrl, 'https://github.com/acme/offpeak-agent/releases');
  view = await f.handle('wizard:language', { lang: 'en' });
  assert.equal(view.strings['wizard.title'], 'Set up Offpeak');
  view = await f.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  assert.equal(view.step, 'invite');
  assert.equal(f.config().hub.url, 'https://hub.example.test');
  assert.equal(f.config().workspace.root, path.join(f.dir, 'work'));
  view = await f.handle('wizard:enroll', { code: 'invite-code-1' });
  assert.equal(view.step, 'providers');
  assert.equal(view.enrolled, true);
  assert.equal(f.vault.get('hubBearer'), 'bearer_test_hub_123456');
  view = await f.handle('wizard:doctor', {});
  assert.deepEqual(f.runs, ['doctor']);
  assert.equal(view.doctor.ok, true);
  view = await f.handle('wizard:goto', { step: 'keys' });
  view = await f.handle('wizard:key', { claude: 'k'.repeat(40) });
  assert.equal(f.vault.get('anthropicKey'), 'k'.repeat(40));
  assert.equal(f.config().providers.claude.enabled, true);
  assert.equal(view.hasClaudeKey, true);
  view = await f.handle('wizard:schedule', { days: ['sat'], from: '08:00', to: '20:00' });
  assert.deepEqual(f.config().providers.codex.windows, [{ days: ['sat'], from: '08:00', to: '20:00' }]);
  assert.equal(view.step, 'terms');
  assert.equal(view.currentTerms, 'v9');
  view = await f.handle('wizard:terms', { version: 'v8', accept: true });
  assert.equal(view.error, 'terms.unknown');
  assert.equal(f.config().hub.termsVersion, '');
  view = await f.handle('wizard:terms', { version: 'v9', accept: true });
  assert.equal(f.config().hub.termsVersion, 'v9');
  view = await f.handle('wizard:probe', {});
  assert.deepEqual(f.runs.at(-1), 'probe');
  view = await f.handle('wizard:finish', {});
  assert.equal(view.complete, true);
  assert.equal(f.finished.length, 1);
  await f.handle('settings:login-item', { enabled: true });
  await f.handle('settings:open-logs', {});
  assert.deepEqual(f.runs.slice(-2), ['login:true', 'logs']);
  // Turning Claude off removes the stored key.
  await f.handle('wizard:goto', { step: 'keys' });
  view = await f.handle('wizard:key', { claude: null });
  assert.equal(f.vault.has('anthropicKey'), false);
  assert.equal(f.config().providers.claude.enabled, false);
  assert.equal(view.step, 'done');
  for (const v of [view, await f.handle('wizard:state', {})]) {
    const text = JSON.stringify(v);
    assert.doesNotMatch(text, /bearer_test_hub_123456|kkkkkkkkkk|invite-code-1/);
  }
  await assert.rejects(f.handle('wizard:unknown', {}));
});

test('without a keychain the bearer is shown exactly once and no key is stored', async t => {
  const f = actionsFixture(t, { keychain: false });
  await f.handle('wizard:language', { lang: 'sk' });
  await f.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  let view = await f.handle('wizard:enroll', { code: 'invite-code-1' });
  assert.equal(view.keychain, 'unavailable');
  assert.equal(view.bearerOnce, 'bearer_test_hub_123456');
  assert.equal(view.hubEnv, 'OFFPEAK_HUB_TOKEN');
  view = await f.handle('wizard:state', {});
  assert.equal(view.bearerOnce, undefined);
  await f.handle('wizard:goto', { step: 'keys' });
  view = await f.handle('wizard:key', { claude: 'k'.repeat(40) });
  assert.equal(view.error, 'keys.unavailable');
  assert.equal(f.vault.size, 0);
});

test('a spent invite or unreachable hub becomes a plain error without advancing', async t => {
  const f = actionsFixture(t, { hubRoutes: { 'GET /api/seller/balance': () => [403, {}], 'POST /api/seller/hello': () => [403, {}] } });
  await f.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  const view = await f.handle('wizard:enroll', { code: 'spent-code-1' });
  assert.equal(view.error, 'invite.invalid');
  assert.equal(view.step, 'invite');
  assert.equal(view.enrolled, false);
});

async function finishedSetup(f) {
  await f.handle('wizard:language', { lang: 'sk' });
  await f.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  await f.handle('wizard:enroll', { code: 'invite-code-1' });
  await f.handle('wizard:goto', { step: 'terms' });
  await f.handle('wizard:terms', { version: 'v9', accept: true });
  return f.handle('wizard:finish', {});
}

test('every config or secret change is reported so the app restarts the agent; reads and checks are not', async t => {
  const f = actionsFixture(t);
  await f.handle('wizard:state', {});
  await f.handle('wizard:language', { lang: 'en' });
  assert.equal(f.changes.length, 0);
  const expected = [['wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' }], ['wizard:enroll', { code: 'invite-code-1' }],
    ['wizard:key', { claude: 'k'.repeat(40) }], ['wizard:schedule', { days: ['sat'], from: '08:00', to: '20:00' }],
    ['wizard:terms', { version: 'v9', accept: true }]];
  for (const [channel, payload] of expected) {
    const before = f.changes.length;
    if (channel === 'wizard:key') await f.handle('wizard:goto', { step: 'keys' });
    await f.handle(channel, payload);
    assert.equal(f.changes.length, before + 1, channel);
  }
  const before = f.changes.length;
  await f.handle('wizard:doctor', {});
  await f.handle('wizard:goto', { step: 'schedule' });
  await f.handle('wizard:terms', { version: 'v1', accept: true });
  assert.equal(f.changes.length, before);
});

test('a different hub origin drops the stored bearer, the enrollment and the accepted terms', async t => {
  const f = actionsFixture(t);
  await finishedSetup(f);
  assert.equal(f.vault.get('hubBearer'), 'bearer_test_hub_123456');
  // The same origin keeps everything.
  let view = await f.handle('wizard:goto', { step: 'hub' });
  view = await f.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/other' });
  assert.equal(view.enrolled, true);
  assert.equal(view.step, 'done');
  await f.handle('wizard:goto', { step: 'hub' });
  view = await f.handle('wizard:hub', { hubUrl: 'https://hub.typo.test', repo: 'me/other' });
  assert.equal(f.vault.has('hubBearer'), false);
  assert.equal(view.enrolled, false);
  assert.equal(view.complete, false);
  assert.equal(view.termsVersion, '');
  assert.equal(view.step, 'invite');
  assert.equal(f.config().hub.termsVersion, '');
  assert.equal(f.config().hub.url, 'https://hub.typo.test');
});

test('packaged builds accept only an https hub', async t => {
  const f = actionsFixture(t, { packaged: true });
  const view = await f.handle('wizard:hub', { hubUrl: 'http://localhost:8787', repo: 'me/tasks' });
  assert.equal(view.error, 'hub.invalid');
  assert.equal(view.hubSaved, false);
  const dev = actionsFixture(t);
  assert.equal((await dev.handle('wizard:hub', { hubUrl: 'http://localhost:8787', repo: 'me/tasks' })).hubSaved, true);
});

test('without a keychain, Claude can use ANTHROPIC_API_KEY from the environment, and never without one', async t => {
  const withKey = actionsFixture(t, { keychain: false, env: { ANTHROPIC_API_KEY: 'k'.repeat(40) } });
  await withKey.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  await withKey.handle('wizard:goto', { step: 'keys' });
  let view = await withKey.handle('wizard:key', { claude: true });
  assert.equal(view.error, undefined);
  assert.equal(view.envClaudeKey, true);
  assert.equal(withKey.config().providers.claude.enabled, true);
  assert.doesNotMatch(JSON.stringify(view), /kkkkkkkkkk/);
  const without = actionsFixture(t, { keychain: false });
  await without.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  await without.handle('wizard:goto', { step: 'keys' });
  view = await without.handle('wizard:key', { claude: true });
  assert.equal(view.error, 'keys.unavailable');
  assert.equal(without.config().providers.claude.enabled, false);
  // With a keychain the key is stored instead; the environment shortcut is refused.
  const keychain = actionsFixture(t, { env: { ANTHROPIC_API_KEY: 'k'.repeat(40) } });
  await keychain.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  await keychain.handle('wizard:goto', { step: 'keys' });
  assert.equal((await keychain.handle('wizard:key', { claude: true })).error, 'keys.invalid');
});

test('the view tells the page its platform and links no terms page (there is no versioned public seller terms page)', async t => {
  const f = actionsFixture(t, { platform: 'darwin' });
  const view = await f.handle('wizard:state', {});
  assert.equal(view.platform, 'darwin');
  assert.equal('termsUrl' in view, false);
});

test('without a keychain the issued bearer is fingerprinted, and a different bearer in the environment is flagged', async t => {
  for (const [envValue, mismatch] of [['bearer_test_old_hub_1234', true], ['bearer_test_hub_123456', false]]) {
    const f = actionsFixture(t, { keychain: false, env: { OFFPEAK_HUB_TOKEN: envValue } });
    await f.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
    await f.handle('wizard:enroll', { code: 'invite-code-1' });
    const view = await f.handle('wizard:state', {});
    assert.equal(view.envBearerMismatch, mismatch, envValue);
    assert.doesNotMatch(JSON.stringify(view), /bearer_test_old_hub|[0-9a-f]{64}/);
    assert.match(f.saved().bearerFingerprint, /^[0-9a-f]{64}$/);
  }
  // A new hub origin forgets the fingerprint, so the old variable is withheld from the new hub.
  const f = actionsFixture(t, { keychain: false, env: { OFFPEAK_HUB_TOKEN: 'bearer_test_hub_123456' } });
  await f.handle('wizard:hub', { hubUrl: 'https://hub.example.test', repo: 'me/tasks' });
  await f.handle('wizard:enroll', { code: 'invite-code-1' });
  await f.handle('wizard:goto', { step: 'hub' });
  await f.handle('wizard:hub', { hubUrl: 'https://hub.other.test', repo: 'me/tasks' });
  assert.equal(f.saved().bearerFingerprint, '');
  assert.equal((await f.handle('wizard:state', {})).envBearerMismatch, true);
});

test('a stored key the keychain can no longer read is reported so the seller can enter it again', async t => {
  const f = actionsFixture(t, { unreadable: ['hubBearer', 'anthropicKey'] });
  const view = await f.handle('wizard:state', {});
  assert.equal(view.hubBearerUnreadable, true);
  assert.equal(view.claudeKeyUnreadable, true);
  const fine = await actionsFixture(t).handle('wizard:state', {});
  assert.equal(fine.hubBearerUnreadable, false);
});
