const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const {buildSync}=require('esbuild');
const base=path.join(__dirname,'../src');
const source=fs.readFileSync(path.join(base,'index.ts'),'utf8');
const exportsForTest=['evidenceOf','workersModelOutput','failureKind','scoreCompactReport','allowedAnalysts'];
const output=buildSync({stdin:{contents:source+'\nexport {'+exportsForTest.join(',')+'};',resolveDir:base,loader:'ts'},platform:'node',bundle:true,format:'cjs',write:false});
const m=new Module();m._compile(output.outputFiles[0].text,'audit-test.cjs');
const {evidenceOf,workersModelOutput,failureKind,scoreCompactReport,allowedAnalysts}=m.exports;
test('incident citation shapes preserve only explicitly supplied IDs',()=>{
  for(const id of ['S1','S2','S4','S10']) assert.equal(evidenceOf({evidence:id}),'['+id+']');
  assert.equal(evidenceOf({evidence:{text:'A claim',source_ids:['S3']}}),'A claim [S3]');
  assert.equal(evidenceOf({evidence:'',initiative:'Similar words [S7]'}),'');
});
test('provider distinguishes completion truncation, absent content, context limit and upstream failure',async()=>{
  const run=r=>workersModelOutput({AI:{run:async()=>r}},'test','system','user',500);
  for(const [r,kind] of [[{choices:[{finish_reason:'length'}]},'output-truncated'],[{choices:[{finish_reason:'stop',message:{content:null}}]},'missing-content']]) {
    await assert.rejects(run(r),e=>failureKind(e)===kind);
  }
  assert.equal((await run({result:{choices:[{message:{content:[{type:'text',text:'{}'}]}}]}})).text,'{}');
  assert.equal(failureKind(Error('context window exceeded')),'input-limit');
  assert.equal(failureKind(Error('HTTP 503')),'upstream');
});
test('only configured analyst alternatives are selectable',()=>{
  const llama='@cf/meta/llama-3.3-70b-instruct-fp8-fast';
  assert.deepEqual(allowedAnalysts({ANALYST_MODELS:llama}),['@cf/openai/gpt-oss-120b',llama]);
});
test('all IGNITE quadrants reachable using independent scale and buyer evidence at unchanged thresholds',()=>{
  const ui=fs.readFileSync(path.join(base,'../public/app.js'),'utf8');
  const quadrant=Function('return '+ui.match(/function igniteQuadrant\([^}]+}/)[0])();
  for(const high of [true,false]) for(const ready of [true,false]){
    const company={name:'Example',website:'https://example.test',employees:high?'500':null,funding_usd:high?10:null};
    const baseText='Our product launched on 2026-11-01.';
    const buy=' We need to reduce retry failures. This blocks our releases. Our pilot of Workers met our acceptance criteria. We issued an RFP. Our selection deadline is 2026-12-01. Jane Doe is the decision owner. Our project budget was approved.';
    const sources=[{title:'Example',url:company.website,snippet:baseText+(ready?buy:'')},{title:'Example revenue',url:'https://independent.test/a',snippet:'Example revenue was USD 10 million. It expanded on 2026-10-01.'}];
    const report={summary:'Software [S1]',digital_native:high?'yes':'uncertain',digital_native_reason:'Software [S1]',growth_signals:high?['Launch [S1]','Expansion [S2]']:[],technical_signals:['Runtime [S1]'],cloudflare_opportunities:[{product:'Workers',pillar:'Build',source_ids:['S1'],evidence:'[S1]'}],recommended_stakeholders:[{name:'Jane Doe',signals:['[S1]']}]};
    const score=scoreCompactReport(company,report,sources,'2026-11-28');
    assert.equal(score.readiness.total,ready?100:15);
    assert.equal(quadrant(score.total,score.readiness.total), high?(ready?'Pursue':'Develop'):(ready?'Activate':'Nurture'));
  }
});
