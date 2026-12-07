import {randomBytes} from 'node:crypto';

export const day = 86400000;
export const mib = 1024**2;
export const uid = () => randomBytes(24).toString('base64url');
const hubRoot=new URL('../',import.meta.url).href;
/** Provider errors and filesystem messages may contain customer data. */
export function errorSummary(error) {
  const name=['TypeError','RangeError','SyntaxError','TimeoutError','AbortError'].includes(error?.name)?error.name:'Error';
  const status=error?.providerStatus ?? error?.status;
  let summary=name;
  if(Number.isInteger(status) && status>=400 && status<=599) summary+=' HTTP '+status;
  else if(['ENOENT','EACCES','EPERM','ENOSPC','ERR_SQLITE_ERROR','EBUSY'].includes(error?.code)) summary+=' '+error.code;
  // Skip the entire message: even a newline that looks like a stack frame can be customer text.
  const header=error?.name+(error?.message?': '+error.message:'');
  if(error?.stack?.startsWith(header+'\n')) {
    for(const frame of error.stack.slice(header.length+1).split('\n')) {
      const start=frame.indexOf(hubRoot);
      if(start<0 || !/^\s+at /.test(frame)) continue;
      const location=/^((?:src|test)\/[\w./-]+\.m?js:\d+):\d+\)?$/.exec(frame.slice(start+hubRoot.length));
      if(location) return summary+' at '+location[1];
    }
  }
  return summary;
}
export const validTermsVersion = value => typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
/** A credential (admin token, seller bearer) did not authenticate. Only these failures count against an address. */
export class AuthFailed extends Error {
  status=403;
  constructor() {super('Request rejected');}
}
export function check(condition,status=400) {
  if (!condition) throw Object.assign(new Error('Request rejected'),{status});
}
export function emailAddress(value) {
  check(typeof value==='string' && value.length<=254 && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/u.test(value.trim())
    && !/[\x00-\x1f\x7f]/.test(value));
  return value.trim().toLowerCase();
}
export const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>(
  {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const json = (value,status=200) => Response.json(value,{status});
export const redirect = url => new Response(null,{status:303,headers:{location:url}});
export const html = body => new Response(body,{headers:{'content-type':'text/html; charset=utf-8'}});
