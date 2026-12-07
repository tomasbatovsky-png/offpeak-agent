import { probeProvider } from './doctor.js';
import { hasLabel, stateOf, transition } from './labels.js';
import { pickProvider } from './providers/index.js';
import { hasClaudeApiKey } from './providers/claude-auth.js';
import { activeWindow, windowEnd } from './capacity.js';
import { hubClient, HubConflict, HubEnrollment, InvalidHubTask, renewLease, termsNotice } from './hub-client.js';
import { prepareClaim, materialize, delivery, HubTaskFileError } from './hub-task.js';
import { hubIssueBody, missingIssue, recoverQuarantinedIssue, removeHubIssue, replaceHubBody } from './hub-issues.js';
import { sweepWorkspaces } from './workspace-retention.js';
import { Withheld } from './publication.js';
import { recordDelivery } from './pipeline.js';
import { contactRedactor } from '../hub/src/leakscan.js';

const week=7*86400000, stallMs=110*60000;
/** The hub lists committed deliveries of the last 30 days on hello; after that a lost confirmation cannot arrive. */
export const confirmDays=31;
/** One lease's GitHub issue is gone. Only that lease fails; claims and other leases continue. */
export class HubIssueMissing extends Error {
  constructor() {super('Hub issue unavailable.');}
}
const unsettled=lease=>['active','pending','releasing','uploading'].includes(lease.status);
/** Final delivered states the hub reports on hello: settled, refunded, or an unpaid preview that lapsed or was cancelled. */
const finalDeliveryStates=['accepted','refunded','expired_unpaid','cancelled'];
const route=(id,action)=>'tasks/'+encodeURIComponent(id)+'/'+action;

const capacityWindow=({cfg,now})=>cfg.roles.execute.some(name=>cfg.providers[name]?.enabled && activeWindow(cfg.providers[name],now()));
export function sellerOnDuty(deps) {
  return capacityWindow(deps) || Object.values(deps.store.loadState().hubTasks ?? {}).some(l=>unsettled(l) && l.deadline>+deps.now());
}

async function revokeLocal(deps,id) {
  const {store,gh,now}=deps;
  const lease=store.loadState().hubTasks?.[id];
  if(!lease || lease.status==='quarantined' && lease.issueClosed) return;
  const {issue,archive,preview,type,size,tier,deadline}=lease;
  // Persist the revocation before any remote operation so a failed cleanup cannot restart work.
  if(lease.status!=='quarantined') {
    store.updateState(s=>{s.hubTasks[id]={id,issue,archive,preview,type,size,tier,deadline,status:'quarantined',finalAt:lease.finalAt ?? +now()};});
  }
  let number=issue;
  if(!number) {
    number=await recoverQuarantinedIssue(gh,id);
    if(number) update(store,id,{issue:number});
  }
  sweepWorkspaces(deps);
  if(number) await removeHubIssue(deps,number,id,{quarantined:true});
  update(store,id,{issueClosed:true});
}

async function capabilities(deps) {
  const {cfg,store,now}=deps;
  const enabled=Object.keys(cfg.providers).filter(n=>cfg.providers[n].enabled && (n!=='claude' || hasClaudeApiKey(cfg,deps.env)));
  const probes=store.loadState().probes ?? {};
  const fresh=p=>Date.parse(p?.ts)<=+now() && Date.parse(p?.ts)>+now()-week;
  const candidates=enabled.filter(n=>cfg.roles.execute.includes(n));
  if (!candidates.some(n=>fresh(probes[n]) && probes[n].ok)) {
    for (const n of candidates) {
      if (!fresh(probes[n])) probes[n]=(await probeProvider(n,deps)).probe;
    }
  }
  const providers=enabled.filter(n=>fresh(probes[n]) && probes[n].ok);
  const ts=providers.map(n=>probes[n].ts).sort()[0] ?? now().toISOString();
  const at=now(),exclude=enabled.filter(n=>!providers.includes(n));
  const name=pickProvider('execute',cfg,store.loadState(),at,{exclude,env:deps.env});
  let expressUntil=null;
  if(name) {
    const provider=cfg.providers[name],window=activeWindow(provider,at);
    const end=windowEnd(provider.windows[window.index],at).getTime();
    if(end<=at.getTime()+8*86400000) expressUntil=end;
  }
  return {termsVersion:cfg.hub.termsVersion || undefined,providers,probe:{ok:providers.some(n=>candidates.includes(n)),ts},expressUntil};
}

function update(store,id,patch) {
  store.updateState(s=>{s.hubTasks[id]={...s.hubTasks[id],...patch};});
}

function expiredLease(lease,ts) {
  const endedAt=lease.pending?.legacyEndedAt;
  return {status:endedAt==null?'expired':'ended',originalBrief:undefined,brief:undefined,rootCriteria:undefined,
    pending:undefined,upload:undefined,confirmPending:undefined,finalAt:endedAt ?? lease.finalAt ?? ts};
}

function forgetBriefs(store,expiredBy) {
  const due=lease=>Object.hasOwn(lease,'originalBrief') && (expiredBy===undefined || lease.deadline<=expiredBy);
  if(!Object.values(store.loadState().hubTasks ?? {}).some(due)) return;
  store.updateState(state=>{
    for(const lease of Object.values(state.hubTasks ?? {}).filter(due)) {
      if(lease.pending) delete lease.pending.body;
      delete lease.brief;
      delete lease.originalBrief;
      delete lease.rootCriteria;
    }
  });
}

async function replaceLegacyBody(deps,lease,allowIncomplete=false) {
  if (lease.issue && !lease.metadataOnly) {
    const body=hubIssueBody(lease,allowIncomplete);
    await replaceHubBody(deps,lease.issue,lease.id,body);
    update(deps.store,lease.id,{metadataOnly:true});
    lease.metadataOnly=true;
  }
}

async function hold(deps,lease) {
  if (!lease.issue) return;
  await replaceLegacyBody(deps,lease,true);
  const issue=await deps.gh.getIssue(lease.issue);
  if (!issue) return;
  if (['op:approved','op:working'].includes(stateOf(issue))) await transition(deps.gh,issue,'op:failed',['op:needs-human']);
  else if (!hasLabel(issue.labels,'op:needs-human')) await deps.gh.setLabels(issue.number,{add:['op:needs-human']});
}

async function finishHold(deps,lease) {
  await hold(deps,lease);
  update(deps.store,lease.id,{holdPending:undefined});
}

async function release(deps,client,lease,holdPending=lease.holdPending) {
  update(deps.store,lease.id,{status:'releasing',pending:undefined,upload:undefined,holdPending});
  try { await client.post(route(lease.id,'release')); }
  catch (err) { if (!(err instanceof HubConflict)) throw err; }
  update(deps.store,lease.id,{status:'released',originalBrief:undefined,rootCriteria:undefined,finalAt:lease.finalAt ?? +deps.now()});
  if (holdPending) await finishHold(deps,lease);
}

async function upload(deps,client,lease,save) {
  const form=delivery(deps,lease);
  const intent={sha256:form.get('sha256'),verify:form.get('verify'),tokens:form.get('tokens'),previewSha256:form.get('previewSha256')};
  save({status:'uploading',upload:intent});
  try {
    const receipt=await client.post(route(lease.id,'result'),form);
    if(receipt?.ok!==true) throw new Error('Missing hub delivery receipt.');
  }
  catch (err) {
    const legacyReceipt=lease.status==='uploading' && err instanceof HubConflict &&
      [undefined,'','The task or wallet state has changed.','Stav úlohy alebo peňaženky sa zmenil.'].includes(err.code);
    if(!legacyReceipt) {
      if(lease.confirmPending && !(err instanceof HubConflict && err.code==='lease-lost')) {
        save({status:'confirming',upload:undefined,finalAt:+deps.now()});
      } else if (err.status>=400 && err.status<500 && !(err instanceof HubConflict)) save({status:lease.status,upload:lease.upload});
      throw err;
    }
  }
  save({status:'delivered',originalBrief:undefined,rootCriteria:undefined,upload:undefined,confirmPending:undefined,finishPending:true,finalAt:+deps.now()});
}

async function reconcile(deps,client,lease) {
  const {store,gh,now}=deps;
  const save=patch=>update(store,lease.id,patch);
  const expire=async()=>{
    save(expiredLease(lease,+now()));
    await replaceLegacyBody(deps,lease,true);
  };
  try {
    if (lease.status==='releasing') {
      await replaceLegacyBody(deps,lease,true);
      return await release(deps,client,lease);
    }
    if (lease.holdPending) return await finishHold(deps,lease);
    if (lease.status==='uploading') {
      await replaceLegacyBody(deps,lease,true);
      return await upload(deps,client,lease,save);
    }
    if (lease.status==='expired' || lease.deadline<=+now()) return await expire();
    if (!lease.originalBrief) return await release(deps,client,lease,true);
    if (lease.status==='pending') {
      if (lease.pending.legacyEndedAt!=null) {
        // An older runner could have failed the issue on lease loss. Preserve that hold until the owner changes it.
        const issue=await gh.getIssue(lease.issue);
        if (!issue) throw new HubIssueMissing();
        if (!['op:approved','op:working','op:review','op:delivered'].includes(stateOf(issue))) return await expire();
      }
      if (lease.deadline<=+now()+10*60000) {
        lease.deadline=await renewLease(client,lease.id,now);
        save({deadline:lease.deadline});
      }
      await materialize(deps,client,lease,save);
      return;
    }
    await replaceLegacyBody(deps,lease);
    const issue=await gh.getIssue(lease.issue);
    if (!issue) throw new HubIssueMissing();
    const state=stateOf(issue);
    if (['op:failed','op:rejected'].includes(state)) {
      await release(deps,client,lease);
      return;
    }
    const pending=store.loadState().pendingDeliveries?.[lease.issue];
    const auto=deps.cfg.runner.autoDeliver;
    const approved=hasLabel(issue.labels,'op:deliver') || auto.enabled && pending?.confidence>=auto.minConfidence && !hasLabel(issue.labels,'op:needs-human');
    if (state==='op:delivered' || state==='op:review' && issue.state==='OPEN' && approved) return await upload(deps,client,lease,save);
    const progress=JSON.stringify([issue.state,...issue.labels.toSorted()]);
    let progressAt=lease.progress===progress ? lease.progressAt : +now();
    for (const e of store.readLedger()) {
      const ts=Date.parse(e.ts);
      if (e.kind==='agent' && e.issue===lease.issue && ts>progressAt && ts<=+now()) progressAt=ts;
    }
    if (['op:approved','op:working'].includes(state) && +now()-progressAt>=stallMs) {
      await hold(deps,lease);
      await release(deps,client,lease);
      return;
    }
    const deadline=await renewLease(client,lease.id,now);
    save({deadline,progress,progressAt});
  } catch (err) {
    if (err instanceof HubConflict) {
      if(lease.status==='uploading' && err.code!=='lease-lost') throw err;
      return expire();
    }
    if (err instanceof InvalidHubTask || err instanceof Withheld) {
      // Local changes cannot disprove a delivery after the first send.
      if (lease.status==='uploading') throw err;
      await release(deps,client,store.loadState().hubTasks[lease.id],true);
      return;
    }
    throw err;
  }
}

async function finishDelivery(deps,lease) {
  let issue;
  try {issue=await deps.gh.getIssue(lease.issue);}
  catch(err) {if(!missingIssue(err)) throw err;}
  if(issue) await recordDelivery(deps,issue);
  else deps.log('Hub task '+lease.id+' was delivered. Issue #'+lease.issue+' is missing.');
  update(deps.store,lease.id,{finishPending:undefined});
}

function sellerNotice(response) {
  const parts=[];
  if (['restricted','review_pending'].includes(response.status) || response.termsRequired) {
    if (typeof response.message==='string') parts.push(response.message);
    if (response.status==='restricted' && typeof response.reason==='string' && Number.isFinite(+new Date(response.decisionAt))) {
      parts.push(new Date(response.decisionAt).toISOString(),response.reason);
    }
    if (response.termsRequired) parts.push(termsNotice(response.currentTermsVersion));
  }
  return parts.join(' ');
}

// Backfill assignments lost by an older hub on expiry and check outstanding deliveries for settlement.
async function sellerHello(client,store,hello,now) {
  const prior=Object.entries(store.loadState().hubTasks ?? {}).filter(([id,lease])=>
    /^[\w-]{1,100}$/.test(id) && (lease.confirmPending || lease.status==='delivered' && lease.archive && lease.archiveRemovedAt==null ||
      ['ended','released'].includes(lease.status) && !lease.claimHistoryRecorded));
  if (!prior.length) return client.post('hello',hello);
  let response;
  for (let i=0;i<prior.length;i+=256) {
    const batch=prior.slice(i,i+256);
    const priorTasks=batch.map(([id])=>id);
    response=await client.post('hello',{...hello,priorTasks});
    if (response.token) return response;
    const recorded=Array.isArray(response.finalDeliveries);
    // An unpaid preview that lapsed or was cancelled is final too: no payment, the same cleanup as a refund.
    const final=new Map((recorded?response.finalDeliveries:[]).filter(row=>finalDeliveryStates.includes(row?.status))
      .map(row=>[row.id,row.status]));
    const committed=new Set(Array.isArray(response.committedDeliveries)?response.committedDeliveries:[]);
    if (batch.some(([id,lease])=>recorded && !lease.claimHistoryRecorded || final.has(id) || lease.confirmPending && committed.has(id))) {
      store.updateState(s=>{
        for (const id of priorTasks) {
          const lease=s.hubTasks[id];
          if(recorded) lease.claimHistoryRecorded=true;
          if (lease.confirmPending && (committed.has(id) || final.has(id))) {
            lease.status=final.get(id) ?? 'delivered';
            lease.finalAt=+now();
            lease.finishPending=true;
            delete lease.confirmPending;
            delete lease.upload;
            delete lease.originalBrief;
            delete lease.rootCriteria;
          } else if (lease.status==='delivered' && final.has(id)) {
            lease.status=final.get(id);
          }
        }
      });
    }
  }
  return response;
}

/** Call inside the pass lock. Reconcile existing leases even outside capacity windows. */
export async function syncHub(deps,{claim=true}={}) {
  const {cfg,store,now,log}=deps;
  if (!cfg.hub?.url) { log('Hub is not configured.'); return; }
  if (cfg.runner.dryRun || deps.preview) { log('[dry-run] hub sync'); return; }
  forgetBriefs(store,+now());
  for(const lease of Object.values(store.loadState().hubTasks ?? {})) {
    // Older hubs never advertised a cap and used the six-hour default.
    if(lease.confirmPending && ['expired','ended'].includes(lease.status)) {
      update(store,lease.id,{status:'uploading'});
    } else if(lease.status==='uploading' && !lease.confirmPending && +now()>=lease.deadline+(lease.maxLeaseHours ?? 6)*3600000) {
      update(store,lease.id,{confirmPending:true});
    } else if(lease.status==='confirming' && lease.confirmPending && lease.finalAt==null) {
      update(store,lease.id,{finalAt:+now()});
    } else if(lease.status==='confirming' && lease.confirmPending && +now()-lease.finalAt>confirmDays*86400000) {
      // A lost final replay rests in `confirming`; stop asking once the hub can no longer report the delivery.
      update(store,lease.id,{confirmPending:undefined,confirmAbandonedAt:+now()});
      log('Hub task '+lease.id+': the hub did not confirm this delivery within '+confirmDays+' days. Ask the operator whether it arrived.');
    }
  }
  if(!sellerOnDuty(deps)) {
    const ts=+now();
    for(const lease of Object.values(store.loadState().hubTasks ?? {})) {
      if(unsettled(lease) && lease.deadline<=ts && lease.status!=='uploading') {
        const expired=expiredLease(lease,ts);
        update(store,lease.id,{...expired,metadataPending:expired.status==='ended' && lease.issue && !lease.metadataOnly || undefined});
      }
    }
    return;
  }
  const client=hubClient(deps), stdout=deps.stdout ?? process.stdout;
  let hello,response;
  try {
    // Only an active bearer may read the balance. Leave a one-use invite for a terminal session.
    if (!stdout.isTTY) await client.checkActive();
    hello=await capabilities(deps);
    response=await sellerHello(client,store,hello,now);
  } catch(err) {
    if(err.status===403) {
      forgetBriefs(store);
      if(!stdout.isTTY) throw new HubEnrollment('Check the seller credential. Redeem an invite with offpeak hub sync in a terminal.');
    }
    throw err;
  }
  const notice=sellerNotice(response);
  if (notice) log(notice);
  if (typeof response.token==='string') {
    if (stdout.isTTY && /^[\w-]+$/.test(response.token)) {
      stdout.write('Store this one-time seller token in '+cfg.hub.tokenEnv+' and run sync again.\n'+response.token+'\n');
    }
    throw new HubEnrollment('Seller enrollment completed. Configure the new credential before syncing.');
  }
  for(const id of response.revokedTasks ?? []) {
    if(typeof id!=='string' || !Object.hasOwn(store.loadState().hubTasks ?? {},id)) continue;
    try { await revokeLocal(deps,id); }
    catch { log('Could not finish quarantine for hub task '+id+'. Will retry on sync.'); }
  }
  const leases=Object.values(store.loadState().hubTasks ?? {});
  const failed=new Set();
  let globalError,leaseEnded=false;
  function report(lease,err) {
    failed.add(lease.id);
    // Filesystem and CLI errors can quote the original brief or buyer contacts.
    const brief=typeof lease.originalBrief==='string'?lease.originalBrief:'';
    const message=contactRedactor(brief,{omitBrief:true})(err.message);
    log('Hub task '+lease.id+': '+message);
    if (!(err instanceof InvalidHubTask || err instanceof Withheld || err instanceof HubTaskFileError || err instanceof HubConflict || err instanceof HubIssueMissing)) {
      globalError??=new Error(message);
    }
  }
  for(const lease of leases.filter(l=>l.metadataPending)) {
    try {
      await replaceLegacyBody(deps,lease,true);
      update(store,lease.id,{metadataPending:undefined});
    } catch(err) { report(lease,err); }
  }
  for (const lease of leases.filter(l=>unsettled(l) || l.holdPending || l.status==='expired' && l.issue && !l.metadataOnly)) {
    try { await reconcile(deps,client,lease); }
    catch (err) { report(lease,err); }
    if (['ended','released'].includes(store.loadState().hubTasks[lease.id].status)) leaseEnded=true;
  }
  for(const lease of Object.values(store.loadState().hubTasks ?? {}).filter(l=>l.finishPending)) {
    try {await finishDelivery(deps,lease);}
    catch(err) {report(lease,err);}
  }
  if(globalError) throw globalError;
  const state=store.loadState();
  const active=Object.values(state.hubTasks ?? {}).filter(l=>unsettled(l) && !l.confirmPending).length;
  const maxTasks=cfg.runner.maxTasksPerPass-active;
  const exclude=Object.keys(cfg.providers).filter(n=>!hello.providers.includes(n));
  if (response.status==='restricted' || response.termsRequired || !cfg.hub.termsVersion || !claim || leaseEnded || !hello.probe.ok || maxTasks<=0 || !pickProvider('execute',cfg,state,now(),{exclude,env:deps.env})) return failed;
  // Preview-first jobs are paid only if the buyer pays; the hub filters them out before any lease when declined.
  // Free revisions of other sellers' jobs are unpaid (seller terms 4.13); the hub offers them only on opt-in.
  const claimed=await client.post('claim',{maxTasks,acceptPreviewFirst:cfg.hub.acceptPreviewFirst!==false,acceptFreeRevisions:cfg.hub.acceptFreeRevisions===true});
  const claimNotice=sellerNotice(claimed);
  if (claimNotice && claimNotice!==notice) log(claimNotice);
  if (claimed.status==='restricted' || claimed.termsRequired) return failed;
  const {tasks}=claimed;
  if (!Array.isArray(tasks)) throw new Error('Invalid hub claim response.');
  for (const task of tasks) {
    if(typeof task?.id!=='string' || !/^[\w-]{1,100}$/.test(task.id) || Object.hasOwn(Object.prototype,task.id)) {
      report({id:'(invalid ID)'},new InvalidHubTask('Invalid hub claim.'));
      continue;
    }
    const previous=store.loadState().hubTasks?.[task.id];
    const legacyEnded=previous?.status==='ended' && Number.isSafeInteger(previous.deadline);
    if (previous?.id===task.id && previous.status!=='expired' && !legacyEnded) {
      if (!unsettled(previous)) log('The hub returned a previously finished task. Its duplicate lease will expire.');
      continue;
    }
    let lease;
    try { lease=prepareClaim(task); }
    catch (err) {
      report(task,err);
      if(err instanceof InvalidHubTask) {
        try {await client.post(route(task.id,'release'));}
        catch(releaseError) {report(task,releaseError);}
      }
      continue;
    }
    if (previous?.id===lease.id) {
      // Keep the issue's workflow and any reviewed result. Materialize verifies the new claim's inputs.
      lease.issue=previous.issue;
      lease.archive=previous.archive;
      if (legacyEnded && lease.issue) lease.pending.legacyEndedAt=previous.finalAt ?? +now();
    }
    lease.progress=JSON.stringify(['OPEN','op:approved']);
    lease.progressAt=+now();
    store.updateState(s=>{(s.hubTasks ??= {})[lease.id]=lease;});
    try { await reconcile(deps,client,lease); }
    catch (err) { report(lease,err); }
  }
  if(globalError) throw globalError;
  return failed;
}

export async function lockedHubSync(deps) {
  if (deps.cfg.runner.dryRun || !deps.cfg.hub?.url && !Object.keys(deps.store.loadState().hubTasks ?? {}).length) return syncHub(deps);
  const unlock=deps.store.acquireLock(deps.cfg.runner.agentTimeoutMinutes);
  try {
    sweepWorkspaces(deps);
    const failed=await syncHub(deps);
    if(failed?.size) throw new Error('Hub sync encountered errors on '+failed.size+' task(s).');
  } finally { unlock(); }
}
