import { isIdle, providersToPause } from './status.js';

/**
 * Resolve true once a fresh snapshot shows no running pass, false after `timeoutMs`. A missing snapshot (the dashboard
 * is down or restarting) is never taken as idle, so the runner is never stopped blind.
 */
export async function waitIdle({ fetchState, sleep, now = Date.now, timeoutMs = 2 * 3600000, interval = 5000 }) {
  const end = now() + timeoutMs;
  for (;;) {
    if (isIdle(await fetchState())) return true;
    if (now() >= end) return false;
    await sleep(interval);
  }
}

/**
 * Restart and stop requests for the agent children. Each request takes a new generation; after waiting for an idle
 * agent, a request that is no longer the newest gives way, so the latest intent (for example setup completed again
 * at a new hub) always wins.
 */
export function createLifecycle({ waitIdle: idle, stopAll, start, isComplete }) {
  let generation = 0;
  async function untilIdle(mine) {
    for (;;) {
      const ready = await idle();
      if (mine !== generation) return false;
      if (ready) return true;
    }
  }
  return {
    async restart() {
      const mine = ++generation;
      if (!await untilIdle(mine)) return 'superseded';
      await stopAll();
      if (mine !== generation) return 'superseded';
      start();
      return 'restarted';
    },
    async stopIfIncomplete() {
      const mine = ++generation;
      if (!await untilIdle(mine) || isComplete()) return 'superseded';
      await stopAll();
      return 'stopped';
    },
  };
}

/**
 * Pause: hold every active provider through the agent's own pause (no new work), remember which ones, and stop the
 * runner only once it is idle. A resume while this runs gives the providers back; a timeout never stops the runner.
 */
export async function pauseAgent({ isPaused, fetchState, act, record, waitIdle: idle, stopRunner }) {
  const held = [];
  for (const name of providersToPause(await fetchState())) if (await act('pause', name)) held.push(name);
  if (!isPaused()) {
    for (const name of held) await act('resume', name);
    return 'resumed';
  }
  if (held.length) record(held);
  while (isPaused()) {
    if (await idle()) {
      if (!isPaused()) return 'resumed';
      await stopRunner();
      return 'stopped';
    }
  }
  return 'resumed';
}
