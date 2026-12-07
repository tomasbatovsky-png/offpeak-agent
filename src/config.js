import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { validTermsVersion } from '../hub/src/shared.js';
import { defaultApiRates } from './meter.js';
import { previewLimits } from '../hub/src/preview-rules.js';

/** @typedef {{days:string[], from:string, to:string}|{lastDaysOfMonth:number}|{always:true}} CapacityWindow */
/** @typedef {Partial<Record<'triage'|'plan'|'execute'|'verify'|'probe','low'|'medium'|'high'|'xhigh'>>} CodexEffort */
/** @typedef {{enabled:boolean, command:string, model:string, effort?:CodexEffort, extraArgs:string[], maxTasksPerWindow:number, windows:CapacityWindow[]}} ProviderConfig */
/**
 * @typedef {object} Config
 * @property {{repo:string, ghCommand:string}} github
 * @property {{root:string,retentionDays:number}} workspace
 * @property {{url:string,tokenEnv:string,termsVersion:string,acceptPreviewFirst:boolean,acceptFreeRevisions:boolean}} hub
 * @property {{screenshots:'auto'|'off',browserPath:string,maxBytes:number}} preview
 * @property {{maxTasksPerPass:number, maxFixRounds:number, agentTimeoutMinutes:number, triageIgnoresWindows:boolean, dryRun:boolean, autoDeliver:{enabled:boolean,minConfidence:number}, budget:{maxAgentCallsPerTask:number,maxAgentMinutesPerTask:number,maxAgentCallsPerDay:number}}} runner
 * @property {{currency:string, sizes:Record<string,number>, rushMultiplier:number, creditPacks:{pay:number,credit:number}[], autoApproveFromCredit:boolean, apiRates:Record<string,{input:number,cachedInput:number,output:number}>}} pricing
 * @property {Record<string,{monthly:number}>} subscriptions
 * @property {{maxTaskChars:number, blockedPatterns:string[]}} policy
 * @property {Record<string,ProviderConfig>} providers
 * @property {Record<string,string[]>} roles
 */

export const REPO_DIR = fileURLToPath(new URL('../', import.meta.url));
export const EXAMPLE = path.join(REPO_DIR, 'config/offpeak.example.yml');
export const configTarget = () => process.env.OFFPEAK_CONFIG ?? 'config/offpeak.yml';
export function configPath() {
  const file = configTarget();
  const legacy = 'config/sparework.yml';
  if (process.env.OFFPEAK_CONFIG === undefined && !fs.existsSync(file) && fs.existsSync(legacy)) {
    return legacy;
  }
  return file;
}
const defaults = parse(fs.readFileSync(EXAMPLE, 'utf8'));
defaults.github.repo = '';
// A role uses the operator's Codex default unless their config explicitly sets it.
delete defaults.providers.codex.effort;
defaults.pricing.apiRates = defaultApiRates;
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const positive = v => Number.isInteger(v) && v > 0;
const nonempty = v => typeof v === 'string' && v.trim().length > 0;
export const validModel = v => typeof v === 'string' && !v.startsWith('-')
  && !['bypassPermissions', 'Bash'].includes(v) && !/[\r\n\0]/.test(v);

export class ConfigError extends Error {
  constructor(problems) {
    super(problems.join('\n'));
    this.problems = problems;
  }
}

function merge(base, patch) {
  if (!record(base) || !record(patch)) return patch;
  return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(patch)])]
    .map(k => [k, Object.hasOwn(patch, k) ? merge(base[k], patch[k]) : structuredClone(base[k])]));
}

/** Resolve even a not-yet-created directory through existing ancestor links. */
export function physicalPath(dir) {
  const full = path.resolve(dir);
  try { return fs.realpathSync(full); }
  catch (err) {
    if (err.code !== 'ENOENT' || path.dirname(full) === full) throw err;
    // A dangling junction must not become a valid workspace later.
    if (fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw err;
    return path.join(physicalPath(path.dirname(full)), path.basename(full));
  }
}

export function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// Only additive, documented options. Sandbox, tool lists and stdin belong to the adapter.
export function validExtraArgs(name, args) {
  if (!Array.isArray(args)) return false;
  const model = name === 'codex' ? '-m' : '--model';
  const switches = name === 'codex' ? ['--ephemeral', '--skip-git-repo-check'] : ['--no-session-persistence', '--bare'];
  for (let i = 0; i < args.length; i++) {
    if (switches.includes(args[i])) continue;
    if (args[i] !== model || !nonempty(args[++i]) || !validModel(args[i])) return false;
  }
  return true;
}

function checkWindow(win, key, check) {
  if (!record(win)) return check(false, key);
  const keys = Object.keys(win);
  if ('always' in win) return check(keys.length === 1 && win.always === true, key + '.always');
  if ('lastDaysOfMonth' in win) {
    return check(keys.length === 1 && positive(win.lastDaysOfMonth) && win.lastDaysOfMonth <= 31, key + '.lastDaysOfMonth');
  }
  check(keys.every(k => ['days', 'from', 'to'].includes(k)), key);
  check(Array.isArray(win.days) && win.days.length && win.days.every(d => WEEKDAYS.includes(d)), key + '.days');
  for (const prop of ['from', 'to']) check(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(win[prop]), key + '.' + prop);
}

/** Load YAML overrides and report all invalid settings in a single ConfigError. @returns {Config} */
export function loadConfig(file, repoDir = REPO_DIR) {
  if (file === undefined) {
    file = configPath();
    if (file !== configTarget()) console.warn('Používa sa ' + file + '. Premenuj ho na ' + configTarget() + '.');
  }
  let input;
  try { input = parse(fs.readFileSync(file, 'utf8')); }
  catch (err) {
    const pos=err.linePos?.[0];
    const detail=err.name==='YAMLParseError' ? 'Invalid YAML'+(pos?' at line '+pos.line+', column '+pos.col:'') : err.message;
    throw new ConfigError([file + ': ' + detail]);
  }
  if (input != null && !record(input)) throw new ConfigError(['config must be a mapping']);
  const cfg = merge(defaults, input ?? {});
  const errors = [];
  const check = (ok, field) => { if (!ok) errors.push('Invalid ' + field); };
  check(record(cfg.hub) && Object.keys(cfg.hub).every(k=>['url','tokenEnv','termsVersion','acceptPreviewFirst','acceptFreeRevisions'].includes(k)), 'hub');
  check(validTermsVersion(cfg.hub?.termsVersion) || cfg.hub?.termsVersion==='','hub.termsVersion');
  check(typeof cfg.hub?.acceptPreviewFirst==='boolean','hub.acceptPreviewFirst');
  check(typeof cfg.hub?.acceptFreeRevisions==='boolean','hub.acceptFreeRevisions');
  const preview=cfg.preview;
  check(record(preview) && Object.keys(preview).every(k=>['screenshots','browserPath','maxBytes'].includes(k)),'preview');
  check(['auto','off'].includes(preview?.screenshots),'preview.screenshots');
  check(typeof preview?.browserPath==='string' && (preview.browserPath==='' || path.isAbsolute(preview.browserPath))
    && !/[\0\r\n]/.test(preview.browserPath),'preview.browserPath');
  check(Number.isSafeInteger(preview?.maxBytes) && preview.maxBytes>=64*1024 && preview.maxBytes<=previewLimits.total,'preview.maxBytes');
  check(Number.isInteger(cfg.workspace?.retentionDays) && cfg.workspace.retentionDays>=1 && cfg.workspace.retentionDays<=90,'workspace.retentionDays');
  check(typeof cfg.hub?.tokenEnv==='string' && /^[A-Za-z_][A-Za-z_0-9]*$/.test(cfg.hub.tokenEnv),'hub.tokenEnv');
  try {
    if (cfg.hub?.url!=='') {
      const u=new URL(cfg.hub?.url);
      const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
      check((u.protocol==='https:' || local && u.protocol==='http:') && !u.username && !u.password && !u.search && !u.hash,'hub.url');
    }
  } catch { check(false,'hub.url'); }
  const apiRates=cfg.pricing?.apiRates;
  check(record(apiRates) && Object.values(apiRates).every(r=>['input','cachedInput','output']
    .every(k=>Number.isFinite(r?.[k]) && r[k]>=0)), 'pricing.apiRates');
  check(typeof cfg.github?.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(cfg.github.repo), 'github.repo');
  check(nonempty(cfg.github?.ghCommand), 'github.ghCommand');
  try {
    const root = cfg.workspace?.root;
    if (nonempty(root)) cfg.workspace.root = physicalPath(root);
    check(nonempty(root) && !inside(physicalPath(repoDir), cfg.workspace.root), 'workspace.root');
  } catch { check(false, 'workspace.root'); }
  for (const key of ['maxTasksPerPass', 'agentTimeoutMinutes']) check(positive(cfg.runner?.[key]), 'runner.' + key);
  for (const key of ['maxAgentCallsPerTask', 'maxAgentMinutesPerTask', 'maxAgentCallsPerDay']) {
    check(positive(cfg.runner?.budget?.[key]), 'runner.budget.' + key);
  }
  check(Number.isInteger(cfg.runner?.maxFixRounds) && cfg.runner.maxFixRounds >= 0, 'runner.maxFixRounds');
  for (const key of ['triageIgnoresWindows', 'dryRun']) check(typeof cfg.runner?.[key] === 'boolean', 'runner.' + key);
  check(nonempty(cfg.pricing?.currency), 'pricing.currency');
  check(typeof cfg.runner?.autoDeliver?.enabled === 'boolean', 'runner.autoDeliver.enabled');
  const confidence = cfg.runner?.autoDeliver?.minConfidence;
  check(Number.isFinite(confidence) && confidence >= 0 && confidence <= 1, 'runner.autoDeliver.minConfidence');
  check(typeof cfg.pricing?.autoApproveFromCredit === 'boolean', 'pricing.autoApproveFromCredit');
  const packs = cfg.pricing?.creditPacks;
  check(Array.isArray(packs) && packs.every(p => Number.isFinite(p?.pay) && p.pay > 0
    && Number.isFinite(p.credit) && p.credit > 0) && new Set(packs.map(p => p.pay)).size === packs.length, 'pricing.creditPacks');
  check(Number.isFinite(cfg.pricing?.rushMultiplier) && cfg.pricing.rushMultiplier > 0, 'pricing.rushMultiplier');
  for (const size of ['S', 'M', 'L']) {
    const value = cfg.pricing?.sizes?.[size];
    check(Number.isFinite(value) && value >= 0, 'pricing.sizes.' + size);
  }
  check(positive(cfg.policy?.maxTaskChars), 'policy.maxTaskChars');
  const patterns = cfg.policy?.blockedPatterns;
  check(Array.isArray(patterns) && patterns.every(p => {
    try { return nonempty(p) && Boolean(new RegExp(p, 'i')); } catch { return false; }
  }), 'policy.blockedPatterns');
  const names = Object.keys(defaults.providers);
  for (const name of names) {
    const monthly = cfg.subscriptions?.[name]?.monthly;
    check(Number.isFinite(monthly) && monthly >= 0, 'subscriptions.' + name + '.monthly');
    const p = cfg.providers?.[name];
    const key = 'providers.' + name + '.';
    check(typeof p?.enabled === 'boolean', key + 'enabled');
    check(nonempty(p?.command), key + 'command');
    check(validModel(p?.model), key + 'model');
    if (name === 'codex' && p?.effort !== undefined) {
      check(record(p.effort), key + 'effort');
      if (record(p.effort)) {
        for (const [role, value] of Object.entries(p.effort)) {
          check((Object.hasOwn(defaults.roles, role) || role === 'probe')
            && ['low', 'medium', 'high', 'xhigh'].includes(value), key + 'effort.' + role);
        }
      }
    }
    check(validExtraArgs(name, p?.extraArgs), key + 'extraArgs');
    check(positive(p?.maxTasksPerWindow), key + 'maxTasksPerWindow');
    check(Array.isArray(p?.windows), key + 'windows');
    if (Array.isArray(p?.windows)) p.windows.forEach((w, i) => checkWindow(w, key + 'windows.' + i, check));
  }
  for (const role of Object.keys(defaults.roles)) {
    const list = cfg.roles?.[role];
    check(Array.isArray(list) && list.every(p => names.includes(p)), 'roles.' + role);
  }
  if (errors.length) throw new ConfigError(errors);
  return cfg;
}
