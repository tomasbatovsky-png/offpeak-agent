import { hasClaudeApiKey } from './providers/claude-auth.js';

const weekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const pad = n => String(n).padStart(2, '0');
export const localDate = d => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
const midnight = (d, offset = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset);

/** Return local calendar boundaries, including the final configured minute. */
function occurrence(win, now) {
  if (win.always) return { start: midnight(now), end: midnight(now, 1) };
  if (win.lastDaysOfMonth) {
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const start = midnight(end, -Math.min(win.lastDaysOfMonth, midnight(end, -1).getDate()));
    return now >= start ? { start, end } : null;
  }
  const time = pad(now.getHours()) + ':' + pad(now.getMinutes());
  const overnight = win.from > win.to;
  const start = midnight(now, overnight && time <= win.to ? -1 : 0);
  if (!win.days.includes(weekdays[start.getDay()])) return null;
  const end = midnight(start, overnight ? 1 : 0);
  const [hour, minute] = win.to.split(':').map(Number);
  end.setHours(hour, minute + 1);
  start.setHours(...win.from.split(':').map(Number));
  return now >= start && now < end ? { start, end } : null;
}

export const isInWindow = (win, now) => occurrence(win, now) !== null;
export const windowEnd = (win, now) => occurrence(win, now)?.end ?? null;

export function activeWindow(providerCfg, now) {
  for (const [index, win] of providerCfg.windows.entries()) {
    const active = occurrence(win, now);
    if (active) return { index, key: index + '@' + localDate(active.start) };
  }
  return null;
}

export function providerAvailability(name, cfg, state, now, { ignoreWindows = false, env = {} } = {}) {
  const provider = cfg.providers[name];
  if (state.paused?.[name]) return { ok: false, reason: 'paused' };
  if (!provider.enabled) return { ok: false, reason: 'disabled' };
  if (name === 'claude' && !hasClaudeApiKey(cfg, env)) return { ok: false, reason: 'missing-api-key' };
  const until = state.exhausted[name]?.until;
  if (Date.parse(until) > now.getTime()) return { ok: false, reason: 'exhausted-until-' + until };
  const active = activeWindow(provider, now);
  if (!active && !ignoreWindows) return { ok: false, reason: 'outside-window' };
  if (active && (state.windowCounts[name + '|' + active.key] ?? 0) >= provider.maxTasksPerWindow) {
    return { ok: false, reason: 'window-quota-reached' };
  }
  return { ok: true, reason: 'available' };
}

export function markExhausted(state, name, cfg, now, { ignoreWindows = false } = {}) {
  const p = cfg.providers[name];
  const active = !ignoreWindows && activeWindow(p, now);
  const until = active ? windowEnd(p.windows[active.index], now) : new Date(+now + 5 * 3600000);
  state.exhausted[name] = { until: until.toISOString() };
}

export function countTask(state, name, cfg, now) {
  const active = activeWindow(cfg.providers[name], now);
  if (!active) return;
  const key = name + '|' + active.key;
  state.windowCounts[key] = (state.windowCounts[key] ?? 0) + 1;
}

/** Earliest occurrence that starts strictly after now. Month and weekday windows use local dates. */
export function nextWindowStart(provider, now) {
  const starts = [];
  for (const win of provider.windows) {
    if (win.always) starts.push(midnight(now, 1));
    else if (win.lastDaysOfMonth) {
      for (let month = 1; month <= 2; month++) {
        const end = new Date(now.getFullYear(), now.getMonth() + month, 1);
        const start = midnight(end, -Math.min(win.lastDaysOfMonth, midnight(end, -1).getDate()));
        if (start > now) { starts.push(start); break; }
      }
    } else {
      for (let day = 0; day <= 7; day++) {
        const start = midnight(now, day);
        start.setHours(...win.from.split(':').map(Number));
        if (start > now && win.days.includes(weekdays[start.getDay()])) { starts.push(start); break; }
      }
    }
  }
  return starts.length ? new Date(Math.min(...starts)) : null;
}
