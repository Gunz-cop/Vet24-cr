import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyntheticSimulation, evaluateSyntheticCase, scenarios, summarizeSyntheticSimulation } from '../../scripts/clinics/synthetic-simulation.ts';
test('thirty-two synthetic acquisition/identity/reconciliation scenarios are deterministic',async()=>{
  const a=await runSyntheticSimulation(),b=await runSyntheticSimulation();
  assert.deepEqual(a,b);assert.equal(a.caseCount,32);assert.equal(a.passed,32);
  assert.ok(!JSON.stringify(a).includes('PRIVATE_SYNTHETIC_MARKER'));
  assert.equal(a.cases.find(c=>c.name==='inaccessible')?.calls,1);
  assert.equal(a.cases.find(c=>c.name==='other_branch')?.result.socialCandidates.length,0);
  assert.equal(a.cases.find(c=>c.name==='branch_contact')?.result.socialCandidates[0]?.status,'unverified');
});

test('H27.1 metrics distinguish accepted targets, wrong branches and abstentions',async()=>{
 const r=await runSyntheticSimulation();
 assert.deepEqual(r.metrics,{requestedSources:37,acceptedTarget:26,falseMatch:0,acceptedUnknown:0,withheldTarget:4,withheldOtherBranch:2,withheldUnknown:5,
  transportCalls:36,unexpectedCalls:0,phone:{keep:25,propose:2,review:5},noUsableEvidence:11,socialReviews:{keep:3,review:3},websiteReviews:{keep:4,review:2},identityReviews:{keep:4,review:4}});
 assert.equal(r.cases.find(c=>c.name==='self_corroborating_phone')?.result.phone.reason,'identity_unresolved');
 assert.equal(r.cases.find(c=>c.name==='candidate_only')?.result.socialCandidates.length,0);
});
test('H27.1 oracle fails on otherwise correct decisions with wrong values, identity or requests',async()=>{
 const r=await runSyntheticSimulation(),s=scenarios[0],c=r.cases[0];
 assert.ok(Object.values(evaluateSyntheticCase(s,c.result,c.calls,0)).every(Boolean));
 assert.equal(evaluateSyntheticCase(s,c.result,c.calls,1).transport,false);
 assert.equal(evaluateSyntheticCase(s,c.result,c.calls+1,0).transport,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,phone:{...c.result.phone,candidates:['2222-9999']}},c.calls,0).reconciliation,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,sources:c.result.sources.map(x=>({...x,identity:'ambiguous'}))},c.calls,0).identity,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,sources:c.result.sources.map(x=>({...x,code:'inaccessible'}))},c.calls,0).acquisition,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,socialCandidates:[]},c.calls,0).social,false);
});
test('H27.1 public synthetic report exports only fixture codes and counts',async()=>{
 const report=summarizeSyntheticSimulation(await runSyntheticSimulation());
 assert.equal(report.schemaVersion,6);
 const text=JSON.stringify(report);
 assert.doesNotMatch(text,/https?:|2222-|PRIVATE_SYNTHETIC_MARKER|sourceId|retryAt|fixture-a/);
 assert.equal(report.cases.length,32);
 assert.ok(report.cases.every(c=>c.pass&&Object.values(c.checks).every(Boolean)));
});

test('H27.2 social profiles are reconciled only against explicit baselines and never proposed for publication',async()=>{
 const r=await runSyntheticSimulation();
 assert.deepEqual(r.cases.find(c=>c.name==='branch_contact')?.result.socialReviews,{});
 const mixed=r.cases.find(c=>c.name==='social_agrees_and_new')!;
 assert.equal(mixed.result.socialReviews.facebook?.reason,'agrees');
 assert.equal(mixed.result.socialReviews.instagram?.reason,'profile_review_required');
 assert.equal(mixed.result.socialReviews.instagram?.action,'review');
 assert.equal(r.cases.find(c=>c.name==='social_conflict')?.result.socialReviews.facebook?.reason,'conflict');
 assert.equal(r.cases.find(c=>c.name==='social_retired')?.result.socialReviews.facebook?.reason,'retired_value');
 assert.equal(r.cases.find(c=>c.name==='social_insufficient_identity')?.result.socialReviews.facebook?.reason,'identity_unresolved');
 assert.ok(r.cases.flatMap(c=>Object.values(c.result.socialReviews)).every(x=>x.scope==='candidate_only'&&(x.action==='keep'||x.action==='review')));
 const index=r.cases.indexOf(mixed);
 assert.equal(evaluateSyntheticCase(scenarios[index],{...mixed.result,socialReviews:{}},mixed.calls,0).social,false);
});

test('H27.3 website reconciliation distinguishes designation, retirement, redirects and independent identity',async()=>{
 const r=await runSyntheticSimulation();
 assert.equal(r.cases.find(c=>c.name==='branch_contact')?.result.websiteReview,undefined);
 for(const [name,reason] of [['website_new','website_review_required'],['website_source_not_designated','no_usable_evidence'],['website_retired_host','retired_value'],['website_redirect','no_usable_evidence'],['website_self_anchor','identity_unresolved']]){
  assert.equal(r.cases.find(c=>c.name===name)?.result.websiteReview?.reason,reason);
 }
 const c=r.cases.find(c=>c.name==='website_new')!;
 assert.equal(c.result.websiteReview?.scope,'candidate_only');
 assert.equal(evaluateSyntheticCase(scenarios[r.cases.indexOf(c)],{...c.result,websiteReview:undefined},c.calls,0).website,false);
});

test('H27.4 identity changes remain review-only, with independent anchors for each field',async()=>{
 const r=await runSyntheticSimulation();
 assert.deepEqual(r.cases.find(c=>c.name==='branch_contact')?.result.identityReviews,{});
 const c=r.cases.find(c=>c.name==='identity_name_change')!;
 assert.equal(c.result.identityReviews.nombre?.reason,'protected_decision');
 assert.equal(c.result.identityReviews.zona?.reason,'agrees');
 assert.equal(c.result.identityReviews.direccion?.reason,'agrees');
 assert.equal(r.cases.find(c=>c.name==='identity_address_change')?.result.identityReviews.direccion?.reason,'protected_decision');
 assert.equal(r.cases.find(c=>c.name==='identity_address_self_anchor')?.result.identityReviews.direccion?.reason,'identity_unresolved');
 assert.equal(r.cases.find(c=>c.name==='identity_other_branch')?.result.identityReviews.nombre?.reason,'no_usable_evidence');
 assert.equal(r.cases.find(c=>c.name==='identity_zone_conflict')?.result.identityReviews.zona?.reason,'conflict');
 assert.ok(r.cases.flatMap(c=>Object.values(c.result.identityReviews)).every(v=>v.scope==='candidate_only'));
 assert.equal(evaluateSyntheticCase(scenarios[r.cases.indexOf(c)],{...c.result,identityReviews:{}},c.calls,0).identityFields,false);
 const exported=JSON.stringify(summarizeSyntheticSimulation(r));
 assert.doesNotMatch(exported,/Veterinaria A Renovada|Calle Nueva A|Zona Nueva A|Zona Alterna A/);
});

test('H28.2c six audit regressions verify exact candidates, decisions and concern signals',async()=>{
 const r=await runSyntheticSimulation(),cases=r.cases.filter(c=>c.name.startsWith('audit_'));
 assert.equal(cases.length,6);assert.ok(cases.every(c=>c.pass));
 assert.equal(cases[0].result.socialReviews.facebook?.reason,'retired_value');
 assert.equal(cases[1].result.websiteReview?.reason,'retired_value');
 assert.equal(cases[2].result.identityReviews.direccion?.reason,'retired_value');
 for(const c of cases.slice(3)){
  assert.equal(c.result.phone.action,'review');
  assert.doesNotMatch(JSON.stringify(c.result),/2222-4444/);
 }
 const c=cases[4],index=r.cases.indexOf(c);
 const weakened={...c.result,sources:c.result.sources.map(s=>({...s,targetPhoneConcern:undefined}))};
 assert.equal(evaluateSyntheticCase(scenarios[index],weakened,c.calls,0).acquisition,false);
});
