import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateClinic,type SimulationInput} from '../../scripts/clinics/simulate-clinic.ts';
import {fieldComparisonKey,fieldRetirementKey} from '../../scripts/clinics/field-values.ts';
import {reconcileSocialCandidates,type SocialCandidate} from '../../scripts/clinics/social-candidate-review.ts';
import type {BranchAnchor,SourceIdentity} from '../../scripts/clinics/branch-identity.ts';
import {clinicPageHref} from '../../src/lib/clinic-links.ts';
import {evaluateClinicLink} from '../../src/lib/clinic-link-review.ts';
import type {SourceTransport} from '../../scripts/clinics/acquire-source.ts';

const now=new Date('2026-11-29T12:00:00Z');
const a:BranchAnchor={slug:'audit-a',name:'Veterinaria Auditoria A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://audit.example.org/a']};
const b:BranchAnchor={slug:'audit-b',name:'Veterinaria Auditoria B',zone:'Zona B',address:'Calle B',phones:['2222-1112'],branchUrls:['https://audit.example.org/b']};
const url=a.branchUrls[0];
const entity=(patch:Record<string,unknown>={})=>({'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone,streetAddress:a.address},telephone:'2222-1111',url,...patch});
const input=(patch:Partial<SimulationInput>={}):SimulationInput=>({target:a.slug,catalog:[a,b],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},now,...patch});
const transport=(body:unknown):SourceTransport=>async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body))});
test('A27-01 social aliases cannot rediscover retired profiles, exact baseline retained',async()=>{
 for(const field of ['facebook','instagram'] as const){
  const retired='https://'+field+'.com/audit-vet-a';
  for(const variant of [retired,'https://www.'+field+'.com/Audit-Vet-A/','https://m.'+field+'.com/audit-vet-a',retired+'/']){
   const r=await simulateClinic(input({currentSocials:{[field]:{current:'',retiredValues:[retired],protectedDecision:true}}}),transport(entity({sameAs:[variant]})));
   assert.deepEqual(r.socialReviews[field],{current:'',action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'});
   const agreement=await simulateClinic(input({currentSocials:{[field]:{current:retired}}}),transport(entity({sameAs:[variant]})));
   assert.equal(agreement.socialReviews[field]?.reason,'agrees');
   assert.equal(agreement.socialReviews[field]?.current,retired);
   assert.deepEqual(agreement.socialReviews[field]?.candidates,[variant]);
  }
 }
});
test('A27-01 equivalent profiles deduplicate but distinct profile IDs and handles never merge',async()=>{
 const first='https://www.facebook.com/Audit-Vet-A/',alias='https://m.facebook.com/audit-vet-a';
 const r=await simulateClinic(input({currentSocials:{facebook:{current:''}}}),transport(entity({sameAs:[first,alias]})));
 assert.deepEqual(r.socialReviews.facebook?.candidates,[first]);
 assert.equal(r.socialCandidates.length,1);
 const distinct=await simulateClinic(input({currentSocials:{facebook:{current:''}}}),transport(entity({sameAs:[first,'https://facebook.com/other']})));
 assert.deepEqual(distinct.socialCandidates,[]);
 assert.equal(fieldComparisonKey('facebook','https://www.facebook.com/profile.php?id=123'),fieldComparisonKey('facebook','https://m.facebook.com/profile.php?id=123'));
 assert.notEqual(fieldComparisonKey('facebook','https://facebook.com/profile.php?id=123'),fieldComparisonKey('facebook','https://facebook.com/profile.php?id=124'));
 assert.notEqual(fieldComparisonKey('facebook','https://facebook.com/clinic-a?x=1'),fieldComparisonKey('facebook','https://facebook.com/clinic-a'));
 const candidates:SocialCandidate[]=[{sourceId:'s1',field:'facebook',value:first,status:'unverified'},{sourceId:'s2',field:'facebook',value:alias,status:'unverified'}];
 const bySource=new Map<string,SourceIdentity>([['s1',{name:a.name,address:a.address}],['s2',{name:b.name,address:b.address}]]);
 assert.equal(reconcileSocialCandidates('facebook',a.slug,{current:''},candidates,{catalog:[a,b],bySource}).reason,'identity_unresolved');
});
test('A27-02 equivalent retired web hrefs block candidate and flag existing value without rewriting',async()=>{
 const run=(current:string,retiredHrefs:string[])=>simulateClinic(input({currentWeb:{current,candidateSourceIds:['s1'],retiredHrefs}}),transport(entity()));
 for(const retired of [url,url+'/','https://www.audit.example.org/a']){
  assert.deepEqual((await run('',[retired])).websiteReview,{current:'',action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'});
  assert.deepEqual((await run(url,[retired])).websiteReview,{current:url,action:'review',reason:'retired_link',candidates:[],scope:'candidate_only'});
 }
 for(const unrelated of ['https://audit.example.org/A','https://shop.audit.example.org/a','https://audit.example.org/other','https://audit.example.org/a?x=1']){
  assert.deepEqual((await run('',[unrelated])).websiteReview,{current:'',action:'review',reason:'website_review_required',candidates:[url],scope:'candidate_only'});
 }
 // Different exact destination is not certified equivalent; public href and
 // editorial policy remain exact and are deliberately unaffected.
 assert.equal((await run(url+'/',[])).websiteReview?.reason,'website_review_required');
 assert.equal(clinicPageHref('web',url+'/'),url+'/');
 assert.equal(evaluateClinicLink({slug:a.slug,field:'web',currentHref:'',proposedHref:url,retiredHrefs:[url+'/']},now).reason,'review_required');
 assert.notEqual(fieldRetirementKey('web',url),fieldRetirementKey('web','https://audit.example.org/A'));
});
test('A27-03 identity comparison aligns case and compatibility variants with the resolver',async()=>{
 const run=(field:'nombre'|'zona'|'direccion',value:string,current:string,retiredValues:string[])=>{
  const patch=field==='nombre'?{name:value}:{address:{addressLocality:field==='zona'?value:a.zone,streetAddress:field==='direccion'?value:a.address}};
  return simulateClinic(input({currentIdentity:{[field]:{current,retiredValues}}}),transport(entity(patch)));
 };
 for(const [field,current,retired] of [['nombre',a.name,'Nombre Viejo'],['zona',a.zone,'Zona Vieja'],['direccion',a.address,'Calle Vieja']] as const){
  const r=await run(field,retired.toUpperCase(),current,[retired]);
  assert.deepEqual(r.identityReviews[field],{current,action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'});
  const agree=await run(field,current.toUpperCase(),current,[]);
  assert.equal(agree.identityReviews[field]?.reason,'agrees');
  assert.equal(agree.identityReviews[field]?.current,current);
 }
 assert.equal(fieldComparisonKey('direccion','Ｃａｌｌｅ A'),fieldComparisonKey('direccion','Calle A'));
});
