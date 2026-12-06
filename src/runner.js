import { setTimeout as sleep } from 'node:timers/promises';
import { hasLabel, listStateIssues, stateOf, transition } from './labels.js';
import { publication, leaseFor, hubIssue } from './publication.js';
import { createPipeline, needsInfoHasReply } from './pipeline.js';
import { marker, trustedBody } from './comments.js';
import { dryRunPorts } from './preview.js';
import { reconcileRefunds } from './billing.js';
import { sweepWorkspaces } from './workspace-retention.js';
import { syncHub } from './hub-sync.js';
import { HubEnrollment } from './hub-client.js';

function priority(a, b) {
  return Number(hasLabel(b.labels, 'op:rush')) - Number(hasLabel(a.labels, 'op:rush'))
    || a.createdAt.localeCompare(b.createdAt) || a.number - b.number;
}

/** One locked pass. Read each issue again before acting on its labels or thread. */
export async function runOnce(deps, { force = false, only = null } = {}) {
  if (deps.cfg.runner.dryRun) deps = dryRunPorts(deps);
  const { gh, store, cfg, log } = deps;
  const release = store.acquireLock(cfg.runner.agentTimeoutMinutes);
  let syncError=null,failedLeases;
  try {
    sweepWorkspaces(deps);
    if (cfg.hub?.url) {
      try { failedLeases=await syncHub(deps,{claim:only===null}); }
      catch (err) {
        syncError=err;
        if (err instanceof HubEnrollment) throw err;
      }
    }
    const {comment} = publication(deps);
    const login = await gh.login();
    const pipeline = createPipeline(deps, { force });
    async function stage(label, apply, approved = false) {
      const issues = (await listStateIssues(gh, label)).filter(i => only === null || i.number === only);
      if (approved) issues.sort(priority);
      let attempted = 0;
      for (const item of issues) {
        if (approved && attempted >= cfg.runner.maxTasksPerPass) break;
        try {
          const issue = await gh.getIssue(item.number);
          if (stateOf(issue) !== label || issue.state === 'CLOSED') continue;
          const lease=leaseFor(store,issue);
          if (lease && (lease.status!=='active' || syncError || failedLeases?.has(lease.id) || lease.deadline<=+deps.now())) continue;
          const hubId=/^\[hub:([\w-]+)\] /.exec(issue.title)?.[1];
          // A hub issue is worked only under this node's active lease; without one the result could never be delivered.
          if (!lease && hubId) continue;
          if ((lease || issue.title.startsWith('[hub:')) && ['op:new','op:needs-info','op:quoted'].includes(label)) continue;
          if (await apply(issue) !== false) attempted++;
        } catch (err) {
          attempted++;
          const message=hubIssue(item,leaseFor(store,item)) ? 'Hub issue processing failed.' : err.message;
          log('#' + item.number + ' ' + message);
          store.appendLedger({ kind: 'event', issue: item.number, message });
        }
      }
    }
    await stage('op:working', async issue => {
      await comment(issue, 'event', 'interrupted — spracovanie sa obnoví.');
      store.appendLedger({ kind: 'event', issue: issue.number, message: 'interrupted' });
      await transition(gh, issue, 'op:approved');
    });
    await stage('op:new', pipeline.triageIssue);
    await stage('op:needs-info', issue => needsInfoHasReply(issue, login) && pipeline.triageIssue(issue));
    if (cfg.pricing.autoApproveFromCredit) await stage('op:quoted', pipeline.settleQuoted);
    await stage('op:approved', pipeline.runApproved, true);
    await stage('op:review', pipeline.finalizeReview);
    await reconcileRefunds(deps,only);
    // A previous process may have stopped between the delivered label and issue close.
    await stage('op:delivered', async issue => {
      if (issue.comments.some(c => trustedBody(c, login)?.startsWith(marker('delivered')))
        && store.readLedger().some(e => e.kind === 'delivered' && e.issue === issue.number)) {
        await gh.closeIssue(issue.number);
      }
    });
  } finally {
    try { if (cfg.hub?.url && !(syncError instanceof HubEnrollment)) await syncHub(deps,{claim:false}); }
    finally {
      try { store.updateState(state => { state.lastPassAt = deps.now().toISOString(); }); }
      finally { release(); }
    }
  }
  if (syncError) throw syncError;
}

export async function runLoop(deps, { intervalMinutes = 15, force = false } = {}) {
  for (;;) {
    try { await runOnce(deps, { force }); }
    catch (err) {
      if (err instanceof HubEnrollment) throw err;
      deps.log(err.message);
    }
    await (deps.sleep ?? sleep)(intervalMinutes * 60000);
  }
}
