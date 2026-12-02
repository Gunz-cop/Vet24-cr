import { simulateClinic, type SimulationInput } from './simulate-clinic.ts';
import type { BranchAnchor } from './branch-identity.ts';
import type { SourceTransport, TransportResponse } from './acquire-source.ts';

// All values, domains, identities and responses below are synthetic.
// Six development scenarios, not the six real P1 clinics or an accuracy measurement.
const a:BranchAnchor={slug:'fixture-a',name:'Veterinaria A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://clinic.example/a']};
const b:BranchAnchor={slug:'fixture-b',name:'Veterinaria B',zone:'Zona B',address:'Calle B',phones:['2222-1111'],branchUrls:['https://clinic.example/b']};
const now=new Date('2026-11-29T12:00:00Z');
const url='https://clinic.example/a',second='https://clinic.example/contacto-a';
const request=(id:string,u=url)=>({id,url:u,provenanceId:id,reuse:'public_fact' as const});
const entity=(branch:BranchAnchor,telephone:string)=>({'@type':'VeterinaryCare',name:branch.name,
 address:{addressLocality:branch.zone,streetAddress:branch.address},telephone,url:branch.branchUrls[0],
 sameAs:['https://facebook.com/fixture-vet-a'],description:'PRIVATE_SYNTHETIC_MARKER',openingHours:'24/7'});
const response=(u:string,body:unknown,patch:Partial<TransportResponse>={}):TransportResponse=>({
 status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body)),...patch
});
type Scenario={name:string;input:SimulationInput;responses:ReadonlyMap<string,TransportResponse>;expectedAction:'keep'|'propose'|'review';expectedReason:string};
const base:SimulationInput={target:a.slug,catalog:[a,b],requests:[request('s1')],allowedUrls:new Set([url,second]),currentPhone:{current:'2222-1111'},now};
const scenario=(name:string,patch:Partial<SimulationInput>,responses:Map<string,TransportResponse>,expectedAction:Scenario['expectedAction'],expectedReason:string):Scenario=>({
 name,input:{...base,...patch},responses,expectedAction,expectedReason});
export const scenarios:readonly Scenario[]=[
 scenario('branch_contact',{},new Map([[url,response(url,entity(a,'2222-3333'))]]),'propose','single_candidate'),
 scenario('no_website',{requests:[]},new Map(),'keep','no_usable_evidence'),
 scenario('other_branch',{},new Map([[url,response(url,entity(b,'2222-4444'))]]),'keep','no_usable_evidence'),
 scenario('inaccessible',{requests:[request('s1'),request('s2',second)]},new Map([[url,response(url,{}, {status:429,retryAfter:'120'})]]),'keep','no_usable_evidence'),
 scenario('retired_contact',{currentPhone:{current:'2222-1111',retiredValues:['2222 3333'],protectedDecision:true}},new Map([[url,response(url,entity(a,'2222-3333'))]]),'keep','retired_value'),
 scenario('contradictory_contacts',{requests:[request('s1'),request('s2',second)]},new Map([[url,response(url,entity(a,'2222-3333'))],[second,response(second,entity(a,'2222-4444'))]]),'review','conflict'),
];

export async function runSyntheticSimulation(){
 const cases=[];
 for(const s of scenarios){
   let calls=0;
   const transport:SourceTransport=async(u)=>{calls++;const r=s.responses.get(u);if(!r)throw Error('unexpected_fixture_request');return r;};
   const result=await simulateClinic(s.input,transport);
   cases.push({name:s.name,calls,result,expectedAction:s.expectedAction,expectedReason:s.expectedReason,
     pass:result.phone.action===s.expectedAction&&result.phone.reason===s.expectedReason});
 }
 return {schemaVersion:1,scope:'synthetic-simulation-only',caseCount:cases.length,passed:cases.filter(c=>c.pass).length,cases};
}
