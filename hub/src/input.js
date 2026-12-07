import {check,mib} from './shared.js';
import {catalog} from './catalog.js';
import {previewLimits} from './preview-rules.js';

export const extensions='txt md csv tsv json xml html css js svg docx xlsx pdf png jpg'.split(' ');
export const previousResult='previous-result.zip';
export const maxBriefLength=20000;
export const limitFor=path=>path==='/tasks' ? 25*mib+128*1024 :
  /^\/api\/seller\/tasks\/[\w-]+\/result$/.test(path) ? 50*mib+previewLimits.total+128*1024 : 64*1024;

let largeBodies=0;
export class UploadBusy extends Error { status=503; }
export function reserveLargeBody() {
  if(largeBodies>=2) throw new UploadBusy();
  largeBodies++;
  return ()=>{largeBodies--;};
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
  const order=new URL(req.url).pathname==='/tasks';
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
      check(typeof file.name==='string' && !/[\\/:\x00-\x1f]/.test(file.name) && file.name.length<=180
        && extensions.includes(file.name.split('.').at(-1).toLowerCase()) && file.name.includes('.'));
    }
  }
  const preset=data.preset==='' ? null : data.preset;
  const entry=catalog.find(p=>p.id===preset);
  return {briefBytes:upload?Buffer.byteLength(brief):briefBytes,files,type,tier:data.tier,preset:entry && data.type!==undefined && type!==entry.type ? null : preset};
}
