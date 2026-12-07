import fs from 'node:fs';
import path from 'node:path';

/** App-level settings (desktop.json). Secrets never go here. `pausedProviders` are the ones the app paused itself. */
export function loadSettings(file) {
  const defaults = { paused: false, wizard: null, pausedProviders: [] };
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return defaults; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  return {
    paused: typeof value.paused === 'boolean' ? value.paused : false,
    wizard: value.wizard && typeof value.wizard === 'object' && !Array.isArray(value.wizard) ? value.wizard : null,
    pausedProviders: Array.isArray(value.pausedProviders)
      ? value.pausedProviders.filter(name => typeof name === 'string' && /^[\w.-]{1,60}$/.test(name)) : [],
  };
}

export function saveSettings(file, { paused, wizard, pausedProviders = [] }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ paused, wizard, pausedProviders }, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
}
