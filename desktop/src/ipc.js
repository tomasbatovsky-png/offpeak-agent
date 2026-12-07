import { isAppUrl } from './navigation.js';
import { WEEKDAYS, STEPS } from './wizard.js';

/** The only IPC the app has: the setup wizard and two settings actions. Payloads must match exactly. */

export function validHubUrl(value) {
  if (typeof value !== 'string' || value.length > 200) return false;
  let u;
  try { u = new URL(value); } catch { return false; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  // Exactly an origin: no path, query, fragment, credentials or trailing slash.
  return (u.protocol === 'https:' || local && u.protocol === 'http:') && value === u.origin;
}

export const validRepo = v => typeof v === 'string' && v.length <= 140 && /^[\w.-]+\/[\w.-]+$/.test(v)
  && !v.split('/').some(part => /^\.+$/.test(part));
const time = v => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const empty = {};

const shapes = {
  'wizard:state': empty,
  'wizard:language': { lang: v => v === 'sk' || v === 'en' },
  'wizard:hub': { hubUrl: validHubUrl, repo: validRepo },
  'wizard:enroll': { code: v => typeof v === 'string' && /^[\w-]{8,200}$/.test(v) },
  'wizard:doctor': empty,
  // null turns Claude off; a key is printable ASCII without spaces; true uses ANTHROPIC_API_KEY (no keychain only).
  'wizard:key': { claude: v => v === null || v === true || typeof v === 'string' && /^[\x21-\x7e]{20,400}$/.test(v) },
  'wizard:schedule': {
    days: v => Array.isArray(v) && v.length > 0 && new Set(v).size === v.length && v.every(d => WEEKDAYS.includes(d)),
    from: time, to: time,
  },
  'wizard:terms': { version: v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v), accept: v => v === true },
  'wizard:probe': empty,
  'wizard:goto': { step: v => STEPS.includes(v) },
  'wizard:finish': empty,
  'settings:login-item': { enabled: v => typeof v === 'boolean' },
  'settings:open-logs': empty,
};

export const CHANNELS = Object.keys(shapes);

/** @returns {{ok:true, value:object}|{ok:false}} */
export function validateIpc(channel, payload) {
  if (typeof channel !== 'string' || !Object.hasOwn(shapes, channel)) return { ok: false };
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(payload))) return { ok: false };
  const shape = shapes[channel], keys = Object.keys(payload);
  if (keys.length !== Object.keys(shape).length || !keys.every(k => Object.hasOwn(shape, k) && shape[k](payload[k]))) return { ok: false };
  if (channel === 'wizard:schedule' && payload.from === payload.to) return { ok: false };
  return { ok: true, value: structuredClone(payload) };
}

/** Only the wizard page served from app://offpeak may call. */
export const senderAllowed = url => isAppUrl(url);
