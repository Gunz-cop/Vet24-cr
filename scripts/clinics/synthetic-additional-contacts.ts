import {isDeepStrictEqual} from 'node:util';
import {simulateClinic,type SimulationInput} from './simulate-clinic.ts';
import type {AdditionalContactReview} from './additional-contact-review.ts';
import type {SourceTransport} from './acquire-source.ts';
import type {BranchAnchor} from './branch-identity.ts';

const url='https://clinic.example.org/a';
const a:BranchAnchor={slug:'fixture-a',name:'Veterinaria A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:[url]};
const b:BranchAnchor={slug:'fixture-b',name:'Veterinaria B',zone:'Zona B',address:'Calle B',phones:['2222-1111'],branchUrls:['https://clinic.example.org/b']};
const req={id:'s1',url,provenanceId:'p1',reuse:'public_fact' as const};
const point=(contactType:string,telephone:unknown)=>({'@type':'ContactPoint',contactType,telephone});
const entity={'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone,streetAddress:a.address},telephone:'2222-1111',url};
const baseline:SimulationInput={target:a.slug,catalog:[a,b],requests:[req],allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},
 now:new Date('2026-11-29T12:00:00Z'),currentAdditionalContacts:{telefono2:{current:''},whatsapp:{current:''}}};
const decide=(current:AdditionalContactReview['current'],action:AdditionalContactReview['action'],reason:AdditionalContactReview['reason'],candidates:AdditionalContactReview['candidates']=[]):AdditionalContactReview=>
 ({current,action,reason,candidates,scope:'candidate_only'});
const empty=()=>decide('','keep','no_usable_evidence');
type Reviews=NonNullable<Awaited<ReturnType<typeof simulateClinic>>['additionalContactReviews']>;
type Case={name:string;input:SimulationInput;body:unknown;code:string;phoneReason:string;expected:Reviews|undefined};
const cases:Case[]=[
 {name:'explicit_roles',input:baseline,body:{...entity,contactPoint:[point('secondary telephone','+506 2222 3333'),point('WhatsApp','8888-1111')]},code:'available',phoneReason:'agrees',
  expected:{telefono2:decide('','review','contact_review_required',['2222-3333']),whatsapp:decide('','review','contact_review_required',['8888-1111'])}},
 {name:'generic_roles_ignored',input:baseline,body:{...entity,contactPoint:[point('customer service','2222-3333'),point('emergency WhatsApp','8888-1111'),point('mobile','8888-2222')]},code:'available',phoneReason:'agrees',
  expected:{telefono2:empty(),whatsapp:empty()}},
 {name:'conflicting_roles',input:baseline,body:{...entity,contactPoint:[point('teléfono secundario','2222-3333'),point('secondary telephone','2222-4444'),point('WhatsApp','8888-1111'),point('WhatsApp','+506 8888 1111')]},code:'available',phoneReason:'agrees',
  expected:{telefono2:decide('','review','conflict',['2222-3333','2222-4444']),whatsapp:decide('','review','contact_review_required',['8888-1111'])}},
 {name:'retired_and_existing',input:{...baseline,currentAdditionalContacts:{telefono2:{current:'2222-9999',retiredValues:['2222 3333']},whatsapp:{current:'+506 8888 1111'}}},
  body:{...entity,contactPoint:[point('secondary telephone','2222-3333'),point('WhatsApp','8888-1111')]},code:'available',phoneReason:'agrees',
  expected:{telefono2:decide('2222-9999','keep','retired_value'),whatsapp:decide('+506 8888 1111','keep','agrees',['8888-1111'])}},
 {name:'phone_anchor_excluded',input:baseline,body:{'@type':'VeterinaryCare',address:{streetAddress:a.address},telephone:'2222-1111',contactPoint:point('WhatsApp','8888-1111')},code:'available',phoneReason:'agrees',
  expected:{telefono2:empty(),whatsapp:decide('','review','identity_unresolved')}},
 {name:'reuse_denied',input:{...baseline,requests:[{...req,reuse:'candidate_only'}]},body:{...entity,contactPoint:point('WhatsApp','8888-1111')},code:'candidate_only',phoneReason:'no_usable_evidence',
  expected:{telefono2:empty(),whatsapp:empty()}},
 {name:'no_baseline',input:{...baseline,currentAdditionalContacts:undefined},body:{...entity,contactPoint:point('WhatsApp','8888-1111')},code:'available',phoneReason:'agrees',expected:undefined}
];
export async function runAdditionalContactSimulation(){
 const rows=[];
 for(const c of cases){
  let calls=0,unexpected=0;
  const transport:SourceTransport=async(u,options)=>{
   calls++;if(u!==url||options.scope?.target!==a.slug){unexpected++;throw Error('unexpected_fixture_request');}
   return {status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(c.body))};
  };
  const result=await simulateClinic(c.input,transport);
  const checks={transport:calls===1&&unexpected===0,acquisition:result.sources.length===1&&result.sources[0].code===c.code,
   primary:result.phone.current==='2222-1111'&&result.phone.action==='keep'&&result.phone.reason===c.phoneReason&&isDeepStrictEqual(result.phone.candidates,c.code==='available'?['2222-1111']:[]),
   additional:isDeepStrictEqual(result.additionalContactReviews,c.expected)};
  rows.push({name:c.name,checks,pass:Object.values(checks).every(Boolean),result});
 }
 return {caseCount:rows.length,passed:rows.filter(r=>r.pass).length,pass:rows.length===7&&rows.every(r=>r.pass),
  cases:rows.map(c=>({name:c.name,checks:c.checks,pass:c.pass,
   reviews:Object.fromEntries(Object.entries(c.result.additionalContactReviews??{}).map(([field,d])=>[field,{action:d.action,reason:d.reason,candidateCount:d.candidates.length}]))})),
  fieldScope:{telefono2:'editorial_candidate_only',whatsapp:'editorial_candidate_only'},realPilot:'not_authorized'} as const;
}
