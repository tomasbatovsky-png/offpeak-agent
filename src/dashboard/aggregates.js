import { localDate } from '../capacity.js';

const zero = () => ({calls:0, ms:0, costUsd:0});
function addCall(row, entry) {
  row.calls++;
  row.ms += entry.durationMs ?? 0;
  row.costUsd += entry.costUsd ?? 0;
}

export function usageSummary(names, ledger, today, firstPassRate) {
  const counters = () => Object.fromEntries(names.map(name => [name, zero()]));
  const totals = counters(), rateLimitEvents = [];
  const byDay = Array.from({length:30}, (_, i) => ({
    date:localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29 + i)), ...counters(),
  }));
  const days = new Map(byDay.map(row => [row.date,row]));
  for (const e of ledger) {
    if (e.kind !== 'agent' || !Object.hasOwn(totals, e.provider)) continue;
    addCall(totals[e.provider], e);
    const day = days.get(localDate(new Date(e.ts)));
    if (day) addCall(day[e.provider], e);
    if (e.rateLimited) rateLimitEvents.push({ts:e.ts, provider:e.provider});
  }
  return {byDay, totals, rateLimitEvents:rateLimitEvents.reverse(), verifyFirstPassRate:firstPassRate};
}

export function moneySummary(tasks, ledger, today, currency) {
  const byMonth = Array.from({length:6}, (_, i) => ({
    month:localDate(new Date(today.getFullYear(), today.getMonth() - 5 + i, 1)).slice(0,7), delivered:0, quoted:0,
  }));
  const months = new Map(byMonth.map(row => [row.month,row]));
  const customers = new Map(), taskMap = new Map(tasks.map(t => [t.number,t]));
  let deliveredTotal = 0;
  for (const e of ledger) {
    if (!['delivered','quote'].includes(e.kind) || e.currency !== currency) continue;
    const price = e.price ?? 0;
    const month = months.get(localDate(new Date(e.ts)).slice(0,7));
    if (month) month[e.kind === 'quote' ? 'quoted' : 'delivered'] += price;
    if (e.kind === 'delivered') {
      deliveredTotal += price;
      const customer = taskMap.get(e.issue)?.customer ?? '';
      const row = customers.get(customer) ?? {customer, delivered:0, tasks:0};
      row.tasks++; row.delivered += price; customers.set(customer, row);
    }
  }
  const value = states => tasks.filter(t => states.includes(t.state)).reduce((n,t) => n + (t.price ?? 0), 0);
  return { deliveredTotal, deliveredThisMonth:byMonth.at(-1).delivered, quotedOpen:value(['quoted']),
    approvedValue:value(['approved','working','review']), byMonth,
    byCustomer:[...customers.values()].sort((a,b) => b.delivered - a.delivered) };
}
