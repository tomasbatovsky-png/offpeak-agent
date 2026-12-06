import fs from 'node:fs';
import path from 'node:path';
import { writeArtifact } from './artifacts.js';
import { fileLock, withWriter } from './lock.js';

export const nickKey = nick => typeof nick === 'string' ? nick.trim().toLowerCase() : '';

/** Prefer the issue form. Older CLI issues use the Slovak inline field. */
export function issueCustomer(body) {
  const form = /^#{1,6}[ \t]+Zákazník[ \t]*\r?\n(?:[ \t]*\r?\n)*([^\r\n]+)/im.exec(body)?.[1]?.trim();
  if (form && !form.startsWith('#') && form !== '_No response_') return form;
  return /^(?:customer|zákazník):[ \t]*(.*)$/im.exec(body)?.[1]?.trim() || null;
}

export function creditAmount(paid, pack, packs) {
  if (!Number.isFinite(paid)) throw new Error('Zadaj konečnú sumu.');
  if (!pack) return paid;
  const match = packs.find(p => p.pay === Math.abs(paid));
  if (!match) throw new Error('Pre túto sumu nie je nastavený balík.');
  return Math.sign(paid) * match.credit;
}

export function issueCredit(ledger, issue) {
  return ledger.findLast(e => e.kind === 'credit' && e.issue === issue);
}

/** The ledger commits each change first. Its recorded balance recovers an interrupted JSON replacement. */
export function customerAccounts({dir, now, store, pidAlive}) {
  const file = path.join(dir,'customers.json');
  const lock = fileLock(path.join(dir,'customers.lock'), now, pidAlive);
  function registry() {
    const accounts = Object.create(null);
    try {
      const {customers} = JSON.parse(fs.readFileSync(file,'utf8'));
      for (const person of Object.values(customers)) {
        const key = nickKey(person.nick);
        if (!key || Object.hasOwn(accounts,key) || !Number.isFinite(person.credit)) throw new Error();
        accounts[key] = person;
      }
      return accounts;
    }
    catch (err) {
      if (err.code === 'ENOENT') return accounts;
      throw new Error('Adresár zákazníkov sa nepodarilo načítať.');
    }
  }
  function balances(customers, ledger) {
    for (const e of ledger) {
      const key = nickKey(e.customer);
      if (e.kind === 'credit' && Object.hasOwn(customers,key)) customers[key].credit = e.balance;
    }
    return customers;
  }
  function edit(change) {
    fs.mkdirSync(dir,{recursive:true});
    return withWriter(lock, () => {
      const ledger = store.readLedger();
      const customers = registry();
      const previous = JSON.stringify(customers);
      balances(customers,ledger);
      const result = change(customers,ledger);
      if (JSON.stringify(customers) !== previous) writeArtifact(dir,'customers.json',{customers});
      return result;
    });
  }
  function record(person, amount, paid, issue) {
    const balance = Number((person.credit + amount).toPrecision(15));
    if (!Number.isFinite(balance)) throw new Error('Suma presahuje rozsah kreditu.');
    const entry = {kind:'credit', customer:person.nick, amount, paid, balance, issue};
    store.appendLedger(entry);
    person.credit = balance;
    return entry;
  }
  return {
    listCustomers(ledger = store.readLedger()) {
      return Object.values(balances(registry(),ledger)).map(({nick,credit,createdAt}) => ({nick,credit,createdAt}));
    },
    addCustomer(nick, contact = '', note = '') {
      const key = nickKey(nick);
      if (!key || /[\r\n\0]/.test(key)) throw new Error('Neplatná prezývka.');
      return edit(customers => {
        if (Object.hasOwn(customers,key)) throw new Error('Zákazník už existuje.');
        customers[key] = {
          nick:nick.trim(), contact, note, credit:0, createdAt:now().toISOString(),
        };
      });
    },
    changeCredit(nick, paid, pack, packs) {
      const key = nickKey(nick);
      const amount = creditAmount(paid, pack, packs);
      return edit(customers => {
        if (!Object.hasOwn(customers,key)) throw new Error('Neznámy zákazník.');
        return record(customers[key],amount,paid);
      });
    },
    chargeIssue(nick, issue, price) {
      if (!Number.isFinite(price) || price < 0) throw new Error('Neplatná cena.');
      const key = nickKey(nick);
      if (!key) return null;
      return edit((customers,ledger) => {
        const last = issueCredit(ledger,issue);
        if (last && last.amount <= 0) return last;
        if (!Object.hasOwn(customers,key) || customers[key].credit < price) return null;
        return record(customers[key],-price,0,issue);
      });
    },
    refundIssue(issue) {
      if (!issueCredit(store.readLedger(),issue)) return;
      return edit((customers,ledger) => {
        const last = issueCredit(ledger,issue);
        if (last?.amount < 0) return record(customers[nickKey(last.customer)],-last.amount,0,issue);
      });
    },
  };
}
