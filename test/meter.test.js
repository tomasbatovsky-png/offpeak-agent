import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fixture, outputs } from './fakes.js';
import { main } from '../src/cli.js';
import { runCodex } from '../src/providers/codex.js';
import { runClaude } from '../src/providers/claude.js';
import { schemaPath } from '../src/providers/shared.js';
import { createSnapshotSource } from '../src/dashboard/snapshot.js';
import { estimate } from '../hub/src/pricing.js';
import { calibrate, formatCalibration } from '../src/calibrate.js';
import { callMeter } from '../src/meter.js';
import { codexMeter } from '../src/dashboard/codex-meter.js';

const stream = fs.readFileSync(new URL('./fixtures/codex-json-stream.jsonl',import.meta.url),'utf8');
const sample = JSON.parse(stream).payload;
// A clean temp workspace: the Claude guard refuses any cwd that contains .claude/ or .mcp.json,
// and the repository checkout may hold tool folders such as .claude/worktrees.
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'op-meter-'));
const opts = {cwd:workspace, role:'plan', prompt:'test', schemaPath:schemaPath('plan'), sandbox:'read-only'};
test.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
const limits = {primary:{used_percent:23,window_minutes:300,resets_at:1800000000},
  secondary:{used_percent:40,window_minutes:10080,resets_at:1800001000},plan_type:'plus'};
const breakdown = {input:100,cachedInput:60,output:20,reasoningOutput:5,total:120};
const raw = {input_tokens:100,cached_input_tokens:60,output_tokens:20,reasoning_output_tokens:5,total_tokens:120};
const event = {type:'token_count',info:{total_token_usage:raw,last_token_usage:raw},rate_limits:limits};
const invoke = stdout => runCodex(opts,{},async () => ({stdout,stderr:'tokens used\n9',code:1}));

test('real rollout uses cumulative totals and preserves last usage; malformed and unrelated lines are ignored', async () => {
  const got = await invoke([JSON.stringify(event),'bad',stream,'null','{}'].join('\n'));
  assert.equal(got.breakdown.total,sample.info.total_token_usage.total_tokens);
  assert.equal(got.lastTokenUsage.input,sample.info.last_token_usage.input_tokens);
  assert.equal(got.rateLimits,null);
  const last = await invoke([stream,JSON.stringify(event)].join('\n'));
  assert.deepEqual(last.breakdown,breakdown);
  assert.deepEqual(last.rateLimits,limits);
  const cli = await invoke(JSON.stringify({type:'turn.completed',usage:raw}));
  assert.deepEqual(cli.breakdown,breakdown);
  const invalid=JSON.stringify({type:'turn.completed',usage:{input_tokens:{valueOf:null,toString:null}}});
  assert.deepEqual((await invoke(stream+'\n'+invalid)).breakdown,got.breakdown);
  assert.equal((await invoke('{"type":"item.completed","item":{"text":"rate limit"}}')).rateLimited,false);
  assert.equal((await invoke('{"type":"turn.failed","error":{"message":"rate limit reached"}}')).rateLimited,true);
});

test('Claude cache writes cost 1.25 times input and cache reads are included once', async t => {
  const stdout = JSON.stringify({structured_output:outputs.plan,modelUsage:{sonnet:{}},total_cost_usd:2,
    usage:{input_tokens:20,cache_creation_input_tokens:20,cache_read_input_tokens:60,output_tokens:20}});
  const got = await runClaude(opts,{},async () => ({code:0,stdout,stderr:''}), {ANTHROPIC_API_KEY:'test-key'});
  const d=fixture(t);
  d.cfg.pricing.apiRates={default:{input:8,cachedInput:0.4,output:40}};
  assert.equal(callMeter(got,'claude',d.cfg).apiEquivalentUsd,(20*8+20*10+60*.4+20*40)/1e6);
  assert.deepEqual(got.breakdown,{...breakdown,cacheCreationInput:20,reasoningOutput:0});
  assert.equal(got.model,'sonnet');
  assert.equal(got.costUsd,2);
});

test('measured calls feed ledger, offline calibration and per-task snapshot', async t => {
  const d=fixture(t);
  d.cfg.providers.codex.effort = {execute:'medium', verify:'high'};
  for (const p of Object.values(d.providers)) {
    const run=p.run;
    p.run=async job=>({...await run(job),breakdown,model:'known',rateLimits:limits});
  }
  d.cfg.pricing.apiRates={default:{input:8,cachedInput:.4,output:40},known:{input:2,cachedInput:1,output:5}};
  d.run=async()=>({code:0,stdout:'',stderr:''});
  d.home=d.dir;
  assert.equal(await main(['once'],d),0);
  d.gh.find(1).labels=['op:approved'];
  assert.equal(await main(['once'],d),0);
  const calls=d.ledger('agent');
  assert.equal(calls.length,4);
  assert.deepEqual(calls.map(c => [c.role, c.effort]), [
    ['triage', null], ['plan', null], ['execute', 'medium'], ['verify', null],
  ]);
  for(const c of calls) {
    assert.deepEqual(c.breakdown,breakdown);
    assert.equal(c.taskId,1);
    assert.equal(c.apiEquivalentUsd,.00024);
    assert.equal(c.rateGuessed,false);
  }
  const s=await createSnapshotSource(d)();
  assert.deepEqual(s.tasks[0].tokens,{input:400,cachedInput:240,output:80});
  assert.equal(s.tasks[0].apiEquivalentUsd,.00096);
  assert.deepEqual(s.codexMeter,{usedPercent:23,windowMinutes:300,resetsAt:new Date(1800000000000).toISOString(),
    planType:'plus',observedAt:d.now().toISOString()});
  const before=d.store.readLedger();
  assert.equal(await main(['calibrate','--json'],d),0);
  const report=JSON.parse(d.logs.at(-1)), [group]=report.groups;
  assert.equal(group.type,'document');
  assert.equal(group.size,'S');
  assert.equal(group.actualUsd.median,.00096);
  assert.equal(group.actualUsd.p90,.00096);
  assert.equal(group.quotedApiUsd.median,estimate({brief:d.issue().body,type:'document'}).estApiUsd);
  assert.equal(report.tasks[0].totalTokens,480);
  assert.deepEqual(d.store.readLedger(),before);
});

test('session fallback reads the newest file tail and exposes only the selected quota window', async t=>{
  const d=fixture(t);
  d.home=d.dir; d.run=async()=>({code:0,stdout:'',stderr:''});
  const dir=path.join(d.home,'.codex/sessions/2026/12/04');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'rollout-one.jsonl'),JSON.stringify({timestamp:d.now().toISOString(),type:'event_msg',payload:event}));
  const get=createSnapshotSource(d);
  assert.equal((await get()).codexMeter?.usedPercent,23);
  fs.writeFileSync(path.join(dir,'rollout-new.jsonl'),JSON.stringify({payload:event})+'\n'+'x'.repeat(1024*1024));
  fs.utimesSync(path.join(dir,'rollout-new.jsonl'),new Date(),new Date(Date.now()+60000));
  assert.equal((await get()).codexMeter,null);
});

test('exec meters turn.completed usage and the dashboard reads current quota from the rollout',async t=>{
  const d=fixture(t), execStream=fs.readFileSync(new URL('./fixtures/codex-exec.jsonl',import.meta.url),'utf8');
  const result=await invoke(execStream);
  assert.deepEqual(result.breakdown,{input:125,cachedInput:64,output:12,reasoningOutput:0,total:137});
  assert.equal(result.rateLimits,null);
  const sessions=path.join(d.dir,'.codex','sessions');
  const day=path.join(sessions,'2026','12','04'), historical=path.join(sessions,'2023');
  fs.mkdirSync(day,{recursive:true}); fs.mkdirSync(path.join(historical,'01','01'),{recursive:true});
  const rollout=path.join(day,'rollout-session.jsonl');
  fs.writeFileSync(rollout,JSON.stringify({type:'event_msg',timestamp:d.now().toISOString(),payload:event}));
  const stale=[{provider:'codex',ts:'2023-01-01',rateLimits:{primary:{used_percent:1}}}];
  const readdir=t.mock.method(fs,'readdirSync'), open=t.mock.method(fs,'openSync');
  assert.equal(codexMeter(stale,d.dir)?.usedPercent,23);
  assert.equal(codexMeter([],d.dir)?.usedPercent,23);
  assert.ok(!readdir.mock.calls.some(c=>String(c.arguments[0]).startsWith(historical)));
  assert.equal(open.mock.calls.filter(c=>c.arguments[0]===rollout).length,1);
  fs.appendFileSync(rollout,'\n'+JSON.stringify({...event,rate_limits:{primary:{used_percent:42}}}));
  assert.equal(codexMeter([],d.dir)?.usedPercent,42);
});

test('calibration works before setup, preserves legacy directories and fits bytes after type normalization',async t=>{
  const d=fixture(t), legacy=path.join(d.dir,'.sparework');
  fs.mkdirSync(legacy);
  const calls=[10,20,30].flatMap((bytes,i)=>['execute','verify'].map(role=>({kind:'agent',issue:i+1,role,type:'code',size:'S',bytes,
    breakdown:{input:40+bytes,cachedInput:0,output:10,total:50+bytes},apiEquivalentUsd:(i+1)/2})));
  const rows=[...calls,{kind:'agent',issue:4,tokens:100}];
  fs.writeFileSync(path.join(legacy,'ledger.jsonl'),rows.map(e=>JSON.stringify(e)).join('\n'));
  const report=calibrate(rows);
  assert.deepEqual(report.suggested,{tokensPerByte:2,baseTokens:100});
  assert.deepEqual(report.groups[0].actualUsd,{median:2,p90:3});
  assert.equal(report.tasks.at(-1).apiEquivalentUsd,null);
  assert.equal(await main(['calibrate','--json'],{cwd:d.dir,env:{},file:'missing',log:d.log,error:d.log}),0);
  assert.deepEqual(JSON.parse(d.logs.at(-1)),report);
  assert.ok(fs.existsSync(legacy));
  assert.ok(!fs.existsSync(path.join(d.dir,'.offpeak')));
});

test('calibration groups calls by taskId and excludes canaries without a task',()=>{
  const calls=['a','b','a',null].map(taskId=>({kind:'agent',role:taskId?'plan':'probe',taskId,
    breakdown,apiEquivalentUsd:.01,bytes:15,type:'code',size:'S'}));
  const r=calibrate(calls);
  assert.deepEqual(r.tasks.map(t=>t.taskId),['a','b']);
  assert.deepEqual(r.tasks.map(t=>t.apiEquivalentUsd),[.02,.01]);
});

test('preset calibration takes medians across complete tasks, independent of size and number of calls',()=>{
  const call=(taskId,role,preset,size,bytes,input,cachedInput,output)=>({kind:'agent',taskId,role,type:'code',
    preset,size,bytes,breakdown:{input,cachedInput,output,total:input+output},apiEquivalentUsd:1});
  const rows=[
    call('a','execute','web','S',200,70,30,3),call('a','verify','web','S',200,30,20,1),
    call('b','plan','web','M',5000,100,50,4),call('b','execute','web','M',5000,100,50,4),
    call('b','verify','web','M',5000,100,50,4),
    call('c','execute','web-edit','S',600,70,15,4),call('c','verify','web-edit','S',600,20,10,1),
    call('d','plan',null,'S',300,50,10,5),{kind:'agent',taskId:'old',preset:'web',type:'code',size:'S',bytes:1,tokens:50},
    ...['plan','execute','verify'].map(role=>call(role,role,'web','L',1000000,500,200,30))
  ];
  const report=calibrate(rows);
  assert.equal(report.groups.length,3);
  const web=report.groups.find(g=>g.preset==='web');
  assert.equal(web.count,6);
  assert.equal(web.measured,2);
  assert.deepEqual(web.actualUsd,{median:2.5,p90:3});
  const [a,b]=report.tasks;
  for(const field of ['quotedApiUsd','quotedCents']) {
    assert.deepEqual(web[field],{median:(a[field]+b[field])/2,p90:b[field]});
  }
  for(const role of ['plan','execute','verify']) assert.equal(report.tasks.find(t=>t.taskId===role).apiEquivalentUsd,1);
  const partial=report.groups.find(g=>!g.preset);
  assert.equal(partial.count,1);
  assert.equal(partial.measured,0);
  assert.equal(partial.quotedCents.median,null);
  const profile={input:200,cached:100,output:8,bytes:2600,n:2};
  assert.deepEqual(web.suggestedTokens,profile);
  assert.deepEqual(report.groups.find(g=>g.preset==='web-edit').suggestedTokens,
    {input:90,cached:25,output:5,bytes:600,n:1});
  assert.equal(report.tasks[0].quotedApiUsd,estimate({brief:'',files:[{size:200}],preset:'web'}).estApiUsd);
  const printed=formatCalibration(report);
  assert.ok(printed.includes('web') && printed.includes(JSON.stringify(profile)));
});

test('the generic fit uses the task multiplier on byte work only and leaves preset profiles out',()=>{
  const rows=[['document',100,220],['research',200,580],['code',500,9600]].flatMap(([type,bytes,tokens],i)=>
    ['execute','verify'].map(role=>({kind:'agent',role,issue:i+1,type,bytes,tokens:tokens/2,preset:i===2?'web':null})));
  rows.push({kind:'agent',role:'plan',issue:4,type:'code',bytes:1000,tokens:1});
  assert.deepEqual(calibrate(rows).suggested,{baseTokens:100,tokensPerByte:2});
});

test('a suggested profile can be pasted as whole token counts and a valid attachment byte count',()=>{
  const rows=[0,1].flatMap(i=>['execute','verify'].map(role=>{
    const extra=role==='execute'?i:0;
    return {kind:'agent',role,issue:i+1,preset:'web',bytes:600+i,
      breakdown:{input:50+extra,cachedInput:25+extra,output:2+extra}};
  }));
  const profile=calibrate(rows).groups[0].suggestedTokens;
  assert.deepEqual(profile,{input:101,cached:51,output:5,bytes:601,n:2});
});
