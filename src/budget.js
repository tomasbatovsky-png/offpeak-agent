export class BudgetLimit extends Error {
  constructor(limit) { super('Dosiahnutý limit: ' + limit); }
}

/** Only agent entries consume budget, including failed attempts. Days follow the local capacity calendar. */
export function checkBudget(entries, number, limits, now) {
  const calls = entries.filter(e => e.kind === 'agent');
  const task = calls.filter(e => e.issue === number);
  if (task.length >= limits.maxAgentCallsPerTask) throw new BudgetLimit('maxAgentCallsPerTask');
  if (task.reduce((ms,e) => ms + (e.durationMs ?? 0), 0) >= limits.maxAgentMinutesPerTask * 60000) {
    throw new BudgetLimit('maxAgentMinutesPerTask');
  }
  if (calls.filter(e => new Date(e.ts).toDateString() === now.toDateString()).length >= limits.maxAgentCallsPerDay) {
    throw new BudgetLimit('maxAgentCallsPerDay');
  }
}
