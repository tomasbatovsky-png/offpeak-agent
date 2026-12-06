import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';

test('customer dialog sends a numeric signed credit and pack choice with the dashboard token; demo stays local', async () => {
  const sources = ['00-core','01-icons','02-ui','35-customers','97-demo','99-boot'].map(name =>
    fs.readFileSync(new URL('../dashboard/src/js/' + name + '.js',import.meta.url),'utf8'));
  const requests = [], feedback = [];
  const snapshot = {mode:'live',currency:'EUR'};
  const amount = {valueAsNumber:-100}, pack = {checked:true};
  let dialog;
  const context = {
    DEMO_SNAPSHOT:snapshot, SW_TOKEN:'local-token', location:{protocol:'http:'},
    document:{body:{insertAdjacentHTML(){}},querySelector:id => id === '#credit-amount' ? amount : pack},
    window:{addEventListener(){}}, shellHtml:() => '', render(){}, later(){}, did(){},
    runBtn:(_, fn) => fn(), swMoney:v => v + ' €', toast:(msg,tone) => feedback.push([msg,tone]),
    modal:{open:o => { dialog=o; },el:() => dialog,close:() => { dialog=null; }},
    fetch:async (url,options) => {
      if (url === '/api/state') return {ok:true,json:async()=>snapshot};
      requests.push([url,options]);
      return {ok:true,json:async()=>({ok:true,message:'Hotovo.'})};
    }
  };
  const {ACT,S} = runInNewContext(sources.join('\n') + '\n;({ACT,S})',context);
  const el = {dataset:{customer:'Eva'}};
  ACT['customer-credit'](el);
  assert.match(dialog.body,/type="number"/);
  assert.match(dialog.body,/type="checkbox".*podľa balíka/);
  await ACT['customer-save'](el);
  assert.equal(dialog,null);
  assert.equal(requests.length,1);
  const [[url,options]] = requests;
  assert.equal(url,'/api/action');
  assert.equal(options.method,'POST');
  assert.equal(options.headers['X-Offpeak-Token'],'local-token');
  assert.deepEqual(JSON.parse(options.body),{action:'credit',customer:'Eva',amount:-100,pack:true});
  S.data = {...snapshot,mode:'demo',pricing:{creditPacks:[]},customers:[{nick:'Eva',credit:5,tasks:0,delivered:0}],ledger:[]};
  ACT['customer-credit'](el);
  amount.valueAsNumber = 20; pack.checked = false;
  await ACT['customer-save'](el);
  assert.equal(dialog,null);
  assert.equal(requests.length,1);
  assert.equal(S.data.customers[0].credit,25);
  assert.deepEqual(feedback.at(-1),['Ukážka · Zostatok: 25 €','ok']);
});
