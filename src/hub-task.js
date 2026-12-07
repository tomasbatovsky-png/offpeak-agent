import fs from 'node:fs';
import path from 'node:path';
import { constants } from 'node:os';
import { createHash } from 'node:crypto';
import { physicalPath } from './config.js';
import { taskDirectory } from './workspace.js';
import { readArtifact } from './artifacts.js';
import { publication, rejectProviderConfigPath } from './publication.js';
import { knownTokenCounts } from './meter.js';
import { archiveEntries, archiveLimits, extractArchive, scanArchive } from '../hub/src/archive.js';
import { isTextFile, previewLimits } from '../hub/src/preview-rules.js';
import { cleanText } from '../hub/src/leakscan.js';
import { extensions, previousResult } from '../hub/src/input.js';
import { catalog } from '../hub/src/catalog.js';
import { contactRedactor } from '../hub/src/leakscan.js';
import { InvalidHubTask } from './hub-client.js';
import { hubIssueBody, replaceHubBody } from './hub-issues.js';

const mib=1024**2;
function requireValue(ok) { if (!ok) throw new InvalidHubTask('Invalid hub task data.'); }

export class HubTaskFileError extends Error {}

// Only filesystem failures in this task's workspace or archive are local to the lease.
function taskFiles(readOrWrite) {
  try {return readOrWrite();}
  catch(err) {
    if(Object.hasOwn(constants.errno,err.code)) throw new HubTaskFileError(err.message,{cause:err});
    throw err;
  }
}

export function issueMetadata(task) {
  const body=hubIssueBody(task);
  return {title:'[hub:'+task.id+'] '+task.type,body};
}

/** Keep the original in local lease state, including while issue creation is pending. */
export function prepareClaim(task) {
  const metadata=issueMetadata(task);
  requireValue(task.parentId==null || typeof task.parentId==='string' && /^[\w-]{1,100}$/.test(task.parentId));
  requireValue(Array.isArray(task.files) && task.files.length<=6);
  requireValue(typeof task.originalBrief==='string' && task.originalBrief.trim() && task.originalBrief.length<=20000);
  const briefBytes=task.briefBytes ?? Buffer.byteLength(task.originalBrief);
  requireValue(Number.isSafeInteger(briefBytes) && briefBytes>=0 && briefBytes<=160000);
  const names=new Set();
  let buyerBytes=0,previousBytes=0,buyerCount=0;
  const files=task.files.map(file=>{
    requireValue(file && typeof file==='object');
    const {name,size:length,sha256,url}=file;
    const previous=name===previousResult;
    requireValue(typeof name==='string' && name.length<=180 && !/[<>:"/\\|?*\x00-\x1f]|\p{Cf}/u.test(name)
      && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)
      && name.includes('.') && (previous || extensions.includes(name.split('.').at(-1).toLowerCase()))
      && !names.has(name.toLowerCase()) && Number.isSafeInteger(length) && length>=0 && length<=(previous?archiveLimits.packed:10*mib)
      && typeof sha256==='string' && /^[a-f\d]{64}$/i.test(sha256) && typeof url==='string');
    names.add(name.toLowerCase());
    if(previous) previousBytes=length;
    else {buyerCount++;buyerBytes+=length;}
    return {name,size:length,sha256,url};
  });
  requireValue(buyerCount<=5 && buyerBytes<=25*mib);
  const {id,type,tier,deadline}=task;
  const preset=task.preset ?? null;
  requireValue(preset===null || catalog.some(p=>p.id===preset && p.type===type));
  requireValue(task.maxLeaseHours===undefined || Number.isSafeInteger(task.maxLeaseHours) && task.maxLeaseHours>0);
  // A revision (hub R8) runs the light pipeline on the hub's copy of the previous result with the root's verified criteria.
  const kind=task.kind ?? 'task';
  requireValue(kind==='task' || kind==='revision');
  const revision=kind==='revision' ? {revisionOf:task.revisionOf,revisionNo:task.revisionNo,rootCriteria:task.rootCriteria} : {};
  if(kind==='revision') {
    requireValue(typeof task.revisionOf==='string' && /^[\w-]{1,100}$/.test(task.revisionOf) && Number.isSafeInteger(task.revisionNo) && task.revisionNo>=1
      && Array.isArray(task.rootCriteria) && task.rootCriteria.length<=20 && task.rootCriteria.every(c=>typeof c==='string' && c.length<=500)
      && previousBytes>0);
  }
  return {id,type,preset,size:task.size,tier,deadline,maxLeaseHours:task.maxLeaseHours,bytes:briefBytes+buyerBytes+previousBytes,parentId:task.parentId ?? null,
    kind,...revision,
    originalBrief:task.originalBrief,status:'pending',pending:{...metadata,files}};
}

export async function materialize(deps,client,lease,save) {
  // Always reconstruct this projection. Older pending.body values contain buyer text.
  const metadata=issueMetadata(lease);
  const {files}=lease.pending;
  const buffers=[];
  for (const file of files) {
    const bytes=await client.download(file);
    requireValue(createHash('sha256').update(bytes).digest('hex')===file.sha256.toLowerCase());
    buffers.push(bytes);
  }
  let issue=lease.issue;
  if (!issue || !lease.metadataOnly) {
    let existing;
    if(issue) existing=await deps.gh.getIssue(issue);
    else {
      // Recover an issue created before a crash between the remote write and the state update.
      const login=await deps.gh.login();
      existing=(await deps.gh.listIssues({state:'all'})).find(i=>i.author===login && i.title.startsWith('[hub:'+lease.id+']'));
      issue=existing?.number ?? await deps.gh.createIssue({...metadata,labels:lease.tier==='express'?['op:approved','op:rush']:['op:approved']});
    }
    if(existing?.body?.includes('customer_task')) await replaceHubBody(deps,issue,lease.id,metadata.body,{knownHistory:true});
    else if((existing || lease.issue) && existing?.body!==metadata.body) await deps.gh.setIssueBody(issue,metadata.body);
    save({issue,metadataOnly:true});
  }
  const manifest=files.length ? taskFiles(()=>writeInputs(deps.cfg.workspace.root,issue,files,buffers)) : [];
  save({issue,manifest,status:'active',pending:undefined});
}

function writeInputs(root,issue,files,buffers) {
  const manifest=[];
  const dir=path.join(taskDirectory(root,issue),'inputs');
  requireValue(!path.relative(dir,physicalPath(dir)));
  fs.mkdirSync(dir,{recursive:true});
  for (const [i,file] of files.entries()) {
    if (file.name===previousResult) {
      try {
        const extracted=extractArchive(buffers[i],path.join(dir,'previous'));
        manifest.push({name:'previous/',sha256:null});
        for(const f of extracted) manifest.push({...f,name:'previous/'+f.name});
      } catch(err) {
        if(err.status===422) throw new InvalidHubTask('Invalid previous result archive.');
        throw err;
      }
      continue;
    }
    const target=path.join(dir,file.name);
    if (fs.existsSync(target)) {
      requireValue(fs.lstatSync(target).isFile() && buffers[i].equals(fs.readFileSync(target)));
    } else fs.writeFileSync(target,buffers[i],{flag:'wx',mode:0o600});
    manifest.push({name:file.name,sha256:file.sha256.toLowerCase()});
  }
  return manifest;
}

/** The archive recorded by the publisher must be a direct child in the physical hub outbox. */
export function hubArchivePath(root,{issue,archive}) {
  requireValue(Number.isSafeInteger(issue) && issue>0 && typeof archive==='string'
    && /^\d+-[a-z0-9-]+\.zip$/.test(archive) && archive.startsWith(issue+'-'));
  const folder=path.join(root,'_outbox','bez-mena');
  requireValue(!path.relative(folder,physicalPath(folder)));
  return path.join(folder,archive);
}

/** Hubs before R6 cap the whole result request at 50 MiB + 128 KiB. Leave room for the form encoding. */
export function legacyUploadFits(resultBytes,previewBytes,fieldBytes) {
  return resultBytes+previewBytes+fieldBytes+16*1024<=50*mib+128*1024;
}

/** The preview bundle saved beside the delivery ZIP. */
export function hubPreviewPath(root,{issue,preview}) {
  requireValue(Number.isSafeInteger(issue) && issue>0 && typeof preview==='string'
    && /^\d+-[a-z0-9-]+\.preview\.zip$/.test(preview) && preview.startsWith(issue+'-'));
  const folder=path.join(root,'_outbox','bez-mena');
  requireValue(!path.relative(folder,physicalPath(folder)));
  return path.join(folder,preview);
}

/** Read and re-scan the saved preview. Null when there is none or it no longer passes. */
function previewBytes(deps,lease,check) {
  try {
    const file=hubPreviewPath(deps.cfg.workspace.root,lease);
    requireValue(!path.relative(file,physicalPath(file)));
    const stat=fs.statSync(file);
    requireValue(stat.isFile() && stat.size<=previewLimits.total);
    const bytes=fs.readFileSync(file);
    for(const [name,data] of archiveEntries(bytes,{total:previewLimits.total,file:previewLimits.total})) {
      if(!data || !isTextFile(name)) continue;
      const text=data.toString('utf8');
      check(text,name);
      requireValue(cleanText(text));
    }
    return bytes;
  } catch(err) {
    if(Object.hasOwn(constants.errno,err.code) && !['ENOENT','EACCES','EPERM','ENOTDIR','EISDIR','ELOOP'].includes(err.code)) throw new HubTaskFileError(err.message,{cause:err});
    return null;
  }
}

function deliveryMetadata(deps,lease) {
  const dir=taskFiles(()=>taskDirectory(deps.cfg.workspace.root,lease.issue));
  const result=taskFiles(()=>readArtifact(dir,'result.json'));
  requireValue(Number.isSafeInteger(result?.rounds) && result.rounds>0 && result.verdict==='pass');
  const review=taskFiles(()=>readArtifact(dir,'verify-'+(result.rounds-1)+'.json'));
  requireValue(review?.verdict==='pass' && Number.isFinite(review.confidence) && Array.isArray(review.criteria));
  const calls=deps.store.readLedger().filter(e=>e.kind==='agent' && e.issue===lease.issue);
  const {tokens:totals,complete}=knownTokenCounts(calls);
  const label=values=>{
    const unique=[...new Set(values)];
    return unique.length===1 ? unique[0] : unique.length?'mixed':'unknown';
  };
  requireValue(Object.values(totals).every(n=>Number.isSafeInteger(n) && n>=0)
    && totals.cachedInput<=totals.input);
  const tokens={input:totals.input,cached:totals.cachedInput,output:totals.output,
    complete:calls.length>0 && complete,
    provider:label(calls.map(c=>c.provider || 'unknown')),model:label(calls.map(c=>c.model || 'unknown'))};
  const redact=contactRedactor(lease.originalBrief,{omitBrief:true});
  function reviewField(text) {
    requireValue(text===undefined || typeof text==='string');
    return text===undefined ? undefined : redact(text);
  }
  const criteria=review.criteria.map(c=>{
    requireValue(typeof c?.met==='boolean');
    return {id:reviewField(c.id),criterion:reviewField(c.criterion),met:c.met,evidence:reviewField(c.evidence)};
  });
  const verify=JSON.stringify({verdict:review.verdict,confidence:review.confidence,criteria});
  requireValue(verify.length<=64000 && [tokens.provider,tokens.model].every(s=>/^[\w./:+-]{1,120}$/.test(s)));
  return {verify,tokens:JSON.stringify(tokens)};
}

/** Scan the published ZIP and bind the redacted verification metadata to those exact bytes on retry. */
export function delivery(deps,lease) {
  let bytes;
  try {
    const file=hubArchivePath(deps.cfg.workspace.root,lease);
    requireValue(!path.relative(file,physicalPath(file)));
    const stat=fs.statSync(file);
    requireValue(stat.isFile() && stat.size<=50*mib);
    bytes=fs.readFileSync(file);
  } catch(err) {
    if(['ENOENT','EACCES','EPERM','ENOTDIR','EISDIR','ELOOP'].includes(err.code)) throw new InvalidHubTask('Unreadable hub result archive.');
    if(Object.hasOwn(constants.errno,err.code)) throw new HubTaskFileError(err.message,{cause:err});
    throw err;
  }
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const {check}=publication(deps);
  requireValue(!lease.upload || lease.upload.sha256===sha256);
  try {
    scanArchive(bytes, {checkText(text, name) {
      rejectProviderConfigPath(name.replace(/^out\//i, ''));
      check(text, name);
    }});
  } catch (err) {
    if (err.status===422) throw new InvalidHubTask('Invalid hub result archive.');
    throw err;
  }
  const {verify,tokens}=lease.upload ?? deliveryMetadata(deps,lease);
  check(verify,'verify');check(tokens,'tokens');
  const form=new FormData();
  form.set('sha256',sha256);
  form.set('result',new Blob([bytes],{type:'application/zip'}),'result.zip');
  form.set('verify',verify); form.set('tokens',tokens);
  // The delivery identity covers the preview. A replay must send the preview recorded with the first attempt, or none.
  const recorded=lease.upload ? lease.upload.previewSha256 ?? null : undefined;
  let preview=(recorded===undefined ? lease.preview : recorded) ? previewBytes(deps,lease,check) : null;
  // A first send leaves the preview out when it would not fit an older hub's request cap.
  if(preview && recorded===undefined && !legacyUploadFits(bytes.length,preview.length,Buffer.byteLength(verify)+Buffer.byteLength(tokens))) preview=null;
  const previewSha256=preview && createHash('sha256').update(preview).digest('hex');
  if(recorded!==undefined) requireValue((previewSha256 || null)===recorded);
  if(preview) {
    form.set('previewSha256',previewSha256);
    form.set('preview',new Blob([preview],{type:'application/zip'}),'preview.zip');
  }
  return form;
}
