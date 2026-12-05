import {isDeepStrictEqual} from 'node:util';
import {simulateClinicBatch,type BatchClinic,type BatchResult} from './simulate-clinic-batch.ts';
import type {BranchAnchor} from './branch-identity.ts';
import type {SourceTransport,TransportResponse} from './acquire-source.ts';

// Six synthetic branches; not the six real P1 clinics. Explicit oracle below.
const at=new Date('2026-11-29T12:00:00Z'),until=new Date('2026-11-29T12:02:00Z');
const anchor=(id:string,host:string,phone:string):BranchAnchor=>({slug:'batch-'+id,name:'Fixture '+id,zone:'Zona '+id,address:'Calle '+id,phones:[phone],branchUrls:['https://'+host+'/'+id]});
export const batchCatalog=[
 anchor('a','shared.example.org','2222-1111'),anchor('b','shared.example.org','2222-1112'),
 anchor('c','independent.example.org','2222-1113'),anchor('d','wrong.example.org','2222-1114'),
 anchor('e','shared.example.org','2222-1115'),anchor('f','unused.example.org','2222-1116')
];
const url=(a:BranchAnchor)=>a.branchUrls[0];
const fb=(a:BranchAnchor)=>'https://facebook.com/'+a.slug;
const ig=(a:BranchAnchor)=>'https://instagram.com/'+a.slug;
const entity=(a:BranchAnchor,phone:string)=>({'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone,streetAddress:a.address},
 telephone:phone,url:url(a),sameAs:[fb(a),ig(a)],description:'PRIVATE_SYNTHETIC_MARKER'});
const response=(u:string,body:unknown,patch:Partial<TransportResponse>={}):TransportResponse=>({
 status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body)),...patch});
const [a,b,c,d,e,f]=batchCatalog;
function clinic(branch:BranchAnchor,now:Date,full=true):BatchClinic{
 const requests=full?[{id:'s1',url:url(branch),provenanceId:'p1',reuse:'public_fact' as const}]:[];
 return {target:branch.slug,now,requests,allowedUrls:new Set(requests.map(r=>r.url)),currentPhone:{current:branch.phones[0]},
  ...(full?{currentWeb:{current:url(branch),candidateSourceIds:['s1']},currentSocials:{facebook:{current:''},instagram:{current:''}},
   currentIdentity:{nombre:{current:branch.name},zona:{current:branch.zone},direccion:{current:branch.address}}}:{})};
}
export const batchInputs:readonly BatchClinic[]=[clinic(a,at),clinic(b,at),clinic(c,at),clinic(d,at),clinic(e,until),clinic(f,until,false)];
const fixtures=new Map([
 [url(a),response(url(a),{}, {status:429,retryAfter:'120'})],
 [url(c),response(url(c),entity(c,'2222-3333'))],
 [url(d),response(url(d),entity(c,'2222-3333'))],
 [url(e),response(url(e),entity(e,'2222-4444'))],
]);
const expectedCoverage=(planned:number,notPlanned:number,withCandidates:number,keep:number,review:number,propose:number,noUsableEvidence:number)=>({
 planned,notPlanned,missingDecision:0,withCandidates,withoutCandidates:planned-withCandidates,keep,review,propose,noUsableEvidence,identityUnresolved:0});
export const batchExpectedCoverage:BatchResult['coverage']={
 telefono1:expectedCoverage(6,0,2,4,0,2,4),
 web:expectedCoverage(5,1,2,5,0,0,3),
 facebook:expectedCoverage(5,1,2,3,2,0,3),
 instagram:expectedCoverage(5,1,2,3,2,0,3),
 nombre:expectedCoverage(5,1,2,5,0,0,3),
 zona:expectedCoverage(5,1,2,5,0,0,3),
 direccion:expectedCoverage(5,1,2,5,0,0,3)
};
export async function runSyntheticBatch(){
 const trace:{url:string;target:string|undefined}[]=[];
 let unexpected=0;
 const transport:SourceTransport=async(u,options)=>{
  trace.push({url:u,target:options.scope?.target});
  const fixture=fixtures.get(u);if(!fixture){unexpected++;throw Error('unexpected_batch_request');}return fixture;
 };
 const result=await simulateClinicBatch(batchCatalog,batchInputs,transport);
 const rows=result.clinics;
 const same=isDeepStrictEqual;
 const checks={
  plan:result.clinicCount===6&&result.requestedSources===5&&same(rows.map(x=>x.result.slug),batchCatalog.map(x=>x.slug)),
  calls:result.transportCalls===4&&unexpected===0&&same(trace,[a,c,d,e].map(x=>({url:url(x),target:x.slug})))&&same(rows.map(x=>x.calls),[1,0,1,1,1,0]),
  acquisition:same(rows.map(x=>x.result.sources.map(s=>[s.code,s.identity,s.retryAt])),
   [[['rate_limited',null,until.toISOString()]],[['rate_limited',null,until.toISOString()]],[['available','matched',null]],[['identity_unresolved',null,null]],[['available','matched',null]],[]]),
  isolatedContacts:same(rows.map(x=>x.result.phone.candidates),[[],[],['2222-3333'],[],['2222-4444'],[]])&&
   same(rows.map(x=>x.result.phone.action),['keep','keep','propose','keep','propose','keep'])&&
   same(rows.map(x=>x.result.phone.current),batchCatalog.map(x=>x.phones[0])),
  isolatedLinks:same(rows.map(x=>x.result.socialCandidates.map(s=>s.value)),[[],[],[fb(c),ig(c)],[],[fb(e),ig(e)],[]])&&
   same(rows.map(x=>x.result.websiteReview?.candidates),[[],[],[url(c)],[],[url(e)],undefined]),
  coverage:same(result.coverage,batchExpectedCoverage)
 };
 return {result,checks,pass:Object.values(checks).every(Boolean)};
}
/** Public synthetic report contains only fixed field names, codes and counts.
 * No arbitrary slugs, source identifiers, URLs, clock values or candidate text.
 * H28.3: run status and cross-branch link warnings are part of the output
 * contract (fixed field names only), so a consumer can never mistake an
 * interrupted run, or a link shared across branches, for a clean result. */
export function summarizeBatchResult(result:BatchResult){
 return {clinicCount:result.clinicCount,requestedSources:result.requestedSources,
  transportCalls:result.transportCalls,runStatus:result.runStatus??null,coverage:result.coverage,
  clinics:result.clinics.map((c,index)=>({caseIndex:index+1,calls:c.calls,codes:c.result.sources.map(s=>s.code),
   identities:c.result.sources.map(s=>s.identity),phoneAction:c.result.phone.action,phoneReason:c.result.phone.reason,
   runStatus:c.result.runStatus??null,linkWarnings:Object.keys(c.linkWarnings).sort()}))};
}
export function summarizeSyntheticBatch(batch:Awaited<ReturnType<typeof runSyntheticBatch>>){
 return {pass:batch.pass,checks:batch.checks,...summarizeBatchResult(batch.result)};
}
