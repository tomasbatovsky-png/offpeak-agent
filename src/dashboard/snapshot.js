import { activeWindow, nextWindowStart, providerAvailability, windowEnd } from '../capacity.js';
import { listStateIssues, STATES, stateOf } from '../labels.js';
import { moneySummary, usageSummary } from './aggregates.js';
import { taskRows } from './tasks.js';
import { nickKey } from '../customers.js';
import { codexMeter } from './codex-meter.js';
import { calibrate } from '../calibrate.js';
import { catalog } from '../../hub/src/catalog.js';
import { catalogPrices } from '../../hub/src/pricing.js';

function catalogRows(ledger) {
  const { groups } = calibrate(ledger, {pairedOnly:true});
  return catalogPrices().map(({ id, weekendCents, expressCents, sellerCents }) => {
    const { title, unit } = catalog.find(p => p.id === id).sk;
    const group = groups.find(g => g.preset === id);
    const profile = group?.suggestedTokens;
    return { id, title, unit, weekendCents, expressCents, sellerCents, measured: {
      n: group?.measured ?? 0, actualUsd: group?.actualUsd.median ?? null, quotedUsd: group?.quotedApiUsd.median ?? null,
      tokens: profile ? {input:profile.input, cached:profile.cached, output:profile.output} : null,
    } };
  });
}

function cached(ms, read) {
  let expires = -Infinity;
  let pending = Promise.resolve();
  return {
    get(now) {
      if (+now >= expires) {
        expires = +now + ms;
        pending = pending.then(read, read);
      }
      return pending;
    },
    clear() { expires = -Infinity; },
  };
}

async function cliInfo(name, cfg, run) {
  async function check(args) {
    try {
      const r = await run(cfg.providers[name].command, args, {});
      return {ok:r.code === 0, text:(r.stdout || r.stderr || '').trim()};
    } catch (err) { return {ok:false, text:err.message}; }
  }
  const version = await check(['--version']);
  const auth = name === 'codex' ? await check(['login','status']) : version;
  return {ok:version.ok && auth.ok, version:version.ok ? version.text : '',
    detail:!version.ok ? version.text : name === 'codex' ? auth.text : ''};
}

/** Aggregate local artifacts on every request. Remote reads have independent caches. */
export function createSnapshotSource({ cfg, gh, store, run, now, home, env = process.env, platform = process.platform }) {
  const names = Object.keys(cfg.providers);
  let issues = [], user = '';
  const remote = cached(30000, async () => {
    try {
      const login = await gh.login();
      const lists = await Promise.all(STATES.map(label => listStateIssues(gh, label, 'all')));
      issues = [...new Map(lists.flat().filter(stateOf).map(i => [i.number,i])).values()].sort((a,b) => b.number-a.number);
      user = login;
      return { issues, github: { ok: true, user, error: '' } };
    } catch (err) { return { issues, github: { ok: false, user, error: err.message } }; }
  });
  const commands = cached(600000, () => Promise.all(names.map(name => cliInfo(name, cfg, run))));
  async function scheduler() {
    if (platform !== 'win32') return 'unknown';
    try { return (await run('schtasks',['/Query','/TN','Offpeak'],{})).code === 0 ? 'registered' : 'missing'; }
    catch { return 'unknown'; }
  }
  async function getSnapshot() {
    const current = now();
    const [remoteData, cli, schedule] = await Promise.all([remote.get(current), commands.get(current), scheduler()]);
    const { issues, github } = remoteData;
    const state = store.loadState();
    const entries = store.readLedger({skipMalformed:true}).filter(e => e !== null && typeof e === 'object' && !Array.isArray(e));
    const ledger = entries.toSorted((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
    const { tasks, firstPassRate } = taskRows(issues, cfg, ledger, state.hubTasks);
    const providers = names.map((name,i) => {
      const p = cfg.providers[name], active = activeWindow(p,current);
      const availability = providerAvailability(name,cfg,state,current,{ env });
      return { name, enabled:p.enabled, paused:Boolean(state.paused?.[name]), available:availability.ok,
        reason:availability.ok ? '' : availability.reason, exhaustedUntil:state.exhausted[name]?.until ?? null,
        activeWindowEnd:active ? windowEnd(p.windows[active.index], current).toISOString() : null,
        nextWindowStart:nextWindowStart(p,current)?.toISOString() ?? null,
        windowTasks:active ? state.windowCounts[name + '|' + active.key] ?? 0 : 0,
        maxTasksPerWindow:p.maxTasksPerWindow, windows:p.windows,
        roles:Object.keys(cfg.roles).filter(role => cfg.roles[role].includes(name)), cli:cli[i] };
    });
    const {currency, sizes, rushMultiplier, creditPacks, autoApproveFromCredit} = cfg.pricing;
    const pricing = {sizes,rushMultiplier,creditPacks,autoApproveFromCredit,autoDeliver:cfg.runner.autoDeliver};
    const byNick = Map.groupBy(tasks,t => nickKey(t.customer));
    const customers = store.listCustomers(entries).map(({nick,credit}) => {
      const rows = byNick.get(nickKey(nick)) ?? [];
      return {nick,credit,tasks:rows.length,delivered:rows.filter(t => t.state === 'delivered').length};
    });
    const money = moneySummary(tasks,ledger,current,currency);
    money.subscriptionsMonthly = names.reduce((sum,name) => sum + cfg.subscriptions[name].monthly,0) || null;
    money.coverageThisMonth = money.subscriptionsMonthly ? money.deliveredThisMonth / money.subscriptionsMonthly : null;
    return { generatedAt:current.toISOString(), mode:'live', repo:cfg.github.repo, currency, github,
      runner:{lastPassAt:state.lastPassAt ?? null, locked:store.isLocked(cfg.runner.agentTimeoutMinutes), scheduler:schedule, dryRun:cfg.runner.dryRun},
      providers, roles:cfg.roles, pricing, catalog:catalogRows(ledger), tasks, money, customers, codexMeter:codexMeter(ledger,home),
      usage:usageSummary(names,ledger,current,firstPassRate), ledger:ledger.slice(-300).reverse() };
  }
  getSnapshot.invalidateIssues = remote.clear;
  return getSnapshot;
}
