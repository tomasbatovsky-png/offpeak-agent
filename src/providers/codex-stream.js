const count = n => Number.isSafeInteger(n) && n >= 0;

function usage(raw) {
  const {input_tokens:input, cached_input_tokens:cachedInput=0, output_tokens:output,
    reasoning_output_tokens:reasoningOutput=0} = raw ?? {};
  if (![input,cachedInput,output,reasoningOutput].every(count) || cachedInput>input || reasoningOutput>output) return null;
  const total=raw.total_tokens ?? input+output;
  return count(total) ? {input,cachedInput,output,reasoningOutput,total} : null;
}

function quota(window) {
  if (!Number.isFinite(window?.used_percent)) return null;
  return {used_percent:window.used_percent,window_minutes:count(window.window_minutes)?window.window_minutes:null,
    resets_at:count(window.resets_at) && window.resets_at<=8640000000000 ? window.resets_at:null};
}

/** Project only numeric counters and the plan name; rollout records also contain private session data. */
export function tokenEvent(event) {
  const p=event?.type==='event_msg' ? event.payload : event;
  if (p?.type!=='token_count') return null;
  const limits=p.rate_limits ?? event.rate_limits;
  const primary=quota(limits?.primary), secondary=quota(limits?.secondary);
  return {breakdown:usage(p.info?.total_token_usage),lastTokenUsage:usage(p.info?.last_token_usage),
    rateLimits:primary || secondary ? {primary,secondary,plan_type:typeof limits.plan_type==='string' ? limits.plan_type:null} : null,
    observedAt:typeof event.timestamp==='string' && Number.isFinite(Date.parse(event.timestamp)) ? event.timestamp:null};
}

export function parseCodexStream(stdout) {
  let last=null, completed=null, model=null, providerError='';
  for (const line of String(stdout ?? '').split('\n')) {
    let e;
    try { e=JSON.parse(line); } catch { continue; }
    if (e?.type==='turn.completed') completed=usage(e.usage) ?? completed;
    if (e?.type==='turn_context' && typeof e.payload?.model==='string') model=e.payload.model;
    const message=e?.type==='turn.failed' ? e.error?.message : e?.type==='error' ? e.message : null;
    if (typeof message==='string') providerError=message;
    const event=tokenEvent(e);
    if (event?.breakdown) last=event;
  }
  return {breakdown:last?.breakdown ?? completed,lastTokenUsage:last?.lastTokenUsage ?? null,
    rateLimits:last?.rateLimits ?? null,observedAt:last?.observedAt ?? null,model,providerError};
}
