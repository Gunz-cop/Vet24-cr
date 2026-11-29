import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEvidence } from '../../src/lib/clinic-evidence.ts';
import { candidateObservations, reviewEvidenceField } from '../../scripts/clinics/evidence-observations.ts';
import { planFieldReview } from '../../scripts/clinics/field-review.ts';

const now=new Date('2026-11-29T12:00:00Z');
const observedAt='2026-11-01T12:00:00Z';
const source={id:'s1',kind:'official_site',url:'https://clinic.example/contacto',consultedAt:observedAt,capturedBy:'operator',
 scope:'branch',branchSlug:'sede',provenanceId:'original',reuse:'public_fact',access:'available'};
const fact={field:'telefono1',value:'2222-1234',status:'confirmed',confidence:'high',sources:['s1'],observedAt,reviewBy:'2026-12-01'};
const v2={schemaVersion:2,slug:'sede',observedAt,identity:{},sources:[source],facts:[fact],conflicts:[],checks:[],pending:[]};
function observations(raw:unknown,field='telefono1') {
  const parsed=parseEvidence(raw,'sede');
  assert.ok(parsed.success);
  return candidateObservations(parsed.data,field,now);
}
test('lee v1 sin convertirla en confirmación',()=>{
  const v1={schemaVersion:1,slug:'sede',observedAt,fuentes:[{url:'https://clinic.example',tipo:'web'}],
    facts:[{field:'telefono1',value:'2222-1234',confidence:'high',references:[0]}],conflicts:[]};
  assert.deepEqual(observations(v1),[]);
});
test('lee v2 F1 sin alcance explícito, pero no la promueve',()=>{
  const {scope,branchSlug,provenanceId,reuse,access,...old}=source;
  assert.deepEqual(observations({...v2,sources:[old]}),[]);
});
test('rechaza sede cruzada, referencia desconocida y campos extra',()=>{
  assert.equal(parseEvidence({...v2,sources:[{...source,branchSlug:'otra'}]},'sede').success,false);
  assert.equal(parseEvidence({...v2,facts:[{...fact,sources:['no-existe']}]},'sede').success,false);
  assert.equal(parseEvidence({...v2,privateEmail:'private@example.com'},'sede').success,false);
});
test('vigencia, licencia, acceso y alcance deben ser explícitos',()=>{
  for(const patch of [{access:'invalid'},{access:'unavailable'},{reuse:'candidate_only'},{scope:'brand'},{consultedAt:'2026-12-01T00:00:00Z'}]){
    assert.deepEqual(observations({...v2,sources:[{...source,...patch}]}),[]);
  }
  assert.deepEqual(observations({...v2,facts:[{...fact,reviewBy:'2026-11-28'}]}),[]);
  assert.deepEqual(observations({...v2,facts:[{...fact,effectiveUntil:now.toISOString()}]}),[]);
});
test('una copia no aumenta evidencia y la decisión previa se conserva',()=>{
  const obs=observations({...v2,sources:[source,{...source,id:'s2'}],facts:[{...fact,sources:['s1','s2']}]});
  assert.equal(obs.length,1);
  assert.equal(obs[0].state,'reported');
  assert.equal(planFieldReview({current:'2222-9999',protectedDecision:true,observations:obs}).action,'review');
  assert.deepEqual(observations({...v2,facts:[{...fact,field:'overnight_doctor_present',value:true}]},'overnight_doctor_present'),[]);
});

test('un conflicto explícito exige revisión aunque haya un candidato único',()=>{
  const parsed=parseEvidence({...v2,conflicts:[{field:'telefono1',values:['2222-1234','2222-9999'],sources:['s1'],status:'open'}]},'sede');
  assert.ok(parsed.success);
  assert.equal(reviewEvidenceField(parsed.data,'telefono1',now,{current:'2222-9999'}).action,'review');
});
test('fecha futura del documento o hecho demasiado antiguo no genera candidatos',()=>{
  assert.deepEqual(observations({...v2,observedAt:'2026-12-01T00:00:00Z'}),[]);
  assert.deepEqual(observations({...v2,facts:[{...fact,observedAt:'2025-11-01T00:00:00Z',reviewBy:'2027-01-01'}]}),[]);
});
