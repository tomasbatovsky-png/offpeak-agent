import {randomBytes} from 'node:crypto';

export const day = 86400000;
export const mib = 1024**2;
export const uid = () => randomBytes(24).toString('base64url');
export const validTermsVersion = value => typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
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
