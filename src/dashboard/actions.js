import { spawn as spawnProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { stateOf, transition } from '../labels.js';
import { issueCredit } from '../customers.js';
import { trackChild } from '../proc.js';

/** `attached` (desktop app): the pass stays a child of the dashboard, so stopping the dashboard stops it too. */
export async function launch(cmd, args, spawn = spawnProcess, attached = false) {
  // Attached, its output joins the dashboard's, which the desktop app writes to its redacted log.
  const child = spawn(cmd, args, {detached:!attached, stdio:attached ? ['ignore', 'inherit', 'inherit'] : 'ignore', windowsHide:true, shell:false});
  if (attached) return trackChild(child);
  if (child.once) await once(child, 'spawn');
  child.unref();
}

export function createActions({ cfg, gh, store, spawn, attachedRunOnce = false }, invalidate = () => {}) {
  async function apply({action, issue:number, provider, customer, amount, pack}) {
    if (action === 'credit') {
      if (!Number.isFinite(amount) || Math.abs(amount) > 10000 || typeof pack !== 'boolean') throw new Error('Neplatná suma alebo balík.');
      if (cfg.runner.dryRun) return 'Dry-run: akcia zaznamenaná.';
      const {balance} = store.changeCredit(customer,amount,pack,cfg.pricing.creditPacks);
      return 'Zostatok: ' + balance + ' ' + cfg.pricing.currency;
    }
    if (action === 'run-once') {
      if (store.isLocked(cfg.runner.agentTimeoutMinutes)) throw new Error('Kolo už prebieha.');
      await launch(process.execPath, [fileURLToPath(new URL('../cli.js',import.meta.url)), 'once'], spawn, attachedRunOnce);
      return 'Kolo sa spúšťa.';
    }
    if (action === 'pause' || action === 'resume') {
      if (!Object.hasOwn(cfg.providers,provider)) throw new Error('Neznámy poskytovateľ.');
      store.updateState(state => {
        if (action === 'pause') state.paused[provider] = true;
        else delete state.paused[provider];
      });
      return action === 'pause' ? 'Poskytovateľ pozastavený.' : 'Poskytovateľ obnovený.';
    }
    if (!Number.isSafeInteger(number) || number < 1) throw new Error('Neplatné číslo zákazky.');
    const issue = await gh.getIssue(number);
    const state = issue && stateOf(issue);
    if (!state || issue.state !== 'OPEN') throw new Error('Zákazka nie je otvorená.');
    const allowed = action === 'approve' && ['op:quoted','op:needs-info'].includes(state)
      || action === 'deliver' && state === 'op:review'
      || action === 'reject' && state !== 'op:delivered'
      || action === 'retry' && state === 'op:failed';
    if (!allowed) throw new Error('Stav zákazky nepovoľuje túto akciu.');
    if (cfg.runner.dryRun) return 'Dry-run: akcia zaznamenaná.';
    if (action === 'deliver') await transition(gh, issue, state, ['op:deliver']);
    else {
      let next = action === 'reject' ? 'op:rejected' : 'op:approved';
      if (action === 'retry') {
        store.refundIssue(number);
        if (issueCredit(store.readLedger(),number)?.amount > 0) next = 'op:quoted';
      }
      await transition(gh, issue, next, [], action === 'retry' ? ['op:needs-human'] : []);
      if (action === 'reject') {
        store.refundIssue(number);
        await gh.closeIssue(number);
      }
    }
    return 'Zákazka aktualizovaná.';
  }

  async function record(body) {
    let result;
    try { result = {ok:true, message:await apply(body)}; }
    catch (err) { result = {ok:false, message:err.message}; }
    invalidate();
    store.appendLedger({kind:'event', issue:body.issue ?? null, provider:body.provider, action:body.action,
      message:body.action + ': ' + result.message});
    return result;
  }
  let pending = Promise.resolve();
  return body => {
    const result = pending.then(() => record(body));
    pending = result.catch(() => {});
    return result;
  };
}
