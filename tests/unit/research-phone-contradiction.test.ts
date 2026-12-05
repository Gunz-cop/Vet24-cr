import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateClinic,type SimulationInput} from '../../scripts/clinics/simulate-clinic.ts';
import {acquireSource,type SourceTransport,type TransportResponse} from '../../scripts/clinics/acquire-source.ts';
import type {BranchAnchor} from '../../scripts/clinics/branch-identity.ts';

const now=new Date('2026-11-29T12:00:00Z');
const a:BranchAnchor={slug:'audit-a',name:'Veterinaria Auditoria A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://audit.example.org/a']};
const b:BranchAnchor={slug:'audit-b',name:'Veterinaria Auditoria B',zone:'Zona B',address:'Calle B',phones:['2222-1112'],branchUrls:['https://audit.example.org/b']};
const url=a.branchUrls[0],second='https://audit.example.org/contacto-a',catalog=[a,b];
const req=(id:string,u:string)=>({id,url:u,provenanceId:id,reuse:'public_fact' as const});
const input=(patch:Partial<SimulationInput>={}):SimulationInput=>({target:a.slug,catalog,requests:[req('s1',url)],allowedUrls:new Set([url,second]),currentPhone:{current:a.phones[0]},now,...patch});
const entity=(x:BranchAnchor,phone:string)=>({'@type':'VeterinaryCare',name:x.name,address:{addressLocality:x.zone,streetAddress:x.address},telephone:phone,url:x.branchUrls[0]});
const partial=(phone:string)=>({'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone},telephone:phone});
const response=(u:string,body:unknown):TransportResponse=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body))});
const transport=(first:unknown,other?:unknown):SourceTransport=>async u=>{
 if(u===url)return response(u,first);
 if(u===second&&other!==undefined)return response(u,other);
 throw Error('unexpected_fixture_request');
};
const two=[req('s1',url),req('s2',second)];
test('A27-04 same-document partial target contradiction vetoes proposal without disclosing rejected phone',async()=>{
 const body={'@graph':[entity(a,'2222-3333'),partial('2222-4444')]};
 const r=await simulateClinic(input(),transport(body));
 assert.equal(r.sources[0].code,'available');
 assert.equal(r.sources[0].targetPhoneConcern,'conflict');
 assert.deepEqual(r.phone,{current:a.phones[0],action:'review',reason:'conflict',candidates:['2222-3333']});
 assert.doesNotMatch(JSON.stringify(r),/2222-4444/);
 const acquired=await acquireSource(req('s1',url),a.slug,catalog,input().allowedUrls,transport(body),now);
 assert.equal(acquired.targetPhoneConcern,'conflict');
 assert.deepEqual(acquired.contacts,[{field:'telefono1',value:'2222-3333'}]);
 assert.doesNotMatch(JSON.stringify(acquired),/2222-4444/);
});
test('A27-04 second source with multiple matching nodes cannot hide contradictory numbers',async()=>{
 for(const nodes of [[entity(a,'2222-3333'),entity(a,'2222-4444')],[entity(a,'2222-4444'),entity(a,'2222-3333')]]){
  const r=await simulateClinic(input({requests:two}),transport(entity(a,'2222-3333'),nodes));
  assert.deepEqual(r.sources.map(s=>s.code),['available','identity_unresolved']);
  assert.equal(r.sources[1].targetPhoneConcern,'conflict');
  assert.deepEqual(r.phone,{current:a.phones[0],action:'review',reason:'conflict',candidates:['2222-3333']});
  assert.doesNotMatch(JSON.stringify(r),/2222-4444/);
 }
});
test('A27-04 lone unresolved target claim also vetoes change, but is not asserted as known conflict',async()=>{
 for(const number of ['2222-3333','2222-4444']){
  const r=await simulateClinic(input({requests:two}),transport(entity(a,'2222-3333'),partial(number)));
  assert.equal(r.sources[1].code,'identity_unresolved');
  assert.equal(r.sources[1].targetPhoneConcern,'unresolved');
  assert.deepEqual(r.phone,{current:a.phones[0],action:'review',reason:'identity_unresolved',candidates:[]});
 }
 // A known other-branch phone on otherwise strongly matched target anchors
 // is also a concern, not a fact that may be assigned to the target.
 const foreign=await simulateClinic(input({requests:two}),transport(entity(a,'2222-3333'),entity(a,b.phones[0])));
 assert.equal(foreign.sources[1].targetPhoneConcern,'unresolved');
 assert.equal(foreign.phone.action,'review');
 assert.doesNotMatch(JSON.stringify(foreign),/2222-1112/);
});
test('A27-04 unrelated branch and equivalent partial claims do not manufacture conflicts',async()=>{
 for(const other of [entity(b,'2222-4444'),partial('2222-3333')]){
  const r=await simulateClinic(input(),transport({'@graph':[entity(a,'2222-3333'),other]}));
  assert.equal(r.sources[0].targetPhoneConcern,undefined);
  assert.equal(r.phone.action,'propose');
 }
 const wrong=await simulateClinic(input({requests:two}),transport(entity(a,'2222-3333'),entity(b,'2222-4444')));
 assert.equal(wrong.sources[1].targetPhoneConcern,undefined);
 assert.equal(wrong.phone.action,'propose');
 const fullyAccepted=await simulateClinic(input({requests:two}),transport(entity(a,'2222-3333'),entity(a,'2222-4444')));
 assert.deepEqual(fullyAccepted.phone,{current:a.phones[0],action:'review',reason:'conflict',candidates:['2222-3333','2222-4444']});
});
test('A27-04 respects reuse, protected decisions and retirement; signal cannot authorize or expose rejected values',async()=>{
 const body={'@graph':[entity(a,'2222-3333'),partial('2222-4444')]};
 const limited=await simulateClinic(input({requests:[req('s1',url),{...req('s2',second),reuse:'candidate_only'}]}),transport(entity(a,'2222-3333'),body));
 assert.equal(limited.sources[1].targetPhoneConcern,undefined);
 assert.equal(limited.phone.action,'propose');
 const retired=await simulateClinic(input({currentPhone:{current:a.phones[0],retiredValues:['2222 3333']}}),transport(body));
 assert.equal(retired.sources[0].targetPhoneConcern,'conflict');
 assert.deepEqual(retired.phone,{current:a.phones[0],action:'keep',reason:'retired_value',candidates:[]});
 const protectedDecision=await simulateClinic(input({currentPhone:{current:a.phones[0],protectedDecision:true}}),transport(body));
 assert.equal(protectedDecision.phone.reason,'protected_decision');
 assert.doesNotMatch(JSON.stringify(protectedDecision),/2222-4444/);
});
