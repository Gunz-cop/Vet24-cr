import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileIdentityCandidate,type IdentityCandidateField,type IdentityCandidate} from '../../scripts/clinics/identity-candidate-review.ts';
import type {BranchAnchor,SourceIdentity} from '../../scripts/clinics/branch-identity.ts';
const a:BranchAnchor={slug:'fixture-a',name:'A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://fixture.example/a']};
const b:BranchAnchor={slug:'fixture-b',name:'B',zone:'Zona B',address:'Calle B',phones:['2222-1111'],branchUrls:['https://fixture.example/b']};
const ctx=(bySource:ReadonlyMap<string,SourceIdentity>)=>({catalog:[a,b],bySource});
const source={name:a.name,zone:a.zone,address:a.address,branchUrl:a.branchUrls[0]};
const candidate=(field:IdentityCandidateField,value:string,sourceId='s1'):IdentityCandidate=>({field,value,sourceId});
test('H27.4 identity reconciliation preserves original value and never proposes a change',()=>{
 const input={current:'Calle   A'},identity=ctx(new Map([['s1',source]]));
 assert.deepEqual(reconcileIdentityCandidate('direccion',a.slug,input,[candidate('direccion','Calle A')],identity),{current:input.current,action:'keep',reason:'agrees',candidates:['Calle A'],scope:'candidate_only'});
 assert.deepEqual(reconcileIdentityCandidate('direccion',a.slug,input,[candidate('direccion','Calle Nueva')],identity),{current:input.current,action:'review',reason:'protected_decision',candidates:['Calle Nueva'],scope:'candidate_only'});
});
test('H27.4 each identity field excludes its own matching signal',()=>{
 const cases:[IdentityCandidateField,SourceIdentity,string][]=[
  ['nombre',{name:a.name,branchUrl:a.branchUrls[0]},a.name],
  ['zona',{zone:a.zone,address:a.address},a.zone],
  ['direccion',{address:a.address,phones:a.phones},a.address],
 ];
 for(const [field,observed,value] of cases){
  const r=reconcileIdentityCandidate(field,a.slug,{current:value},[candidate(field,value)],ctx(new Map([['s1',observed]])));
  assert.deepEqual(r,{current:value,action:'review',reason:'identity_unresolved',candidates:[],scope:'candidate_only'});
 }
});
test('H27.4 repeated observations cannot conceal an unresolved or wrong-branch source',()=>{
 for(const bad of [undefined,{name:b.name,address:b.address}]){
  const map=new Map<string,SourceIdentity>([['s1',source]]);
  if(bad)map.set('s2',bad);
  const r=reconcileIdentityCandidate('nombre',a.slug,{current:a.name},[candidate('nombre','Nuevo'),candidate('nombre','Nuevo','s2')],ctx(map));
  assert.equal(r.reason,'identity_unresolved');assert.deepEqual(r.candidates,[]);
 }
});
test('H27.4 retirement, missing or malformed candidates and field isolation',()=>{
 const identity=ctx(new Map([['s1',source]])),input={current:a.name,retiredValues:['Nombre   anterior']};
 assert.equal(reconcileIdentityCandidate('nombre',a.slug,input,[candidate('nombre','Nombre anterior')],identity).reason,'retired_value');
 for(const values of [[],[candidate('zona','Nueva')],[candidate('nombre','x'.repeat(161))],[candidate('nombre','bad\u0000value')]]){
  assert.equal(reconcileIdentityCandidate('nombre',a.slug,input,values,identity).reason,'no_usable_evidence');
 }
});
