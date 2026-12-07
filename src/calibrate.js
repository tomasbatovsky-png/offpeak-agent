import { defaults, estimate } from '../hub/src/pricing.js';
import { catalog } from '../hub/src/catalog.js';
import { taskMeter } from './meter.js';

function distribution(values) {
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  const n=sorted.length;
  return {median:n ? (sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2:null,
    p90:n ? sorted[Math.ceil(n*.9)-1]:null};
}

// The generic model has one overhead. Only its byte-dependent work scales by type.
function fit(tasks) {
  const samples=tasks.filter(t=>!t.preset && t.bytes!==null && t.totalTokens!==null)
    .map(t=>({x:t.bytes*defaults.multipliers[t.type],y:t.totalTokens}));
  if (!samples.length) return null;
  const mean=key=>samples.reduce((n,s)=>n+s[key],0)/samples.length;
  const x=mean('x'), y=mean('y');
  const variance=samples.reduce((n,s)=>n+(s.x-x)**2,0);
  const slope=variance ? samples.reduce((n,s)=>n+(s.x-x)*(s.y-y),0)/variance : defaults.tokensPerByte;
  const tokensPerByte=Math.max(0,slope);
  return {tokensPerByte,baseTokens:Math.max(0,Math.round(y-tokensPerByte*x))};
}

function suggestedTokens(rows) {
  const complete=rows.filter(t=>t.bytes!==null && t.tokens.input!==null);
  if (!complete.length) return null;
  const medianCount=values=>Math.round(distribution(values).median);
  return {input:medianCount(complete.map(t=>t.tokens.input)),cached:medianCount(complete.map(t=>t.tokens.cachedInput)),
    output:medianCount(complete.map(t=>t.tokens.output)),bytes:medianCount(complete.map(t=>t.bytes)),n:complete.length};
}

/** Reconstruct the hub estimate using byte counts only. No brief text, GitHub or workspace reads. */
export function calibrate(ledger, {pairedOnly = false} = {}) {
  const tasks=[];
  const ids=new Map(ledger.filter(e=>e.issue!=null && e.taskId!=null).map(e=>[e.issue,e.taskId]));
  for (const [taskId,entries] of Map.groupBy(ledger,e=>e.taskId ?? ids.get(e.issue) ?? e.issue)) {
    if (taskId==null) continue;
    const calls=entries.filter(e=>e.kind==='agent');
    // A light revision (hub R8) is measured against its own `revision` profile, not the preset's.
    if (!calls.length || calls.some(e=>e.revision===true)) continue;
    const preset=entries.findLast(e=>typeof e.preset==='string' && e.preset)?.preset ?? null;
    const entry=catalog.find(p=>p.id===preset);
    const type=entry?.type ?? entries.findLast(e=>e.type && Object.hasOwn(defaults.multipliers,e.type))?.type ?? 'other';
    const bytes=entries.findLast(e=>Number.isSafeInteger(e.bytes) && e.bytes>=0)?.bytes ?? null;
    const tier=calls.findLast(e=>e.tier==='express')?'express':'weekend';
    const quote=bytes===null || (preset && !entry) ? null : estimate({brief:'',files:[{size:bytes}],type,tier,preset});
    const size=entries.findLast(e=>['S','M','L'].includes(e.size))?.size ?? quote?.size ?? null;
    const hasExecuteAndVerify=calls.some(e=>e.role==='execute') && calls.some(e=>e.role==='verify');
    tasks.push({taskId,issue:calls.at(-1).issue,type,preset,size,bytes,hasExecuteAndVerify,...taskMeter(calls),
      quotedApiUsd:quote?.estApiUsd ?? null,quotedCents:quote?.priceCents ?? null});
  }
  const groups=[];
  for (const rows of Map.groupBy(tasks,t=>t.preset ? 'preset:'+t.preset : t.type+'/'+t.size).values()) {
    const {type,preset,size}=rows[0];
    const complete=rows.filter(t=>t.hasExecuteAndVerify &&
      (!pairedOnly || (Number.isFinite(t.apiEquivalentUsd) && Number.isFinite(t.quotedApiUsd))));
    groups.push({type,preset,size:preset ? null : size,count:rows.length,
      ...(preset && {suggestedTokens:suggestedTokens(complete)}),
      measured:complete.filter(t=>t.apiEquivalentUsd!==null).length,actualUsd:distribution(complete.map(t=>t.apiEquivalentUsd)),
      quotedApiUsd:distribution(complete.map(t=>t.quotedApiUsd)),quotedCents:distribution(complete.map(t=>t.quotedCents))});
  }
  return {tasks,groups,suggested:fit(tasks.filter(t=>t.hasExecuteAndVerify))};
}

export function formatCalibration({groups,suggested}) {
  const pair=d=>[d.median,d.p90].map(n=>n===null?'?':Number(n.toPrecision(6))).join(' / ');
  return ['Preset or type / size | measured/tasks | actual USD median/p90 | estimated API USD median/p90 | quote cents median/p90',
    ...groups.map(g=>[g.preset ?? g.type+'/'+(g.size ?? '?'),g.measured+'/'+g.count,pair(g.actualUsd),pair(g.quotedApiUsd),pair(g.quotedCents)].join(' | ')),
    suggested ? 'Suggested tokensPerByte = '+suggested.tokensPerByte+', baseTokens = '+suggested.baseTokens : 'No generic byte/token pairs.',
    ...groups.filter(g=>g.suggestedTokens).map(g=>g.preset+' tokens: '+JSON.stringify(g.suggestedTokens))].join('\n');
}
