import { defaults } from '../hub/src/pricing.js';

const rates = defaults.rates;
const defaultRate = {input:rates.input,cachedInput:rates.cached,output:rates.output};
export const defaultApiRates = {default:defaultRate,'gpt-6.2-astra':defaultRate};

/** Both providers include cached input in input, and reasoning in output. */
export function callMeter(result, name, cfg, role) {
  const provider=cfg.providers[name], flag=name==='codex' ? '-m' : '--model';
  const args=provider.extraArgs ?? [], index=args.lastIndexOf(flag);
  const model=result.model || (index>=0 ? args[index+1] : provider.model) || null;
  const table=cfg.pricing.apiRates ?? defaultApiRates;
  const known=model && model!=='default' && Object.hasOwn(table,model);
  const rate=known ? table[model] : table.default;
  const b=result.breakdown ?? null;
  const effort = name === 'codex' ? provider.effort?.[role] ?? null : null;
  return {model,effort,breakdown:b,tokens:b?.total ?? result.tokens ?? null,rateGuessed:!known,
    apiEquivalentUsd:b ? ((b.input-b.cachedInput+0.25*(b.cacheCreationInput ?? 0))*rate.input
      +b.cachedInput*rate.cachedInput+b.output*rate.output)/1e6 : null,
    ...(result.lastTokenUsage && {lastTokenUsage:result.lastTokenUsage}),
    ...(name==='codex' && result.rateLimits && {rateLimits:result.rateLimits,observedAt:result.observedAt})};
}

/** Sum the reported counters even when a historical call has only a scalar total. */
export function knownTokenCounts(calls) {
  const tokens={input:0,cachedInput:0,output:0};
  let complete=true;
  for (const c of calls) {
    for (const key of Object.keys(tokens)) {
      const count=c.breakdown?.[key];
      if (Number.isSafeInteger(count) && count>=0) tokens[key]+=count;
      else complete=false;
    }
    // A reported cache read is also known input, including in an older partial record.
    if (c.breakdown?.input==null && Number.isSafeInteger(c.breakdown?.cachedInput) && c.breakdown.cachedInput>0) {
      tokens.input+=c.breakdown.cachedInput;
    }
  }
  return {tokens,complete};
}

/** Dashboard and calibration distinguish complete measurements from unknown totals. */
export function taskMeter(calls) {
  const {tokens,complete}=knownTokenCounts(calls);
  let cost=0, total=0;
  for (const c of calls) {
    total+=c.breakdown?.total ?? c.tokens ?? 0;
    cost+=c.apiEquivalentUsd ?? 0;
  }
  return {tokens:complete?tokens:{input:null,cachedInput:null,output:null},
    totalTokens:calls.every(c=>Number.isFinite(c.breakdown?.total ?? c.tokens)) ? total : null,
    apiEquivalentUsd:calls.every(c=>Number.isFinite(c.apiEquivalentUsd)) ? cost : null};
}
