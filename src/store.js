import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { fileLock, LockedError, withWriter } from './lock.js';
import { customerAccounts } from './customers.js';
export { LockedError };

/** @typedef {{exhausted:Record<string,{until:string}>, windowCounts:Record<string,number>, paused:Record<string,boolean>,
 *  lastPassAt?:string, probes?:Record<string,{ok:boolean, ts:string}>}} RunnerState */

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

/** Migrate only the default home. Explicit directories belong to their caller. */
function defaultHome(cwd, log, migrate) {
  const dir = path.join(cwd, '.offpeak'), legacy = path.join(cwd, '.sparework');
  if (!fs.existsSync(dir) && fs.existsSync(legacy)) {
    if (!migrate) return legacy;
    try { fs.renameSync(legacy, dir); }
    catch (err) {
      // Another process may have completed the same rename.
      if (fs.existsSync(dir) && !fs.existsSync(legacy)) return dir;
      throw err;
    }
    log('Adresár stavu .sparework bol premenovaný na .offpeak.');
  }
  return dir;
}

export function createStore({ cwd = process.cwd(), env = process.env, log = console.warn, migrate=true,
  dir = env.OFFPEAK_HOME ?? env.SPAREWORK_HOME ?? defaultHome(cwd, log, migrate), now = () => new Date(), pidAlive } = {}) {
  const stateFile = path.join(dir, 'state.json');
  const ledger = path.join(dir, 'ledger.jsonl');
  const lock = path.join(dir, 'run.lock');
  const mkdir = () => fs.mkdirSync(dir, { recursive: true });

  const pass = fileLock(lock, now, pidAlive);
  const writer = fileLock(path.join(dir, 'state.lock'), now, pidAlive);

  /** @returns {RunnerState} */
  function loadState() {
    return { exhausted: {}, windowCounts: {}, paused: {}, ...JSON.parse(read(stateFile)) };
  }

  function saveState(state) {
    mkdir();
    const temp = stateFile + '.' + randomUUID();
    try {
      fs.writeFileSync(temp, JSON.stringify(state, null, 2), {flag:'wx',mode:0o600});
      fs.renameSync(temp, stateFile);
    } finally { fs.rmSync(temp, { force: true }); }
  }

  // Dashboard and runner are separate processes. Apply only the caller's mutation to the latest state.
  function updateState(change) {
    mkdir();
    return withWriter(writer, () => {
      const state = loadState();
      change(state);
      saveState(state);
      return state;
    });
  }

  const store = {
    loadState, saveState, updateState,
    writeLog(issue, role, diagnostic) {
      const logs = path.join(dir, 'logs');
      fs.mkdirSync(logs, { recursive: true });
      const ts = now().toISOString().replaceAll(':', '-');
      fs.appendFileSync(path.join(logs, issue + '-' + role + '-' + ts + '.log'), diagnostic + '\n');
    },
    appendLedger(entry) {
      mkdir();
      fs.appendFileSync(ledger, JSON.stringify({ ...entry, ts: now().toISOString() }) + '\n');
    },
    readLedger({ skipMalformed = false } = {}) {
      const entries = [];
      for (const line of (read(ledger) ?? '').split('\n')) {
        if (!line) continue;
        try { entries.push(JSON.parse(line)); }
        catch (err) { if (!skipMalformed) throw err; }
      }
      return entries;
    },
    acquireLock(minutes) { mkdir(); return pass.acquire(minutes); },
    heartbeat: pass.heartbeat, isLocked: pass.locked,
  };
  return Object.assign(store, customerAccounts({dir, now, store, pidAlive}));
}

// Importing the CLI (including --help) should not initialize a home.
let shared;
const defaultStore = () => shared ??= createStore();
export const loadState = () => defaultStore().loadState();
export const saveState = state => defaultStore().saveState(state);
export const appendLedger = entry => defaultStore().appendLedger(entry);
export const readLedger = () => defaultStore().readLedger();
export const acquireLock = minutes => defaultStore().acquireLock(minutes);
