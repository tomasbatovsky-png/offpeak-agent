import { issueCustomer } from './customers.js';
import { marker, trustedBody } from './comments.js';
import { hasLabel, stateOf, transition } from './labels.js';

export function quotePrice(cfg, size, labels) {
  return Math.round(cfg.pricing.sizes[size] * (hasLabel(labels, 'op:rush') ? cfg.pricing.rushMultiplier : 1));
}

export function paymentText(entry, currency) {
  const unit = currency === 'EUR' ? '€' : currency;
  return 'Uhradené z kreditu (−' + Math.abs(entry.amount) + ' ' + unit + ', zostatok ' + entry.balance + ' ' + unit
    + '). Práca sa spustí v najbližšom okne.';
}

export function billing({cfg,store,gh}, comment) {
  function charge(issue, bill) {
    if (!cfg.pricing.autoApproveFromCredit || bill?.currency !== cfg.pricing.currency) return null;
    return store.chargeIssue(bill.customer ?? issueCustomer(issue.body),issue.number,bill.price);
  }
  async function settleQuoted(issue) {
    if (!cfg.pricing.autoApproveFromCredit) return;
    const bill = store.readLedger().findLast(e => e.kind === 'quote' && e.issue === issue.number);
    const paid = charge(issue,bill);
    if (!paid) return;
    const text = paymentText(paid,bill.currency);
    const login = await gh.login();
    if (!issue.comments?.some(c => trustedBody(c, login) === marker('payment') + '\n' + text)) {
      await comment(issue,'payment',text);
    }
    const current = await gh.getIssue(issue.number);
    if (current.state === 'OPEN' && stateOf(current) === 'op:quoted') await transition(gh,current,'op:approved');
  }
  return {charge, settleQuoted};
}

/** Recover refunds even after an external label change or a crash between GitHub and the local ledger. */
export async function reconcileRefunds({store,gh,log}, only) {
  const outstanding = new Set();
  for (const e of store.readLedger()) {
    if (!e.issue || (only !== null && only !== e.issue)) continue;
    if (e.kind === 'credit' && e.amount < 0) outstanding.add(e.issue);
    if (e.kind === 'delivered' || (e.kind === 'credit' && e.amount >= 0)) outstanding.delete(e.issue);
  }
  for (const number of outstanding) {
    try {
      const issue = await gh.getIssue(number);
      if (issue && ['op:failed','op:rejected'].includes(stateOf(issue))) store.refundIssue(number);
    } catch (err) { log('#' + number + ' ' + err.message); }
  }
}
