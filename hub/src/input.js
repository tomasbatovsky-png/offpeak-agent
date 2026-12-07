import {check,mib} from './shared.js';
import {catalog} from './catalog.js';
import {previewLimits} from './preview-rules.js';

export const extensions='txt md csv tsv json xml html css js svg docx xlsx pdf png jpg'.split(' ');
export const previousResult='previous-result.zip';
export const maxBriefLength=20000;
// The sign-in form can carry the order draft (R10): a brief of 20,000 characters, percent-encoded, plus the answers.
export const limitFor=path=>path==='/tasks' || /^\/t\/[\w-]+\/complaint$/.test(path) ? 25*mib+128*1024 : path==='/login' ? 256*1024 :
  /^\/api\/seller\/tasks\/[\w-]+\/result$/.test(path) ? 50*mib+previewLimits.total+128*1024 : 64*1024;

/** Bodies over 1 MiB in flight per pool. Buyers and sellers have separate pools (R9), so a burst of buyer uploads
 * never blocks a seller's result upload. */
const largeBodies={buyer:0,seller:0};
export class UploadBusy extends Error { status=503; }
export function reserveLargeBody(pool='buyer') {
  if(largeBodies[pool]>=2) throw new UploadBusy();
  largeBodies[pool]++;
  return ()=>{largeBodies[pool]--;};
}

/** Enforce the limit on bytes read, including requests without Content-Length. */
export async function readBytes(stream,limit,onLarge) {
  const chunks=[];
  let length=0;
  // Leave the socket open on rejection so the listener can send the HTTP error.
  if(stream) for await(const part of stream.values({preventCancel:true})) {
    const next=length+part.length;
    check(next<=limit,413);
    if(length<=mib && next>mib) onLarge();
    length=next;
    chunks.push(part);
  }
  return Buffer.concat(chunks,length);
}

export async function fields(req,bytes) {
  const type=req.headers.get('content-type') || '';
  if(type.startsWith('application/json')) {
    const data=JSON.parse(bytes.toString('utf8'));
    check(data && typeof data==='object' && !Array.isArray(data));
    return data;
  }
  check(/^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(type),415);
  const data=Object.create(null), files=[];
  const order=['/tasks','/login'].includes(new URL(req.url).pathname);
  const form=await new Response(bytes,{headers:{'content-type':type}}).formData();
  for(const [name,value] of form) {
    if(name==='files') {if(value.name || value.size) files.push(value);}
    else if(Object.hasOwn(data,name)) {
      // Only draft answers can repeat. The question schema checks kind, count and membership.
      check(order && /^draft\.[\w-]+\.answer\.[\w-]+$/.test(name));
      if(!Array.isArray(data[name])) data[name]=[data[name]];
      data[name].push(value);
    } else {
      data[name]=name==='briefBytes' && typeof value==='string' && /^\d+$/.test(value)?Number(value):value;
    }
  }
  if(files.length) data.files=files;
  return data;
}

/** An attachment name the order form and the seller agent both accept. */
export const validFileName=name=>typeof name==='string' && !/[\\/:\x00-\x1f]/.test(name) && name.length<=180
  && extensions.includes(name.split('.').at(-1).toLowerCase()) && name.includes('.');

/** Complaint evidence: the order form's attachment limits (at most 5 files, 10 MiB each, 25 MiB in total). */
export function evidenceFiles(files=[]) {
  check(Array.isArray(files) && files.length<=5);
  let total=0;
  for(const file of files) {
    check(file instanceof File && validFileName(file.name));
    check(file.size<=10*mib && (total+=file.size)<=25*mib,413);
  }
  return files;
}

export function quoteInputs(data,upload=false) {
  const {brief,briefBytes,files=[],type='other'}=data;
  if(upload) check(typeof brief==='string' && brief.trim() && brief.length<=maxBriefLength);
  else {
    check(Object.keys(data).every(k=>['briefBytes','files','type','preset','tier','parent','parentKey','revision','csrf'].includes(k)));
    check(Number.isSafeInteger(briefBytes) && briefBytes>0 && briefBytes<=60000);
  }
  check(Array.isArray(files) && files.length<=5);
  let total=0;
  for(const file of files) {
    check(file && Number.isSafeInteger(file.size) && file.size>=0 && (!upload || file instanceof File));
    check(file.size<=10*mib && (total+=file.size)<=25*mib,413);
    if(!upload) check(Object.hasOwn(file,'size') && Object.keys(file).length===1);
    if(upload) {
      check(validFileName(file.name));
    }
  }
  const preset=data.preset==='' ? null : data.preset;
  const entry=catalog.find(p=>p.id===preset);
  return {briefBytes:upload?Buffer.byteLength(brief):briefBytes,files,type,tier:data.tier,preset:entry && data.type!==undefined && type!==entry.type ? null : preset};
}
