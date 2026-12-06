import {createHash,createHmac,timingSafeEqual,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const mac = (key,value) => createHmac('sha256',key).update(value).digest('base64url');

// Checkout needs the original hosted URL on refresh. Bind its ciphertext to this order.
const checkoutKey=(key,order)=>createHmac('sha256',key).update('checkout-url:'+order).digest();
export function sealCheckout(key,order,url) {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',checkoutKey(key,order),iv);
  const data=Buffer.concat([cipher.update(url,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
}
export function openCheckout(key,order,sealed) {
  const data=Buffer.from(sealed,'base64url');
  const cipher=createDecipheriv('aes-256-gcm',checkoutKey(key,order),data.subarray(0,12));
  cipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString('utf8');
}

export function equal(a,b) {
  const left=Buffer.from(a), right=Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left,right);
}

export const matches = (value,hash) => typeof value === 'string' && typeof hash === 'string' && equal(digest(value),hash);

/** Identifiers are opaque and exclude dots. Purpose is authenticated outside the URL. */
export function sign(key,purpose,id,expires) {
  const payload=id+'.'+expires;
  return payload+'.'+mac(key,purpose+':'+payload);
}

export function verify(key,purpose,token,now) {
  const parts=String(token).split('.');
  const [id,time,signature]=parts;
  if (parts.length!==3 || !/^\d+$/.test(time) || !equal(signature,mac(key,purpose+':'+id+'.'+time))
    || Number(time)<=now) throw Object.assign(new Error('Invalid link'),{status:410});
  return id;
}
