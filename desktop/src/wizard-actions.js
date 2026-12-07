import fs from 'node:fs';
import path from 'node:path';
import { advance, finish, goto, restoreWizard } from './wizard.js';
import { configSummary, desktopConfig } from './config-file.js';
import { currentTerms, enroll, EnrollError } from './enroll.js';
import { doctorReport } from './doctor-report.js';
import { validateIpc } from './ipc.js';
import { strings } from './strings.js';
import { bearerFingerprint, resolveBearer } from './bearer.js';

const repoSlug = /^[\w.-]+\/[\w.-]+$/;

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, text, { mode: 0o600 });
  fs.renameSync(temp, file);
}

/**
 * The wizard's side effects behind the validated IPC channels. Views never contain a stored secret;
 * only without a keychain is a freshly issued bearer returned once, as the CLI prints it once.
 * @param {object} deps injected paths, persistence, secret store, fetch, clock, agent runner and app hooks
 */
export function createWizardActions({ paths, loadWizard, saveWizard, secrets, fetch, now, env, runAgent, appInfo,
  loginItem, openLogs, onFinish, onLanguage, onChange = () => {} }) {
  let state = restoreWizard(loadWizard());
  let doctor = null, probe = null;

  const readConfig = () => fs.existsSync(paths.configFile) ? fs.readFileSync(paths.configFile, 'utf8') : null;
  function writeConfig(patch) {
    const current = readConfig();
    // A new desktop config starts Codex-only with the app's own workspace; Claude needs the key step.
    const base = current ?? fs.readFileSync(paths.exampleFile, 'utf8');
    writeAtomic(paths.configFile, desktopConfig(base, current ? patch : { workspaceRoot: paths.workspaceRoot, claude: false, ...patch }));
  }
  const tokenEnv = () => { const text = readConfig(); return text ? configSummary(text).tokenEnv : 'OFFPEAK_HUB_TOKEN'; };
  // Never send an environment bearer issued for another hub (see bearer.js).
  const bearer = () => resolveBearer({ stored: secrets.get('hubBearer'), envValue: env?.[tokenEnv()],
    fingerprint: state.bearerFingerprint }).bearer;
  const releasesRepo = repoSlug.test(appInfo.releasesRepo ?? '') ? appInfo.releasesRepo : null;

  function view(extra = {}) {
    const { step, lang, hubUrl, repo, hubSaved, enrolled, claude, schedule, currentTerms: terms, termsVersion, complete, returnTo } = state;
    return { step, lang, hubUrl, repo, hubSaved, enrolled, claude, schedule, currentTerms: terms, termsVersion, complete, returnTo,
      strings: strings[lang], keychain: secrets.available() ? 'keychain' : 'unavailable', hasClaudeKey: secrets.has('anthropicKey'),
      envClaudeKey: Boolean(env?.ANTHROPIC_API_KEY), platform: appInfo.platform ?? process.platform,
      envBearerMismatch: resolveBearer({ stored: secrets.get('hubBearer'), envValue: env?.[tokenEnv()],
        fingerprint: state.bearerFingerprint }).mismatch,
      hubBearerUnreadable: secrets.status('hubBearer') === 'unreadable', claudeKeyUnreadable: secrets.status('anthropicKey') === 'unreadable',
      hubEnv: tokenEnv(), doctor, probe, version: appInfo.version,
      releasesUrl: releasesRepo ? 'https://github.com/' + releasesRepo + '/releases' : null,
      quickstartUrl: releasesRepo ? 'https://github.com/' + releasesRepo + '/blob/main/docs/seller-quickstart.' + lang + '.md' : null,
      loginItem: loginItem.supported ? loginItem.get() : null, ...extra };
  }
  const at = step => state.step === step ? state : goto(state, step);
  function save(next) { state = next; saveWizard(state); }
  async function refreshTerms() {
    const value = bearer();
    if (!value) return;
    try { state = { ...state, currentTerms: await currentTerms({ fetch, hubUrl: state.hubUrl, bearer: value }) }; }
    catch { /* The terms step explains an unknown version. */ }
  }

  const handlers = {
    'wizard:state': () => view(),
    'wizard:language': ({ lang }) => {
      save(advance(at('language'), 'language', { lang }));
      onLanguage(lang);
      return view();
    },
    'wizard:hub': ({ hubUrl, repo }) => {
      // Packaged builds talk only to an https hub; a local http hub is for development.
      if (appInfo.packaged && !hubUrl.startsWith('https://')) return view({ error: 'hub.invalid' });
      let s = at('hub');
      const origin = new URL(hubUrl).origin;
      const previous = s.bearerOrigin || (s.hubSaved ? new URL(s.hubUrl).origin : '');
      if (s.enrolled && previous && previous !== origin) {
        // The bearer belongs to the old hub: never send it to another host, and re-enroll there.
        secrets.delete('hubBearer');
        writeConfig({ hubUrl, repo, termsVersion: '' });
        s = { ...s, enrolled: false, bearerOrigin: '', bearerFingerprint: '', currentTerms: '', termsVersion: '', complete: false, returnTo: null };
      } else writeConfig({ hubUrl, repo });
      save(advance(s, 'hub', { hubUrl, repo, hubSaved: true }));
      onChange();
      return view();
    },
    'wizard:enroll': async ({ code }) => {
      const s = at('invite');
      let result;
      try { result = await enroll({ fetch, hubUrl: s.hubUrl, code, now }); }
      catch (err) {
        if (err instanceof EnrollError) return view({ error: err.reason === 'invalid' ? 'invite.invalid' : 'invite.network' });
        throw err;
      }
      const stored = secrets.set('hubBearer', result.bearer);
      // The fingerprint ties an environment bearer (no keychain) to this hub; the bearer itself is never saved here.
      save(advance(s, 'invite', { enrolled: true, currentTerms: result.currentTerms, bearerOrigin: new URL(s.hubUrl).origin,
        bearerFingerprint: bearerFingerprint(result.bearer) }));
      onChange();
      return view(stored ? {} : { bearerOnce: result.bearer });
    },
    'wizard:doctor': async () => {
      save(at('providers'));
      doctor = doctorReport(await runAgent('doctor'), state.repo);
      return view();
    },
    'wizard:key': ({ claude }) => {
      const s = at('keys');
      if (claude === null) {
        secrets.delete('anthropicKey');
        writeConfig({ claude: false });
        save(advance(s, 'keys', { claude: false }));
        onChange();
        return view();
      }
      if (claude === true) {
        // Without a keychain the seller keeps the key in their own environment, as with the CLI.
        if (secrets.available()) return view({ error: 'keys.invalid' });
        if (!env?.ANTHROPIC_API_KEY) return view({ error: 'keys.unavailable' });
      } else if (!secrets.set('anthropicKey', claude)) return view({ error: 'keys.unavailable' });
      writeConfig({ claude: true });
      save(advance(s, 'keys', { claude: true }));
      onChange();
      return view();
    },
    'wizard:schedule': async schedule => {
      const s = at('schedule');
      writeConfig({ schedule });
      save(advance(s, 'schedule', { schedule }));
      onChange();
      if (state.step === 'terms') await refreshTerms();
      return view();
    },
    'wizard:terms': async ({ version }) => {
      save(at('terms'));
      await refreshTerms();
      if (!state.currentTerms || version !== state.currentTerms) return view({ error: 'terms.unknown' });
      writeConfig({ termsVersion: version });
      save(advance(state, 'terms', { termsVersion: version }));
      onChange();
      return view();
    },
    'wizard:probe': async () => {
      save(at('test'));
      probe = doctorReport(await runAgent('probe'), state.repo);
      return view();
    },
    'wizard:goto': async ({ step }) => {
      save(goto(state, step));
      if (step === 'terms') await refreshTerms();
      return view();
    },
    'wizard:finish': () => {
      save(finish(state));
      onFinish(state);
      return view();
    },
    'settings:login-item': ({ enabled }) => {
      if (loginItem.supported) loginItem.set(enabled);
      return view();
    },
    'settings:open-logs': () => {
      openLogs();
      return view();
    },
  };

  return async function handle(channel, payload) {
    const valid = validateIpc(channel, payload);
    if (!valid.ok) throw new Error('Invalid request.');
    return handlers[channel](valid.value);
  };
}
