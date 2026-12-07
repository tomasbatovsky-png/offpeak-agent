import { DEFAULT_HUB_URL } from './navigation.js';
import { LANGUAGES } from './strings.js';

/** First-run setup as a pure state machine. Side effects live in wizard-actions.js. */

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const STEPS = ['language', 'hub', 'invite', 'providers', 'keys', 'schedule', 'terms', 'test', 'done'];

export function initialWizard() {
  return { step: 'language', lang: 'sk', hubUrl: DEFAULT_HUB_URL, repo: '', hubSaved: false, enrolled: false,
    claude: false, schedule: { days: ['fri', 'sat', 'sun'], from: '00:00', to: '23:59' },
    currentTerms: '', termsVersion: '', bearerOrigin: '', bearerFingerprint: '', complete: false, returnTo: null };
}

export function canEnter(state, step) {
  switch (step) {
    case 'language': case 'hub': return true;
    case 'invite': case 'providers': case 'keys': case 'schedule': case 'test': return state.hubSaved === true;
    case 'terms': return state.hubSaved === true && state.enrolled === true;
    case 'done': return state.hubSaved === true && state.enrolled === true && state.termsVersion !== '';
    default: return false;
  }
}

/** Open a step. From a finished setup (Settings) the step returns to the summary once saved. */
export function goto(state, step) {
  if (!canEnter(state, step)) throw new Error('Step not available: ' + step);
  return { ...state, step, returnTo: state.complete ? 'settings' : null };
}

/** Record a step's result and move on: to the next step, or back to the summary when re-run from Settings. */
export function advance(state, from, patch = {}) {
  if (state.step !== from) throw new Error('Not on step ' + from);
  const next = { ...state, ...patch };
  if (next.returnTo === 'settings') return { ...next, step: 'done', returnTo: null };
  return { ...next, step: STEPS[Math.min(STEPS.indexOf(from) + 1, STEPS.length - 1)] };
}

export function finish(state) {
  if (!canEnter(state, 'done')) throw new Error('Setup is not complete.');
  return { ...state, step: 'done', complete: true, returnTo: null };
}

const time = v => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const validSchedule = s => s && Array.isArray(s.days) && s.days.length > 0 && s.days.every(d => WEEKDAYS.includes(d))
  && new Set(s.days).size === s.days.length && time(s.from) && time(s.to) && s.from !== s.to;

/** Restore a saved wizard field by field; anything malformed takes its default. */
export function restoreWizard(saved) {
  const base = initialWizard();
  if (!saved || typeof saved !== 'object') return base;
  const s = { ...base };
  if (LANGUAGES.includes(saved.lang)) s.lang = saved.lang;
  for (const key of ['hubUrl', 'repo', 'currentTerms', 'termsVersion', 'bearerOrigin', 'bearerFingerprint']) if (typeof saved[key] === 'string') s[key] = saved[key];
  for (const key of ['hubSaved', 'enrolled', 'claude', 'complete']) if (typeof saved[key] === 'boolean') s[key] = saved[key];
  if (validSchedule(saved.schedule)) s.schedule = { days: [...saved.schedule.days], from: saved.schedule.from, to: saved.schedule.to };
  if (STEPS.includes(saved.step) && canEnter(s, saved.step)) s.step = saved.step;
  if (s.complete && !canEnter(s, 'done')) s.complete = false;
  return s;
}
