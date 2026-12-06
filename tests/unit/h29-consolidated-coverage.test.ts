import test from 'node:test';
import assert from 'node:assert/strict';
import {abstentionReasons,consolidateCoverage,consolidatedFields,CONSOLIDATED_COVERAGE_SCHEMA} from '../../scripts/clinics/consolidated-coverage.ts';
import {coverageExpected,coverageInputs,runSyntheticCoverage,summarizeSyntheticCoverage} from '../../scripts/clinics/synthetic-coverage.ts';
import {applyRunAbstention,type SimulationResult} from '../../scripts/clinics/simulate-clinic.ts';
import type {BatchClinic} from '../../scripts/clinics/simulate-clinic-batch.ts';

const result=(slug:string,patch:Partial<SimulationResult>={}):SimulationResult=>({slug,sources:[],phone:{action:'keep',current:'2222-1111',candidates:[],reason:'no_usable_evidence'},
 socialCandidates:[],socialReviews:{},identityReviews:{},...patch});
const input=(target:string,patch:Partial<BatchClinic>={}):BatchClinic=>({target,now:new Date('2026-11-29T12:00:00Z'),requests:[],allowedUrls:new Set(),currentPhone:{current:'2222-1111'},...patch});

test('H29.1 the synthetic scenario matches its hand-derived oracle for every field',async()=>{
 const run=await runSyntheticCoverage();
 const summary=summarizeSyntheticCoverage(run);
 assert.equal(summary.pass,true,JSON.stringify(summary.checks));
 assert.deepEqual(Object.keys(summary.report.fields),[...consolidatedFields]);
 assert.deepEqual(Object.keys(coverageExpected),[...consolidatedFields]);
 assert.equal(summary.report.schemaVersion,CONSOLIDATED_COVERAGE_SCHEMA);
 assert.equal(summary.report.clinicCount,coverageInputs.length);
});

test('H29.1 every row partitions its planned slots and its universe; nothing is counted twice or dropped',async()=>{
 const {report}=await runSyntheticCoverage();
 for(const [field,row] of Object.entries(report.fields)){
  const parts=row.missingDecision+Object.values(row.outcomes).reduce((a,b)=>a+b,0);
  assert.equal(row.planned,parts,field);
  assert.equal(row.planned+row.notPlanned,row.universe,field);
  assert.equal(Object.values(row.abstentionReasons).reduce((a,b)=>a+b,0),row.outcomes.abstentions,field);
  assert.deepEqual(row.candidateRate,{numerator:row.outcomes.candidates,denominator:row.planned,ratio:row.planned?Math.round(row.outcomes.candidates/row.planned*10000)/10000:null},field);
 }
 // Clinic-unit totals equal the sum of the clinic-unit rows only; weekday and date rows keep their own denominators.
 const clinicRows=Object.entries(report.fields).filter(([,r])=>r.unit==='clinic').map(([,r])=>r);
 assert.equal(report.clinicFieldTotals.planned,clinicRows.reduce((n,r)=>n+r.planned,0));
 assert.equal(report.fields.horario.unit,'weekday');
 assert.equal(report.fields.horario.universe,7*coverageInputs.length);
});

test('H29.1 agreements, conflicts and protected decisions are not recovery; abstentions are never candidates',()=>{
 const inputs=[input('a',{currentSocials:{facebook:{current:''}}}),input('b',{currentSocials:{facebook:{current:''}}}),input('c',{currentSocials:{facebook:{current:'x'}}}),input('d',{currentSocials:{facebook:{current:''}}}),input('e',{currentSocials:{facebook:{current:''}}})];
 const fb=(reason:string,action:'keep'|'review',n:number)=>result('?',{socialReviews:{facebook:{current:'',action,reason,candidates:Array(n).fill('v'),scope:'candidate_only'} as never}});
 const results=[['a','review','social_review_required',1],['b','review','conflict',2],['c','keep','agrees',1],['d','review','protected_decision',1],['e','keep','retired_value',0]]
  .map(([slug,action,reason,n])=>({...fb(reason as string,action as 'keep',n as number),slug:slug as string}));
 const row=consolidateCoverage(inputs,results).fields.facebook;
 assert.deepEqual(row.outcomes,{candidates:1,agreements:1,conflicts:1,protectedDecisions:1,abstentions:1,negativeFindings:0}); // H34: schema 2 adds negativeFindings
 assert.equal(row.abstentionReasons.retired_value,1);
 assert.equal(row.candidateRate.ratio,0.2);
});

test('H29.1 a planned field with no decision is a defect (missingDecision), not an abstention; an unplanned decision is refused',()=>{
 const one=consolidateCoverage([input('a',{currentSocials:{instagram:{current:''}}})],[result('a')]).fields.instagram;
 assert.deepEqual([one.planned,one.missingDecision,one.outcomes.abstentions],[1,1,0]);
 assert.throws(()=>consolidateCoverage([input('a')],[result('a',{socialReviews:{instagram:{current:'',action:'keep',reason:'no_usable_evidence',candidates:[],scope:'candidate_only'} as never}})]),/unplanned_field_decision/);
 assert.throws(()=>consolidateCoverage([input('a')],[]),/batch_result_mismatch/);
 assert.throws(()=>consolidateCoverage([input('a')],[result('b')]),/batch_result_mismatch/);
});

test('H29.1 unknown reason codes are bucketed as other and never echoed into the report',()=>{
 const report=consolidateCoverage([input('a')],[result('a',{phone:{action:'keep',current:'2222-1111',candidates:[],reason:'SECRET_VALUE_https://x.example.org/a' as never}})]);
 assert.equal(report.fields.telefono1.abstentionReasons.other,1);
 assert.equal(JSON.stringify(report).includes('SECRET_VALUE'),false);
 assert.deepEqual(Object.keys(report.fields.telefono1.abstentionReasons),[...abstentionReasons]);
});

test('H29.1 an interrupted run turns phone proposals into abstentions and is visible; no proposal is counted afterwards',()=>{
 const proposed=result('a',{phone:{action:'propose',current:'2222-1111',candidates:['2222-9999'],reason:'single_candidate'}});
 const before=consolidateCoverage([input('a')],[proposed]).fields.telefono1;
 assert.deepEqual([before.proposals,before.outcomes.candidates],[1,1]);
 const stalled=applyRunAbstention(proposed,{transportStalled:true});
 const after=consolidateCoverage([input('a')],[stalled]);
 assert.deepEqual([after.fields.telefono1.proposals,after.fields.telefono1.outcomes.candidates,after.fields.telefono1.abstentionReasons.run_interrupted],[0,0,1]);
 assert.equal(after.runStatus,'transport_stalled');
 assert.equal(after.clinicsWithAnyCandidate,0);
});

test('H29.1 the report holds fixed names and integers only: no slugs, hosts, values or markers, and no verification claim',async()=>{
 const {report}=await runSyntheticCoverage();
 const text=JSON.stringify(report);
 for(const forbidden of ['cov-','example.org','2222-','8888-','Calle','@','http','PRIVATE','San Jos'])assert.equal(text.includes(forbidden),false,forbidden);
 assert.equal(report.verifiedFacts,'not_evaluated');
 assert.equal(report.realPrecision,'not_evaluated');
 assert.equal(report.scope,'candidate_only');
 assert.equal(JSON.stringify(Object.keys(report).sort()),JSON.stringify(['clinicCount','clinicFieldTotals','clinicsWithAnyCandidate','fields','realPrecision','runStatus','schemaVersion','scope','verifiedFacts']));
 // Only phones may ever be proposed.
 for(const [field,row] of Object.entries(report.fields))if(field!=='telefono1')assert.equal(row.proposals,0,field);
});

test('H29.1 an empty schedule review means unplanned weekdays, never closed days',()=>{
 const report=consolidateCoverage([input('a'),input('b')],[result('a'),result('b')]);
 assert.deepEqual([report.fields.horario.planned,report.fields.horario.notPlanned,report.fields.horario.universe],[0,14,14]);
 assert.equal(report.fields.horario.candidateRate.ratio,null);
});
