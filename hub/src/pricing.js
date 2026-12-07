import config from '../config.example.json' with {type:'json'};
import {catalog} from './catalog.js';
import {sellerEarnings} from './ledger.js';

export const defaults = config.pricing;

function tokenEstimate(profile, bytes, type, cfg) {
  const perByte = cfg.tokensPerByte * cfg.multipliers[type];
  if (profile) {
    const extra = Math.max(0, bytes - profile.bytes) * perByte;
    return {input:profile.input + extra, cached:profile.cached + Math.round(extra * cfg.cachedShare),
      output:profile.output + Math.round(extra * cfg.outputShare)};
  }
  const total = cfg.baseTokens + bytes * perByte;
  const output = Math.round(total * cfg.outputShare);
  const input = total - output;
  return {input, cached:Math.round(input * cfg.cachedShare), output};
}

/** Input includes the cached subset. The provider bills uncached input at the full rate.
 * @param {{brief?: string, briefBytes?: number, files?: Array<{size: number}>, type?: string, tier?: string, preset?: string|null}} task
 * @param {typeof defaults} cfg
 * @param {number} discountPct
 */
export function estimate({brief, briefBytes=typeof brief==='string'?Buffer.byteLength(brief):undefined, files = [], type = 'other', tier = 'weekend', preset = null}, cfg = defaults, discountPct = 0) {
  const entry = catalog.find(p => p.id === preset);
  if (preset !== null && !entry) throw new RangeError('preset');
  type = entry?.type ?? type;
  if (!Number.isSafeInteger(briefBytes) || briefBytes<0 || typeof type !== 'string' || !Object.hasOwn(cfg.multipliers,type)) throw new RangeError('quote');
  if (!['weekend', 'express'].includes(tier)) throw new RangeError('tier');
  const bytes = files.reduce((n, file) => {
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw new RangeError('file size');
    return n + file.size;
  }, briefBytes);
  const size = bytes < 4096 ? 'S' : bytes < 65536 ? 'M' : 'L';
  return priced(tokenEstimate(entry?.tokens, bytes, type, cfg), {type,size,tier,preset}, cfg, discountPct);
}

/** Price a number of tokens (input + output, the unit of the revision allowance) with the same rules as
 * `estimate`. The total splits into output by `outputShare` and the input into cached by `cachedShare`.
 * @param {number} tokens
 * @param {{type?: string, tier?: string, preset?: string|null}} task
 * @param {typeof defaults} cfg
 * @param {number} discountPct
 */
export function quoteTokens(tokens, {type = 'other', tier = 'weekend', preset = null}, cfg = defaults, discountPct = 0) {
  const entry = catalog.find(p => p.id === preset);
  // A preset that has left the catalogue (an older job) falls back to its job type.
  if (!entry) preset = null;
  type = entry?.type ?? type;
  if (!Number.isSafeInteger(tokens) || tokens <= 0 || !Object.hasOwn(cfg.multipliers,type)) throw new RangeError('quote');
  if (!['weekend', 'express'].includes(tier)) throw new RangeError('tier');
  const output = Math.round(tokens * cfg.outputShare), input = tokens - output;
  return priced({input, cached:Math.round(input * cfg.cachedShare), output}, {type,size:'S',tier,preset}, cfg, discountPct);
}

/** The price rules shared by byte estimates and token quotes: API-equivalent USD, factor, floor, cap,
 * express multiplier and discount. */
function priced(estTokens, {type,size,tier,preset}, cfg, discountPct) {
  const {input, cached, output} = estTokens;
  const estApiUsd = ((input-cached)*cfg.rates.input + cached*cfg.rates.cached + output*cfg.rates.output)/1e6;
  const equivalent = estApiUsd * cfg.fx * 100;
  const weekend = Math.round(equivalent * cfg.factor);
  // Express buys priority, but the owner's rule caps every price at the API-equivalent.
  const express = Math.round(Math.max(weekend, cfg.minCents) * cfg.expressMultiplier);
  const floor = Math.max(1, Math.min(cfg.minCents, Math.floor(equivalent)));
  function discounted(cents) {
    const quoted = Math.min(cfg.capCents, Math.floor(equivalent), cents);
    return Math.round(quoted * (100-discountPct)/100);
  }
  const discountedWeekend = discounted(weekend);
  const finalWeekend = Math.max(floor, discountedWeekend);
  const discountedExpress = Math.min(discounted(express), Math.round(finalWeekend * cfg.expressMultiplier));
  const price = tier === 'express' ? discountedExpress : discountedWeekend;
  return {type,size,tier,preset,estTokens,estApiUsd,priceCents:Math.max(floor,price),
    floorApplied:price<floor,expressCents:Math.max(floor,discountedExpress)};
}

/** Typical guest prices at each preset's stated byte count. */
export function catalogPrices(cfg = defaults) {
  return catalog.map(({id,type,tokens}) => {
    const q = estimate({preset:id, brief:'', files:[{size:tokens.bytes}]}, cfg);
    return {id,type,tokens,weekendCents:q.priceCents,expressCents:q.expressCents,
      estApiUsd:q.estApiUsd,sellerCents:sellerEarnings(q.priceCents)};
  });
}
