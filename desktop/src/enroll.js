/** Exchange a seller invite for the hub bearer, using the documented seller API (docs/hub.md section 5). */

export class EnrollError extends Error {
  /** @param {'invalid'|'network'|'http'} reason */
  constructor(reason) {
    super('Enrollment failed: ' + reason);
    this.reason = reason;
  }
}

const credential = /^[\w-]{8,200}$/;

async function send(fetch, url, options) {
  try { return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30000) }); }
  catch { throw new EnrollError('network'); }
}

async function body(response) {
  try { return await response.json(); } catch { throw new EnrollError('http'); }
}

/** An active bearer reads its balance; an invite is redeemed by the first hello, which returns the bearer once. */
export async function enroll({ fetch, hubUrl, code, now }) {
  if (!credential.test(code)) throw new EnrollError('invalid');
  const origin = new URL(hubUrl).origin;
  const authorization = 'Bearer ' + code;
  const balance = await send(fetch, origin + '/api/seller/balance', { headers: { authorization } });
  if (balance.ok) {
    const value = await body(balance);
    return { bearer: code, currentTerms: typeof value.currentTermsVersion === 'string' ? value.currentTermsVersion : '' };
  }
  if (balance.status !== 403) throw new EnrollError('http');
  const hello = await send(fetch, origin + '/api/seller/hello', { method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ providers: [], probe: { ok: false, ts: now().toISOString() } }) });
  if ([401, 403].includes(hello.status)) throw new EnrollError('invalid');
  if (!hello.ok) throw new EnrollError('http');
  const value = await body(hello);
  if (typeof value.token !== 'string' || !credential.test(value.token)) throw new EnrollError('invalid');
  return { bearer: value.token, currentTerms: typeof value.currentTermsVersion === 'string' ? value.currentTermsVersion : '' };
}

/** The seller terms version the hub currently requires. */
export async function currentTerms({ fetch, hubUrl, bearer }) {
  const response = await send(fetch, new URL(hubUrl).origin + '/api/seller/balance', { headers: { authorization: 'Bearer ' + bearer } });
  if (!response.ok) throw new EnrollError(response.status === 403 ? 'invalid' : 'http');
  const value = await body(response);
  return typeof value.currentTermsVersion === 'string' ? value.currentTermsVersion : '';
}
