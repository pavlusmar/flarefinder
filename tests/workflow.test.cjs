// Exercise the Worker entry points and exact migration SQL without a live account.
const {test, before} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {buildSync} = require('esbuild');
const Module = require('node:module');
const root=path.resolve(__dirname,'..');
let worker;
before(()=>{
  const output=buildSync({entryPoints:[path.join(root,'src/index.ts')],bundle:true,format:'cjs',platform:'node',write:false}).outputFiles[0].text;
  const m=new Module();
  m._compile(output,'workflow.cjs');
  worker=m.exports.default;
});
function mockD1(sqlite) {
  class Statement {
    constructor(sql,args=[]){this.sql=sql;this.args=args;}
    bind(...args){return new Statement(this.sql,args);}
    run(){return {meta:{changes:sqlite.prepare(this.sql).run(...this.args).changes}};}
    first(){return sqlite.prepare(this.sql).get(...this.args)||null;}
    all(){return {results:sqlite.prepare(this.sql).all(...this.args)};}
  }
  return {prepare:sql=>new Statement(sql),batch(stmts){
    sqlite.exec('BEGIN');
    try {const result=stmts.map(s=>s.run());sqlite.exec('COMMIT');return result;}
    catch(error){sqlite.exec('ROLLBACK');throw error;}
  }};
}
const evidence=[
  {url:'https://example.test/product',title:'Subscription product',snippet:'Fixture offers a recurring subscription product.'},
  {url:'https://example.test/developer',title:'Developer documentation',snippet:'Fixture provides a documented customer API.'},
  {url:'https://investor.test/portfolio',title:'Investor thesis',snippet:'Fixture provides software to enterprise buyers.'}
];
function draft(n){return {claim_ledger:[{kind:'documented fact',claim:'Subscription product',support:[{id:'S1',quote:'recurring subscription product'}]}],digital_native:'yes',digital_native_reason:'Software [S1]',summary:'Draft '+n+' [S1]',
  customer_perspective:{mission:'',priorities:[{id:'P1',priority:'Serve subscribers',initiative:'customer API',basis:'inferred',evidence:'(S1, S2)',why_it_matters:'Recurring subscriptions [S1]'}]},
  technical_signals:['Customer API (S2)'],growth_signals:[],questions:['What changed?'],ai_signals:[],hiring_signals:[],
  recommended_stakeholders:[],cloudflare_opportunities:[],confidence:'medium'};}
function grade(strategy, gap=[]) {return {
  dimensions:{strategy,execution:15,economics:10,commercial:10,evidence:9,timing:8,limitations:4,discovery:4},
  criticalFailures:[],findings:{missedEvidence:[],unsupportedClaims:[],weakReasoning:[],missingConnections:[],technicalErrors:[],
    overlookedOpportunities:[],downgradeOrRemove:[],requiredRevisions:['Establish the customer-owned workload.'],followUpResearch:gap}};}
function setup(reviews,extra={}){
  const db=new DatabaseSync(':memory:'),messages=[],seen=[],analyses=[],stages=[];
  db.exec('PRAGMA foreign_keys=ON');
  for(const file of fs.readdirSync(path.join(root,'migrations')).sort()){
    if(file.startsWith('0004')){
      db.prepare('INSERT INTO companies(id,name,website,description) VALUES(?,?,?,?)').run('fixture','Fixture','https://example.test','Subscription developer platform');
      db.prepare("INSERT INTO research(company_id,status,researched_at,sources,summary) VALUES('fixture','complete','2025-05-01',?,'Prior report')").run(JSON.stringify(evidence));
    }
    db.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
  }
  const env={DB:mockD1(db),ADMIN_TOKEN:'test',SEARCH_API_KEY:'fake',RESEARCH_QUEUE:{send:async body=>messages.push(body)},
    AI:{run:async(model,input)=>{
      if(model.includes('clef')) return {answers:{digital_native:{value:'yes'}}};
      if(model.includes('qwen')){
        seen.push(JSON.parse(input.messages[1].content));
        const result=reviews.shift();return {response:result==='broken'?'bad json':JSON.stringify(result),usage:{prompt_tokens:30,completion_tokens:20}};
      }
      if(model.includes('8b-instruct'))return {response:JSON.stringify({queries:['partnerships']})};
      const system=input.messages[0].content;
      const payload=JSON.parse(input.messages[1].content);
      if(system.includes("Act as a business and strategy analyst.")){
        assert.equal(payload.capabilities,undefined);
        return {response:JSON.stringify({business_model:[{finding:"Subscriptions",source_ids:["S1"]}],execution_gaps:[],active_initiatives:[{initiative:"Customer API",source_ids:["S2"]}],unknowns:[]})};
      }
      if(system.includes("Decompose every material initiative")){
        assert.ok(payload.prior_ledgers["Business and execution"]);
        return {response:JSON.stringify({workloads:[{initiative:"Customer API",source_ids:["S2"]}],opportunity_candidates:[],rejected_candidates:[],unknowns:[]})};
      }
      if(system.includes("Act as a skeptical commercial strategist.")){
        assert.ok(payload.prior_ledgers["Workload and commercial fit"]);
        return {response:JSON.stringify({prioritized_opportunities:[],rejected_or_deferred:[{product:"CDN",reason:"No cacheable workload established",source_ids:["S2"]}],discovery_plan:[],corrections:[]})};
      }
      analyses.push(payload);
      return {choices:[{message:{content:JSON.stringify(draft(analyses.length))}}],usage:{prompt_tokens:50,completion_tokens:25}};
    }},...extra};
  const api=async(url,method='GET',body,auth=true)=>worker.fetch(new Request('https://worker.test/api/'+url,{
    method,headers:auth?{Authorization:'Bearer test'}:{},...(body?{body:JSON.stringify(body)}:{})}),env,{});
  const deliver=async(body,attempts=1)=>{
    let ack=false,retry=false;
    await worker.queue({messages:[{body,attempts,ack(){ack=true;},retry(){retry=true;}}]},env);
    assert.equal(retry,false,'Unexpected queue retry for '+JSON.stringify(body));assert.equal(ack,true);
  };
  const finish=async()=>{
    while(messages.length){
      assert.ok(stages.length<30,'Bound stage count');
      const msg=messages.shift();stages.push(db.prepare('SELECT stage FROM research').get().stage);
      await deliver(msg);
      // At-least-once delivery must not rerun an advanced or published stage.
      await deliver(msg);
    }
    return (await api('companies/fixture')).json();
  };
  return {db,messages,seen,analyses,stages,env,api,deliver,finish};
}
test('saved evidence is immutable across revisions and different analyst models; best version wins',async()=>{
  const x=setup([grade(15),grade(18),grade(13)],{QUALITY_THRESHOLD:'90',ANALYST_MODELS:'@cf/openai/gpt-oss-20b'});
  assert.equal((await x.api('research/fixture/reanalyze','POST',{},false)).status,401);
  assert.equal((await x.api('research/fixture/versions','GET',undefined,false)).status,401);
  assert.equal((await x.api('research/fixture/reanalyze','POST',{analyst_model:'unconfigured'})).status,400);
  assert.equal((await x.api('research/fixture/reanalyze','POST',{analyst_model:'@cf/openai/gpt-oss-20b'})).status,202);
  assert.equal((await (await x.api('research/fixture/reanalyze','POST')).json()).status,'already_queued');
  const row=await x.finish();
  assert.deepEqual(x.stages,['Load saved evidence','Reference retrieval','Strategic analysis','Independent evaluation','Revision','Independent evaluation','Revision','Independent evaluation','Report selection']);
  assert.equal(row.researched_at,'2025-05-01');
  assert.ok(row.analyzed_at);assert.equal(row.summary,'Draft 2 [S1]');
  assert.equal(row.quality.analyst_model,'@cf/openai/gpt-oss-20b');assert.equal(row.quality.selected_version,2);
  assert.equal(row.quality.status,'warning');assert.equal(row.quality.score,78);
  assert.deepEqual(x.seen.map(s=>s.dossier),[x.seen[0].dossier,x.seen[0].dossier,x.seen[0].dossier]);
  assert.equal(x.seen[0].report.technical_signals[0],'Customer API [S2]');
  assert.equal(x.seen[0].report.customer_perspective.priorities[0].evidence,'[S1] [S2]');
  assert.ok(x.seen[0].references.length);
  assert.match(x.analyses[1].feedback,/customer-owned workload/);
  const hist=(await (await x.api('research/fixture/versions')).json()).runs[0];
  assert.equal(hist.usage.search_calls,0);assert.equal(hist.usage.extract_calls,0);assert.equal(hist.versions.length,3);
  assert.deepEqual(hist.versions[1].report,x.seen[1].report);
  assert.equal(row.quality.warnings.length,1);
  assert.deepEqual(row.cloudflare_opportunities,x.seen[1].report.cloudflare_opportunities);
  assert.equal(x.db.prepare('SELECT summary FROM research_before_analysis_v4').get().summary,'Prior report');
  assert.equal(row.config,undefined);assert.equal(row.dossier,undefined);
});
test('saved-evidence ablation and evaluator outage publish an explicitly unevaluated version',async()=>{
  const x=setup(['broken']);
  await x.api('research/fixture/reanalyze','POST',{use_references:false});
  const row=await x.finish();
  assert.equal(row.status,'complete');assert.equal(row.quality.status,'unevaluated');assert.equal(row.quality.score,null);
  assert.equal(row.quality.revision_count,0);assert.deepEqual(x.seen[0].references,[]);
  assert.equal(row.quality.warnings.length,1);
});
test('fresh run can supplement evidence once and regrade competing versions on the identical dossier',async(t)=>{
  const x=setup([grade(9,['Verify new source material about the customer API.']),grade(12,['Check again.']),grade(20)],{QUALITY_THRESHOLD:'80'});
  let searches=0;
  t.mock.method(global,'fetch',async(url,init)=>{
    const input=JSON.parse(init.body);
    if(url.endsWith('/extract')) return Response.json({results:[]});
    searches++;
    if(input.search_depth==='basic') return Response.json({results:[{url:'https://example.test/additional',title:'Fixture launch',content:'Fixture launched an API.',raw_content:'A dated additional description of the API.'}]});
    return Response.json({results:evidence.map(s=>({...s,title:'Fixture '+s.title,content:'Fixture. '+s.snippet.repeat(3)}))});
  });
  await x.api('research/fixture','POST');
  const row=await x.finish();
  assert.equal(row.quality.status,'passed');
  assert.equal(row.quality.revision_count,1);assert.equal(x.stages.filter(s=>s==='Additional evidence').length,1);
  assert.equal(x.seen[1].dossier.sources.length,x.seen[0].dossier.sources.length+1);
  assert.deepEqual(x.seen[1].dossier,x.seen[2].dossier);
  const hist=(await (await x.api('research/fixture/versions')).json()).runs[0];
  assert.equal(searches,hist.usage.search_calls+hist.usage.follow_up_calls);
  assert.ok(hist.versions[0].usage.initial_evaluation);
  assert.equal(hist.usage.follow_up_calls,1);
});

test('v5 reasoning skills are checkpointed before synthesis, with immutable evidence and zero search calls',async()=>{
  const x=setup([grade(20)],{REASONING_PIPELINE:'v5',REVISION_LIMIT:'0'});
  assert.equal((await x.api('research/fixture/reanalyze','POST')).status,202);
  const row=await x.finish();
  assert.equal(row.status,'complete');
  assert.deepEqual(x.stages,['Load saved evidence','Reference retrieval','Business and execution','Workload and commercial fit','Commercial challenge','Strategic analysis','Independent evaluation','Report selection']);
  assert.deepEqual(Object.keys(x.analyses[0].reasoning_ledgers),['Business and execution','Workload and commercial fit','Commercial challenge']);
  const hist=(await (await x.api('research/fixture/versions')).json()).runs[0];
  assert.equal(hist.usage.search_calls,0);
  assert.equal(hist.usage.extract_calls,0);
  assert.equal(Object.keys(hist.usage.reasoning_usage).length,3);
  assert.deepEqual(x.analyses[0].dossier,x.seen[0].dossier);
  assert.equal(hist.usage.reasoning_ledgers["Commercial challenge"].rejected_or_deferred[0].product,"CDN");
});

test('V6 saved replay retains the published brief and checkpoints the failed evaluation',async()=>{
  const x=setup(['broken'],{REASONING_PIPELINE:'v6',REVISION_LIMIT:'0'});
  await x.api('research/fixture/reanalyze','POST');
  const row=await x.finish();
  assert.equal(row.summary,'Prior report');
  assert.equal(row.status,'failed');
  const run=(await (await x.api('research/fixture/versions')).json()).runs[0];
  assert.equal(run.stage,'Failed');
  assert.equal(run.quality.score,null);
  assert.equal(run.versions.length,1);
  assert.equal(run.usage.search_calls,0);
  assert.equal(run.usage.source_manifest.length,evidence.length);
  assert.equal(run.usage.calls.length,2);
  assert.equal(run.usage.calls[0].input_tokens+run.usage.calls[0].output_tokens,75);
  assert.equal(x.analyses.length,1);
  assert.equal(x.seen.length,1);
  assert.equal(x.seen[0].references,undefined);
  assert.ok(x.seen[0].dossier.sources.every(s=>s.excerpts.length));
  const route='research/fixture/versions/'+run.run_id+'/1/evaluate';
  const calls=[];
  x.env.AI.run=async(model,input)=>{
    calls.push(model);
    assert.ok(input.messages);
    if(calls.length===1) throw Object.assign(new Error('private response body'),{status:503});
    return {response:JSON.stringify(grade(20)),usage:{prompt_tokens:125,completion_tokens:45}};
  };
  assert.equal((await x.api(route,'POST',undefined,false)).status,401);
  assert.equal((await x.api(route,'POST')).status,202);
  assert.equal((await x.api(route,'POST')).status,409);
  const published=await x.finish();
  // The retry retains the original threshold. This grade falls below 85.
  assert.equal(published.status,'failed');
  assert.equal(calls.length,2);
  const history=(await (await x.api('research/fixture/versions')).json()).runs;
  assert.deepEqual(history[0].versions[0].report,run.versions[0].report);
  assert.equal(history[0].versions[0].usage.evaluator.input_tokens,125);
  assert.deepEqual(history[1].versions,run.versions);
  assert.doesNotMatch(JSON.stringify(history),/private response body/);
  assert.equal(history[0].versions[0].usage.evaluator_failures[0].status,503);
  x.env.AI.run=async()=>({response:JSON.stringify({...grade(20),dimensions:{strategy:20,execution:20,economics:15,commercial:15,evidence:10,timing:10,limitations:5,discovery:5}})});
  assert.equal((await x.api('research/fixture/versions/'+history[0].run_id+'/1/evaluate','POST')).status,202);
  const passed=await x.finish();
  assert.equal(passed.status,'complete');
  assert.equal(passed.quality.status,'passed');
  const pursuit=JSON.parse(passed.sources)[0].pursuit_score;
  assert.equal(pursuit.model,'evidence-rules-v2');
  assert.equal(pursuit.readiness.total,0);
  assert.deepEqual(passed.summary,run.versions[0].report.summary);
  assert.equal((await x.api(route,'POST')).status,202);
  const archived=await x.finish();
  assert.equal(archived.stage,passed.stage);
  assert.equal(archived.quality.run_id,passed.quality.run_id);
  assert.equal(archived.summary,passed.summary);
  x.db.prepare("UPDATE analysis_versions SET report=json_set(report,'$.summary','tampered') WHERE run_id=?").run(run.run_id);
  assert.equal((await x.api(route,'POST')).status,409);
});

test('9fin frozen evidence exercises the compact requests and documented GLM request shape',async()=>{
  const fixed=require('./fixtures/9fin-fixed.json'), candidate=require('./experiments/sample-q.json');
  const requests=[];
  const x=setup([],{REASONING_PIPELINE:'v6',REVISION_LIMIT:'0',EVALUATION_MODEL:'@cf/zai-org/glm-4.7-flash'});
  x.db.prepare('UPDATE companies SET name=?').run(fixed.company);
  x.db.prepare('UPDATE research SET sources=?').run(JSON.stringify(fixed.sources));
  const raw=structuredClone(candidate);
  raw.claim_ledger=[{kind:'stated ambition',claim:'Shared model components are a hiring remit.',support:[{id:'S3',quote:'reusable components for serving models'}]}];
  const opp=raw.cloudflare_opportunities[0];
  opp.product='AI Gateway';opp.pillar='Protect';
  raw.cloudflare_opportunities.push({...opp,product:'Cloudflare Access',evidence:'Credit research product [S2]'});
  x.env.AI.run=async(model,input)=>{
    requests.push({model,chars:input.messages.reduce((sum,m)=>sum+m.content.length,0)});
    const payload=JSON.parse(input.messages[1].content);
    if(model.includes('glm')){
      assert.equal(input.prompt,undefined);
      assert.equal(input.max_completion_tokens,2600);
      assert.equal(payload.references,undefined);
      assert.deepEqual(payload.report.cloudflare_opportunities.map(o=>o.pillar),['Build']);
      const retained=payload.report.cloudflare_opportunities[0];
      assert.deepEqual(retained.source_ids,['S2','S3']);
      assert.match(retained.limitations,/existing gateway|internal traces/i);
      assert.match(retained.success_metric,/attributable/i);
      assert.ok(payload.report.customer_perspective.priorities.some(p=>p.id===retained.priority_id));
      assert.match(retained.discovery_question,/decision/i);
      assert.equal(payload.report.claim_ledger[0].support[0].id,'S3');
      assert.ok(payload.report.challenger_corrections.some(i=>i.includes('Cloudflare Access')));
      throw Object.assign(new Error('daily neuron quota'),{status:429});
    }
    assert.deepEqual(payload.sources.map(s=>s.id),fixed.sources.map(s=>s.id));
    return {response:JSON.stringify(raw)};
  };
  await x.api('research/fixture/reanalyze','POST');
  const row=await x.finish();
  assert.equal(requests.length,2);
  assert.ok(requests[0].chars<18000 && requests[1].chars<24000);
  assert.equal(row.status,'failed'); assert.match(row.error,/quota/);
  assert.ok(x.db.prepare('SELECT until_utc FROM inference_pause').get().until_utc);
  assert.equal(x.db.prepare('SELECT count(*) n FROM evaluation_checkpoints').get().n,1);
  assert.equal(x.db.prepare('SELECT dossier FROM analysis_runs').get().dossier.includes(fixed.sources[0].snippet),true);
  console.log('Frozen 9fin request characters',JSON.stringify(requests));
});

test('budget stops before dispatch and resumes from the saved stage',async()=>{
  const x=setup(['broken'],{REASONING_PIPELINE:'v6',RUN_TOKEN_BUDGET:'1'});
  await x.api('research/fixture/reanalyze','POST');
  const row=await x.finish();
  assert.equal(x.analyses.length,0);
  assert.match(row.error,/budget/);
  const run=x.db.prepare('SELECT * FROM analysis_runs').get();
  assert.equal(JSON.parse(run.usage).stopped.stage,'Strategic analysis');
  assert.ok(run.dossier);
  x.env.RUN_TOKEN_BUDGET='39000';
  assert.equal((await x.api('research/fixture/runs/'+run.run_id+'/resume','POST')).status,202);
  await x.finish();
  assert.equal(x.analyses.length,1);
  assert.equal(x.db.prepare('SELECT count(*) n FROM analysis_runs').get().n,1);
});

test('lost broker send is repaired for an explicitly submitted run, and duplicate recovery is harmless',async()=>{
  const x=setup(['broken'],{REASONING_PIPELINE:'v6',REVISION_LIMIT:'0'});
  const send=x.env.RESEARCH_QUEUE.send;
  x.env.RESEARCH_QUEUE.send=async()=>{throw Error('broker unavailable')};
  await x.api('research/fixture/reanalyze','POST');
  assert.equal(x.messages.length,0);
  x.db.prepare("UPDATE research SET updated_at=datetime('now','-20 minutes')").run();
  x.env.RESEARCH_QUEUE.send=send;
  await worker.scheduled({},x.env);await worker.scheduled({},x.env);
  await x.finish();
  assert.equal(x.analyses.length,1);
  assert.equal(x.db.prepare('SELECT count(*) n FROM analysis_versions').get().n,1);
  const raw=x.db.prepare('SELECT * FROM analyst_checkpoints').get();
  assert.equal(JSON.parse(raw.response).summary,'Draft 1 [S1]');
  assert.equal(raw.evidence_hash.length,64);
});
test('read-only recovery retains legacy evidence, blocks an invalid retry and preserves the original version',async()=>{
  const x=setup(['broken'],{REASONING_PIPELINE:'v6',REVISION_LIMIT:'0'});
  await x.api('research/fixture/reanalyze','POST');await x.finish();
  const row=x.db.prepare('SELECT * FROM analysis_versions').get(),r=JSON.parse(row.report);
  r.hiring_signals=[{role:'Engineer',evidence:'S2'}];
  r.customer_perspective.priorities[0].evidence='';
  r.validation_issues=['Hiring signal 1 has no source identifier.','Priority 1 has no source identifier.'];
  x.db.prepare("UPDATE analysis_versions SET report=?,usage='{}'").run(JSON.stringify(r));
  const prefix='research/fixture/versions/'+row.run_id+'/1/';
  const recovery=await (await x.api(prefix+'recovery')).json();
  assert.equal(recovery.changes[0].after,'[S2]');
  assert.deepEqual(recovery.remaining,['Priority 1 has no source identifier.']);
  assert.equal((await x.api(prefix+'evaluate','POST')).status,409);
  assert.equal(x.messages.length,0);
  assert.equal(x.db.prepare('SELECT report FROM analysis_versions').get().report,JSON.stringify(r));
});
test('oversized Unicode reviewer request stops before the provider, preserving the candidate',async()=>{
  const x=setup([],{REASONING_PIPELINE:'v6',REVISION_LIMIT:'0'});
  const candidate=draft(1);candidate.summary='地'.repeat(18000)+' [S1]';
  let calls=0;
  x.env.AI.run=async()=>{calls++;return {response:JSON.stringify(candidate)}};
  await x.api('research/fixture/reanalyze','POST');await x.finish();
  assert.equal(calls,1);
  const row=x.db.prepare('SELECT usage,evaluation FROM analysis_versions').get();
  assert.equal(JSON.parse(row.usage).evaluator_failures[0].dispatched,false);
  assert.match(JSON.parse(row.evaluation).error,/input-limit/);
});
test('maintenance cannot delete the 192 account territory or stored history',async()=>{
  const x=setup(['broken'],{REASONING_PIPELINE:'v6'});
  for(let i=1;i<192;i++) x.db.prepare('INSERT INTO companies(id,name) VALUES(?,?)').run('c'+i,'Company '+i);
  await x.api('research/fixture/reanalyze','POST');await x.finish();
  for(const route of ['sync-curated','cleanup-excluded']) assert.equal((await x.api(route,'POST',{confirm:true})).status,410);
  assert.equal(x.db.prepare('SELECT count(*) n FROM companies').get().n,192);
  assert.equal(x.db.prepare('SELECT count(*) n FROM analysis_versions').get().n,1);
  const status=await (await x.api('research-status')).json();
  assert.equal(status[0].sources,undefined);assert.equal(status[0].status,'failed');
});

test('buyer signals: queued extraction persists five distinct developments and ranks observed fit without changing research',async()=>{
 const x=setup([]);
 const fixtures=[
 ['Product platform','platform',3,'Fixture launched a self-service developer API for external builders.'],
 ['Real-time delivery','realtime',2,'Fixture is implementing interactive voice delivery for customer applications.'],
 ['Enterprise expansion','enterprise',2,'Fixture is building enterprise deployment controls for its customers.'],
 ['Agent orchestration','agents',2,'Fixture is implementing shared agent execution and orchestration.'],
 ['Distributed infrastructure','distributed',1,'Fixture plans to expand regional infrastructure for international customers.']
 ];
 const sources=fixtures.map((f,i)=>({url:'https://example.test/signal'+i,title:f[0],snippet:f[3]}));
 x.db.prepare('UPDATE research SET sources=? WHERE company_id=?').run(JSON.stringify(sources),'fixture');
 let calls=0;
 x.env.AI.run=async(model,input)=>{calls++;assert.equal(JSON.parse(input.messages[1].content).sources.length,5);return {response:JSON.stringify({signals:fixtures.map((f,i)=>({source_id:'S'+(i+1),type:f[0],criterion:f[1],maturity:f[2],development:f[3],excerpt:f[3],question:'Which implementation decision remains open?'}))}),usage:{prompt_tokens:100,completion_tokens:100}}};
 const route='research/fixture/buyer-signals';
 assert.equal((await x.api(route,'POST')).status,202);
 assert.equal((await x.api(route)).status,200);
 const msg=x.messages.shift();await x.deliver(msg);await x.deliver(msg);
 const result=await (await x.api(route)).json();
 assert.equal(result.status,'complete');assert.equal(result.signals.length,5);assert.equal(result.fit_score,10);assert.equal(result.criteria.length,6);assert.equal(result.criteria.find(c=>c.key==='data').score,0);assert.equal(calls,1);
 assert.equal(x.db.prepare('SELECT summary FROM research').get().summary,'Prior report');
});
