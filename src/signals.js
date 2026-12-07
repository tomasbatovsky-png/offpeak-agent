import { releaseOwnedLocks } from './lock.js';
import { stopActiveProcesses } from './proc.js';

const codes = { SIGTERM: 143, SIGINT: 130, SIGHUP: 129 };

/**
 * A stopped agent (the desktop app's Quit or Pause, Ctrl+C, a closed terminal) stops the tool or provider it started
 * and frees the run lock it holds, so the next agent does not wait for the lock to go stale.
 */
export function installStopHandlers(target = process, { stop = stopActiveProcesses, release = releaseOwnedLocks,
  exit = code => process.exit(code) } = {}) {
  for (const [signal, code] of Object.entries(codes)) {
    target.on(signal, () => {
      stop();
      release();
      exit(code);
    });
  }
}
