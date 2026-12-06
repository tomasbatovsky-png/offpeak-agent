import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { fixture } from './fakes.js';

test('an existing mixed-case directory key and an interrupted balance projection recover from the local ledger', t => {
  const d = fixture(t);
  const dir = path.join(d.dir,'state'), file = path.join(dir,'customers.json');
  fs.mkdirSync(dir);
  const eva = {nick:'Eva',contact:'',note:'',credit:19,createdAt:d.now().toISOString()};
  fs.writeFileSync(file, JSON.stringify({customers:{Eva:eva}}));
  const debit = d.store.chargeIssue(' eVA ',1,19);
  assert.equal(debit.balance,0);
  // Simulate process death after the debit reached the ledger and before the JSON rename.
  fs.writeFileSync(file, JSON.stringify({customers:{Eva:eva}}));
  assert.equal(d.store.listCustomers()[0].credit,0);
  assert.equal(d.store.chargeIssue('Eva',1,19).balance,0);
  assert.equal(d.ledger('credit').length,1);
  assert.equal(Object.values(JSON.parse(fs.readFileSync(file)).customers)[0].credit,0);
});

test('independent writers serialize balance updates and a shared issue debit', async t => {
  const d = fixture(t);
  d.store.addCustomer('__proto__');
  const dir = path.join(d.dir,'state');
  const source = 'import {createStore} from ' + JSON.stringify(new URL('../src/store.js',import.meta.url).href)
    + '; const store=createStore({dir:' + JSON.stringify(dir) + '});'
    + 'for(let i=0;i<5;i++)store.changeCredit("__proto__",1,false,[]);'
    + 'store.chargeIssue("__proto__",12,2);';
  const url = new URL('data:text/javascript,' + encodeURIComponent(source));
  await Promise.all(Array.from({length:3}, async () => {
    const worker = new Worker(url,{execArgv:[]});
    const [code] = await once(worker,'exit');
    assert.equal(code,0);
  }));
  assert.equal(d.store.listCustomers()[0].credit,13);
  assert.equal(d.ledger('credit').filter(e=>e.issue === 12).length,1);
});
