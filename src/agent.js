import { markExhausted, providerAvailability } from './capacity.js';
import { matches, readSchema, schemaPath } from './providers/shared.js';
import { pickProvider } from './providers/index.js';
import { stateOf } from './labels.js';
import { Withheld } from './publication.js';
import { checkBudget } from './budget.js';
import { guardInputs } from './workspace.js';
import { callMeter } from './meter.js';
import { hubClient, renewLease } from './hub-client.js';
import { contactRedactor } from '../hub/src/leakscan.js';

export class Deferred extends Error {}
export class IssueChanged extends Error {}
export class AgentFailure extends Error {
  constructor(message, provider, role) { super(message); this.provider = provider; this.role = role; }
}

/** Check capacity immediately before every call, including retries and fix rounds. */
export function agents(deps, force, express = false) {
  const {cfg,gh,providers,store,now,env=process.env}=deps;
  const ignoring = role => force || express || (role === 'triage' && cfg.runner.triageIgnoresWindows);
  function pick(role, options = {}) {
    const state = store.loadState();
    const failed = express ? Object.keys(state.probes ?? {}).filter(name => state.probes[name].ok === false) : [];
    return pickProvider(role, cfg, state, now(), { ...options, exclude:[...(options.exclude ?? []),...failed], ignoreWindows: ignoring(role), env });
  }
  async function call(issue, role, name, job) {
    const file = schemaPath(role);
    const checkInputs = guardInputs(job.cwd, role);
    const ignoreWindows = ignoring(role);
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = now();
      const state = store.loadState();
      if (!name || ((role === 'execute' || express) && state.probes?.[name]?.ok === false) || !providerAvailability(name, cfg, state, started, { ignoreWindows, env }).ok) {
        throw new Deferred('Žiadna dostupná kapacita pre ' + role);
      }
      checkBudget(store.readLedger(), issue.number, cfg.runner.budget, started);
      store.heartbeat();
      const lease=Object.values(state.hubTasks ?? {}).find(t=>t.issue===issue.number);
      let timeoutMs=cfg.runner.agentTimeoutMinutes * 60000;
      if (lease && cfg.hub?.url && lease.deadline-started<=timeoutMs+60000) {
        try {
          const deadline=await renewLease(hubClient(deps),lease.id,now);
          store.updateState(s=>{s.hubTasks[lease.id].deadline=deadline;});
          timeoutMs=Math.min(timeoutMs,deadline-now()-1000);
          if (timeoutMs<=0) throw new Error();
        } catch { throw new Deferred('Hub lease could not be extended for '+role); }
      }
      let result, inputError;
      try {
        result = await providers[name].run({ ...job, role, schemaPath:file, timeoutMs });
      } catch (err) {
        result = { ok: false, error: err.message, durationMs: Math.max(0, +now() - started) };
      }
      if (!result.rateLimited) {
        try { checkInputs(); }
        catch (err) { inputError = err; result = { ...result, ok: false, error: err.message }; }
      }
      if (result.ok && !matches(readSchema(file), result.json)) result = { ...result, ok: false, error: 'invalid-output' };
      const meter=callMeter(result,name,cfg,role);
      if (lease) {
        const redact=contactRedactor(lease.originalBrief);
        const safeLabel=value=>typeof value==='string' && redact(value)===value ? value : null;
        meter.model=safeLabel(meter.model);
        if (meter.rateLimits) meter.rateLimits={...meter.rateLimits,plan_type:safeLabel(meter.rateLimits.plan_type)};
      }
      store.appendLedger({ kind: 'agent', issue: issue.number, taskId:lease?.id ?? issue.number, role, provider: name, ok: result.ok,
        type:lease?.type ?? (role==='triage' ? result.json?.type : undefined),
        preset:lease?.preset ?? null,
        parentId:lease?.parentId ?? null,
        // Light revisions have their own profile; calibration of the preset profiles leaves them out.
        ...(lease?.kind==='revision'?{revision:true}:{}),
        size:lease?.size ?? (role==='triage' ? result.json?.size : undefined),
        bytes:lease ? lease.bytes ?? Buffer.byteLength(lease.originalBrief ?? '') : Buffer.byteLength(issue.body ?? ''),tier:lease?.tier ?? (express?'express':'weekend'),
        rateLimited: Boolean(result.rateLimited), durationMs: result.durationMs, ...meter,
        costUsd: result.costUsd ?? null });
      // Provider diagnostics can echo TASK.md in full.
      if (!result.ok && !lease) store.writeLog(issue.number, role, [...new Set([result.error, result.stderr].filter(Boolean))].join('\n'));
      if (result.rateLimited) {
        store.updateState(s => markExhausted(s, name, cfg, now(), { ignoreWindows }));
      }
      // A dashboard action can close the issue while the provider is running.
      const current = await gh.getIssue(issue.number);
      if (!current || current.state === 'CLOSED' || stateOf(current) !== stateOf(issue)) {
        throw new IssueChanged('Stav zákazky sa počas spracovania zmenil.');
      }
      if (inputError instanceof Withheld) throw inputError;
      if (result.rateLimited) throw new Deferred(name + ': rate limit');
      if (result.ok) return { data: result.json, started };
      if (result.error !== 'invalid-output' || attempt === 1) throw new AgentFailure(result.error, name, role);
    }
  }
  return { pick, call };
}
