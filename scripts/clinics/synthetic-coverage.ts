import {isDeepStrictEqual} from 'node:util';
import {simulateClinicBatch,type BatchClinic} from './simulate-clinic-batch.ts';
import {CONSOLIDATED_COVERAGE_SCHEMA,consolidateCoverage,type ConsolidatedCoverage} from './consolidated-coverage.ts';
import {emptySchedule,scheduleSchema} from '../../src/lib/clinic-schema.ts';
import type {BranchAnchor} from './branch-identity.ts';
import type {SourceTransport,TransportResponse} from './acquire-source.ts';

// H29.1 synthetic scenario. Four synthetic branches, none a real clinic or
// the six P1 clinics; hosts are reserved example domains and nothing is fetched.
const now=new Date('2026-11-29T12:00:00Z');
const anchor=(id:string):BranchAnchor=>({slug:'cov-'+id,name:'Cobertura '+id,zone:'Zona '+id,address:'Calle '+id,phones:['2222-10'+id.charCodeAt(0)],branchUrls:['https://'+id+'.example.org/sede']});
export const coverageCatalog=['a','b','c','d'].map(anchor);
const [a,b,c,d]=coverageCatalog;
const currentSchedule={current:scheduleSchema.parse(emptySchedule())};
const hours=(dayOfWeek:string,opens:string,closes:string)=>({'@type':'OpeningHoursSpecification',dayOfWeek,opens,closes});
const url=(x:BranchAnchor)=>x.branchUrls[0];
const point=(contactType:string,telephone:string)=>({'@type':'ContactPoint',contactType,telephone});
const entity=(x:BranchAnchor,extra:Record<string,unknown>={})=>({'@type':'VeterinaryCare',name:x.name,
 address:{addressLocality:x.zone,streetAddress:x.address,addressRegion:'San José'},telephone:x.phones[0],url:url(x),
 sameAs:['https://facebook.com/'+x.slug,'https://instagram.com/'+x.slug],
 contactPoint:[point('secondary telephone','2222-3333'),point('WhatsApp','8888-1111')],
 geo:{'@type':'GeoCoordinates',latitude:9.9341,longitude:-84.0877},...extra});
const response=(u:string,body:unknown,patch:Partial<TransportResponse>={}):TransportResponse=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body)),...patch});
function full(x:BranchAnchor,provincia:string,withRequest=true):BatchClinic{
 const requests=withRequest?[{id:'s1',url:url(x),provenanceId:'p1',reuse:'public_fact' as const}]:[];
 return {target:x.slug,now,requests,allowedUrls:new Set(requests.map(r=>r.url)),currentPhone:{current:x.phones[0]},
  currentAdditionalContacts:{telefono2:{current:''},whatsapp:{current:''}},
  currentWeb:{current:url(x),candidateSourceIds:withRequest?['s1']:[]},
  currentSocials:{facebook:{current:''},instagram:{current:''}},
  currentLocation:{current:null},
  currentIdentity:{nombre:{current:x.name},zona:{current:x.zone},direccion:{current:x.address},provincia:{current:provincia}}};
}
export const coverageInputs:readonly BatchClinic[]=[
 {...full(a,''),currentSchedule},                       // matched source: every field produces a candidate or agreement
 {...full(b,'San José'),currentSchedule},               // source resolves to another branch: nothing usable
 full(c,''),                       // rate limited: no evidence at all
 {target:d.slug,now,requests:[],allowedUrls:new Set(),currentPhone:{current:d.phones[0]}} // only the phone is planned
];
const fixtures=new Map<string,TransportResponse>([
 [url(a),response(url(a),entity(a,{openingHoursSpecification:[hours('Monday','08:00','17:00'),hours('Sunday','00:00','00:00')]}))],
 [url(b),response(url(b),entity(c))],
 [url(c),response(url(c),{},{status:429,retryAfter:'120'})]
]);
type Row=Pick<ConsolidatedCoverage['fields'][keyof ConsolidatedCoverage['fields']],'planned'|'notPlanned'|'missingDecision'|'proposals'>&{
 candidates:number;agreements:number;conflicts:number;protectedDecisions:number;abstentions:number;negativeFindings:number};
const row=(planned:number,notPlanned:number,o:Partial<Row>={}):Row=>({planned,notPlanned,missingDecision:0,proposals:0,candidates:0,agreements:0,conflicts:0,protectedDecisions:0,abstentions:0,negativeFindings:0,...o});
// Hand-derived oracle: a=matched, b=source resolves to another branch (no usable evidence reaches the reconcilers),
// c=429 (no evidence), d=phone only planned.
export const coverageExpected:Record<string,Row>={
 telefono1:row(4,0,{agreements:1,abstentions:3}),     // a agrees; b,c,d no evidence
 telefono2:row(3,1,{candidates:1,abstentions:2}),
 whatsapp:row(3,1,{candidates:1,abstentions:2}),
 web:row(3,1,{agreements:1,abstentions:2}),
 facebook:row(3,1,{candidates:1,abstentions:2}),
 instagram:row(3,1,{candidates:1,abstentions:2}),
 nombre:row(3,1,{agreements:1,abstentions:2}),
 zona:row(3,1,{agreements:1,abstentions:2}),
 direccion:row(3,1,{agreements:1,abstentions:2}),
 provincia:row(3,1,{protectedDecisions:1,abstentions:2}), // identity fields are always protected: a differing candidate is never a plain candidate
 ubicacion:row(3,1,{candidates:1,abstentions:2}),
 horario:row(7*2,7*2,{candidates:2,abstentions:12}),
 horarioExcepciones:row(0,0)
};
export async function runSyntheticCoverage(){
 const trace:string[]=[];
 let unexpected=0;
 const transport:SourceTransport=async(u,options)=>{
  trace.push((options.scope?.target??'?')+' '+u);
  const f=fixtures.get(u);if(!f){unexpected++;throw Error('unexpected_coverage_request');}return f;
 };
 const batch=await simulateClinicBatch(coverageCatalog,coverageInputs,transport);
 const report=consolidateCoverage(coverageInputs,batch.clinics.map(x=>x.result));
 return {batch,report,trace,unexpected};
}
const flat=(r:ConsolidatedCoverage['fields'][keyof ConsolidatedCoverage['fields']])=>({planned:r.planned,notPlanned:r.notPlanned,missingDecision:r.missingDecision,proposals:r.proposals,
 candidates:r.outcomes.candidates,agreements:r.outcomes.agreements,conflicts:r.outcomes.conflicts,protectedDecisions:r.outcomes.protectedDecisions,abstentions:r.outcomes.abstentions,negativeFindings:r.outcomes.negativeFindings});
export function summarizeSyntheticCoverage(run:Awaited<ReturnType<typeof runSyntheticCoverage>>){
 const {report}=run;
 const checks={
  transport:run.unexpected===0&&run.trace.length===3,
  fields:Object.keys(coverageExpected).every(f=>isDeepStrictEqual(flat(report.fields[f as keyof typeof report.fields]),coverageExpected[f])),
  contract:report.schemaVersion===CONSOLIDATED_COVERAGE_SCHEMA&&Object.keys(report.fields).length===Object.keys(coverageExpected).length&&
   Object.values(report.fields).every(r=>r.candidateRate.numerator===r.outcomes.candidates&&
    r.abstentionRate.numerator===r.outcomes.abstentions&&r.candidateRate.denominator===r.planned&&r.abstentionRate.denominator===r.planned),
  noRun:report.runStatus===null,
  honest:report.verifiedFacts==='not_evaluated'&&report.realPrecision==='not_evaluated'
 };
 return {pass:Object.values(checks).every(Boolean),checks,report};
}
