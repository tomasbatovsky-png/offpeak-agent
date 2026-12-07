import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

const host = hostname();
// Release functions of locks this process holds, so a signal handler can free them before exiting.
const ownedReleases = new Set();

/** Free every lock this process still holds (SIGTERM/SIGINT/SIGHUP). */
export function releaseOwnedLocks() {
  for (const release of [...ownedReleases]) {
    try { release(); } catch { /* Exiting anyway; a lock someone else took is not ours to remove. */ }
  }
}

export class LockedError extends Error {
  constructor() { super('Offpeak already holds the run lock'); }
}

/** Serialize a short, synchronous local read-modify-write across processes. */
export function withWriter(lock, change) {
  let release;
  for (let attempt = 0; !release; attempt++) {
    try { release = lock.acquire(0); }
    catch (err) {
      if (!(err instanceof LockedError) || attempt >= 100) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try { return change(); }
  finally { release(); }
}

export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (err) { return err.code !== 'ESRCH'; }
}

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

// Link an already complete record into place. A crash cannot leave an empty lock or guard.
function claim(file, data) {
  const temp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(temp, data, { flag: 'wx' });
    try { fs.linkSync(temp, file); return true; }
    catch (err) { if (err.code === 'EEXIST') return false; throw err; }
  } finally { fs.rmSync(temp, { force: true }); }
}

export function fileLock(file, now, alive = pidAlive) {
  let owned;
  // A dead owner on this computer cannot hold the lock any more, so it is free at once. Process IDs are only
  // meaningful on the computer that wrote them: other or unknown hosts (a shared folder, older agents) keep the time rule.
  // A reused PID makes a dead owner look alive, which only delays reclaiming; it never frees a live owner's lock.
  function stale(owner, minutes) {
    if (!Number.isInteger(owner?.pid) || owner.pid <= 0) return false;
    if (owner.host === host && owner.pid !== process.pid && !alive(owner.pid)) return true;
    return +now() - Date.parse(owner.heartbeatAt ?? owner.startedAt) > (minutes + 15) * 60000 && !alive(owner.pid);
  }
  function acquire(minutes = 40) {
    const ts = now().toISOString();
    const owner = { pid: process.pid, host, startedAt: ts, heartbeatAt: ts, token: randomUUID() };
    const data = JSON.stringify(owner);
    function take(target) {
      while (!claim(target, data)) {
        const snapshot = read(target);
        if (snapshot === null) continue;
        let old;
        try { old = JSON.parse(snapshot); } catch { throw new LockedError(); }
        if (!stale(old, minutes)) throw new LockedError();
        // v1 left empty guard files without an owner. Reclaim legacy generations in a distinct namespace.
        const guard = target + (old.heartbeatAt ? '.' : '.reclaim.') + Date.parse(old.startedAt);
        take(guard);
        try {
          if (read(target) !== snapshot) continue;
          fs.unlinkSync(target);
          if (claim(target, data)) return;
        } finally { if (read(guard) === data) fs.unlinkSync(guard); }
      }
    }
    take(file);
    owned = owner;
    const release = () => {
      ownedReleases.delete(release);
      const current = read(file);
      if (current !== null && JSON.parse(current)?.token === owner.token) fs.unlinkSync(file);
      if (owned === owner) owned = null;
    };
    ownedReleases.add(release);
    return release;
  }
  function heartbeat() {
    if (!owned) return;
    if (JSON.parse(read(file))?.token !== owned.token) throw new LockedError();
    owned.heartbeatAt = now().toISOString();
    const temp = file + '.' + randomUUID();
    try { fs.writeFileSync(temp, JSON.stringify(owned)); fs.renameSync(temp, file); }
    finally { fs.rmSync(temp, { force: true }); }
  }
  function locked(minutes = 40) {
    const data = read(file);
    if (data === null) return false;
    try { return !stale(JSON.parse(data), minutes); } catch { return true; }
  }
  return { acquire, heartbeat, locked };
}
