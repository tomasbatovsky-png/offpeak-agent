import { providerAvailability } from './capacity.js';
import { listStateIssues, stateOf, STATES } from './labels.js';

/** Open queue counts plus lifetime local ledger totals by currency. */
export async function statusReport({ gh, cfg, now, store, env = process.env }) {
  const state = store.loadState(), current = now();
  const providers = Object.fromEntries(Object.keys(cfg.providers).map(name =>
    [name, providerAvailability(name, cfg, state, current, { env })]));
  const quoted = {}, delivered = {};
  for (const e of store.readLedger()) {
    const totals = e.kind === 'quote' ? quoted : e.kind === 'delivered' ? delivered : null;
    if (totals && Number.isFinite(e.price)) totals[e.currency] = (totals[e.currency] ?? 0) + e.price;
  }
  let counts = Object.fromEntries(STATES.map(s => [s, 0]));
  let github = { ok: true };
  const seen = new Set();
  try {
    for (const label of STATES) {
      for (const i of await listStateIssues(gh, label)) {
        if (seen.has(i.number)) continue;
        seen.add(i.number);
        const state = stateOf(i);
        if (state) counts[state]++;
      }
    }
  } catch (err) {
    counts = null;
    github = { ok: false, error: err.message };
  }
  return { repo: cfg.github.repo, github, counts, providers, quoted, delivered };
}

export function formatStatus(r) {
  const money = totals => Object.entries(totals).map(([code, n]) => n + ' ' + code).join(', ') || '0';
  return ['Repozitár ' + r.repo,
    ...(r.counts ? Object.entries(r.counts).map(([s, n]) => s + ' ' + n) : ['GitHub: ' + r.github.error]),
    ...Object.entries(r.providers).map(([p, a]) => p + ': ' + a.reason),
    'Ponuky: ' + money(r.quoted), 'Doručené: ' + money(r.delivered)].join('\n');
}
