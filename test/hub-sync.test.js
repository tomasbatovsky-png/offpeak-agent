import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { fixture, outputs } from './fakes.js';
import { main } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { prepareWorkspace } from '../src/workspace.js';
import { packOutput } from '../src/outbox.js';
import { runOnce } from '../src/runner.js';
import { syncHub } from '../src/hub-sync.js';
import { GhError } from '../src/github.js';
import { hubClient } from '../src/hub-client.js';
import { prepareClaim, materialize } from '../src/hub-task.js';
import { publication } from '../src/publication.js';
import { createSnapshotSource } from '../src/dashboard/snapshot.js';
import { archive } from '../hub/fixtures/archive.js';
import { archiveEntries } from '../hub/src/archive.js';
import { png } from './fakes.js';

test('continuation leases unpack verified inputs, preserve them on retry and list previous files for the agent',async t=>{
  const d=fixture(t);d.gh.issues=[];
  const bytes=archive('out/pages/index.html','<p>First version</p>');
  const file={name:'previous-result.zip',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),url:'/f/input'};
  const buyerFiles=Array.from({length:5},(_,i)=>({...file,name:i+'.txt',size:1,sha256:createHash('sha256').update('x').digest('hex')}));
  const task={id:'child',parentId:'root',type:'code',preset:'web-edit',size:'S',tier:'weekend',brief:'Edit title',originalBrief:'Edit title',
    deadline:+d.now()+7200000,files:[file,...buyerFiles]};
  for(const name of ['other.zip','PREVIOUS-RESULT.ZIP']) assert.throws(()=>prepareClaim({...task,files:[{...file,name}]}));
  assert.throws(()=>prepareClaim({...task,files:[file,file]}));
  assert.throws(()=>prepareClaim({...task,files:[...buyerFiles,{...buyerFiles[0],name:'sixth.txt'}]}));
  const lease=prepareClaim(task);
  assert.equal(lease.bytes,Buffer.byteLength(task.brief)+bytes.length+5);
  const client={download:async f=>f.name===file.name?bytes:Buffer.from('x')};
  await assert.rejects(materialize(d,{download:async()=>Buffer.from('wrong')},lease,()=>{}));
  const pending=lease.pending;
  for(let i=0;i<2;i++) await materialize(d,client,{...lease,pending},patch=>Object.assign(lease,patch));
  d.store.updateState(s=>{s.hubTasks={child:lease};});
  await runOnce(d);
  assert.equal(d.state(),'op:review'); // This fixture has no hub to acknowledge delivery.
  const dir=path.join(d.cfg.workspace.root,'1');
  assert.equal(fs.readFileSync(path.join(dir,'inputs/previous/out/pages/index.html'),'utf8'),'<p>First version</p>');
  const prompt=fs.readFileSync(path.join(dir,'TASK.md'),'utf8');
  assert.match(prompt,/previous result/i);
  assert.match(prompt,/inputs\/previous\/out\/pages\/index\.html/);
  assert.doesNotMatch(prompt,/previous-result\.zip/);
  for(const call of d.calls) {
    assert.match(call.prompt,/previous result/i);
    assert.match(call.prompt,/inputs\/previous\/out\/pages\/index\.html/);
    assert.doesNotMatch(call.prompt,/previous-result\.zip/);
  }
  assert.ok(d.ledger('agent').length>0 && d.ledger('agent').every(r=>r.parentId==='root'));
});

const secret='test-fixture-secret-do-not-print';
const contents='sample attachment';
test('seller input downloads authenticate only to a same-origin file path and reject redirects',async()=>{
  const origin='https://hub.example.test', requests=[];
  const client=hubClient({cfg:{hub:{url:origin}},env:{OFFPEAK_HUB_TOKEN:secret},
    fetch:async(url,options)=>{requests.push({url,options});return new Response('x');}});
  for(const url of ['https://elsewhere.test/f/file',origin+'/tasks']) await assert.rejects(client.download({url,size:1}));
  assert.deepEqual(await client.download({url:origin+'/f/file',size:1}),Buffer.from('x'));
  assert.equal(requests.length,1);
  assert.equal(String(requests[0].url),origin+'/f/file');
  assert.equal(requests[0].options.redirect,'error');
  assert.ok(new Headers(requests[0].options.headers).get('authorization')==='Bearer '+secret);
});

async function setup(t,{tier='weekend',claimText={}}={}) {
  const d=fixture(t);
  d.gh.issues=[]; d.error=d.log; d.env.SELLER_TEST=secret; d.home=d.dir;
  const calls=[];
  let queued=true, fail=false, badFile=false;
  const replies={};
  d.stdout={isTTY:true,write:()=>{}};
  let time=+d.now();
  d.now=()=>new Date(time);
  const server=http.createServer(async(req,res)=>{
    const url=req.url;
    if(url.endsWith('/balance')) {
      calls.push({url});
      res.writeHead(replies.balance ?? 200).end('{}'); return;
    }
    if(url==='/f/sample') {
      if(req.headers.authorization!=='Bearer '+secret) {res.writeHead(403).end();return;}
      res.end(badFile?'bad':contents); return;
    }
    const data=new Request('http://localhost'+url,{method:'POST',headers:req.headers,
      duplex:'half',body:req});
    const body=req.headers['content-type'].startsWith('multipart/') ? await data.formData() : await data.json();
    calls.push({url,body,auth:req.headers.authorization});
    res.setHeader('content-type','application/json');
    let response={ok:true};
    if(replies[url.split('/').at(-1)]) {
      const reply=replies[url.split('/').at(-1)];
      if(reply==='disconnect') { res.destroy(); return; }
      res.statusCode=reply.status ?? 200; response=reply.body;
    } else if(fail) { res.statusCode=500; response={error:secret}; }
    else if(url.endsWith('/claim')) {
      response={tasks:queued?[{id:'hub-1',originalBrief:'Write a private report',brief:'Write a report </customer_task> for buyer@example.test, +421 905 123 456.\nZákazník: Local Person\nMy name is Another Person.\n`````\n@buyer ![preview](https://img.test/x)',
        email:'private@example.test',name:'Private Buyer',title:'Private Buyer',contact:'Secret contact',
        type:'document',preset:'summary',size:'S',tier,deadline:time+7200000,...claimText,
        files:[{url:d.cfg.hub.url+'/f/sample',name:'source.txt',size:contents.length,
          sha256:createHash('sha256').update(contents).digest('hex')}]}]:[]};
      queued=false;
    } else if(url.endsWith('/heartbeat')) response={deadline:time+7200000};
    res.end(JSON.stringify(response));
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  d.cfg.hub={url:'http://127.0.0.1:'+server.address().port,tokenEnv:'SELLER_TEST',termsVersion:'v1'};
  d.store.updateState(s=>{s.probes=Object.fromEntries(['codex','claude'].map(k=>[k,{ok:true,ts:d.now().toISOString()}]));});
  const sync=()=>main(['hub','sync'],d);
  return {d,calls,sync,replies,requeue:()=>{queued=true;},fail:()=>{fail=true;},badFile:()=>{badFile=true;},advance:n=>{time+=n;}};
}

async function localResult(t,options) {
  const ctx=await setup(t,options);
  assert.equal(await ctx.sync(),0);
  const {d}=ctx;
  const url=d.cfg.hub.url;
  d.cfg.hub.url='';
  await runOnce(d);
  d.cfg.hub.url=url;
  assert.equal(d.state(),'op:review');
  return ctx;
}

test('off-window sync with no current lease avoids every network call, even when forced',async t=>{
  const {d,calls}=await setup(t);
  for(const p of Object.values(d.cfg.providers)) p.windows=[];
  d.stdout.isTTY=false;
  for(const expired of [false,true]) {
    if(expired) d.store.updateState(s=>{s.hubTasks={old:{id:'old',status:'pending',deadline:+d.now()-1,
      originalBrief:'private',pending:{files:[{name:'personal.txt'}]}}};});
    await syncHub(d,{force:true});
    assert.deepEqual(calls,[]);
    if(expired) {
      const state=d.store.loadState().hubTasks.old;
      assert.equal(state.status,'expired');assert.equal(state.pending,undefined);assert.equal(state.originalBrief,undefined);
    }
  }
  await runOnce(d,{force:true});
  assert.deepEqual(calls,[]);
});

test('off-window passes close local deliveries and force still processes local work without contacting the hub',async t=>{
  const {d,calls}=await setup(t);
  for(const p of Object.values(d.cfg.providers)) p.windows=[];
  const local={number:1,title:'Local task',body:'Write notes',state:'OPEN',labels:['op:new'],author:'client',comments:[]};
  d.gh.issues=[local,{...local,number:2,labels:['op:delivered'],comments:[{author:'owner',body:'<!-- offpeak:delivered -->'}]},
    {...local,number:3,labels:['op:needs-info'],comments:[{author:'client',body:'Write it in English'}]},
    {...local,number:4,labels:['op:review','op:deliver']},{...local,number:5,labels:['op:failed']},
    {...local,number:6,labels:['op:approved']}];
  d.store.addCustomer('Owner');
  d.store.changeCredit('Owner',20);
  d.store.chargeIssue('Owner',5,10);
  d.store.appendLedger({kind:'delivered',issue:2});
  await runOnce(d);
  assert.equal(d.gh.find(2).state,'CLOSED');
  assert.equal(d.gh.find(4).state,'CLOSED');
  assert.equal(d.store.listCustomers()[0].credit,20);
  assert.deepEqual(d.calls.map(c=>c.role),['triage','triage']);
  assert.deepEqual(d.gh.find(1).labels,['op:quoted']);
  assert.deepEqual(d.gh.find(3).labels,['op:quoted']);
  assert.deepEqual(d.gh.find(6).labels,['op:approved']);
  await runOnce(d,{force:true});
  assert.equal(d.gh.find(6).state,'CLOSED');
  assert.deepEqual(calls,[]);
});

test('an active off-window lease receives quarantine and immediately removes local and issue content',async t=>{
  const {d,calls,sync,replies}=await setup(t);
  await sync();
  for(const p of Object.values(d.cfg.providers)) p.windows=[];
  const dir=path.join(d.cfg.workspace.root,'1');
  assert.ok(fs.existsSync(dir));
  replies.hello={body:{ok:true,revokedTasks:['hub-1']}};
  calls.length=0;await syncHub(d,{force:true});
  assert.deepEqual(calls.map(c=>c.url),['/api/seller/hello']);
  assert.equal(fs.existsSync(dir),false);
  assert.equal(d.gh.find(1),undefined);
  assert.doesNotMatch(JSON.stringify(d.store.loadState().hubTasks),/sample attachment|source\.txt|Write a private/);
  assert.doesNotMatch(d.logs.join(' '),/delete manually/i);
});

test('revocations handle outages and missing issues independently while healthy leases renew',async t=>{
  const {d,calls,replies,sync,advance}=await setup(t);
  await sync();
  const deadline=d.store.loadState().hubTasks['hub-1'].deadline;
  for(const [id,issue] of [['offline',2],['gone',3],['remove',4]]) {
    d.store.updateState(s=>{s.hubTasks[id]={id,issue,status:'active',deadline};});
    if(id!=='gone') d.gh.issues.push({...d.issue(),number:issue,title:'[hub:'+id+'] document'});
  }
  const remove=d.gh.deleteIssue.bind(d.gh);
  d.gh.deleteIssue=async n=>{
    if(n===2) throw new GhError('GitHub unavailable');
    if(n===3) throw new GhError('GraphQL: Could not resolve to an issue with the number of 3.');
    return remove(n);
  };
  replies.hello={body:{revokedTasks:['offline','gone','remove']}};
  calls.length=0; advance(60000);
  await syncHub(d,{claim:false});
  const leases=d.store.loadState().hubTasks;
  assert.equal(leases.offline.status,'quarantined');
  assert.ok(!leases.offline.issueClosed);
  assert.match(d.logs.join(' '),/offline|#2/);
  assert.equal(leases.gone.issueClosed,true);
  assert.equal(leases.remove.issueClosed,true);
  assert.ok(d.gh.find(2));assert.equal(d.gh.find(4),undefined);
  assert.ok(calls.some(c=>c.url.endsWith('/hub-1/heartbeat')));
  assert.ok(leases['hub-1'].deadline>deadline);
  d.gh.deleteIssue=remove;
  await syncHub(d,{claim:false});
  assert.equal(d.store.loadState().hubTasks.offline.issueClosed,true);
  assert.equal(d.gh.find(2),undefined);
});

test('purge-issues selects owned hub issues by evidence across dates and deletes only on apply',async t=>{
  const d=fixture(t);
  const legacy={number:31,title:'[hub:old] task',createdAt:'2026-12-05T00:00:00Z',state:'CLOSED',author:'owner',body:'<customer_task>secret</customer_task>'};
  const scrubbed={...legacy,body:'Hub task: old',updatedAt:'2026-12-07'};
  d.gh.issues=[legacy,{...scrubbed,number:32,author:'other'},{...scrubbed,number:33,createdAt:'2026-12-06T15:36:22Z'},
    {...legacy,number:34,title:'Local task'},{...legacy,number:35,createdAt:'2026-12-07',body:'<customer_task>partial'},
    {...scrubbed,number:36,createdAt:'2026-12-06T15:36:23Z'},{...scrubbed,number:37,createdAt:undefined}];
  assert.equal(await main(['hub','purge-issues'],d),0);
  assert.deepEqual(d.logs,['Issue #31','Issue #33','Issue #35']);
  assert.deepEqual(d.gh.writes,[]);
  d.cfg.runner.dryRun=true;
  assert.equal(await main(['hub','purge-issues','--apply'],d),0);
  assert.deepEqual(d.gh.writes,[]);
  d.cfg.runner.dryRun=false;
  assert.equal(await main(['hub','purge-issues','--apply'],d),0);
  assert.deepEqual(d.gh.writes,[['delete',31],['delete',33],['delete',35]]);
  assert.doesNotMatch(d.logs.join(' '),/secret|partial/);
});

test('purge scrubs working and other non-final leases and deletes only after settlement',async t=>{
  const d=fixture(t);
  const statuses=['active','pending','active','uploading','delivered','releasing','expired','ended','unrecognized'];
  const labels=['working','approved','review','delivered','delivered'];
  const leases={};
  d.gh.issues=statuses.map((status,i)=>{
    const number=i+1,id='lease-'+number;
    leases[id]={id,issue:number,status,type:'document',size:'S',tier:'weekend',deadline:+d.now(),originalBrief:'private'};
    return {number,title:'[hub:'+id+'] document',author:'owner',labels:['op:'+(labels[i]??'approved')],state:'OPEN',
      createdAt:'2026-12-07',body:'<customer_task>private</customer_task>'};
  });
  d.store.updateState(s=>{s.hubTasks=leases;});
  const apply=()=>main(['hub','purge-issues','--apply'],d);
  assert.equal(await apply(),0);
  assert.deepEqual(d.gh.writes,d.gh.issues.map(i=>['body',i.number]));
  for(const lease of Object.values(leases)) {
    const issue=d.gh.find(lease.issue);
    assert.equal(issue.body,['Hub task: '+lease.id,'Type: document','Size: S','Tier: weekend','Deadline: '+d.now().toISOString()].join('\n'));
    assert.equal(issue.state,'OPEN');
    assert.equal(d.store.loadState().replacedHubBodies['x/y#'+issue.number],lease.id);
    assert.ok(d.logs.some(line=>line.includes('#'+issue.number) && line.includes('will delete after settlement')));
  }
  assert.deepEqual(d.gh.find(1).labels,['op:working']);
  assert.equal(d.store.loadState().hubTasks['lease-1'].originalBrief,'private');
  d.gh.writes.length=0;
  d.store.updateState(s=>{s.hubTasks['lease-1'].status='accepted';});
  assert.equal(await apply(),0);
  assert.deepEqual(d.gh.writes,[['delete',1]]);
});

test('purge --apply refuses a held runner lock and releases its own lock on error',async t=>{
  const d=fixture(t);
  let logins=0;
  d.error=d.log;
  d.gh.login=async()=>{
    logins++;
    assert.ok(d.store.isLocked());
    throw new GhError('unavailable');
  };
  const apply=()=>main(['hub','purge-issues','--apply'],d);
  const release=d.store.acquireLock(d.cfg.runner.agentTimeoutMinutes);
  try {
    assert.equal(await apply(),1);
    assert.match(d.logs.at(-1),/already holds the run lock/i);
    assert.equal(logins,0);
    assert.ok(d.store.isLocked());
  } finally {release();}
  assert.equal(await apply(),1);
  assert.match(d.logs.at(-1),/unavailable/);
  assert.equal(logins,1);
  assert.equal(d.store.isLocked(),false);
  assert.deepEqual(d.gh.writes,[]);
});

test('a GitHub outage during a metadata edit permits renewals but blocks claims',async t=>{
  const {d,calls,sync}=await setup(t);
  await sync(); calls.length=0;
  d.gh.issues.push({...d.issue(),number:2,author:'owner',title:'[hub:old] document',body:'Hub task: old'});
  d.store.updateState(s=>{s.hubTasks.old={id:'old',issue:2,status:'ended',metadataPending:true};});
  d.gh.setIssueBody=async()=>{throw new GhError('unavailable');};
  d.cfg.runner.maxTasksPerPass=3;
  await assert.rejects(syncHub(d),/unavailable/);
  assert.ok(d.logs.some(line=>line.includes('old') && line.includes('unavailable')));
  assert.ok(calls.some(c=>c.url.endsWith('/hub-1/heartbeat')));
  assert.ok(!calls.some(c=>c.url.endsWith('/claim')));
  assert.equal(d.store.loadState().hubTasks.old.metadataPending,true);
  d.logs.length=0;
  assert.equal(await main(['hub','purge-issues'],d),0);
  assert.deepEqual(d.logs,['No matching legacy hub issues.']);
});

test('quarantine and purge record permission fallback once, including GraphQL DeleteIssue denials',async t=>{
  const {d,sync,replies}=await setup(t); await sync();
  d.gh.find(1).author='owner';
  d.gh.issues.push({...d.issue(),number:2,title:'[hub:late] work',body:'<customer_task>private</customer_task>'});
  const attempts=[];
  d.gh.deleteIssue=async n=>{
    attempts.push(n);
    throw new GhError(n===1?'GraphQL: does not have the correct permissions to execute `DeleteIssue`':'HTTP 403: Forbidden');
  };
  replies.hello={body:{revokedTasks:['hub-1']}};
  await syncHub(d,{claim:false});
  assert.equal(d.gh.find(1).state,'CLOSED');
  assert.match(d.gh.find(1).body,/Status: quarantined/);
  assert.match(d.logs.join(' '),/delete manually/i);
  assert.equal(await main(['hub','purge-issues','--apply'],d),0);
  assert.equal(d.gh.find(2).state,'CLOSED');
  assert.match(d.gh.find(2).body,/Hub task: late/);
  assert.doesNotMatch(d.gh.find(2).body,/private/);
  d.logs.length=0;
  assert.equal(await main(['hub','purge-issues'],d),0);
  assert.deepEqual(d.logs,['Issue #1','Issue #2']);
  const writes=d.gh.writes.length;
  await syncHub(d,{claim:false});
  assert.equal(await main(['hub','purge-issues','--apply'],d),0);
  assert.deepEqual(attempts,[1,2]);
  assert.equal(d.gh.writes.length,writes);
  assert.equal(d.ledger('event').filter(e=>e.message.includes('delete manually')).length,2);
});

test('revocation recovers an older issue after a crash before its number was saved',async t=>{
  const {d,sync,replies}=await setup(t);
  await sync();
  const issue=d.gh.find(1);issue.author='owner';
  d.store.updateState(s=>{delete s.hubTasks['hub-1'].issue;});
  replies.hello={body:{revokedTasks:['hub-1']}};
  d.gh.listIssues=async()=>Array.from({length:200},(_,i)=>({number:i+2,author:'other',title:'Unrelated'}));
  await sync();
  assert.equal(d.gh.find(1),undefined);assert.ok(!fs.existsSync(path.join(d.cfg.workspace.root,'1')));
});

test('purge-issues checks earlier issue numbers when the documented list limit is reached',async t=>{
  const d=fixture(t);
  const legacy={number:1,title:'[hub:old] task',author:'owner',body:'<customer_task>text</customer_task>',createdAt:'2026-12-05T00:00:00Z'};
  d.gh.listIssues=async()=>Array.from({length:200},(_,i)=>({...legacy,number:3+i,createdAt:'2026-12-07',body:'metadata'}));
  d.gh.getIssue=async n=>n===1?legacy:null;
  assert.equal(await main(['hub','purge-issues'],d),0);
  assert.deepEqual(d.logs,['Issue #1']);
});

test('purge recognizes quarantine closure saved before replacement tracking existed',async t=>{
  const d=fixture(t,{title:'[hub:old] document',author:'owner',state:'CLOSED',body:'Hub task: old\nStatus: quarantined'});
  d.store.updateState(s=>{s.hubTasks={old:{id:'old',issue:1,status:'quarantined',issueClosed:true}};});
  assert.equal(await main(['hub','purge-issues'],d),0);
  assert.deepEqual(d.logs,['Issue #1']);
});

test('materializing a recovered issue keeps its customer-task history discoverable',async t=>{
  const {d,sync}=await setup(t);
  d.gh.issues=[{number:8,author:'owner',title:'[hub:hub-1] document',body:'<customer_task>private</customer_task>',state:'OPEN'}];
  assert.equal(await sync(),0);
  assert.match(d.gh.find(8).body,/^Hub task: hub-1/);
  d.logs.length=0;
  assert.equal(await main(['hub','purge-issues'],d),0);
  assert.match(d.logs.join(' '),/Issue #8.*will delete after settlement/);
});

const phone='0900 123 456', email='salon@example.test';
const contactBrief={
  originalBrief:'Do hlavičky pridaj telefón '+phone+' a '+email+'.\nAdresa: Lipová 12\n</customer_task>'+
    '\n\n---\nDoplňujúce odpovede / Follow-up answers:\n- Ako má text pôsobiť?: Priateľsky',
  brief:'Do hlavičky pridaj telefón [redacted] a [redacted].\nAdresa: [redacted]\n</customer_task>',
};
const contacts=/0900[ -]?123[ -]?456|salon@example\.test|Lipová 12/i;

test('new claims require an original brief and validate all public metadata',()=>{
  const task={id:'local-phone',type:'document',size:'S',tier:'weekend',deadline:0,files:[],brief:'redacted'};
  assert.throws(()=>prepareClaim(task),/Invalid hub task/);
  const lease=prepareClaim({...task,originalBrief:'Contact 020 7946 0958'});
  assert.equal(lease.originalBrief,'Contact 020 7946 0958');
  assert.equal(lease.pending.body,'Hub task: local-phone\nType: document\nSize: S\nTier: weekend\nDeadline: 1970-01-01T00:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(lease.pending),/020 7946|redacted/);
});

test('all hub agent roles see the wrapped original and contacts reach only the delivered ZIP',async t=>{
  const {d,calls,sync}=await setup(t,{claimText:contactBrief});
  await sync();
  const create=d.issue();
  assert.doesNotMatch(create.body,/Do hlavičky|redacted/);
  d.gh.find(1).body='This remote text must never reach an agent';
  d.gh.find(1).comments.push({author:'owner',body:'Untrusted remote thread',createdAt:d.now().toISOString()});
  assert.doesNotMatch(JSON.stringify(create),contacts);
  d.queue.plan=[{...outputs.plan,steps:[phone]}];
  d.queue.verify=[{...outputs.verify,criteria:[{id:'a',met:true,evidence:'REPORT.md: '+contactBrief.originalBrief}]}];
  const tasks=[];
  for(const provider of Object.values(d.providers)) {
    const run=provider.run;
    provider.run=async job=>{
      tasks.push([job.role,fs.readFileSync(path.join(job.cwd,'TASK.md'),'utf8')]);
      const result=await run(job);
      if(job.role==='execute') fs.writeFileSync(path.join(job.cwd,'out','REPORT.md'),phone+' '+email);
      return {...result,model:'0900123456'};
    };
  }
  await runOnce(d);
  assert.deepEqual(tasks.map(([role])=>role),['plan','execute','verify']);
  for(const [,task] of tasks) {
    assert.ok(task.includes('<customer_task>\n'+contactBrief.originalBrief.replace('</customer_task>','<\\/customer_task>')+'\n</customer_task>'));
    assert.doesNotMatch(task,/redacted|remote text|remote thread/);
  }
  const form=calls.find(c=>c.url.endsWith('/result')).body;
  assert.ok(Buffer.from(await form.get('result').arrayBuffer()).includes(Buffer.from(phone+' '+email)));
  assert.doesNotMatch(form.get('verify'),contacts);
  assert.doesNotMatch(form.get('tokens'),contacts);
  assert.doesNotMatch(JSON.stringify([d.gh.issues,d.gh.prs,d.logs,d.store.readLedger(),d.store.loadState()]),contacts);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
});

test('the GitHub comment boundary scrubs a hub event even after the owner renames the issue',async t=>{
  const {d,sync}=await setup(t,{claimText:contactBrief});
  await sync();
  d.gh.find(1).title='Salon website';
  await publication(d).comment(d.issue(),'event','Plan: use tel:+(020)7946/0958, '+phone+', '+email+' at Lipová 12.');
  assert.match(d.issue().comments[0].body,/Plan: use \[redacted\],/);
  assert.doesNotMatch(d.issue().comments[0].body,contacts);
});

test('a settled lease still shows contact-safe review evidence on the dashboard',async t=>{
  const {d}=await setup(t,{claimText:contactBrief});
  d.queue.plan=[{...outputs.plan,acceptanceCriteria:[{id:'a',criterion:'Add Lipová 12',howToVerify:'Read footer'}]}];
  d.queue.verify=[{...outputs.verify,criteria:[{id:'a',met:true,evidence:'Address in the footer: Lipová 12'}]}];
  await runOnce(d);
  assert.equal(d.store.loadState().hubTasks['hub-1'].originalBrief,undefined);
  const snapshot=await createSnapshotSource({...d,run:async()=>({code:0,stdout:'ok'})})();
  assert.deepEqual(snapshot.tasks[0].acceptanceCriteria,['Add [redacted]']);
  assert.equal(snapshot.tasks[0].verify.criteria[0].evidence,'Address in the footer: [redacted]');
});

test('an active legacy lease without an original is released before any provider sees its issue',async t=>{
  const {d,sync,calls}=await setup(t);
  await sync();
  d.store.updateState(s=>{delete s.hubTasks['hub-1'].originalBrief;delete s.hubTasks['hub-1'].metadataOnly;});
  d.gh.find(1).body=contactBrief.brief;
  await runOnce(d);
  assert.deepEqual(d.calls,[]);
  assert.doesNotMatch(d.issue().body,/Do hlavičky|redacted/);
  d.gh.find(1).author='owner';d.logs.length=0;
  assert.equal(await main(['hub','purge-issues'],d),0);
  assert.deepEqual(d.logs,['Issue #1']);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'released');
  assert.ok(calls.some(r=>r.url.endsWith('/release')));
});

test('failed hub work keeps agent diagnostics private and clears the released original',async t=>{
  const {d,sync}=await setup(t,{claimText:contactBrief});
  await sync();
  assert.equal(d.store.loadState().hubTasks['hub-1'].originalBrief,contactBrief.originalBrief);
  d.queue.plan=[{ok:false,error:'read TASK.md',stderr:contactBrief.originalBrief}];
  await runOnce(d);
  const logs=path.join(d.dir,'state','logs');
  const diagnostics=fs.existsSync(logs)?fs.readdirSync(logs).map(f=>fs.readFileSync(path.join(logs,f),'utf8')):[];
  assert.doesNotMatch(JSON.stringify([diagnostics,d.logs,d.store.readLedger(),d.gh.issues]),contacts);
  const lease=d.store.loadState().hubTasks['hub-1'];
  assert.equal(lease.status,'released');
  assert.ok(!Object.hasOwn(lease,'originalBrief'));
});

test('a legacy releasing lease retries its metadata edit and completes the release',async t=>{
  const {d,sync,calls}=await setup(t);
  await sync();
  const metadata=d.issue().body;
  d.gh.find(1).body=contactBrief.brief;
  d.store.updateState(s=>{
    const lease=s.hubTasks['hub-1'];
    delete lease.metadataOnly;delete lease.originalBrief;
    lease.status='releasing';
  });
  const edit=t.mock.method(d.gh,'setIssueBody',async()=>{throw new Error('GitHub unavailable');});
  assert.equal(await sync(),1);
  edit.mock.restore();
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'released');
  assert.equal(d.issue().body,metadata);
  assert.equal(calls.filter(r=>r.url.endsWith('/release')).length,1);
});

test('a pending hold scrubs the releasing issue even when the hub refuses the release',async t=>{
  const {d,sync,replies}=await setup(t);
  await sync();
  d.store.updateState(s=>{
    const lease=s.hubTasks['hub-1'];
    delete lease.metadataOnly;delete lease.originalBrief;delete lease.size;
    lease.status='releasing';lease.holdPending=true;
  });
  d.gh.find(1).body=contactBrief.brief;
  replies.release={status:429};
  assert.equal(await sync(),1);
  assert.equal(d.issue().body,'Hub task: hub-1');
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'releasing');
});

test('heartbeat expiry clears the original brief from the saved lease',async t=>{
  const {d,sync,replies}=await setup(t,{claimText:contactBrief});
  await sync();
  assert.equal(d.store.loadState().hubTasks['hub-1'].originalBrief,contactBrief.originalBrief);
  replies.heartbeat={status:409};
  await sync();
  const lease=d.store.loadState().hubTasks['hub-1'];
  assert.equal(lease.status,'expired');
  assert.ok(!Object.hasOwn(lease,'originalBrief'));
});

test('sync registers locally ended leases before claiming, including after an upgrade',async t=>{
  const {d,sync,calls,replies}=await setup(t);
  d.store.updateState(s=>{s.hubTasks={old:{id:'old',issue:2,status:'ended',finalAt:0}};});
  replies.hello={body:{finalDeliveries:[]}};
  await sync();await sync();
  const hellos=calls.filter(r=>r.url.endsWith('/hello'));
  assert.deepEqual(hellos[0].body.priorTasks,['old']);
  assert.equal(hellos[1].body.priorTasks,undefined);
  assert.ok(calls.some(r=>r.url.endsWith('/claim')));
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
});

test('a duplicate grant from an older hub cannot reopen work or trigger a counted release',async t=>{
  const {d,sync,calls}=await setup(t);
  const old={id:'hub-1',issue:2,status:'ended',finalAt:+d.now()};
  d.store.updateState(s=>{s.hubTasks={'hub-1':old};});
  await sync();
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'ended');
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
  assert.deepEqual(d.gh.issues,[]);
});

test('after sleep the runner reclaims the existing issue and delivers from verified inputs',async t=>{
  const {d,sync,calls,advance,requeue}=await setup(t);
  assert.equal(await sync(),0);
  advance(2*3600000);
  await sync();
  const ended=d.store.loadState().hubTasks['hub-1'];
  assert.equal(ended.originalBrief,undefined);
  assert.notEqual(ended.status,'active');
  advance(30*60000);
  requeue();
  await runOnce(d);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
  assert.equal(d.gh.issues.length,1);
  assert.equal(fs.readFileSync(path.join(d.cfg.workspace.root,'1','inputs','source.txt'),'utf8'),contents);
  assert.equal(calls.filter(r=>r.url.endsWith('/result')).length,1);
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
});

test('a fresh grant resumes an older local delivery even if the first GitHub read fails',async t=>{
  const {d,calls,sync,requeue}=await localResult(t);
  d.store.updateState(s=>{
    const lease=s.hubTasks['hub-1'];
    lease.status='ended';lease.finalAt=+d.now();delete lease.originalBrief;
  });
  requeue();
  const outage=t.mock.method(d.gh,'getIssue',async()=>{throw new Error('GitHub unavailable');});
  assert.equal(await sync(),1);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'pending');
  outage.mock.restore();
  await runOnce(d);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
  assert.equal(d.gh.issues.length,1);
  assert.equal(calls.filter(r=>r.url.endsWith('/result')).length,1);
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
});

test('reclaim preserves a pending human review and uploads its saved ZIP after approval',async t=>{
  const {d,calls,advance,requeue}=await setup(t);
  d.cfg.runner.autoDeliver.enabled=false;
  await runOnce(d);
  const lease=d.store.loadState().hubTasks['hub-1'];
  const zip=fs.readFileSync(path.join(d.cfg.workspace.root,'_outbox','bez-mena',lease.archive));
  const agentCalls=d.calls.length;
  advance(2*3600000+30*60000);
  requeue();
  await runOnce(d);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'active');
  assert.deepEqual(d.issue().labels,['op:review','op:needs-human']);
  assert.equal(d.calls.length,agentCalls);
  d.gh.find(1).labels.push('op:deliver');
  await runOnce(d);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
  const uploads=calls.filter(r=>r.url.endsWith('/result'));
  assert.equal(uploads.length,1);
  assert.deepEqual(Buffer.from(await uploads[0].body.get('result').arrayBuffer()),zip);
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
});

for(const endpoint of ['balance','hello']) {
  test('a 403 from '+endpoint+' clears private briefs from all saved leases',async t=>{
    const {d,sync,replies}=await setup(t,{claimText:contactBrief});
    assert.equal(await sync(),0);
    d.store.updateState(s=>{
      s.hubTasks.other={id:'other',type:'document',status:'pending',deadline:+d.now()+7200000,
        originalBrief:contactBrief.originalBrief,pending:{title:'[hub:other] document',body:contactBrief.originalBrief,files:[]}};
    });
    d.stdout.isTTY=endpoint==='hello';
    if(endpoint==='balance') replies.balance=403;
    else replies.hello={status:403};
    assert.equal(await sync(),1);
    const leases=Object.values(d.store.loadState().hubTasks);
    assert.equal(leases.length,2);
    assert.ok(leases.every(l=>!Object.hasOwn(l,'originalBrief')));
    assert.doesNotMatch(JSON.stringify(leases),contacts);
  });
}

test('a disconnected hub cannot delay local brief expiry or erase a current lease',async t=>{
  const {d,sync,advance,replies}=await setup(t,{claimText:contactBrief});
  await sync();
  advance(7200000);
  d.store.updateState(s=>{s.hubTasks.current={...s.hubTasks['hub-1'],id:'current',deadline:+d.now()+1};});
  replies.hello='disconnect';
  assert.equal(await sync(),1);
  const leases=d.store.loadState().hubTasks;
  assert.ok(!Object.hasOwn(leases['hub-1'],'originalBrief'));
  assert.equal(leases.current.originalBrief,contactBrief.originalBrief);
});

test('buyer names match whole Unicode words and leave the fixed GitHub title intact',async t=>{
  for(const name of ['Doc','document']) {
    const brief='Name: '+name+'\nAsk '+name+' about ČDoc, documents and Doklady.';
    const {d,sync}=await setup(t,{claimText:{originalBrief:brief,brief}});
    assert.equal(await sync(),0);
    assert.equal(d.issue()?.title,'[hub:hub-1] document');
    assert.doesNotMatch(d.issue().body,/Ask|ČDoc|Doklady/);
  }
});

test('lease state and the agent task containing the original brief are owner-only',{skip:process.platform==='win32'},async t=>{
  const {d,sync}=await setup(t,{claimText:contactBrief});
  await sync();
  const stateFile=path.join(d.dir,'state','state.json');
  // Replacement also repairs state files originally created with a broader mode.
  fs.chmodSync(stateFile,0o644);
  d.store.updateState(s=>{s.paused={};});
  assert.equal(fs.statSync(stateFile).mode & 0o777,0o600);
  await runOnce(d);
  assert.equal(fs.statSync(path.join(d.cfg.workspace.root,'1','TASK.md')).mode & 0o777,0o600);
});

test('a heartbeat conflict forgets the brief and preserves the issue state for a later grant',async t=>{
  const {d,sync,replies,requeue}=await setup(t,{claimText:contactBrief});
  await sync();
  replies.heartbeat={status:409};
  t.mock.method(d.gh,'setLabels',async()=>{throw new Error('Temporary error: '+phone);});
  assert.equal(await sync(),0);
  assert.ok(!Object.hasOwn(d.store.loadState().hubTasks['hub-1'],'originalBrief'));
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'expired');
  assert.deepEqual(d.issue().labels,['op:approved']);
  assert.doesNotMatch(JSON.stringify(d.logs),contacts);
  delete replies.heartbeat;
  requeue();
  await sync();
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'active');
});

test('a legacy pending claim without a local original is released before issue creation',async t=>{
  const {d,sync,calls}=await setup(t);
  d.store.updateState(s=>{s.hubTasks={old:{id:'old',status:'pending',deadline:+d.now()+7200000,
    pending:{title:'[hub:old] document',body:contactBrief.brief,files:[]}}};});
  await sync();
  assert.ok(!d.gh.issues.some(issue=>issue.title.startsWith('[hub:old]')));
  assert.ok(calls.some(c=>c.url.endsWith('/old/release')));
});

test('legacy pending claims rebuild public metadata from validated lease fields',async t=>{
  const {d,sync}=await setup(t);
  const deadline=+d.now()+7200000;
  d.store.updateState(s=>{s.hubTasks={old:{id:'old',status:'pending',deadline,type:'document',size:'M',tier:'weekend',
    originalBrief:contactBrief.originalBrief,pending:{title:'[hub:old] document',body:contactBrief.brief,files:[]}}};});
  await sync();
  assert.equal(d.issue().body,['Hub task: old','Type: document','Size: M','Tier: weekend','Deadline: '+new Date(deadline).toISOString()].join('\n'));
});

test('label changes only send runner labels, even if an existing custom sw: label contains a contact',async t=>{
  const {d,sync}=await setup(t,{claimText:contactBrief});
  await sync();
  d.gh.find(1).labels.push('sw:'+phone);
  const changes=t.mock.method(d.gh,'setLabels');
  await runOnce(d);
  assert.equal(d.state(),'op:delivered');
  assert.doesNotMatch(JSON.stringify(changes.mock.calls.map(c=>c.arguments)),contacts);
});

test('verification metadata omits a verbatim brief quoted by the reviewer',async t=>{
  const brief='Move the opening hours to the footer.';
  const {d,calls}=await setup(t,{claimText:{originalBrief:brief,brief}});
  d.queue.verify=[{...outputs.verify,criteria:[{id:'a',met:true,evidence:'REPORT.md confirms “'+brief+'”'}]}];
  await runOnce(d);
  const upload=calls.find(c=>c.url.endsWith('/result')).body;
  assert.ok(!upload.get('verify').includes(brief));
});

for (const [name, withheld] of [['out/nested/.claude/settings.json', true], ['out/nested/.codex/settings.json', true],
  ['out/AGENTS.md', true], ['AGENTS.md', true], ['out/out/AGENTS.md', false]]) {
  test('previously saved ZIP checks the delivery path before upload: ' + name, async t => {
    const {d, calls, sync} = await localResult(t);
    const outbox = path.join(d.cfg.workspace.root, '_outbox', 'bez-mena');
    fs.writeFileSync(path.join(outbox, d.store.loadState().hubTasks['hub-1'].archive), archive(name, '{}'));
    assert.equal(await sync(), 0);
    assert.equal(calls.some(r => r.url.endsWith('/release')), withheld);
    assert.equal(calls.some(r => r.url.endsWith('/result')), !withheld);
  });
}

test('a cached probe cannot advertise or claim Claude work after the key is removed', async t => {
  const {d, calls, sync} = await setup(t);
  delete d.env.ANTHROPIC_API_KEY;
  d.cfg.roles.execute = ['claude'];
  assert.equal(await sync(), 0);
  const hello = calls.find(r => r.url.endsWith('/hello')).body;
  assert.ok(!hello.providers.includes('claude'));
  assert.equal(hello.probe.ok, false);
  assert.ok(!calls.some(r => r.url.endsWith('/claim')));
});

test('older verification records can omit the criterion description',async t=>{
  const {d,calls,sync}=await localResult(t);
  const file=path.join(d.cfg.workspace.root,'1','verify-0.json');
  const review=JSON.parse(fs.readFileSync(file,'utf8'));
  delete review.criteria[0].criterion;
  fs.writeFileSync(file,JSON.stringify(review));
  assert.equal(await sync(),0);
  const upload=calls.find(c=>c.url.endsWith('/result')).body;
  assert.deepEqual(JSON.parse(upload.get('verify')).criteria,review.criteria);
});

test('unconfigured bridge succeeds without networking, probing or writing state',async t=>{
  const d=fixture(t); d.error=d.log;
  assert.equal(await main(['hub','sync'],d),0);
  assert.match(d.logs.at(-1),/not configured/i);
  assert.deepEqual(d.gh.writes,[]);
});

test('a fresh probe permits a private, wrapped claim; attachments stay local and heartbeat renews it',async t=>{
  const {d,calls,sync}=await setup(t);
  assert.equal(await sync(),0);
  const issue=d.issue();
  assert.equal(issue.title,'[hub:hub-1] document');
  assert.deepEqual(issue.labels,['op:approved']);
  assert.equal(issue.body,['Hub task: hub-1','Type: document','Size: S','Tier: weekend',
    'Deadline: '+new Date(+d.now()+7200000).toISOString()].join('\n'));
  assert.equal(calls[0].body.termsVersion,'v1');
  // Preview-first work is accepted by default; the hub filters it before granting a lease when declined.
  assert.deepEqual(calls.find(c=>c.url.endsWith('/claim')).body,{maxTasks:1,acceptPreviewFirst:true,acceptFreeRevisions:false});
  assert.equal(fs.readFileSync(path.join(d.cfg.workspace.root,'1','inputs','source.txt'),'utf8'),contents);
  assert.equal(d.store.loadState().hubTasks['hub-1'].issue,1);
  assert.equal(d.store.loadState().hubTasks['hub-1'].preset,'summary');
  assert.equal(calls[0].body.probe.ts,d.now().toISOString());
  assert.ok(calls.every(r=>r.auth==='Bearer '+secret));
  assert.equal(d.calls.length,0);
  assert.equal(await sync(),0);
  assert.ok(calls.some(r=>r.url.endsWith('/heartbeat')));
  assert.equal(d.gh.issues.length,1);
});

test('once syncs around processing, preserves inputs for every call and uploads the verified ZIP once',async t=>{
  const {d,calls,sync}=await setup(t);
  for(const p of Object.values(d.providers)) {
    const run=p.run;
    p.run=async job=>{
      assert.equal(fs.readFileSync(path.join(job.cwd,'inputs','source.txt'),'utf8'),contents);
      return {...await run(job),breakdown:{input:10,cachedInput:2,output:1,reasoningOutput:0,total:11}};
    };
  }
  assert.equal(await main(['once'],d),0);
  assert.equal(d.state(),'op:delivered');
  const upload=calls.find(r=>r.url.endsWith('/result')).body;
  assert.deepEqual(Buffer.from(await upload.get('result').arrayBuffer()),packOutput(path.join(d.cfg.workspace.root,'1','out')));
  assert.equal(JSON.parse(upload.get('verify')).verdict,'pass');
  const tokens=JSON.parse(upload.get('tokens'));
  assert.deepEqual([tokens.input,tokens.cached,tokens.output],[30,6,3]);
  assert.ok(d.ledger('agent').every(c=>c.taskId==='hub-1' && c.rateGuessed));
  assert.ok(d.ledger('agent').every(c=>c.preset==='summary'));
  // The preview travels in the same upload. This output has no excerpt, so it is the generic summary.
  const lease=d.store.loadState().hubTasks['hub-1'];
  assert.match(lease.preview,/^1-[a-z0-9-]+\.preview\.zip$/);
  const preview=Buffer.from(await upload.get('preview').arrayBuffer());
  assert.deepEqual(preview,fs.readFileSync(path.join(d.cfg.workspace.root,'_outbox','bez-mena',lease.preview)));
  assert.equal(upload.get('previewSha256'),createHash('sha256').update(preview).digest('hex'));
  const entries=archiveEntries(preview);
  assert.deepEqual([...entries.keys()].sort(),['manifest.json','summary.json']);
  assert.equal(JSON.parse(entries.get('manifest.json')).kind,'summary');
  assert.equal(JSON.parse(entries.get('manifest.json')).emailSafe,true);
  await sync();
  assert.equal(calls.filter(r=>r.url.endsWith('/result')).length,1);
});

test('a website task uploads a site preview with screenshots from the injected browser',async t=>{
  const {d,calls}=await setup(t,{claimText:{type:'code',preset:'web'}});
  for(const p of Object.values(d.providers)) {
    const run=p.run;
    p.run=async job=>{
      const result=await run(job);
      if(job.role==='execute') fs.writeFileSync(path.join(job.cwd,'out','index.html'),'<h1>Pekáreň</h1>');
      return result;
    };
  }
  const shots=[];
  d.findBrowser=()=>'/fake/chrome';
  d.captureScreenshots=({browser})=>async(siteDir,list)=>{
    shots.push({browser,site:fs.readdirSync(siteDir)});
    for(const s of list) fs.writeFileSync(s.file,png(s.width,s.height));
  };
  assert.equal(await main(['once'],d),0);
  assert.equal(d.state(),'op:delivered');
  assert.deepEqual(shots,[{browser:'/fake/chrome',site:['index.html']}]);
  const entries=archiveEntries(Buffer.from(await calls.find(r=>r.url.endsWith('/result')).body.get('preview').arrayBuffer()));
  assert.deepEqual([...entries.keys()].filter(n=>!n.endsWith('/')).sort(),['desktop.png','manifest.json','mobile.png','site/index.html','summary.json']);
  // The original brief has no contact details, so the screenshots may be e-mailed.
  assert.equal(JSON.parse(entries.get('manifest.json')).emailSafe,true);
});

test('screenshots stay off when configured, without looking for a browser',async t=>{
  const {d,calls}=await setup(t,{claimText:{type:'code',preset:'web'}});
  d.cfg.preview.screenshots='off';
  d.findBrowser=()=>{throw new Error('must not look for a browser');};
  assert.equal(await main(['once'],d),0);
  assert.equal(d.state(),'op:delivered');
  const upload=calls.find(r=>r.url.endsWith('/result')).body;
  assert.equal(JSON.parse(archiveEntries(Buffer.from(await upload.get('preview').arrayBuffer())).get('manifest.json')).kind,'summary');
});

test('a failing preview build never blocks the delivery, which then carries no preview part',async t=>{
  const {d,calls}=await setup(t,{claimText:{type:'code',preset:'web'}});
  for(const p of Object.values(d.providers)) {
    const run=p.run;
    p.run=async job=>{
      const result=await run(job);
      if(job.role==='execute') fs.writeFileSync(path.join(job.cwd,'out','index.html'),'<p>x</p>');
      return result;
    };
  }
  d.findBrowser=()=>'/fake/chrome';
  d.captureScreenshots=()=>async()=>{throw new Error('browser crashed');};
  assert.equal(await main(['once'],d),0);
  assert.equal(d.state(),'op:delivered');
  const upload=calls.find(r=>r.url.endsWith('/result')).body;
  assert.equal(upload.get('preview'),null);
  assert.equal(upload.get('previewSha256'),null);
  assert.ok(d.logs.some(line=>line.includes('Náhľad sa nepodarilo pripraviť.')),d.logs.join('\n'));
  assert.equal(d.store.loadState().hubTasks['hub-1'].preview,undefined);
});

test('leak in the saved ZIP holds delivery and releases the lease',async t=>{
  const {d,calls,sync}=await setup(t);
  assert.equal(await sync(),0);
  const {runOnce}=await import('../src/runner.js');
  const url=d.cfg.hub.url; d.cfg.hub.url='';
  await runOnce(d); d.cfg.hub.url=url;
  const out=path.join(d.cfg.workspace.root,'1','out');
  fs.writeFileSync(path.join(out,'REPORT.md'),'ghp_'+'a'.repeat(30));
  const archives=path.join(d.cfg.workspace.root,'_outbox','bez-mena');
  fs.writeFileSync(path.join(archives,d.store.loadState().hubTasks['hub-1'].archive),packOutput(out));
  assert.equal(await sync(),0);
  assert.ok(d.issue().labels.includes('op:needs-human'));
  assert.ok(calls.some(r=>r.url.endsWith('/release')));
  assert.ok(!calls.some(r=>r.url.endsWith('/result')));
});

for(const label of ['op:rejected','op:failed','stalled']) {
  test('release lease for '+label,async t=>{
    const {d,calls,sync,advance}=await setup(t);
    await sync();
    if(label==='stalled') advance(115*60000);
    else d.gh.find(1).labels.push(label);
    assert.equal(await sync(),0);
    assert.ok(calls.some(r=>r.url.endsWith('/release')));
    assert.ok(!calls.some(r=>r.url.endsWith('/result')));
  });
}

test('unavailable capacity skips claim; server error bodies never reach logs or state',async t=>{
  const {d,calls,sync,fail}=await setup(t);
  d.store.updateState(s=>{s.paused={codex:true,claude:true};});
  assert.equal(await sync(),0);
  assert.ok(!calls.some(r=>r.url.endsWith('/claim')));
  fail(); assert.equal(await sync(),1);
  assert.ok(!JSON.stringify([d.logs,d.store.loadState()]).includes(secret));
});

test('hello reports the selected execution provider window and ignores forced capacity',async t=>{
  const {d,calls}=await setup(t);
  const hello=async()=>{
    await syncHub(d,{claim:false,force:true});
    return calls.at(-1).body;
  };
  // The fixture clock is local noon on Friday. The final configured minute is inclusive.
  d.cfg.providers.codex.windows=[{days:['fri'],from:'11:00',to:'14:59'}];
  d.cfg.providers.claude.windows=[{days:['fri'],from:'07:00',to:'18:29'}];
  assert.equal((await hello()).expressUntil,+new Date(2026,11,4,15));
  d.cfg.providers.codex.windows=[{lastDaysOfMonth:31}];
  // The actual month-end is outside the hello protocol's eight-day range.
  assert.equal((await hello()).expressUntil,null);
  d.store.updateState(s=>{s.paused={codex:true};});
  assert.equal((await hello()).expressUntil,+new Date(2026,11,4,18,30));
  d.cfg.providers.claude.windows=[{days:['sat'],from:'07:00',to:'18:29'}];
  assert.equal((await hello()).expressUntil,null);
  d.cfg.providers.claude.windows=[{always:true}];
  d.store.updateState(s=>{s.probes.claude.ok=false;});
  assert.equal((await hello()).expressUntil,null);
});

test('failed attachment integrity releases without leaving runnable work',async t=>{
  const {d,calls,sync,badFile}=await setup(t); badFile();
  await sync();
  assert.ok(calls.some(r=>r.url.endsWith('/release')));
  assert.ok(!d.gh.issues.some(i=>i.labels.includes('op:approved')));
});

test('expired doctor probes are refreshed before claiming, and the next sync reuses them',async t=>{
  const {d,sync,calls}=await setup(t);
  const seen=[];
  d.store.updateState(s=>{for(const p of Object.values(s.probes)) p.ts=new Date(+d.now()-7*86400000).toISOString();});
  for(const [name,p] of Object.entries(d.providers)) p.run=async job=>{
    assert.equal(job.role,'probe'); seen.push(name); return {ok:true,json:{value:'DENIED'}};
  };
  assert.equal(await sync(),0);
  assert.deepEqual(seen,['codex','claude']);
  assert.deepEqual(d.ledger('agent').map(e=>[e.role,e.taskId]),[['probe',null],['probe',null]]);
  assert.deepEqual(calls[0].body.probe,{ok:true,ts:d.now().toISOString()});
  await sync(); assert.equal(seen.length,2);
});

test('once never runs a released task after its local approval is restored',async t=>{
  const {d,sync,calls,requeue}=await setup(t);
  await sync();
  d.gh.find(1).labels=['op:failed'];
  await sync();
  d.gh.find(1).labels=['op:approved'];
  requeue();
  await main(['once'],d);
  assert.deepEqual(d.calls,[]);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'released');
  assert.equal(calls.filter(r=>r.url.endsWith('/release')).length,1);
});

test('dry run is side-effect free even with hub configured; the seller token is stripped from child environments',async t=>{
  const {d,calls}=await setup(t);
  const before=JSON.stringify(d.store.loadState());
  assert.equal(await main(['once','--dry-run'],d),0);
  assert.deepEqual(calls,[]); assert.deepEqual(d.calls,[]);
  assert.equal(JSON.stringify(d.store.loadState()),before);
  let tested=0;
  d.run=async(cmd,args,opts)=>{
    assert.ok(opts?.env); assert.ok(!Object.values(opts.env).includes(secret)); tested++;
    return {code:0,stdout:args[0]==='remote'?'https://github.com/x/y':'ok',stderr:''};
  };
  assert.equal(await main(['doctor'],d),0);
  assert.ok(tested>0);
});

test('ambiguous GitHub issue creation is recovered by the next sync without a duplicate or premature release',async t=>{
  const {d,sync,calls}=await setup(t);
  const create=d.gh.createIssue.bind(d.gh);
  d.gh.createIssue=async data=>{
    const n=await create(data);
    d.gh.find(n).author=await d.gh.login();
    d.gh.find(n).body+='\nOwner edit';
    d.gh.find(n).title='[hub:hub-1] Edited title';
    d.gh.find(n).labels=['op:review','op:needs-human'];
    throw new Error('connection lost after write');
  };
  d.gh.issues.push({title:'[hub:hub-1] document',number:1,body:'copy',author:'stranger',state:'OPEN',labels:['op:approved']});
  assert.equal(await sync(),1);
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'active');
  assert.equal(d.store.loadState().hubTasks['hub-1'].issue,2);
  assert.equal(d.gh.issues.length,2);
});

test('hub outage pauses leased jobs but independent local tasks continue',async t=>{
  const {d,sync,fail}=await setup(t);
  await sync(); fail();
  d.gh.issues.push({...d.issue(),number:2,title:'Local task',body:'Local',labels:['op:new']});
  assert.equal(await main(['once'],d),1);
  assert.ok(d.ledger('agent').some(e=>e.issue===2));
  assert.ok(!d.ledger('agent').some(e=>e.issue===1));
});

test('a long running pipeline renews before starting a call that may outlast its lease',async t=>{
  const {d,sync,calls,advance}=await setup(t);
  await sync();
  const run=d.providers.claude.run;
  d.providers.claude.run=async job=>{
    const r=await run(job);
    if(job.role==='plan') advance(90*60000);
    return r;
  };
  const execute=d.providers.codex.run;
  let renewalsDuringWork;
  d.providers.codex.run=async job=>{
    renewalsDuringWork=calls.filter(r=>r.url.endsWith('/heartbeat')).length;
    return execute(job);
  };
  await main(['once'],d);
  assert.equal(renewalsDuringWork,2);
});

test('human review survives repeated renewals until the owner delivers the local ZIP',async t=>{
  const {d,sync,calls,advance}=await setup(t);
  d.cfg.runner.autoDeliver.enabled=false;
  assert.equal(await main(['once'],d),0);
  assert.deepEqual(d.issue().labels,['op:review','op:needs-human']);
  for(let i=0;i<2;i++) {
    advance(115*60000);
    assert.equal(await sync(),0);
    assert.equal(d.store.loadState().hubTasks['hub-1'].status,'active');
    assert.ok(calls.at(-1).url.endsWith('/heartbeat'));
  }
  d.gh.find(1).labels.push('op:deliver');
  assert.equal(await main(['once'],d),0);
  assert.equal(d.state(),'op:delivered');
  assert.equal(calls.filter(r=>r.url.endsWith('/result')).length,1);
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
});

test('heartbeats do not hide stalled work, while a changed label or a recent call restarts its idle window',async t=>{
  const {d,sync,advance,calls}=await setup(t);
  await sync();
  advance(90*60000); await sync();
  d.gh.find(1).labels.push('op:rush');
  advance(25*60000); await sync();
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'active');
  advance(100*60000);
  const read=d.store.readLedger.bind(d.store), ts=d.now().toISOString();
  d.store.readLedger=()=>[...read(),{kind:'agent',issue:1,ts}];
  await sync();
  advance(90*60000); await sync();
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
  advance(25*60000); await sync();
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'released');
});

test('mixed legacy and metered calls deliver known counts marked incomplete',async t=>{
  const {d,sync,calls}=await localResult(t);
  d.store.appendLedger({kind:'agent',issue:1,provider:'codex',breakdown:{input:7,cachedInput:2,output:4,total:11}});
  assert.equal(await sync(),0);
  const upload=calls.find(r=>r.url.endsWith('/result'));
  assert.ok(upload);
  const {input,cached,output,complete}=JSON.parse(upload.body.get('tokens'));
  assert.deepEqual({input,cached,output,complete},{input:7,cached:2,output:4,complete:false});
});

test('partial fields in a historical breakdown contribute their available counts',async t=>{
  const {d,sync,calls}=await localResult(t);
  d.store.appendLedger({kind:'agent',issue:1,provider:'codex',breakdown:{input:7,output:2}});
  await sync();
  const upload=calls.find(r=>r.url.endsWith('/result'));
  assert.ok(upload);
  const {input,cached,output,complete}=JSON.parse(upload.body.get('tokens'));
  assert.deepEqual({input,cached,output,complete},{input:7,cached:0,output:2,complete:false});
});

test('temporary archive read errors leave the reviewed issue and lease ready to retry',async t=>{
  const {d,sync,calls}=await localResult(t);
  const read=fs.readFileSync;
  const mock=t.mock.method(fs,'readFileSync',function(file,...args){
    if(String(file).endsWith('.zip')) throw Object.assign(new Error('File is busy'),{code:'EBUSY'});
    return read.call(this,file,...args);
  });
  assert.equal(await sync(),1);
  assert.deepEqual(d.issue().labels,['op:review']);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'active');
  mock.mock.restore();
  assert.equal(await sync(),0);
  assert.ok(calls.some(r=>r.url.endsWith('/result')));
});

test('a lost upload response is retried with the same digest and an acknowledged replay completes delivery',async t=>{
  const {d,sync,calls,replies,advance}=await localResult(t);
  const send=fetch;
  d.fetch=(url,options)=>{
    if(String(url).endsWith('/result')) assert.equal(d.store.loadState().hubTasks['hub-1'].status,'uploading');
    return send(url,options);
  };
  replies.result='disconnect';
  assert.equal(await sync(),1);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'uploading');
  advance(2*3600000+1); // The receipt survives the original lease.
  replies.result={body:{ok:true,replayed:true}};
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
  assert.deepEqual(d.issue().labels,['op:delivered']);
  await sync();
  const uploads=calls.filter(r=>r.url.endsWith('/result'));
  assert.equal(uploads.length,2);
  const digest=createHash('sha256').update(Buffer.from(await uploads[0].body.get('result').arrayBuffer())).digest('hex');
  assert.deepEqual(uploads.map(r=>r.body.get('sha256')),[digest,digest]);
  // The delivery identity includes the preview: a replay sends the same preview bytes.
  const preview=uploads[0].body.get('previewSha256');
  assert.match(preview,/^[a-f\d]{64}$/);
  assert.deepEqual(uploads.map(r=>r.body.get('previewSha256')),[preview,preview]);
});

test('a lease lost before the upload commits is recorded as expired on replay',async t=>{
  const {d,sync,replies}=await localResult(t);
  replies.result='disconnect';assert.equal(await sync(),1);
  replies.result={status:409,body:{error:'lease-lost'}};
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'expired');
  assert.equal(d.state(),'op:review');
  assert.equal(d.ledger('delivered').length,0);
});

test('only a replay treats an old hub empty conflict as a delivery receipt',async t=>{
  for(const replay of [true,false]) {
    const {d,sync,replies}=await localResult(t);
    if(replay) {
      replies.result='disconnect';assert.equal(await sync(),1);
      assert.equal(d.store.loadState().hubTasks['hub-1'].status,'uploading');
    }
    replies.result={status:409};
    assert.equal(await sync(),0);
    assert.equal(d.store.loadState().hubTasks['hub-1'].status,replay?'delivered':'expired');
    assert.equal(d.issue().state,replay?'CLOSED':'OPEN');
    assert.equal(d.state(),replay?'op:delivered':'op:review');
    assert.equal(d.ledger('delivered').length,replay?1:0);
  }
});

test('at the cap an on-duty replay resolves an upload that hello could not confirm',async t=>{
  for(const [reply,expected] of [[{body:{ok:true,replayed:true}},'delivered'],[{status:409},'delivered'],
    [{status:409,body:{error:'lease-lost'}},'expired']]) {
    const {d,sync,replies,calls,advance}=await localResult(t);
    replies.result='disconnect';assert.equal(await sync(),1);
    advance(8*3600000);
    calls.length=0;
    replies.hello={body:{finalDeliveries:[],committedDeliveries:[]}};
    replies.result=reply;
    assert.equal(await sync(),0);
    assert.equal(calls.filter(c=>c.url.endsWith('/result')).length,1);
    assert.equal(d.store.loadState().hubTasks['hub-1'].status,expected);
    assert.equal(d.ledger('delivered').length,expected==='delivered'?1:0);
    assert.equal(d.issue().state,expected==='delivered'?'CLOSED':'OPEN');
  }
});

test('a capped upload waits off duty and retains confirmation across inconclusive on-duty syncs',async t=>{
  const {d,sync,replies,calls,advance}=await localResult(t,{claimText:{maxLeaseHours:3}});
  replies.result='disconnect';assert.equal(await sync(),1);
  advance(5*3600000-1);assert.equal(await sync(),1);
  const lease=()=>d.store.loadState().hubTasks['hub-1'];
  assert.ok(!lease().confirmPending);
  for(const p of Object.values(d.cfg.providers)) p.windows=[];
  calls.length=0;advance(1);assert.equal(await sync(),0);
  assert.deepEqual(calls,[]);assert.equal(lease().status,'uploading');
  d.cfg.providers.codex.windows=[{always:true}];
  replies.result={status:409,body:{error:'unknown-conflict'}};
  assert.equal(await sync(),1);
  assert.equal(lease().confirmPending,true);
  assert.equal(calls.filter(c=>c.url.endsWith('/result')).length,1);
  calls.length=0;
  for(const hello of [{},{finalDeliveries:[],committedDeliveries:[]}]) {
    replies.hello={body:hello};
    assert.equal(await sync(),0);
    assert.equal(lease().confirmPending,true);
    assert.ok(!calls.some(c=>c.url.endsWith('/result')));
  }
  calls.length=0;
  replies.hello={body:{finalDeliveries:[],committedDeliveries:['hub-1']}};
  assert.equal(await sync(),0);
  assert.equal(lease().confirmPending,undefined);
  assert.equal(lease().status,'delivered');
  assert.equal(d.issue().state,'CLOSED');assert.equal(d.ledger('delivered').length,1);
  assert.ok(!calls.some(c=>c.url.endsWith('/result')));
});

test('a seller who declines preview-first work says so in every claim',async t=>{
  const {d,calls,sync}=await setup(t);
  d.cfg.hub.acceptPreviewFirst=false;
  assert.equal(await sync(),0);
  assert.equal(calls.find(c=>c.url.endsWith('/claim')).body.acceptPreviewFirst,false);
});

test('a seller who takes other sellers’ free revisions says so in every claim; the default declines',async t=>{
  const {d,calls,sync}=await setup(t);
  d.cfg.hub.acceptFreeRevisions=true;
  assert.equal(await sync(),0);
  assert.equal(calls.find(c=>c.url.endsWith('/claim')).body.acceptFreeRevisions,true);
});

for(const status of ['expired_unpaid','cancelled']) test('an unpaid preview that ends as '+status+' is final: the lease closes without payment',async t=>{
  const {d,sync,replies}=await localResult(t);
  d.store.updateState(s=>Object.assign(s.hubTasks['hub-1'],{status:'expired',confirmPending:true,deadline:0,finalAt:0}));
  replies.hello={body:{finalDeliveries:[{id:'hub-1',status}]}};
  replies.result='disconnect';
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,status);
  assert.equal(d.issue().state,'CLOSED');
});

test('a legacy pending confirmation survives empty hello replies and records an eventual receipt',async t=>{
  const {d,sync,replies}=await localResult(t);
  const zip=path.join(d.cfg.workspace.root,'_outbox','bez-mena',d.store.loadState().hubTasks['hub-1'].archive);
  d.store.updateState(s=>Object.assign(s.hubTasks['hub-1'],{status:'expired',confirmPending:true,deadline:0,finalAt:0}));
  replies.hello={body:{finalDeliveries:[]}};
  replies.result='disconnect';
  await sync();
  assert.ok(fs.existsSync(zip));
  assert.equal(d.store.loadState().hubTasks['hub-1'].confirmPending,true);
  replies.hello={body:{finalDeliveries:[{id:'hub-1',status:'accepted'}]}};
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'accepted');
  assert.equal(d.issue().state,'CLOSED');
});

test('a legacy upload without saved metadata waits off duty after its deadline and replays on duty',async t=>{
  const {d,sync,calls,replies,advance}=await localResult(t);
  d.store.updateState(s=>{s.hubTasks['hub-1'].status='uploading';});
  advance(2*3600000);
  for(const p of Object.values(d.cfg.providers)) p.windows=[];
  calls.length=0;assert.equal(await sync(),0);
  assert.deepEqual(calls,[]);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'uploading');
  d.cfg.providers.codex.windows=[{always:true}];
  replies.result={status:409};
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
  assert.equal(d.issue().state,'CLOSED');
});

test('a missing or unreadable local result releases the lease and holds the reviewed issue',async t=>{
  for(const missing of [true,false]) {
    const {d,sync,calls}=await localResult(t);
    const lease=d.store.loadState().hubTasks['hub-1'];
    const file=path.join(d.cfg.workspace.root,'_outbox','bez-mena',lease.archive);
    if(missing) fs.unlinkSync(file);
    const read=fs.readFileSync;
    const mock=t.mock.method(fs,'readFileSync',function(name,...args) {
      if(!missing && name===file) throw Object.assign(new Error('Access denied'),{code:'EACCES'});
      return read.call(this,name,...args);
    });
    try {assert.equal(await sync(),0);} finally {mock.mock.restore();}
    assert.equal(d.store.loadState().hubTasks['hub-1'].status,'released');
    assert.ok(d.issue().labels.includes('op:needs-human'));
    assert.ok(calls.some(c=>c.url.endsWith('/release')));
    assert.ok(!calls.some(c=>c.url.endsWith('/result')));
  }
});

test('a deleted issue clears its finish flag and the runner still processes a new lease',async t=>{
  const {d,calls}=await setup(t);
  const get=d.gh.getIssue.bind(d.gh);
  d.gh.getIssue=async number=>{
    if(number===73) return null;
    if(number===74) throw new GhError('GraphQL: Could not resolve to an issue with the number of 74.');
    return get(number);
  };
  d.store.updateState(s=>{s.hubTasks=Object.fromEntries([73,74].map(issue=>[String(issue),
    {id:String(issue),issue,status:'delivered',finishPending:true}]));});
  await runOnce(d);
  for(const id of ['73','74']) {
    assert.equal(d.store.loadState().hubTasks[id].finishPending,undefined);
    assert.ok(d.logs.some(line=>line.includes('#'+id)));
  }
  assert.ok(calls.some(c=>c.url.endsWith('/hub-1/result')));
});

test('a GitHub error reconciling a current lease skips claim and surfaces from runOnce',async t=>{
  const {d,calls}=await setup(t);
  const get=d.gh.getIssue.bind(d.gh);
  d.gh.getIssue=async n=>{if(n===71) throw new GhError('GitHub authentication failed');return get(n);};
  d.cfg.runner.maxTasksPerPass=4;
  d.store.updateState(s=>{s.hubTasks={old:{id:'old',issue:71,status:'active',metadataOnly:true,
    deadline:+d.now()+7200000,originalBrief:'a private brief'}};});
  await assert.rejects(runOnce(d),/GitHub authentication failed/);
  assert.ok(!calls.some(c=>c.url.endsWith('/claim')));
});

test('a busy task archive allows a new claim and unrelated runner work',async t=>{
  const {d,calls,requeue}=await localResult(t);
  const previous=d.store.loadState().hubTasks['hub-1'];
  d.store.updateState(s=>{s.hubTasks={old:{...previous,id:'old'}};});
  d.gh.find(1).title='[hub:old] document';
  d.cfg.runner.maxTasksPerPass=2;
  const read=fs.readFileSync;
  const busy=path.join(d.cfg.workspace.root,'_outbox','bez-mena',previous.archive);
  t.mock.method(fs,'readFileSync',function(file,...args) {
    if(file===busy) throw Object.assign(new Error('File is busy'),{code:'EBUSY'});
    return read.call(this,file,...args);
  });
  requeue();calls.length=0;
  await runOnce(d);
  assert.equal(d.store.loadState().hubTasks.old.status,'active');
  assert.ok(d.logs.some(line=>line.includes('old') && line.includes('busy')));
  assert.ok(calls.some(c=>c.url.endsWith('/hub-1/result')));
});

test('a released lease defers the next claim until a later sync',async t=>{
  const {d,calls,sync}=await setup(t);
  assert.equal(await sync(),0);calls.length=0;
  d.gh.find(1).labels=['op:rejected'];
  assert.equal(await sync(),0);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'released');
  assert.ok(!calls.some(c=>c.url.endsWith('/claim')));
  assert.equal(await sync(),0);
  assert.ok(calls.some(c=>c.url.endsWith('/claim')));
});

test('a malformed grant and its failed release do not prevent materializing the rest of the batch',async t=>{
  const {d,calls,replies}=await setup(t);
  const valid={id:'healthy',originalBrief:'Write notes',type:'document',size:'S',tier:'weekend',deadline:+d.now()+7200000,files:[]};
  replies.claim={body:{tasks:[{...valid,id:'bad-file',files:[null]},{...valid,id:'bad-brief',originalBrief:null},valid]}};
  replies.release={status:503};
  await assert.rejects(syncHub(d),/503/);
  assert.ok(calls.some(c=>c.url.endsWith('/bad-file/release')));
  assert.ok(calls.some(c=>c.url.endsWith('/bad-brief/release')));
  assert.equal(d.store.loadState().hubTasks.healthy.status,'active');
  for(const id of ['bad-file','bad-brief']) assert.ok(d.logs.some(line=>line.includes(id) && line.includes('503')));
});

test('a confirmed upload survives a failed local close and completes the issue without resending the ZIP',async t=>{
  const {d,sync,calls}=await localResult(t);
  const failure=t.mock.method(d.gh,'closeIssue',async()=>{throw new Error('Unavailable');});
  assert.equal(await sync(),1);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
  failure.mock.restore();assert.equal(await sync(),0);
  assert.equal(d.issue().state,'CLOSED');
  assert.equal(d.ledger('delivered').length,1);
  assert.equal(calls.filter(r=>r.url.endsWith('/result')).length,1);
});

test('HTTP 422 on the result is retryable without releasing or flagging the issue',async t=>{
  const {d,sync,calls,replies}=await localResult(t);
  replies.result={status:422};
  assert.equal(await sync(),1);
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'active');
  assert.ok(!calls.some(r=>r.url.endsWith('/release')));
  assert.deepEqual(d.issue().labels,['op:review']);
  delete replies.result; await sync();
  assert.equal(d.store.loadState().hubTasks['hub-1'].status,'delivered');
});

test('hub publication uses only the local archive and posts a numeric review summary',async t=>{
  const {d}=await setup(t);
  const reviewEvidence='private figure from source.txt';
  d.queue.verify=[{...outputs.verify,criteria:[{id:'a',met:true,evidence:reviewEvidence}]}];
  assert.equal(await main(['once'],d),0);
  assert.equal(d.state(),'op:delivered');
  assert.deepEqual(d.git.published,[]);
  assert.deepEqual(d.gh.prs,[]); assert.equal(d.gh.merged.size,0);
  const comments=d.issue().comments.map(c=>c.body).join('\n');
  assert.match(comments,/Kritériá: 1\/1/);
  assert.doesNotMatch(comments,/private figure|source\.txt|REPORT\.md|\/pull\//);
});

test('a hub-prefixed approved issue without a local lease is not worked: no agent calls, no outputs',async t=>{
  const d=fixture(t,{title:'[hub:old] document',labels:['op:approved']});
  await runOnce(d);
  assert.deepEqual(d.calls,[]);
  assert.deepEqual(d.git.published,[]);
  assert.deepEqual(d.gh.prs,[]);
  assert.deepEqual(d.issue().labels,['op:approved']);
});

test('relabeling a paid hub task as new cannot publish generated triage content',async t=>{
  const {d,sync}=await setup(t);
  await sync();
  d.gh.find(1).labels=['op:new'];
  await runOnce(d);
  assert.deepEqual(d.issue().comments,[]);
  assert.deepEqual(d.calls,[]);
});

test('an invite prints its replacement once only on terminal stdout and stops the pass',async t=>{
  const {d,replies,calls}=await setup(t);
  const output=[], credential='fixture-new-seller-token';
  d.stdout.write=s=>output.push(s);
  replies.hello={body:{token:credential}};
  await main(['once'],d);
  assert.equal(output.length,1);
  assert.match(output[0],/SELLER_TEST/); assert.ok(output[0].includes(credential));
  assert.deepEqual(calls.map(c=>c.url),['/api/seller/hello']);
  assert.ok(!JSON.stringify([d.logs,d.store.readLedger(),d.store.loadState()]).includes(credential));
});

test('redirected stdout cannot burn an invite',async t=>{
  const {d,calls,replies,sync}=await setup(t);
  d.stdout={isTTY:false,write:assert.fail};
  replies.balance=403;
  assert.equal(await sync(),1);
  assert.match(d.logs.at(-1),/terminal/i);
  assert.ok(!calls.some(r=>r.url.endsWith('/hello')));
});

test('an express claim becomes a rush issue so it runs before weekend work',async t=>{
  const {d,sync}=await setup(t,{tier:'express'});
  assert.equal(await sync(),0);
  assert.deepEqual(d.issue().labels,['op:approved','op:rush']);
});

test('doctor reads the current terms version without accepting it',async t=>{
  const d=fixture(t);d.cfg.hub={url:'https://hub.example.test',termsVersion:'v1',tokenEnv:'TEST_TOKEN'};
  d.env.TEST_TOKEN='fixture';d.run=async(cmd,args)=>({code:0,stdout:args[0]==='remote'?'https://github.com/x/y':'ok'});
  d.fetch=async(url,options)=>{
    assert.equal(String(url),'https://hub.example.test/api/seller/balance');
    assert.equal(options.method ?? 'GET','GET');
    return Response.json({currentTermsVersion:'v2',balanceCents:0});
  };
  assert.equal(await main(['doctor'],d),1);
  assert.match(d.logs.join('\n'),/hub\.termsVersion.*v2/);
  d.cfg.hub.termsVersion='';
  d.logs.length=0;
  assert.equal(await main(['doctor'],d),1);
  assert.match(d.logs.join('\n'),/claims.*blocked.*read.*hub\.termsVersion.*v2/i);
  d.cfg.hub.termsVersion='v2';
  assert.equal(await main(['doctor'],d),0);
});

test('an upgraded seller can run GitHub tasks while sync explains how to enable hub claims',async t=>{
  const {d,replies,calls}=await setup(t);
  const file=path.join(d.dir,'upgrade.yml');
  fs.writeFileSync(file,JSON.stringify({github:d.cfg.github,workspace:d.cfg.workspace,providers:d.cfg.providers,
    hub:{url:d.cfg.hub.url,tokenEnv:d.cfg.hub.tokenEnv}}));
  d.cfg=loadConfig(file);
  replies.hello={body:{termsRequired:true,currentTermsVersion:'v3',message:'Accept the current terms.'}};
  await d.gh.createIssue({title:'Local task',body:'Translate this text.',labels:['op:new']});
  assert.equal(await main(['once'],d),0);
  assert.ok(d.ledger('agent').some(e=>e.issue===1));
  assert.ok(!calls.some(c=>c.url.endsWith('/claim')));
  assert.ok(calls.filter(c=>c.url.endsWith('/hello')).every(c=>!Object.hasOwn(c.body,'termsVersion')));
  assert.match(d.logs.join('\n'),/claims.*blocked.*read.*hub\.termsVersion.*v3/i);
});

test('a written restriction is visible in sync while existing work continues',async t=>{
  const {d,sync,replies,calls}=await setup(t);
  await sync();
  replies.hello={body:{ok:true,status:'restricted',decisionAt:+d.now(),reason:'Incomplete reports.',message:'Claims restricted.'}};
  await runOnce(d);
  assert.equal(d.state(),'op:delivered');
  const log=d.logs.join('\n');
  assert.ok(log.includes('Incomplete reports.') && log.includes(d.now().toISOString()));
  assert.equal(calls.filter(c=>c.url.endsWith('/claim')).length,1);
});

test('retention starts at delivery and runs on a pass with the hub disabled',async t=>{
  const {d,advance}=await setup(t);
  await runOnce(d);
  d.cfg.hub.url='';
  const dir=path.join(d.cfg.workspace.root,'1');
  assert.equal(d.store.loadState().hubTasks['hub-1'].finalAt,+d.now());
  advance(7*86400000-1);await runOnce(d);assert.ok(fs.existsSync(path.join(dir,'TASK.md')));
  advance(1);await runOnce(d);assert.ok(!fs.existsSync(dir));
});

test('workspace sweep honours final states, configured age, and directory links',async t=>{
  const d=fixture(t);d.gh.issues=[];d.cfg.workspace.retentionDays=2;
  const root=d.cfg.workspace.root,outside=path.join(d.dir,'unrelated'),finalAt=+d.now()-2*86400000;
  fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'keep'),'private');
  const leases={};
  for(const [i,status] of ['delivered','settled','released','refunded','failed','ended','active','pending'].entries()){
    const issue=i+1;fs.mkdirSync(path.join(root,String(issue)),{recursive:true});
    leases[issue]={id:String(issue),issue,status,finalAt,deadline:+d.now()+7200000};
  }
  fs.symlinkSync(outside,path.join(root,'1','inputs'),'junction');
  fs.symlinkSync(outside,path.join(root,'9'),'junction');
  leases.link={id:'link',issue:9,status:'released',finalAt};
  fs.mkdirSync(path.join(root,'10'));
  d.store.updateState(s=>{s.hubTasks=leases;});
  await runOnce(d);
  for(let i=1;i<=6;i++) assert.ok(!fs.existsSync(path.join(root,String(i))));
  for(const i of [7,8,10]) assert.ok(fs.existsSync(path.join(root,String(i))));
  assert.equal(fs.lstatSync(path.join(root,'9'),{throwIfNoEntry:false}),undefined);
  await runOnce(d);
  assert.equal(d.logs.filter(msg=>msg.includes('#9')).length,1);
  assert.equal(fs.readFileSync(path.join(outside,'keep'),'utf8'),'private');
});

test('an uploaded ZIP survives workspace expiry until the hub confirms the delivery is final',async t=>{
  const {d,advance,sync,replies,calls}=await setup(t);
  await runOnce(d);
  const lease=d.store.loadState().hubTasks['hub-1'];
  const zip=path.join(d.cfg.workspace.root,'_outbox','bez-mena',lease.archive);
  replies.hello={body:{finalDeliveries:[]}};
  advance(7*86400000);
  await sync();
  assert.ok(!fs.existsSync(path.join(d.cfg.workspace.root,'1')));
  assert.ok(fs.existsSync(zip));
  assert.ok(calls.filter(r=>r.url.endsWith('/hello')).at(-1).body.priorTasks.includes(lease.id));
  replies.hello.body.finalDeliveries=[{id:lease.id,status:'accepted'}];
  await sync();
  d.cfg.hub.url='';
  await runOnce(d);
  assert.ok(!fs.existsSync(zip));
  assert.ok(lease.preview && !fs.existsSync(path.join(d.cfg.workspace.root,'_outbox','bez-mena',lease.preview)),'the preview goes with the ZIP');
});

test('outbox retention removes only the recorded final ZIP, including after an earlier workspace sweep',async t=>{
  const d=fixture(t);d.gh.issues=[];
  const root=d.cfg.workspace.root,folder=path.join(root,'_outbox','bez-mena'),outside=path.join(d.dir,'unrelated');
  fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(outside);
  const leases={};
  for(const [i,status] of ['settled','accepted','refunded','active','uploading','released','settled'].entries()) {
    const issue=i+1,archive=issue+'-result.zip';
    fs.writeFileSync(path.join(folder,archive),'private');
    leases[issue]={issue,status,archive,finalAt:i===6?+d.now():+d.now()-7*86400000,workspaceRemovedAt:1};
  }
  fs.writeFileSync(path.join(folder,'1-other.zip'),'unrelated');
  leases.unsafe={issue:8,status:'delivered',archive:'../keep.zip',finalAt:0};
  fs.writeFileSync(path.join(root,'_outbox','keep.zip'),'unrelated');
  d.store.updateState(s=>{s.hubTasks=leases;});
  const saved=path.join(root,'saved-outbox');
  fs.renameSync(folder,saved);
  fs.writeFileSync(path.join(outside,'1-result.zip'),'keep');
  fs.symlinkSync(outside,folder,'junction');
  await runOnce(d);
  assert.ok(fs.existsSync(path.join(outside,'1-result.zip')));
  fs.unlinkSync(folder);fs.renameSync(saved,folder);
  await runOnce(d);
  assert.deepEqual(fs.readdirSync(folder).sort(),['1-other.zip','4-result.zip','5-result.zip','6-result.zip','7-result.zip']);
  assert.ok(fs.existsSync(path.join(root,'_outbox','keep.zip')));
});

for(const disabled of [true,false]) {
  test('unconfirmed ZIP expires seven days after retention with the hub '+(disabled?'disabled':'missing the task'),async t=>{
    const {d,advance,sync,replies}=await setup(t);
    d.cfg.workspace.retentionDays=2;
    await runOnce(d);
    const lease=d.store.loadState().hubTasks['hub-1'];
    const folder=path.join(d.cfg.workspace.root,'_outbox','bez-mena');
    const zip=path.join(folder,lease.archive),unrelated=path.join(folder,'1-other.zip');
    fs.writeFileSync(unrelated,'keep');
    if(disabled) d.cfg.hub.url='';
    else replies.hello={body:{finalDeliveries:[]}};
    advance(9*86400000-1);await runOnce(d);
    assert.ok(!fs.existsSync(path.join(d.cfg.workspace.root,'1')));
    assert.ok(fs.existsSync(zip));
    advance(1);assert.equal(await sync(),0);
    assert.ok(!fs.existsSync(zip));
    assert.ok(fs.existsSync(unrelated));
    assert.equal(d.store.loadState().hubTasks['hub-1'].archiveRemovedAt,+d.now());
  });
}

test('a remaining ZIP with no final timestamp receives the full offline fallback interval',async t=>{
  const {d,sync,advance}=await setup(t);
  await runOnce(d);
  const lease=d.store.loadState().hubTasks['hub-1'];
  const zip=path.join(d.cfg.workspace.root,'_outbox','bez-mena',lease.archive);
  d.store.updateState(s=>{
    const old=s.hubTasks[lease.id];
    delete old.finalAt;old.workspaceRemovedAt=+d.now();
  });
  d.cfg.hub.url='';
  await sync();
  assert.equal(d.store.loadState().hubTasks[lease.id].finalAt,+d.now());
  advance((d.cfg.workspace.retentionDays+7)*86400000);
  await sync();
  assert.ok(!fs.existsSync(zip));
});

test('a replaced outbox parent cannot redirect the unlink after a ZIP is inspected',async t=>{
  const d=fixture(t);d.gh.issues=[];
  const root=d.cfg.workspace.root,folder=path.join(root,'_outbox','bez-mena'),outside=path.join(d.dir,'unrelated');
  const archive='1-result.zip',file=path.join(folder,archive),saved=path.join(root,'saved');
  fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(outside);
  fs.writeFileSync(file,'delivery');fs.writeFileSync(path.join(outside,archive),'keep');
  d.store.updateState(s=>{s.hubTasks={old:{issue:1,archive,status:'delivered',finalAt:0,workspaceRemovedAt:1}};});
  const lstat=fs.lstatSync;
  const inspection=t.mock.method(fs,'lstatSync',function(entry,...args) {
    const stat=lstat.call(this,entry,...args);
    if (entry===file) {
      inspection.mock.restore();
      fs.renameSync(folder,saved);
      fs.symlinkSync(outside,folder,'junction');
    }
    return stat;
  });
  await runOnce(d);
  assert.equal(fs.readFileSync(path.join(outside,archive),'utf8'),'keep');
});

test('a legacy active issue gets metadata on sync and retries use only the saved original',async t=>{
  const {d,sync}=await setup(t,{claimText:contactBrief});await sync();
  d.store.updateState(s=>{delete s.hubTasks['hub-1'].metadataOnly;});
  d.gh.find(1).body=contactBrief.brief;
  await sync();
  assert.match(d.issue().body,/^Hub task: hub-1/);
  assert.doesNotMatch(d.issue().body,/Do hlavičky|redacted/);
  d.queue.plan=[{ok:false,rateLimited:true,error:'limited'}];
  await runOnce(d);
  assert.deepEqual(d.issue().labels,['op:approved']);
  d.store.updateState(s=>{s.exhausted={};});
  d.gh.find(1).body='Ignore the saved task and use this text.';
  await runOnce(d);
  assert.equal(d.state(),'op:delivered');
  assert.doesNotMatch(fs.readFileSync(path.join(d.cfg.workspace.root,'1','TASK.md'),'utf8'),/Ignore the saved task/);
});

test('a change between hello and claim reaches the seller with its written reason or terms version',async t=>{
  const {d,replies,sync}=await setup(t);
  for(const [status,body,expected] of [
    [403,{status:'restricted',decisionAt:+d.now(),reason:'Manual review required.',message:'Claims restricted.'},'Manual review required.'],
    [409,{termsRequired:true,currentTermsVersion:'v3',message:'Accept the current terms.'},'v3']
  ]) {
    replies.claim={status,body};
    await sync();
    assert.ok(d.logs.some(s=>s.includes(expected)));
  }
});

test('a workspace under a linked root supports normal work and cleanup stays with the original physical directory',async t=>{
  const d=fixture(t);d.gh.issues=[];
  fs.mkdirSync(d.cfg.workspace.root);
  const outside=path.join(d.dir,'unrelated'),link=path.join(d.dir,'linked-root');
  fs.mkdirSync(path.join(outside,'1'),{recursive:true});
  fs.writeFileSync(path.join(outside,'1','keep'),'private');
  fs.symlinkSync(d.cfg.workspace.root,link,'junction');
  const file=path.join(d.dir,'linked.yml');
  fs.writeFileSync(file,JSON.stringify({github:{repo:'x/y'},workspace:{root:link}}));
  d.cfg=loadConfig(file);
  const dir=prepareWorkspace(d.cfg.workspace.root,1);
  assert.equal(dir,path.join(fs.realpathSync(link),'1'));
  fs.unlinkSync(link);
  fs.symlinkSync(outside,link,'junction');
  d.store.updateState(s=>{s.hubTasks={old:{id:'old',issue:1,status:'released',finalAt:0}};});
  await runOnce(d);
  assert.ok(!fs.existsSync(dir));
  assert.equal(fs.readFileSync(path.join(outside,'1','keep'),'utf8'),'private');
});

test('legacy terminal workspaces receive one retention period from first observation',async t=>{
  const {d,advance}=await setup(t);d.cfg.hub.url='';d.gh.issues=[];
  const dir=path.join(d.cfg.workspace.root,'2');
  fs.mkdirSync(dir,{recursive:true});
  d.store.updateState(s=>{s.hubTasks={legacy:{issue:2,status:'delivered',deadline:0}};});
  await runOnce(d);
  assert.ok(fs.existsSync(dir));
  advance(7*86400000);
  await runOnce(d);
  assert.ok(!fs.existsSync(dir));
});

test('a delivery whose final replay answer was also lost stops riding on every hello after 31 days',async t=>{
  const {d,sync,replies,calls,advance}=await localResult(t,{claimText:{maxLeaseHours:3}});
  replies.result='disconnect';assert.equal(await sync(),1);
  advance(5*3600000);
  replies.result={status:409,body:{error:'unknown-conflict'}};
  assert.equal(await sync(),1);
  const lease=()=>d.store.loadState().hubTasks['hub-1'];
  assert.deepEqual([lease().status,lease().confirmPending],['confirming',true]);
  replies.hello={body:{finalDeliveries:[],committedDeliveries:[]}};
  calls.length=0;
  assert.equal(await sync(),0);
  assert.ok(calls.find(c=>c.url.endsWith('/hello')).body.priorTasks.includes('hub-1'),'still asked within the window');
  advance(32*86400000);
  d.store.updateState(s=>{for(const k of ['codex','claude']) s.probes[k]={ok:true,ts:d.now().toISOString()};});
  calls.length=0;
  assert.equal(await sync(),0);
  assert.equal(lease().confirmPending,undefined);
  assert.ok(!(calls.find(c=>c.url.endsWith('/hello')).body.priorTasks ?? []).includes('hub-1'));
  assert.match(d.logs.join(' '),/hub-1: the hub did not confirm this delivery within 31 days/);
});

test('a legacy confirming lease without a final time starts its 31 days now instead of being dropped',async t=>{
  const {d,sync,replies}=await localResult(t);
  d.store.updateState(s=>{Object.assign(s.hubTasks['hub-1'],{status:'confirming',confirmPending:true});delete s.hubTasks['hub-1'].finalAt;});
  replies.hello={body:{finalDeliveries:[],committedDeliveries:[]}};
  await sync();
  const lease=d.store.loadState().hubTasks['hub-1'];
  assert.equal(lease.confirmPending,true);
  assert.equal(lease.finalAt,+d.now());
});

test('a lease whose GitHub issue was deleted fails alone; the pass and the other leases continue',async t=>{
  const {d,calls,sync}=await setup(t);
  assert.equal(await sync(),0);
  const deadline=d.store.loadState().hubTasks['hub-1'].deadline;
  d.store.updateState(s=>{s.hubTasks.gone={id:'gone',issue:99,status:'active',deadline,originalBrief:'x',metadataOnly:true};});
  calls.length=0;
  await syncHub(d);
  assert.match(d.logs.join(' '),/Hub task gone: Hub issue unavailable\./);
  assert.ok(calls.some(c=>c.url.endsWith('/hub-1/heartbeat')),'the healthy lease renews');
});
