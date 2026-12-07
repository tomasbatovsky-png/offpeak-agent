#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseDocument } from 'yaml';
import { configPath, configTarget, EXAMPLE, loadConfig, REPO_DIR } from './config.js';
import { doctor } from './doctor.js';
import { startDashboard } from './dashboard/start.js';
import { createStore } from './store.js';
import { GhCli } from './github.js';
import { GitDelivery } from './git.js';
import { LABEL_DEFS, transition } from './labels.js';
import { childEnv, DASHBOARD_TOKEN_ENV, runProcess } from './proc.js';
import { installStopHandlers } from './signals.js';
import { createProviders } from './providers/index.js';
import { dryRunPorts } from './preview.js';
import { runLoop, runOnce } from './runner.js';
import { formatStatus, statusReport } from './status.js';
import { lockedHubSync } from './hub-sync.js';
import { purgeIssues } from './hub-issues.js';
import { calibrate, formatCalibration } from './calibrate.js';

const HELP = [
  'offpeak init',
  'offpeak doctor [--probe]',
  'offpeak dashboard [--port 4777] [--open]',
  'offpeak setup',
  'offpeak new --title T (--file F | --body B) [--customer NAME] [--rush]',
  'offpeak approve N',
  'offpeak customer add <nick> [--contact C] [--note N]',
  'offpeak customers [--json]',
  'offpeak credit <nick> <amount> [--pack]',
  'offpeak once [--force] [--dry-run] [--only N]',
  'offpeak run [--interval 15] [--force]',
  'offpeak status [--json]',
  'offpeak hub sync',
  'offpeak hub purge-issues [--apply]',
  'offpeak calibrate [--json]',
].join('\n');
const string = { type: 'string' }, flag = { type: 'boolean' };
const options = {
  init: {}, doctor: { probe: flag }, dashboard: { port: string, open: flag }, setup: {}, approve: {},
  customer: { contact:string, note:string }, customers: { json:flag }, credit: { pack:flag },
  new: { title: string, file: string, body: string, customer: string, rush: flag },
  once: { force: flag, 'dry-run': flag, only: string },
  run: { interval: string, force: flag }, status: { json: flag },
  hub:{apply:flag}, calibrate:{json:flag},
};
function integer(value) {
  const n = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(n)) throw new Error('Očakávané kladné celé číslo.');
  return n;
}

function init({ file, example = EXAMPLE, log, repoDir = REPO_DIR }) {
  if (file === undefined) {
    file = configTarget();
    const existing = configPath();
    if (existing !== file) example = existing;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    let source = fs.readFileSync(example, 'utf8');
    // On systems without the example's D: drive choose a sibling of the checkout.
    if (example === EXAMPLE && (process.platform !== 'win32' || !fs.existsSync('D:/'))) {
      const doc = parseDocument(source);
      doc.setIn(['workspace', 'root'], path.resolve(repoDir, '../offpeak-work'));
      source = doc.toString();
    }
    try { fs.writeFileSync(file, source, { flag: 'wx' }); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  const cfg = loadConfig(file, repoDir);
  fs.mkdirSync(cfg.workspace.root, { recursive: true });
  log('Konfigurácia ' + path.resolve(file) + '\nPracovný adresár ' + cfg.workspace.root);
}

function dependencies(ctx, preview, log) {
  const loaded = ctx.cfg ?? loadConfig(ctx.file, ctx.repoDir);
  const cfg = { ...loaded, runner: { ...loaded.runner, dryRun: Boolean(preview || loaded.runner.dryRun) } };
  const now = ctx.now ?? (() => new Date()), execute = ctx.run ?? runProcess;
  const run = (cmd, args, opts = {}) => execute(cmd, args, { ...opts,
    env: childEnv(cfg, opts.env ?? ctx.env, 'ANTHROPIC_API_KEY') });
  const deps = { ...ctx, cfg, now, run, log, sleep: ctx.sleep, store: ctx.store ?? createStore({ now }),
    gh: ctx.gh ?? new GhCli({ ...cfg.github, run }), git: ctx.git ?? new GitDelivery({ repoDir: ctx.repoDir ?? REPO_DIR, run }),
    providers: ctx.providers ?? createProviders(cfg, { run: execute, env: ctx.env }) };
  return deps;
}

/** Command-line entry point with injectable I/O for offline tests. Returns a process exit code. */
export async function main(argv, ctx = {}) {
  const log = ctx.log ?? console.log;
  try {
    if (argv.length === 1 && argv[0] === '--help') { log(HELP); return 0; }
    const [command, ...args] = argv;
    if (!Object.hasOwn(options, command)) throw new Error(HELP);
    // Signed credit amounts are positional values, including negative corrections.
    const operands = ['credit','customer'].includes(command) ? args.splice(0,2) : [];
    const { values, positionals } = parseArgs({ args, options: options[command], allowPositionals: ['approve','hub'].includes(command) });
    if (command==='hub' && (positionals.length!==1 || !['sync','purge-issues'].includes(positionals[0]) || values.apply && positionals[0]!=='purge-issues')) throw new Error('Usage: offpeak hub sync | purge-issues [--apply]');
    if (command==='hub' && !ctx.cfg && !fs.existsSync(ctx.file ?? configPath())) {
      log('Hub is not configured.'); return 0;
    }
    if (command === 'approve' && positionals.length !== 1) throw new Error('Použitie: offpeak approve N');
    if (command === 'init') { init({ ...ctx, log }); return 0; }
    if (command==='calibrate') {
      const store=ctx.store ?? createStore({cwd:ctx.cwd,env:ctx.env,migrate:false});
      const report=calibrate(store.readLedger());
      log(values.json ? JSON.stringify(report,null,2) : formatCalibration(report));
      return 0;
    }
    const raw = dependencies(ctx, values['dry-run'], log);
    const deps = raw.cfg.runner.dryRun && !['dashboard','doctor'].includes(command) ? dryRunPorts(raw) : raw;
    const { gh } = deps;
    switch (command) {
      case 'hub':
        if(positionals[0]==='purge-issues') await purgeIssues(deps,values.apply);
        else await lockedHubSync(deps);
        break;
      case 'customer':
        if (operands[0] !== 'add' || !operands[1]?.trim()) throw new Error('Použitie: offpeak customer add <nick>');
        deps.store.addCustomer(operands[1],values.contact,values.note);
        if (!deps.preview) log('Zákazník pridaný.');
        break;
      case 'customers': {
        const rows = deps.store.listCustomers();
        log(values.json ? JSON.stringify(rows,null,2) : rows.map(r => r.nick + '  ' + r.credit + ' ' + deps.cfg.pricing.currency).join('\n') || 'Žiadni zákazníci.');
        break;
      }
      case 'credit': {
        if (!operands[1]?.trim()) throw new Error('Použitie: offpeak credit <nick> <amount> [--pack]');
        const entry = deps.store.changeCredit(operands[0],Number(operands[1]),values.pack,deps.cfg.pricing.creditPacks);
        if (!deps.preview) log('Zostatok: ' + entry.balance + ' ' + deps.cfg.pricing.currency);
        break;
      }
      case 'doctor':
        if (values.probe && deps.cfg.runner.dryRun) throw new Error('Živá sonda vyžaduje vypnutý dry-run.');
        return await doctor(deps, values.probe);
      case 'dashboard': {
        // The desktop app passes a per-launch token by environment and adds it as a header to its own requests.
        const token = (ctx.env ?? process.env)[DASHBOARD_TOKEN_ENV];
        if (token !== undefined && !/^[a-f0-9]{48,128}$/.test(token)) throw new Error('Invalid ' + DASHBOARD_TOKEN_ENV + '.');
        const attachedRunOnce = token !== undefined;
        deps.attachedRunOnce = attachedRunOnce;
        if (!ctx.cfg) deps.reload = () => ({ ...dependencies(ctx, false, log), attachedRunOnce });
        await startDashboard(deps, {port:integer(values.port ?? '4777'), open:values.open,
          ...(token !== undefined && {token, requirePageToken:true})});
        break;
      }
      case 'setup':
        await gh.ensureLabels(LABEL_DEFS);
        if (!deps.preview) log('Labely sú pripravené.');
        break;
      case 'new': {
        if (!values.title?.trim() || (values.file === undefined) === (values.body === undefined)) {
          throw new Error('Zadaj --title a práve jeden z --file alebo --body.');
        }
        let body = values.file === undefined ? values.body : fs.readFileSync(values.file, 'utf8');
        if (values.customer) body = 'Zákazník: ' + values.customer + '\n\n' + body;
        const number = await gh.createIssue({ title: values.title, body, labels: values.rush ? ['op:new','op:rush'] : ['op:new'] });
        if (!deps.preview) log('Vytvorená zákazka #' + number);
        break;
      }
      case 'approve': {
        const n = integer(positionals[0]);
        await transition(gh, await gh.getIssue(n), 'op:approved');
        if (!deps.preview) log('Schválená zákazka #' + n);
        break;
      }
      case 'once':
        await runOnce(deps, { force: values.force, only: values.only === undefined ? null : integer(values.only) });
        break;
      case 'run':
        await runLoop(deps, { force: values.force, intervalMinutes: integer(values.interval ?? '15') });
        break;
      case 'status': {
        const report = await statusReport(deps);
        log(values.json ? JSON.stringify(report, null, 2) : formatStatus(report));
        break;
      }
    }
    return 0;
  } catch (err) { (ctx.error ?? console.error)(err.message); return 1; }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  installStopHandlers();
  process.exitCode = await main(process.argv.slice(2));
}
