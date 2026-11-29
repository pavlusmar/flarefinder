import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkedClaims,evidenceLedger,evidenceManifest} from '../src/analysis/ledger.ts';

test('typed claims require verbatim support from the specified source',()=>{
  const {sources}=JSON.parse(readFileSync(new URL('fixtures/9fin-fixed.json',import.meta.url)));
  const quote='reusable components for serving models';
  const issues=[];
  const claims=checkedClaims([
    {kind:'stated ambition',claim:'Shared tooling remit',support:[{id:'S3',quote}]},
    {kind:'documented fact',claim:'Runs Vendor X',support:[{id:'S3',quote:'Deployed Vendor X'}]},
    {kind:'inference',claim:'Wrong source',support:[{id:'S1',quote}]},
    {kind:'unknown',claim:'Current provider',support:[]}
  ],sources,issues);
  assert.deepEqual(claims.map(c=>c.kind),['stated ambition','unknown']);
  assert.equal(issues.length,2);
});

test('selective retrieval preserves source identity, numeric literals and late relevant excerpts',()=>{
  const fixtures=JSON.parse(readFileSync(new URL('fixtures/held-out-dossiers.json',import.meta.url)));
  for(const {sources} of fixtures) {
    const expanded=sources.map(s=>({...s,snippet:'Routine background statement. '.repeat(500)+s.snippet}));
    const last=sources.at(-1);
    const ledger=evidenceLedger(expanded,3000,{signal:last.snippet+' ['+last.id+']'});
    assert.equal(ledger[0].id,last.id);
    assert.ok(ledger[0].excerpts.some(q=>last.snippet.includes(q)));
    assert.ok(JSON.stringify(ledger).length<=3000);
    for(const row of ledger) for(const quote of row.excerpts) assert.ok(expanded[Number(row.id.slice(1))-1].snippet.includes(quote));
  }
  const ledger=evidenceLedger(fixtures[0].sources,3000);
  assert.ok(ledger[0].excerpts.some(q=>q.includes('USD 0.50')));
});

test('a changed source can be identified without invalidating every source identity',async()=>{
  const {sources}=JSON.parse(readFileSync(new URL('fixtures/9fin-fixed.json',import.meta.url)));
  const before=await evidenceManifest(sources);
  const updated=structuredClone(sources);
  updated[1].snippet+=' Subsequent clarification.';
  const after=await evidenceManifest(updated);
  assert.deepEqual(after.filter((s,i)=>s.hash!==before[i].hash).map(s=>s.id),['S2']);
});
test('hiring qualifications with a genuine quotation do not substantiate a deployment',()=>{
  const quote='Experience with platform X is a preferred qualification.';
  const issues=[];
  assert.deepEqual(checkedClaims([{kind:'documented fact',claim:'The company uses platform X.',support:[{id:'S1',quote}]}],[{title:'Hiring',snippet:quote,url:'https://example.test/job'}],issues),[]);
  assert.match(issues[0],/cannot establish deployment/);
});
