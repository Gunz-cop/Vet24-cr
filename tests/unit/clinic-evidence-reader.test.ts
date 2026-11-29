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

function decide(raw:unknown, field='telefono1', current:string='2222-9999') {
  const p=parseEvidence(raw,'sede');assert.ok(p.success);
  return reviewEvidenceField(p.data,field,now,{current});
}
test('H-15: valor retirado en formato equivalente no vuelve a proponerse',()=>{
  const raw={...v2,facts:[{...fact,status:'rejected',value:'2222 1234'},fact]};
  assert.deepEqual(decide(raw),{action:'keep',current:'2222-9999',candidates:[],reason:'retired_value'});
});
test('H-16: no propone URL peligrosa, teléfono inválido ni texto excesivo',()=>{
  for(const [field,value] of [['web','javascript:alert(1)'],['telefono1','no es teléfono'],['direccion','x'.repeat(501)],['facebook','https://facebook.com/share/123']]){
    assert.equal(decide({...v2,facts:[{...fact,field,value}]},field,'').reason,'no_usable_evidence');
  }
});
test('H-17: cambios de identidad requieren revisión aunque la fuente se declare de sede',()=>{
  const r=decide({...v2,facts:[{...fact,field:'nombre',value:'PETS+ Gravilias'}]},'nombre','PETS+ San Antonio');
  assert.equal(r.action,'review');assert.equal(r.reason,'protected_decision');
});
test('H-18: equivalencia de teléfono y URL conserva el dato original',()=>{
  for(const [field,value,current] of [['telefono1','+506 2222 1234','2222-1234'],['web','https://clinic.example/','clinic.example']]){
    const r=decide({...v2,facts:[{...fact,field,value}]},field,current);
    assert.equal(r.action,'keep');assert.equal(r.reason,'agrees');assert.equal(r.current,current);
  }
});
test('H-19: una consulta antigua no adquiere vigencia por un hecho reciente',()=>{
  assert.equal(decide({...v2,sources:[{...source,consultedAt:'2019-01-01T00:00:00Z'}]}).reason,'no_usable_evidence');
});
test('H-20: cierre, discrepancia y pendiente prevalecen sobre candidato',()=>{
  for(const outcome of ['closed_permanently','closed_temporarily','discrepancy']){
    const r=decide({...v2,checks:[{provider:'official_site',checkedAt:observedAt,outcome,codes:[]}]});
    assert.equal(r.action,'review');assert.equal(r.reason,outcome==='discrepancy'?'conflict':'closure_reported');
  }
  assert.equal(decide({...v2,pending:[{field:'telefono1',level:3,action:'Revisar'}]}).reason,'pending_review');
});
test('H-21: conflicto v1 exige revisión sin promover sus hechos',()=>{
  const v1={schemaVersion:1,slug:'sede',observedAt,fuentes:[{url:'https://clinic.example',tipo:'web'}],
    facts:[],conflicts:[{field:'telefono1',values:['2222-1234','2222-9999'],references:[0],resolution:''}]};
  assert.deepEqual(decide(v1),{action:'review',current:'2222-9999',candidates:[],reason:'conflict'});
});
