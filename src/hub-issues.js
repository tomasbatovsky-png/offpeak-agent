import {GhError} from './github.js';
import {InvalidHubTask} from './hub-client.js';

const METADATA_ONLY_SINCE=Date.parse('2026-12-06T15:36:23Z');
const finalLeaseStates=new Set(['accepted','refunded','expired_unpaid','cancelled','settled','released','quarantined']);
export const missingIssue=err=>err instanceof GhError && /could not resolve to an? (?:issue|node)|issue.*not found|\bHTTP 404\b|^not found$/i.test(err.message);
const deniedDeletion=err=>err instanceof GhError && /\b403\b|must have admin|admin(?:istrator)? (?:rights|permissions?) (?:are )?required|forbidden|resource not accessible|correct permissions|DeleteIssue/i.test(err.message);

/** Older leases can lack metadata fields. Only their validated task ID is safe to publish. */
export function hubIssueBody({id,type,size,tier,deadline},allowIncomplete=false) {
  if(typeof id!=='string' || !/^[\w-]{1,100}$/.test(id) || Object.hasOwn(Object.prototype,id)) throw new InvalidHubTask('Invalid hub task data.');
  const header='Hub task: '+id;
  if(!['document','code','research','data','other'].includes(type) || !['S','M','L'].includes(size)
    || !['weekend','express'].includes(tier) || !Number.isSafeInteger(deadline) || !Number.isFinite(+new Date(deadline))) {
    if(allowIncomplete) return header;
    throw new InvalidHubTask('Invalid hub task data.');
  }
  return [header,'Type: '+type,'Size: '+size,'Tier: '+tier,'Deadline: '+new Date(deadline).toISOString()].join('\n');
}

export async function replaceHubBody({cfg,store,gh},number,id,body,{knownHistory=false}={}) {
  const record=()=>store.updateState(s=>{(s.replacedHubBodies ??= {})[cfg.github.repo+'#'+number]=id;});
  // Persist existing evidence before the edit can erase it. Otherwise only a successful edit is evidence.
  if(knownHistory) record();
  await gh.setIssueBody(number,body);
  if(!knownHistory) record();
}

export async function removeHubIssue(deps,number,id,{quarantined=false,knownHistory=false}={}) {
  const {gh,log,store,cfg}=deps;
  const key=cfg.github.repo+'#'+number;
  const message='Issue #'+number+': delete manually in GitHub to remove its edit history.';
  if(store.loadState().manualHubDeletions?.[key]===id) {
    log(message);
    return;
  }
  try {
    await gh.deleteIssue(number);
  } catch(err) {
    if(missingIssue(err)) return;
    if(!deniedDeletion(err)) throw err;
    try {
      await replaceHubBody(deps,number,id,'Hub task: '+id+(quarantined?'\nStatus: quarantined':''),{knownHistory});
      await gh.closeIssue(number);
    } catch(fallbackError) {
      if(missingIssue(fallbackError)) return;
      throw fallbackError;
    }
    store.updateState(s=>{(s.manualHubDeletions ??= {})[key]=id;});
    store.appendLedger({kind:'event',issue:number,message});
    log(message);
  }
}

/** The documented list command returns at most 200 results. Walk earlier issue
 * numbers with the existing view command when that list is full. */
async function* repositoryIssues(gh) {
  const recent=await gh.listIssues({state:'all'});
  yield* recent;
  if(recent.length<200) return;
  for(let n=Math.min(...recent.map(i=>i.number))-1;n>0;n--) {
    try {const issue=await gh.getIssue(n); if(issue) yield issue;}
    catch(err) {
      if(!missingIssue(err) && !(err instanceof GhError && /is a pull request/i.test(err.message))) throw err;
    }
  }
}

export async function recoverQuarantinedIssue(gh,id) {
  const login=await gh.login();
  for await(const issue of repositoryIssues(gh)) {
    if(issue.author===login && issue.title.startsWith('[hub:'+id+']')) return issue.number;
  }
}

async function scanLegacyIssues(deps,apply) {
  const {gh,log,store,cfg}=deps;
  const login=await gh.login();
  const state=store.loadState();
  const leases=state.hubTasks ?? {};
  const needsIssue=lease=>!finalLeaseStates.has(lease.status) || lease.holdPending || lease.metadataPending;
  const unfinishedIssues=new Set(Object.values(leases).filter(needsIssue).map(lease=>lease.issue));
  let count=0;
  for await(const issue of repositoryIssues(gh)) {
    if(issue.author!==login) continue;
    const id=/^\[hub:([\w-]+)\](?:\s|$)/.exec(issue.title)?.[1];
    if(!id) continue;
    const lease=Object.hasOwn(leases,id) ? leases[id] : undefined;
    const previouslyClosed=lease?.status==='quarantined' && lease.issueClosed && lease.issue===issue.number;
    const predatesChange=Date.parse(issue.createdAt)<METADATA_ONLY_SINCE;
    if(!predatesChange && !issue.body.includes('customer_task') && state.replacedHubBodies?.[cfg.github.repo+'#'+issue.number]!==id && !previouslyClosed) continue;
    count++;
    // The title can change, or issue creation can finish before its number is saved locally.
    if(unfinishedIssues.has(issue.number) || lease && needsIssue(lease)) {
      log('Issue #'+issue.number+' will delete after settlement');
      if(apply) {
        const body=hubIssueBody({...lease,id},true);
        if(issue.body!==body) await replaceHubBody(deps,issue.number,id,body,{knownHistory:true});
      }
      continue;
    }
    log('Issue #'+issue.number);
    if(apply) await removeHubIssue(deps,issue.number,id,{quarantined:previouslyClosed,knownHistory:true});
  }
  if(!count) log('No matching legacy hub issues.');
}

export async function purgeIssues(deps,apply) {
  if(!apply || deps.preview) return scanLegacyIssues(deps,false);
  const unlock=deps.store.acquireLock(deps.cfg.runner.agentTimeoutMinutes);
  try { await scanLegacyIssues(deps,true); } finally { unlock(); }
}
