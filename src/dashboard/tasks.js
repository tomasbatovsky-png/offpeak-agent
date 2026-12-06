import fs from 'node:fs';
import path from 'node:path';
import { readArtifact } from '../artifacts.js';
import { taskDirectory } from '../workspace.js';
import { hasLabel, stateOf } from '../labels.js';
import { issueCustomer } from '../customers.js';
import { taskMeter } from '../meter.js';
import { hubIssue, redactStrings, reviewRedactor } from '../publication.js';

function localReviewBrief(dir) {
  const file=path.join(dir,'TASK.md'),stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat?.isFile() || stat.nlink!==1 || stat.size>1024**2) return;
  return fs.readFileSync(file,'utf8').match(/^<customer_task>\r?\n([\s\S]*?)\r?\n<\/customer_task>/)?.[1]
    ?.replace(/<\\\/customer_task/gi,'</customer_task');
}

function reviews(dir) {
  let files;
  try { files = fs.readdirSync(dir); }
  catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  return files.map(f => /^verify-(\d+)\.json$/.exec(f)).filter(Boolean)
    .sort((a,b) => Number(a[1]) - Number(b[1]))
    .map(m => ({ round:Number(m[1]), data:readArtifact(dir, m[0]) })).filter(r => r.data);
}

export function taskRows(issues, cfg, ledger, hubTasks={}) {
  const entries = Map.groupBy(ledger, e => e.issue);
  const leases=new Map(Object.values(hubTasks).map(lease=>[lease.issue,lease]));
  let verified = 0, passed = 0;
  const tasks = issues.map(issue => {
    const dir = taskDirectory(cfg.workspace.root, issue.number);
    const triage = readArtifact(dir,'triage.json'), plan = readArtifact(dir,'plan.json');
    const result = readArtifact(dir,'result.json'), rounds = reviews(dir);
    const latest = rounds.at(-1)?.data;
    if (latest) {
      verified++;
      if (rounds[0].round === 0 && rounds[0].data.verdict === 'pass') passed++;
    }
    const history = entries.get(issue.number) ?? [];
    const bill = history.findLast(e => e.kind === 'delivered' && e.price != null) ?? history.findLast(e => e.kind === 'quote');
    const calls = history.filter(e => e.kind === 'agent');
    const {tokens,apiEquivalentUsd} = taskMeter(calls);
    const lease=leases.get(issue.number);
    const redact=hubIssue(issue,lease) ? reviewRedactor(lease?.originalBrief ?? lease?.brief ?? localReviewBrief(dir)) : null;
    const verify = latest ? {
      verdict:latest.verdict, confidence:latest.confidence, hallucinationFlags:latest.hallucinationFlags,
      criteria:latest.criteria.map(({id,met,evidence}) => ({id,met,evidence})),
    } : null;
    const planned=triage?.acceptanceCriteria ?? plan?.acceptanceCriteria.map(c => c.criterion) ?? [];
    const details={verify,summary:triage?.summary ?? '',acceptanceCriteria:
      redact && latest?.criteria.every(c=>typeof c.criterion==='string') ? latest.criteria.map(c=>c.criterion) : planned};
    return {
      number:issue.number, title:issue.title, state:stateOf(issue).slice(3),
      flags:['rush','needs-human','deliver'].filter(flag => hasLabel(issue.labels, 'op:' + flag)),
      customer:redact?null:issueCustomer(issue.body), url:'https://github.com/' + cfg.github.repo + '/issues/' + issue.number,
      createdAt:issue.createdAt, updatedAt:issue.updatedAt ?? issue.createdAt,
      type:triage?.type ?? calls.findLast(e=>e.type)?.type ?? null,
      size:triage?.size ?? history.findLast(e => e.size)?.size ?? null,
      price:bill?.currency === cfg.pricing.currency ? bill.price : null,
      ...(redact ? redactStrings(details,redact) : details),
      prUrl:result?.prUrl ?? null, rounds:result?.rounds ?? ((rounds.at(-1)?.round ?? -1) + 1),
      agentCalls:calls.length, agentMs:calls.reduce((n,e) => n + (e.durationMs ?? 0), 0),
      costUsd:calls.reduce((n,e) => n + (e.costUsd ?? 0), 0),tokens,apiEquivalentUsd,
    };
  });
  return { tasks, firstPassRate:verified ? passed / verified : null };
}
