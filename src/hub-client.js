export class InvalidHubTask extends Error {}
export class HubEnrollment extends Error {}
export class HubConflict extends Error {}

export function termsNotice(version) {
  return 'New hub claims are blocked. Read the current seller terms, then set hub.termsVersion to '+version+'.';
}

export async function renewLease(client,id,now) {
  const {deadline}=await client.post('tasks/'+encodeURIComponent(id)+'/heartbeat');
  if (!Number.isSafeInteger(deadline) || deadline<=+now()) throw new Error('Invalid hub lease deadline.');
  return deadline;
}

/** Send the seller bearer only to the hub origin and reject redirects. */
export function hubClient({cfg,env=process.env,fetch:request=fetch}) {
  const token=env[cfg.hub.tokenEnv ?? 'OFFPEAK_HUB_TOKEN'];
  if (!token) throw new Error('Hub seller token is missing.');
  const origin=new URL(cfg.hub.url).origin;
  function httpError(status,body) {
    const message='Hub request failed (HTTP '+status+').';
    return status===409 ? Object.assign(new HubConflict(message),{status,code:body?.error})
      : Object.assign(new Error(message),{status});
  }
  async function send(url,options,claim=false) {
    let response;
    try { response=await request(url,{...options,redirect:'error',signal:AbortSignal.timeout(60000)}); }
    catch { throw new Error('Hub connection failed.'); }
    if (!response.ok && !(claim && [403,409].includes(response.status))) {
      const body=response.status===409 ? await response.json().catch(()=>null) : null;
      throw httpError(response.status,body);
    }
    return response;
  }
  return {
    async checkActive() {
      const response=await send(origin+'/api/seller/balance',{headers:{authorization:'Bearer '+token}});
      return response.json();
    },
    async post(route,value={}) {
      const multipart=value instanceof FormData;
      const r=await send(origin+'/api/seller/'+route,{method:'POST',
        headers:{authorization:'Bearer '+token,...(!multipart && {'content-type':'application/json'})},
        body:multipart?value:JSON.stringify(value)},route==='claim');
      let body;
      try { body=await r.json(); } catch {
        if(!r.ok) throw httpError(r.status);
        throw new Error('Invalid hub response.');
      }
      if (!r.ok && !(r.status===403 && body?.status==='restricted' || r.status===409 && body?.termsRequired===true)) {
        throw httpError(r.status,body);
      }
      return body;
    },
    async download(file) {
      let url;
      try { url=new URL(file.url,origin); } catch { throw new InvalidHubTask('Invalid hub file URL.'); }
      if (url.origin!==origin || url.username || url.password || !url.pathname.startsWith('/f/')) throw new InvalidHubTask('Invalid hub file URL.');
      const r=await send(url,{headers:{authorization:'Bearer '+token}});
      const chunks=[];
      let length=0;
      try {
        for await (const chunk of r.body) {
          length+=chunk.length;
          if (length>file.size) break;
          chunks.push(chunk);
        }
      } catch { throw new Error('Hub file download failed.'); }
      if (length!==file.size) throw new InvalidHubTask('Invalid hub file size.');
      return Buffer.concat(chunks,length);
    },
  };
}
