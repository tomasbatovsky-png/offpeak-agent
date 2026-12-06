import fs from 'node:fs';
import path from 'node:path';
import { outputPath } from './workspace.js';
import { inside } from './config.js';
import { readText, redactStrings } from './publication.js';
import { reportTargets } from './report-links.js';

const cell = value => String(value).replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');

function regularFile(local) {
  return fs.lstatSync(local, {throwIfNoEntry:false})?.isFile()
    && path.relative(local, fs.realpathSync(local)) === '';
}

function validReportTarget(out, target) {
  if (/^(?:https?:|mailto:|tel:|#)/i.test(target)) return true;
  const [pathname] = target.split(/[?#]/, 1);
  if (!pathname) return true; // An empty path refers to REPORT.md itself.
  try {
    const file = decodeURIComponent(pathname.replace(/\\([!-/:-@[-\x60{-~])/g, '$1')).replaceAll('\\', '/');
    if (/^(?:\/|[a-z]:)/i.test(file) || file.includes('\0')) return false;
    const local = path.resolve(out, file);
    return inside(out, local) && regularFile(local);
  } catch (err) {
    if (err instanceof URIError || ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(err.code)) return false;
    throw err;
  }
}

/** A model's pass must cover every planned criterion with evidence, even on fallback review. */
export function assess(plan, review, dir) {
  const requiredFixes = [...review.requiredFixes];
  const criteria = plan.acceptanceCriteria.map(({ id, criterion }) => {
    const match = review.criteria.find(c => c.id === id);
    const met = Boolean(match?.met && match.evidence.trim());
    if (!met) requiredFixes.push(criterion);
    return { id, criterion, met, evidence: match?.evidence ?? '' };
  });
  const expected = new Set(['out/REPORT.md', ...plan.deliverables.map(d => d.path)]);
  for (const file of expected) {
    const local = path.join(dir, file);
    if (!outputPath(file) || !regularFile(local)) requiredFixes.push('Missing deliverable: ' + file);
    else if (file === 'out/REPORT.md') {
      for (const target of new Set(reportTargets(readText(local)))) {
        if (!validReportTarget(path.dirname(local), target)) requiredFixes.push('Fix broken link in out/REPORT.md: ' + target);
      }
    }
  }
  if (!regularFile(path.join(dir, 'CHECKS.md'))) requiredFixes.push('Missing reviewer evidence: CHECKS.md');
  const flags = review.hallucinationFlags.filter(f => f.severity === 'high').map(f => f.description);
  const pass = review.verdict === 'pass' && criteria.length > 0 && criteria.every(c => c.met)
    && review.criteria.every(c => c.met) && !flags.length && !requiredFixes.length;
  return { ...review, criteria, verdict: pass ? 'pass' : 'fail', fixes: [...new Set([...requiredFixes, ...flags])] };
}

/** Keep free text safe to display after the lease forgets its original brief. */
export function redactReview(review,redact) {
  return {...review,criteria:redactStrings(review.criteria,redact),
    hallucinationFlags:review.hallucinationFlags.map(flag=>({...flag,description:redact(flag.description)})),
    requiredFixes:review.requiredFixes.map(text=>redact(text)),fixes:review.fixes.map(text=>redact(text))};
}

export function reviewText(execution, review) {
  const table = ['| Kritérium | Stav | Dôkaz |', '| --- | --- | --- |',
    ...review.criteria.map(c => '| ' + cell(c.criterion) + ' | ' + (c.met ? '✅' : '❌') + ' | ' + cell(c.evidence) + ' |')];
  return [execution.summary, table.join('\n'), 'Verdikt: ' + review.verdict,
    'Istota overenia: ' + review.confidence, 'Riziká: ' + (review.hallucinationFlags
      .map(f => f.severity + ' — ' + f.description).join('\n') || 'žiadne'),
    ...review.fixes.map(f => '- ' + f)].join('\n\n')
    .replace(/\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)(\s+)(?=#\d+|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+\b)/gi,
      '$1.$2');
}
