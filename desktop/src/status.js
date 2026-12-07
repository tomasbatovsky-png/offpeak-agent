/** Tray status and notifications from the dashboard snapshot (/api/state). Notifications carry job numbers only. */

/** @returns {{state:'setup'|'error'|'paused'|'pausing'|'starting'|'working'|'outside'|'idle', job?:string}} */
export function trayStatus({ setup = false, error = false, paused = false, pausing = false, snapshot = null } = {}) {
  if (setup) return { state: 'setup' };
  if (error) return { state: 'error' };
  if (paused) return { state: pausing ? 'pausing' : 'paused' };
  if (!snapshot) return { state: 'starting' };
  const task = (snapshot.tasks ?? []).find(row => row?.state === 'working' && Number.isSafeInteger(row.number));
  if (task) return { state: 'working', job: '#' + task.number };
  if (snapshot.runner?.locked) return { state: 'working' };
  const inWindow = (snapshot.providers ?? []).some(p => p?.enabled && !p.paused && p.activeWindowEnd);
  return { state: inWindow ? 'idle' : 'outside' };
}

/** No pass is running (the agent's store lock is free), so the runner can stop without cutting a job off. */
export const isIdle = snapshot => Boolean(snapshot) && !snapshot.runner?.locked;

/** Providers the app pauses through the dashboard (no new work), leaving ones the seller paused alone. */
export const providersToPause = snapshot => (snapshot?.providers ?? [])
  .filter(p => typeof p?.name === 'string' && !p.paused).map(p => p.name);

/** Jobs that became delivered or failed since the previous snapshot. */
export function jobEvents(previous, current) {
  if (!previous) return [];
  const before = new Map((previous.tasks ?? []).map(row => [row?.number, row?.state]));
  const events = [];
  for (const row of current?.tasks ?? []) {
    if (!Number.isSafeInteger(row?.number) || !before.has(row.number) || before.get(row.number) === row.state) continue;
    if (row.state === 'delivered' || row.state === 'failed') events.push({ kind: row.state, job: '#' + row.number });
  }
  return events;
}

const attention = [
  ['terms', /New hub claims are blocked|Accept the current seller terms|prijmite aktuálne podmienky/],
  ['credential', /Check the seller credential/],
  ['probation', /acceptance rate is under review|mieru prijatia preveruje/],
  ['restricted', /administrator restricted new claims|Správca obmedzil preberanie/],
];

/** Classify an agent log line that needs the seller; the notice uses fixed text, never the line. */
export function attentionFrom(line) {
  for (const [kind, pattern] of attention) if (pattern.test(String(line))) return kind;
  return null;
}
