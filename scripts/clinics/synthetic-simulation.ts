import {isDeepStrictEqual} from 'node:util';
import { simulateClinic, type SimulationInput } from './simulate-clinic.ts';
import type { BranchAnchor } from './branch-identity.ts';
import type { SourceTransport, TransportResponse } from './acquire-source.ts';

// All values, domains, identities and responses below are synthetic.
// Development scenarios, not the six real P1 clinics or an accuracy measurement.
const a:BranchAnchor={slug:'fixture-a',name:'Veterinaria A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://clinic.example/a']};
const b:BranchAnchor={slug:'fixture-b',name:'Veterinaria B',zone:'Zona B',address:'Calle B',phones:['2222-1111'],branchUrls:['https://clinic.example/b']};
const now=new Date('2026-11-29T12:00:00Z');
const url='https://clinic.example/a',second='https://clinic.example/contacto-a';
const request=(id:string,u=url)=>({id,url:u,provenanceId:id,reuse:'public_fact' as const});
// H34 (H33-06): each sede's node carries its own profile. A profile shared by two sede nodes of one
// document is a cross-sede contradiction and the target's source abstains (see acquire-source.ts).
const entity=(branch:BranchAnchor,telephone:string)=>({'@type':'VeterinaryCare',name:branch.name,
 address:{addressLocality:branch.zone,streetAddress:branch.address},telephone,url:branch.branchUrls[0],
 sameAs:[branch===b?'https://facebook.com/fixture-vet-b':'https://facebook.com/fixture-vet-a'],description:'PRIVATE_SYNTHETIC_MARKER',openingHours:'24/7'});
const response=(u:string,body:unknown,patch:Partial<TransportResponse>={}):TransportResponse=>({
 status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body)),...patch
});
type Result=Awaited<ReturnType<typeof simulateClinic>>;
type SourceExpectation={
  truth:'target'|'other_branch'|'unknown';
  code:string;
  identity:string|null;
  retryAt:string|null;
  targetPhoneConcern?:'conflict'|'unresolved';
};
type Expected={
  calls:number;sources:readonly SourceExpectation[];
  action:Result['phone']['action'];reason:Result['phone']['reason'];
  candidates:Result['phone']['candidates'];
  socials:Result['socialCandidates'];
  socialReviews:Result['socialReviews'];
  websiteReview?:Result['websiteReview'];
  identityReviews:Result['identityReviews'];
};
type Scenario={name:string;input:SimulationInput;responses:ReadonlyMap<string,TransportResponse>;expected:Expected};
const base:SimulationInput={target:a.slug,catalog:[a,b],requests:[request('s1')],allowedUrls:new Set([url,second]),currentPhone:{current:'2222-1111'},now};
const source=(truth:SourceExpectation['truth'],code:string,identity:string|null=null,retryAt:string|null=null):SourceExpectation=>({truth,code,identity,retryAt});
const accepted=()=>source('target','available','matched');
const unknown=(code:string)=>source('unknown',code);
const social=(sourceId:string):Result['socialCandidates'][number]=>({sourceId,field:'facebook',value:'https://facebook.com/fixture-vet-a',status:'unverified'});
const expected=(calls:number,sources:SourceExpectation[],action:Expected['action'],reason:Expected['reason'],
 candidates:Expected['candidates']=[],socials:Expected['socials']=[],socialReviews:Expected['socialReviews']={},websiteReview?:Expected['websiteReview'],identityReviews:Expected['identityReviews']={}):Expected=>({calls,sources,action,reason,candidates,socials,socialReviews,websiteReview,identityReviews});
const scenario=(name:string,patch:Partial<SimulationInput>,responses:Map<string,TransportResponse>,oracle:Expected):Scenario=>({
 name,input:{...base,...patch},responses,expected:oracle});
const fb='https://facebook.com/fixture-vet-a',ig='https://instagram.com/fixture.vet.a',otherFb='https://facebook.com/fixture-other';
const instagram=(sourceId:string):Result['socialCandidates'][number]=>({sourceId,field:'instagram',value:ig,status:'unverified'});
type Review=NonNullable<Result['socialReviews']['facebook']>;
const socialDecision=(current:Review['current'],action:Review['action'],reason:Review['reason'],candidates:Review['candidates']=[]):Review=>
 ({current,action,reason,candidates,scope:'candidate_only'});
const web='https://clinic.example.org/a',oldWeb='https://old.example.org/';
const webEntity={...entity(a,'2222-1111'),url:web,sameAs:[]};
const webInput={requests:[request('s1',web)],allowedUrls:new Set([web])};
type WebReview=NonNullable<Result['websiteReview']>;
const webDecision=(current:string,action:WebReview['action'],reason:WebReview['reason'],candidates:string[]=[]):WebReview=>
 ({current,action,reason,candidates,scope:'candidate_only'});
type IdentityReview=NonNullable<Result['identityReviews']['nombre']>;
const identityDecision=(current:IdentityReview['current'],action:IdentityReview['action'],reason:IdentityReview['reason'],candidates:IdentityReview['candidates']=[]):IdentityReview=>
 ({current,action,reason,candidates,scope:'candidate_only'});
const changedName='Veterinaria A Renovada',changedAddress='Calle Nueva A',zone1='Zona Nueva A',zone2='Zona Alterna A';
const partial=(telephone:string)=>({'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone},telephone});
const concern=(s:SourceExpectation,targetPhoneConcern:'conflict'|'unresolved'):SourceExpectation=>({...s,targetPhoneConcern});
const fbAlias='https://www.facebook.com/Fixture-Vet-A/';
const limited=source('unknown','rate_limited',null,'2026-11-29T12:02:00.000Z');
// Expectations are authored fixture oracles, not derived from engine outputs.
// "truth" is the synthetic source's intended branch association, not real evidence.
export const scenarios:readonly Scenario[]=[
 scenario('branch_contact',{},new Map([[url,response(url,entity(a,'2222-3333'))]]),expected(1,[accepted()],'propose','single_candidate',['2222-3333'],[social('s1')])),
 scenario('no_website',{requests:[]},new Map(),expected(0,[],'keep','no_usable_evidence')),
 scenario('other_branch',{},new Map([[url,response(url,entity(b,'2222-4444'))]]),expected(1,[source('other_branch','identity_unresolved')],'keep','no_usable_evidence')),
 scenario('inaccessible',{requests:[request('s1'),request('s2',second)]},new Map([[url,response(url,{}, {status:429,retryAfter:'120'})]]),expected(1,[limited,limited],'keep','no_usable_evidence')),
 scenario('retired_contact',{currentPhone:{current:'2222-1111',retiredValues:['2222 3333'],protectedDecision:true}},new Map([[url,response(url,entity(a,'2222-3333'))]]),expected(1,[accepted()],'keep','retired_value',[],[social('s1')])),
 scenario('contradictory_contacts',{requests:[request('s1'),request('s2',second)]},new Map([[url,response(url,entity(a,'2222-3333'))],[second,response(second,entity(a,'2222-4444'))]]),expected(2,[accepted(),accepted()],'review','conflict',['2222-3333','2222-4444'],[social('s1'),social('s2')])),
 // Additional end-to-end variants; still entirely synthetic.
 scenario('shared_brand_only',{},new Map([[url,response(url,{'@type':'VeterinaryCare',telephone:'2222-1111',url:'https://clinic.example/'})]]),expected(1,[unknown('identity_unresolved')],'keep','no_usable_evidence')),
 scenario('mixed_branch_graph',{},new Map([[url,response(url,{'@graph':[entity(b,'2222-4444'),entity(a,'2222-3333')]})]]),expected(1,[accepted()],'propose','single_candidate',['2222-3333'],[social('s1')])),
 scenario('candidate_only',{requests:[{...request('s1'),reuse:'candidate_only'}]},new Map([[url,response(url,entity(a,'2222-3333'))]]),expected(1,[source('target','candidate_only','matched')],'keep','no_usable_evidence')),
 scenario('self_corroborating_phone',{currentPhone:{current:'2222-9999'}},new Map([[url,response(url,{'@type':'VeterinaryCare',address:{streetAddress:a.address},telephone:'2222-1111'})]]),expected(1,[accepted()],'review','identity_unresolved')),
 scenario('cross_page_claim',{requests:[request('s1',second)]},new Map([[second,response(second,{'@type':'VeterinaryCare',name:a.name,url})]]),expected(1,[unknown('identity_unresolved')],'keep','no_usable_evidence')),
 scenario('duplicate_matching_entities',{},new Map([[url,response(url,[entity(a,'2222-3333'),entity(a,'2222-4444')])]]),expected(1,[concern(source('target','identity_unresolved'),'conflict')],'keep','no_usable_evidence')),
 scenario('social_agrees_and_new',{currentSocials:{facebook:{current:fb},instagram:{current:''}}},
  new Map([[url,response(url,{...entity(a,'2222-1111'),sameAs:[fb,ig]})]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[social('s1'),instagram('s1')],
   {facebook:socialDecision(fb,'keep','agrees',[fb]),instagram:socialDecision('','review','profile_review_required',[ig])})),
 scenario('social_conflict',{currentSocials:{facebook:{current:''}},requests:[request('s1'),{...request('s2',second),provenanceId:'s1'}]},
  new Map([[url,response(url,entity(a,'2222-1111'))],[second,response(second,{...entity(a,'2222-1111'),sameAs:[otherFb]})]]),
  expected(2,[accepted(),accepted()],'keep','agrees',['2222-1111'],[social('s1'),{...social('s2'),value:otherFb}],
   {facebook:socialDecision('','review','conflict',[fb,otherFb])})),
 scenario('social_retired',{currentSocials:{facebook:{current:otherFb,retiredValues:[fb],protectedDecision:true}}},
  new Map([[url,response(url,entity(a,'2222-1111'))]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[social('s1')],{facebook:socialDecision(otherFb,'keep','retired_value')})),
 scenario('social_insufficient_identity',{currentSocials:{facebook:{current:''}}},
  new Map([[url,response(url,{'@type':'VeterinaryCare',name:a.name,url,sameAs:[fb]})]]),
  expected(1,[accepted()],'keep','no_usable_evidence',[],[social('s1')],{facebook:socialDecision('','review','identity_unresolved')})),
 scenario('website_new',{...webInput,currentWeb:{current:'',candidateSourceIds:['s1']}},
  new Map([[web,response(web,webEntity)]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[],{},webDecision('','review','website_review_required',[web]))),
 scenario('website_source_not_designated',{...webInput,currentWeb:{current:oldWeb,candidateSourceIds:[]}},
  new Map([[web,response(web,webEntity)]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[],{},webDecision(oldWeb,'keep','no_usable_evidence'))),
 scenario('website_retired_host',{...webInput,currentWeb:{current:oldWeb,candidateSourceIds:['s1'],retiredHosts:['www.clinic.example.org']}},
  new Map([[web,response(web,webEntity)]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[],{},webDecision(oldWeb,'keep','retired_value'))),
 scenario('website_redirect',{...webInput,currentWeb:{current:oldWeb,candidateSourceIds:['s1']}},
  new Map([[web,response(web,{}, {status:302,finalUrl:'https://other.example.org/'})]]),
  expected(1,[unknown('redirect')],'keep','no_usable_evidence',[],[],{},webDecision(oldWeb,'keep','no_usable_evidence'))),
 scenario('website_self_anchor',{...webInput,catalog:[{...a,branchUrls:[web]},b],currentWeb:{current:'',candidateSourceIds:['s1']}},
  new Map([[web,response(web,{'@type':'VeterinaryCare',name:a.name,url:web})]]),
  expected(1,[accepted()],'keep','no_usable_evidence',[],[],{},webDecision('','review','identity_unresolved'))),
 scenario('identity_name_change',{currentIdentity:{nombre:{current:a.name},zona:{current:a.zone},direccion:{current:a.address}}},
  new Map([[url,response(url,{...entity(a,'2222-1111'),name:changedName})]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[social('s1')],{},undefined,{
   nombre:identityDecision(a.name,'review','protected_decision',[changedName]),
   zona:identityDecision(a.zone,'keep','agrees',[a.zone]),
   direccion:identityDecision(a.address,'keep','agrees',[a.address])})),
 scenario('identity_address_change',{currentIdentity:{direccion:{current:a.address}}},
  new Map([[url,response(url,{...entity(a,'2222-1111'),address:{addressLocality:a.zone,streetAddress:changedAddress}})]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[social('s1')],{},undefined,{
   direccion:identityDecision(a.address,'review','protected_decision',[changedAddress])})),
 scenario('identity_address_self_anchor',{currentIdentity:{direccion:{current:a.address}}},
  new Map([[url,response(url,{'@type':'VeterinaryCare',address:{streetAddress:a.address},telephone:'2222-1111'})]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[],{},undefined,{
   direccion:identityDecision(a.address,'review','identity_unresolved')})),
 scenario('identity_other_branch',{currentIdentity:{nombre:{current:a.name}}},
  new Map([[url,response(url,entity(b,'2222-4444'))]]),
  expected(1,[source('other_branch','identity_unresolved')],'keep','no_usable_evidence',[],[],{},undefined,{
   nombre:identityDecision(a.name,'keep','no_usable_evidence')})),
 scenario('identity_zone_conflict',{currentIdentity:{zona:{current:a.zone}},requests:[request('s1'),request('s2',second)]},
  new Map([[url,response(url,{...entity(a,'2222-1111'),address:{addressLocality:zone1,streetAddress:a.address}})],
   [second,response(second,{...entity(a,'2222-1111'),address:{addressLocality:zone2,streetAddress:a.address}})]]),
  expected(2,[accepted(),accepted()],'keep','agrees',['2222-1111'],[social('s1'),social('s2')],{},undefined,{
   zona:identityDecision(a.zone,'review','conflict',[zone1,zone2])})),
 // Independent audit regressions A27-01/02/03/04.
 scenario('audit_social_retired_alias',{currentSocials:{facebook:{current:otherFb,retiredValues:[fb],protectedDecision:true}}},
  new Map([[url,response(url,{...entity(a,'2222-1111'),sameAs:[fbAlias,fb]})]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[{...social('s1'),value:fbAlias}],{facebook:socialDecision(otherFb,'keep','retired_value')})),
 scenario('audit_web_retired_alias',{...webInput,currentWeb:{current:oldWeb,candidateSourceIds:['s1'],retiredHrefs:['https://www.clinic.example.org/a/']}},
  new Map([[web,response(web,webEntity)]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[],{},webDecision(oldWeb,'keep','retired_value'))),
 scenario('audit_identity_retired_case',{currentIdentity:{direccion:{current:a.address,retiredValues:[changedAddress]}}},
  new Map([[url,response(url,{...entity(a,'2222-1111'),address:{addressLocality:a.zone,streetAddress:changedAddress.toUpperCase()}})]]),
  expected(1,[accepted()],'keep','agrees',['2222-1111'],[social('s1')],{},undefined,{direccion:identityDecision(a.address,'keep','retired_value')})),
 scenario('audit_phone_partial_conflict',{},
  new Map([[url,response(url,{'@graph':[entity(a,'2222-3333'),partial('2222-4444')]})]]),
  expected(1,[concern(accepted(),'conflict')],'review','conflict',['2222-3333'],[social('s1')])),
 scenario('audit_phone_duplicate_conflict',{requests:[request('s1'),request('s2',second)]},
  new Map([[url,response(url,entity(a,'2222-3333'))],[second,response(second,[entity(a,'2222-3333'),entity(a,'2222-4444')])]]),
  expected(2,[accepted(),concern(source('target','identity_unresolved'),'conflict')],'review','conflict',['2222-3333'],[social('s1')])),
 scenario('audit_phone_unresolved_claim',{requests:[request('s1'),request('s2',second)]},
  new Map([[url,response(url,entity(a,'2222-3333'))],[second,response(second,partial('2222-4444'))]]),
  expected(2,[accepted(),concern(source('target','identity_unresolved'),'unresolved')],'review','identity_unresolved',[],[social('s1')])),
];

const same=isDeepStrictEqual;
/** Compare exact fixture outcomes, including forbidden extra requests and
 * unexpected candidate values. No raw fixture values are needed in the report. */
export function evaluateSyntheticCase(s:Scenario,result:Result,calls:number,unexpectedCalls:number){
 const e=s.expected;
 const checks={
  transport:calls===e.calls&&unexpectedCalls===0,
  acquisition:result.slug===s.input.target&&result.sources.length===e.sources.length&&
   e.sources.every((v,i)=>result.sources[i]?.id===s.input.requests[i]?.id&&result.sources[i]?.code===v.code&&result.sources[i]?.retryAt===v.retryAt&&result.sources[i]?.targetPhoneConcern===v.targetPhoneConcern),
  identity:e.sources.every((v,i)=>result.sources[i]?.identity===v.identity),
  reconciliation:result.phone.action===e.action&&result.phone.reason===e.reason&&Object.is(result.phone.current,s.input.currentPhone.current)&&same(result.phone.candidates,e.candidates),
  social:same(result.socialCandidates,e.socials)&&same(result.socialReviews,e.socialReviews),
  website:same(result.websiteReview,e.websiteReview),
  identityFields:same(result.identityReviews,e.identityReviews),
 };
 return checks;
}
export async function runSyntheticSimulation(){
 const cases=[];
 const metrics={requestedSources:0,acceptedTarget:0,falseMatch:0,acceptedUnknown:0,withheldTarget:0,withheldOtherBranch:0,withheldUnknown:0,
  transportCalls:0,unexpectedCalls:0,phone:{keep:0,propose:0,review:0},noUsableEvidence:0,socialReviews:{keep:0,review:0},websiteReviews:{keep:0,review:0},identityReviews:{keep:0,review:0}};
 for(const s of scenarios){
   let calls=0,unexpectedCalls=0;
   const transport:SourceTransport=async(u)=>{calls++;const r=s.responses.get(u);if(!r){unexpectedCalls++;throw Error('unexpected_fixture_request');}return r;};
   const result=await simulateClinic(s.input,transport);
   const checks=evaluateSyntheticCase(s,result,calls,unexpectedCalls);
   metrics.transportCalls+=calls;metrics.unexpectedCalls+=unexpectedCalls;
   metrics.phone[result.phone.action]++;
   for(const review of Object.values(result.socialReviews))metrics.socialReviews[review.action]++;
   if(result.websiteReview)metrics.websiteReviews[result.websiteReview.action]++;
   for(const review of Object.values(result.identityReviews))metrics.identityReviews[review.action]++;
   if(result.phone.reason==='no_usable_evidence')metrics.noUsableEvidence++;
   for(const [i,source] of s.expected.sources.entries()){
    metrics.requestedSources++;
    const accepted=result.sources[i]?.code==='available'&&result.sources[i]?.identity==='matched';
    if(source.truth==='target')metrics[accepted?'acceptedTarget':'withheldTarget']++;
    else if(source.truth==='other_branch')metrics[accepted?'falseMatch':'withheldOtherBranch']++;
    else metrics[accepted?'acceptedUnknown':'withheldUnknown']++;
   }
   cases.push({name:s.name,calls,result,checks,expectedAction:s.expected.action,expectedReason:s.expected.reason,pass:Object.values(checks).every(Boolean)});
 }
 return {schemaVersion:6,scope:'synthetic-simulation-only',caseCount:cases.length,passed:cases.filter(c=>c.pass).length,metrics,cases};
}

/** CI/CLI export: closed fixture names, codes and counts only. No source
 * identifiers, raw values, URLs, phone numbers, body or candidate strings. */
export function summarizeSyntheticSimulation(result:Awaited<ReturnType<typeof runSyntheticSimulation>>){
 return {schemaVersion:result.schemaVersion,scope:result.scope,caseCount:result.caseCount,passed:result.passed,metrics:result.metrics,
  cases:result.cases.map(c=>({name:c.name,pass:c.pass,checks:c.checks,calls:c.calls,
   sourceCodes:c.result.sources.map(s=>s.code),identity:c.result.sources.map(s=>s.identity),targetPhoneConcerns:c.result.sources.map(s=>s.targetPhoneConcern??null),
   phoneAction:c.result.phone.action,phoneReason:c.result.phone.reason,
   phoneCandidateCount:c.result.phone.candidates.length,socialCandidateCount:c.result.socialCandidates.length,
   socialReviews:Object.fromEntries(Object.entries(c.result.socialReviews).map(([field,review])=>[field,{action:review.action,reason:review.reason,candidateCount:review.candidates.length}])),
   identityReviews:Object.fromEntries(Object.entries(c.result.identityReviews).map(([field,review])=>[field,{action:review.action,reason:review.reason,candidateCount:review.candidates.length}])),
   ...(c.result.websiteReview?{websiteReview:{action:c.result.websiteReview.action,reason:c.result.websiteReview.reason,candidateCount:c.result.websiteReview.candidates.length}}:{})}))};
}
