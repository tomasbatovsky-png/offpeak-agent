import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { tokenEvent } from '../providers/codex-stream.js';

function reading(limits,observedAt) {
  const window=limits?.primary ?? limits?.secondary;
  if (!Number.isFinite(window?.used_percent)) return null;
  return {usedPercent:window.used_percent,windowMinutes:window.window_minutes,
    resetsAt:window.resets_at==null ? null:new Date(window.resets_at*1000).toISOString(),
    planType:limits.plan_type ?? null,observedAt};
}

function newestRollout(dir,depth=0) {
  const entries=fs.readdirSync(dir,{withFileTypes:true});
  if (depth<3) {
    const datePart=depth===0 ? /^\d{4}$/ : /^\d{2}$/;
    const recent=entries.filter(e=>e.isDirectory() && datePart.test(e.name))
      .map(e=>e.name).sort().reverse().slice(0,2);
    for (const folder of recent) {
      const rollout=newestRollout(path.join(dir,folder),depth+1);
      if (rollout) return rollout;
    }
    return null;
  }
  let latest=null;
  for (const e of entries) {
    if (!e.isFile() || !/^rollout-.*\.jsonl$/.test(e.name)) continue;
    const file=path.join(dir,e.name), stat=fs.statSync(file);
    if (!latest || stat.mtimeMs>latest.time) latest={file,time:stat.mtimeMs,size:stat.size};
  }
  return latest;
}

let cached;

function readTail(rollout) {
  const fd=fs.openSync(rollout.file,'r');
  try {
    const size=fs.fstatSync(fd).size, buf=Buffer.alloc(Math.min(size,256*1024));
    const length=fs.readSync(fd,buf,0,buf.length,size-buf.length);
    const lines=buf.toString('utf8',0,length).split('\n');
    if (size>buf.length) lines.shift();
    for (const line of lines.reverse()) {
      let e;
      try { e=tokenEvent(JSON.parse(line)); } catch { continue; }
      if (e?.rateLimits) return reading(e.rateLimits,e.observedAt ?? new Date(rollout.time).toISOString());
    }
    return null;
  } finally { fs.closeSync(fd); }
}

/** Exec reports usage. Quota observations normally come from the newest local rollout. */
export function codexMeter(ledger, home=os.homedir()) {
  let latest=null;
  try {
    const rollout=newestRollout(path.join(home,'.codex','sessions'));
    if (rollout) {
      if (cached?.file!==rollout.file || cached.time!==rollout.time || cached.size!==rollout.size) {
        cached={...rollout,meter:readTail(rollout)};
      }
      latest=cached.meter;
    }
  } catch { /* Optional local telemetry may be absent, rotated or unreadable. */ }
  for (const e of ledger) {
    if (e.provider!=='codex' || !e.rateLimits) continue;
    const meter=reading(e.rateLimits,e.observedAt ?? e.ts);
    if (meter && (!latest || Date.parse(meter.observedAt)>=Date.parse(latest.observedAt))) latest=meter;
  }
  return latest;
}
