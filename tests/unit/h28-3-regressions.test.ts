import test from 'node:test';
import assert from 'node:assert/strict';
import {limits,type SourceTransport} from '../../scripts/clinics/acquire-source.ts';
import {simulateClinic,type SimulationInput} from '../../scripts/clinics/simulate-clinic.ts';
import {simulateClinicBatch,type BatchClinic} from '../../scripts/clinics/simulate-clinic-batch.ts';
import {summarizeBatchResult} from '../../scripts/clinics/synthetic-batch.ts';
import {HostCooldowns,MAX_REQUESTS_PER_HOST,MIN_HOST_INTERVAL_MS} from '../../scripts/clinics/host-cooldowns.ts';
import {fieldComparisonKey,fieldRetirementKey} from '../../scripts/clinics/field-values.ts';
import {sourcePlanIssues} from '../../scripts/clinics/request-plan.ts';
import {createReviewedTransport,type PinnedRequest} from '../../scripts/clinics/reviewed-transport.ts';
import type {BranchAnchor} from '../../scripts/clinics/branch-identity.ts';

// H28.3 — regressions for the A27 / H28.2f remediation boundaries. Every value is synthetic.
const now=new Date('2026-11-29T12:00:00Z');
const a:BranchAnchor={slug:'h283-a',name:'Veterinaria H283 A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://h283.example.org/a']};
const b:BranchAnchor={slug:'h283-b',name:'Veterinaria H283 B',zone:'Zona B',address:'Calle B',phones:['2222-1112'],branchUrls:['https://h283.example.org/b']};
const url=a.branchUrls[0];
const entity=(patch:Record<string,unknown>={})=>({'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone,streetAddress:a.address},telephone:'2222-1111',url,...patch});
const input=(patch:Partial<SimulationInput>={}):SimulationInput=>({target:a.slug,catalog:[a,b],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},now,...patch});
const transport=(body:unknown):SourceTransport=>async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body))});
const point=(contactType:string,telephone:string)=>({'@type':'ContactPoint',contactType,telephone});

// ---- Editorial equivalence versus exact destination ---------------------------------
test('H28.3 retired phones stay blocked in every historical notation, never restored as a proposal',async()=>{
 for(const retired of ['2222-3333','2222 3333','+506 2222 3333','(506) 2222-3333','506 2222-3333','00506 2222 3333','2222.3333','22223333']){
  const r=await simulateClinic(input({currentPhone:{current:'2222-1111',retiredValues:[retired]}}),transport(entity({telephone:'2222-3333'})));
  assert.deepEqual(r.phone,{action:'keep',current:'2222-1111',candidates:[],reason:'retired_value'},retired);
 }
 // Lenient parsing only widens a block: a different number or an unparseable string never blocks.
 for(const unrelated of ['2222-3334','(506) 2222-3334','2222-3333 ext 5','abc','5061 2345']){
  const r=await simulateClinic(input({currentPhone:{current:'2222-1111',retiredValues:[unrelated]}}),transport(entity({telephone:'2222-3333'})));
  assert.equal(r.phone.action,'propose',unrelated);
 }
 // The 506 country code is stripped only from a full 11-digit number; an 8-digit mobile that starts with 506 stays itself.
 assert.equal(fieldRetirementKey('telefono1','5061 2345'),'5061-2345');
 assert.equal(fieldRetirementKey('telefono1','506 5061 2345'),'5061-2345');
 assert.equal(fieldRetirementKey('telefono1','2222 33'),null);
 assert.equal(fieldRetirementKey('telefono1','2222-3333 ext 5'),null);
});

test('H28.3 retirement widens only what is blocked; agreement and exact values stay strict and unchanged',async()=>{
 // Agreement key is not widened by the retirement notation.
 assert.equal(fieldComparisonKey('telefono1','(506) 2222-3333'),null);
 assert.equal(fieldComparisonKey('facebook','https://facebook.com/h283?ref=x')!==fieldComparisonKey('facebook','https://facebook.com/h283'),true);
 assert.equal(fieldRetirementKey('facebook','https://facebook.com/h283?ref=x'),fieldRetirementKey('facebook','https://m.facebook.com/H283/'));
 assert.equal(fieldRetirementKey('instagram','https://www.instagram.com/h283?igshid=abc#top'),fieldRetirementKey('instagram','https://instagram.com/h283'));
 // Distinct profile IDs and other paths never merge.
 assert.notEqual(fieldRetirementKey('facebook','https://facebook.com/profile.php?id=100&ref=x'),fieldRetirementKey('facebook','https://facebook.com/profile.php?id=101'));
 assert.equal(fieldRetirementKey('facebook','https://facebook.com/profile.php?id=100&ref=x'),fieldRetirementKey('facebook','https://facebook.com/profile.php?id=100'));
 assert.notEqual(fieldRetirementKey('facebook','https://facebook.com/h283/posts'),fieldRetirementKey('facebook','https://facebook.com/h283'));
 // Web: root dot and fragment (never sent to a server) are equivalent; query and path case stay distinct.
 assert.equal(fieldRetirementKey('web','https://h283.example.org./a#contacto'),fieldRetirementKey('web','https://www.h283.example.org/a/'));
 assert.notEqual(fieldRetirementKey('web','https://h283.example.org/a?utm_source=x'),fieldRetirementKey('web','https://h283.example.org/a'));
 assert.notEqual(fieldRetirementKey('web','https://h283.example.org/A'),fieldRetirementKey('web','https://h283.example.org/a'));
 assert.notEqual(fieldRetirementKey('web','https://shop.h283.example.org/a'),fieldRetirementKey('web','https://h283.example.org/a'));
 // Candidates keep their exact retrieved representation; only the decision is blocked.
 const run=(retiredHrefs:string[],current='')=>simulateClinic(input({currentWeb:{current,candidateSourceIds:['s1'],retiredHrefs}}),transport(entity()));
 for(const retired of ['https://h283.example.org./a','https://h283.example.org/a#frag','http://www.h283.example.org/a/']){
  assert.deepEqual((await run([retired])).websiteReview,{current:'',action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'},retired);
 }
 const exact=await run([],'');
 assert.deepEqual(exact.websiteReview?.candidates,[url]);
});

test('H28.3 retired social profiles and additional contacts block every tracking or notation variant',async()=>{
 for(const field of ['facebook','instagram'] as const){
  const bare='https://'+field+'.com/h283-a';
  for(const retired of [bare+'?ref=page_internal',bare+'/?igshid=abc','https://www.'+field+'.com/H283-A#about']){
   const r=await simulateClinic(input({currentSocials:{[field]:{current:'',retiredValues:[retired]}}}),transport(entity({sameAs:[bare]})));
   assert.deepEqual(r.socialReviews[field],{current:'',action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'},retired);
  }
  // A different profile is not blocked by a retired one.
  const other=await simulateClinic(input({currentSocials:{[field]:{current:'',retiredValues:[bare+'-old?ref=x']}}}),transport(entity({sameAs:[bare]})));
  assert.equal(other.socialReviews[field]?.reason,'profile_review_required');
 }
 const contacts=await simulateClinic(input({currentAdditionalContacts:{telefono2:{current:'',retiredValues:['(506) 2222-3333']},whatsapp:{current:'',retiredValues:['8888.1111']}}}),
  transport(entity({contactPoint:[point('secondary telephone','2222-3333'),point('WhatsApp','+506 8888 1111')]})));
 assert.deepEqual(contacts.additionalContactReviews,{
  telefono2:{current:'',action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'},
  whatsapp:{current:'',action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'}});
});

// ---- Identity independence and partial contradictions ---------------------------------
test('H28.3 a dependent source poisons the whole field decision; none of the evaluated value acts as anchor',async()=>{
 // Name and zone alone never resolve a branch, so every field review abstains rather than propose.
 const weak={'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone},telephone:'2222-3333',sameAs:['https://facebook.com/h283-a'],
  contactPoint:[point('WhatsApp','8888-1111')]};
 const r=await simulateClinic(input({currentSocials:{facebook:{current:''}},currentAdditionalContacts:{whatsapp:{current:''}},currentIdentity:{direccion:{current:a.address}}}),transport(weak));
 assert.equal(r.sources[0].code,'identity_unresolved');
 assert.equal(r.phone.action,'keep');
 assert.equal(r.socialReviews.facebook?.candidates.length,0);
 assert.deepEqual(r.additionalContactReviews?.whatsapp?.candidates,[]);
 assert.deepEqual(r.identityReviews.direccion?.candidates,[]);
 // The only anchors left once the evaluated address is removed are name and zone: the review abstains.
 const selfAnchored={'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone,streetAddress:a.address}};
 const s=await simulateClinic(input({currentIdentity:{direccion:{current:a.address}}}),transport(selfAnchored));
 assert.equal(s.sources[0].code,'available');
 assert.deepEqual(s.identityReviews.direccion,{current:a.address,action:'review',reason:'identity_unresolved',candidates:[],scope:'candidate_only'});
});

test('H28.3 partial and cross-source phone contradictions never become a proposal',async()=>{
 const second='https://h283.example.org/contacto';
 const mixed=async(body2:unknown):Promise<SourceTransport>=>async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(u===url?entity({telephone:'2222-3333'}):body2))});
 const requests=[{id:'s1',url,provenanceId:'p1',reuse:'public_fact' as const},{id:'s2',url:second,provenanceId:'p2',reuse:'public_fact' as const}];
 const base={requests,allowedUrls:new Set([url,second])};
 // Two valid, independent pages assert different phones: review the conflict.
 let r=await simulateClinic(input(base),await mixed({...entity({telephone:'2222-4444'}),url:second,address:{streetAddress:a.address,addressLocality:a.zone}}));
 assert.equal(r.phone.action,'review');assert.equal(r.phone.reason,'conflict');assert.deepEqual(r.phone.candidates,['2222-3333','2222-4444']);
 // Second page is a plausible claim about the target but cannot be accepted as an entity: veto, no proposal.
 r=await simulateClinic(input(base),await mixed({'@type':'VeterinaryCare',name:a.name,address:{streetAddress:a.address},telephone:'2222-5555'}));
 assert.notEqual(r.phone.action,'propose');
 // Unresolved second page (claims about a different branch only) does not veto the first page.
 r=await simulateClinic(input(base),await mixed({'@type':'VeterinaryCare',name:b.name,address:{streetAddress:b.address,addressLocality:b.zone},telephone:'2222-6666'}));
 assert.equal(r.phone.action,'propose');assert.deepEqual(r.phone.candidates,['2222-3333']);
});

// ---- Shared budgets, preflight consistency ---------------------------------------------
const hostUrls=(host:string,n:number,prefix='p')=>Array.from({length:n},(_,i)=>`https://${host}/${prefix}${i}`);
test('H28.3 the plan-level budget and the batch simulator reject exactly the same plans',async()=>{
 const cases:{name:string;urls:string[];blocked:boolean}[]=[
  {name:'eight on one group',urls:hostUrls('shared.example.org',8),blocked:false},
  {name:'nine on one group',urls:hostUrls('shared.example.org',9),blocked:true},
  {name:'eight apex + one www',urls:[...hostUrls('shared.example.org',8),'https://www.shared.example.org/x'],blocked:true},
  {name:'split across www and apex, eight total',urls:[...hostUrls('shared.example.org',4),...hostUrls('www.shared.example.org',4)],blocked:false},
  {name:'sibling subdomains do not share',urls:[...hostUrls('a.shared.example.org',8),...hostUrls('b.shared.example.org',8)],blocked:false},
  {name:'exact duplicate after fragment-free normalization',urls:['https://x.example.org/a','https://x.example.org/a'],blocked:true},
  {name:'root-dot host is the same resource',urls:['https://x.example.org/a','https://x.example.org./a'],blocked:true},
  {name:'case-insensitive host',urls:['https://x.example.org/a','https://X.EXAMPLE.ORG/a'],blocked:true},
  {name:'invalid URL',urls:['not a url'],blocked:true}];
 for(const c of cases){
  assert.equal(sourcePlanIssues(c.urls).length>0,c.blocked,c.name);
  // Split into clinics of at most eight requests each, as a real plan must be.
  const catalog=Array.from({length:Math.ceil(c.urls.length/8)},(_,i)=>({slug:'budget-'+i,name:'N'+i,zone:'Z'+i,address:'A'+i,phones:['2222-'+String(2000+i)],branchUrls:['https://own'+i+'.example.org/x']}));
  const inputs:BatchClinic[]=catalog.map((anchor,i)=>{
   const chunk=c.urls.slice(i*8,i*8+8).map((u,j)=>({id:'r'+j,url:u,provenanceId:'q'+j,reuse:'public_fact' as const}));
   return {target:anchor.slug,now,requests:chunk,allowedUrls:new Set(chunk.map(r=>r.url)),currentPhone:{current:anchor.phones[0]}};
  });
  let calls=0;
  const run=simulateClinicBatch(catalog,inputs,async()=>{calls++;return {status:404,finalUrl:'',contentType:'text/plain',body:Buffer.alloc(0)};});
  if(c.blocked){await assert.rejects(run,/invalid_batch_plan/,c.name);assert.equal(calls,0,c.name);}
  else await run;
 }
});

// ---- Monotonic clock and grant expiry ------------------------------------------------------
const grant={url:'https://clinic.example.org/contacto',expiresAt:'2027-06-01T00:00:00Z',reviewRef:'review-synthetic',target:'sede-a',provenanceId:'p1',access:'approved' as const,reuse:'public_fact' as const};
const opts={signal:new AbortController().signal,maxBytes:1024,redirect:'error' as const,scope:{target:grant.target,provenanceId:grant.provenanceId,reuse:grant.reuse}};
const dial=async(r:PinnedRequest)=>({status:200,finalUrl:r.url.href,contentType:'application/json',body:Buffer.from('{}')});
const dns=async()=>['93.184.216.34'];
test('H28.3 spacing follows the monotonic clock, never the wall clock; a regressed monotonic clock is refused until it catches up',async()=>{
 let wall=Date.parse('2026-11-29T12:00:00Z'),mono=1000,dials=0;
 const t=createReviewedTransport([grant],()=>new Date(wall),dns,async r=>{dials++;return dial(r);},()=>mono);
 await t(grant.url,opts);
 // Wall clock jumping forward a day does not satisfy the spacing requirement.
 wall+=86_400_000-1;
 await assert.rejects(t(grant.url,opts),/host_spacing_required/);
 // Wall clock moving backwards does not reopen or close anything either.
 wall-=7*86_400_000;
 await assert.rejects(t(grant.url,opts),/host_spacing_required/);
 mono+=MIN_HOST_INTERVAL_MS-1;
 await assert.rejects(t(grant.url,opts),/host_spacing_required/);
 mono+=1;wall=Date.parse('2026-11-29T12:00:00Z');
 assert.equal((await t(grant.url,opts)).status,200);
 assert.equal(dials,2);
 // A monotonic clock that goes backwards is refused with no network activity...
 mono-=1;
 await assert.rejects(t(grant.url,opts),/invalid_transport_clock/);
 assert.equal(dials,2);
 // ...and is not trusted again until it passes its previous maximum and the spacing has elapsed.
 mono+=MIN_HOST_INTERVAL_MS+1;
 assert.equal((await t(grant.url,opts)).status,200);
 assert.equal(dials,3);
});
test('H28.3 cooldown state rejects regressed and non-finite clocks, shares www and apex, keeps siblings apart',()=>{
 const c=new HostCooldowns();
 const later=new Date('2026-11-29T12:00:10Z');
 c.defer('https://shared.example.org/a','rate_limited','2026-11-29T12:05:00Z',later);
 assert.ok(c.get('https://www.shared.example.org/other',later));
 assert.equal(c.get('https://sub.shared.example.org/',later),null);
 assert.throws(()=>c.get('https://shared.example.org/',new Date('2026-11-29T12:00:09Z')),/invalid_or_regressed_clock/);
 assert.throws(()=>c.get('https://shared.example.org/',new Date(NaN)),/invalid_or_regressed_clock/);
});
test('H28.3 grant expiry is exclusive at the boundary and rechecked after DNS before any socket opens',async()=>{
 let dials=0,wall=Date.parse('2026-11-29T12:00:00Z');
 const exact=createReviewedTransport([{...grant,expiresAt:'2026-11-29T12:00:00Z'}],()=>new Date(wall),dns,async r=>{dials++;return dial(r);});
 await assert.rejects(exact(grant.url,opts),/grant_not_valid/);
 // Expires while DNS is resolving: no socket.
 const slow=createReviewedTransport([{...grant,expiresAt:'2026-11-29T12:00:05Z'}],()=>new Date(wall),async()=>{wall+=5000;return ['93.184.216.34'];},async r=>{dials++;return dial(r);});
 await assert.rejects(slow(grant.url,opts),/grant_expired/);
 assert.equal(dials,0);
 // Invalid grant timestamps are refused at construction.
 assert.throws(()=>createReviewedTransport([{...grant,expiresAt:'not-a-date'}],()=>new Date(wall),dns,dial),/invalid_grant/);
});

// ---- Planned versus admitted versus executed -------------------------------------------------
test('H28.3 an unpaced plan is only partly executable: planned, admitted and executed requests diverge by design',async()=>{
 const urls=hostUrls('paced.example.org',3);
 const grants=urls.map((u,i)=>({...grant,url:u,provenanceId:'p'+i}));
 const ledger={planned:urls.length,admitted:0,executed:0,refused:[] as string[]};
 const t=createReviewedTransport(grants,()=>now,dns,async r=>{ledger.executed++;return dial(r);},()=>0);
 for(const [i,u] of urls.entries()){
  try{await t(u,{...opts,scope:{...opts.scope,provenanceId:'p'+i}});ledger.admitted++;}
  catch(e){ledger.refused.push((e as Error).message);}
 }
 // The transport refuses, rather than waits: back-to-back requests to one group are not executable.
 assert.deepEqual(ledger,{planned:3,admitted:1,executed:1,refused:['host_spacing_required','host_spacing_required']});
 assert.ok(MAX_REQUESTS_PER_HOST>=urls.length);
});

// ---- Interrupted runs, late cancellation ------------------------------------------------------
const transportFor=(body:unknown):SourceTransport=>async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body))});
test('H28.3 a transport that settles inside the drain window does not close the run; one that never settles does',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const settle=async<T>(pending:Promise<T>,entered:Promise<void>):Promise<T>=>{
  await entered;
  t.mock.timers.tick(limits.timeoutMs);
  for(let n=0;n<8;n++)await Promise.resolve();
  t.mock.timers.tick(limits.abortDrainMs);
  return pending;
 };
 // Late but settled: rejects a moment after the abort, inside the drain budget.
 const lateEntered=Promise.withResolvers<void>();
 const late:SourceTransport=(_u,o)=>new Promise((_,reject)=>{
  lateEntered.resolve();
  o.signal.addEventListener('abort',()=>queueMicrotask(()=>reject(Error('late_but_settled'))),{once:true});
 });
 const run={transportStalled:false};
 const settled=await settle(simulateClinic(input(),late,run),lateEntered.promise);
 assert.equal(run.transportStalled,false);
 assert.equal(settled.runStatus,undefined);
 assert.equal(settled.sources[0].code,'temporary_failure');
 // Non-cooperative: ignores the signal entirely, so the whole run closes.
 const neverEntered=Promise.withResolvers<void>();
 const never:SourceTransport=()=>{neverEntered.resolve();return new Promise(()=>{});};
 const stalledRun={transportStalled:false};
 const r=await settle(simulateClinic(input(),never,stalledRun),neverEntered.promise);
 assert.equal(stalledRun.transportStalled,true);
 assert.equal(r.runStatus,'transport_stalled');
 assert.equal(r.sources[0].code,'transport_stalled');
 assert.equal(r.phone.action,'keep');
 // A closed run issues no further transport call even for another branch.
 let calls=0;
 const after=await simulateClinic(input(),async u=>{calls++;return {status:200,finalUrl:u,contentType:'application/json',body:Buffer.from('{}')};},stalledRun);
 assert.equal(calls,0);
 assert.equal(after.sources[0].code,'transport_stalled');
 // An explicit caller abort keeps its own code and does not close a run that was conforming.
 const ctl=new AbortController();ctl.abort();
 const cancelRun={transportStalled:false};
 const cancelled=await simulateClinic(input({signal:ctl.signal} as Partial<SimulationInput>),transportFor(entity()),cancelRun);
 assert.equal(cancelRun.transportStalled,false);
 assert.equal(cancelled.sources[0].code,'available');
});

test('H28.3 after a stall no phone proposal survives in any row; link candidates stay review-only and the status is in the public contract',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const catalog=[a,b];
 const clinicOf=(anchor:BranchAnchor):BatchClinic=>({target:anchor.slug,now,requests:[{id:'s1',url:anchor.branchUrls[0],provenanceId:'p1',reuse:'public_fact'}],
  allowedUrls:new Set([anchor.branchUrls[0]]),currentPhone:{current:anchor.phones[0]},currentSocials:{facebook:{current:''}}});
 const entered=Promise.withResolvers<void>();
 let calls=0;
 const first:SourceTransport=async u=>{
  calls++;
  if(calls===1)return {status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity({telephone:'2222-3333',sameAs:['https://facebook.com/h283-a']})))};
  entered.resolve();
  return new Promise(()=>{});
 };
 const pending=simulateClinicBatch(catalog,[clinicOf(a),clinicOf(b)],first);
 await entered.promise;
 t.mock.timers.tick(limits.timeoutMs);
 for(let n=0;n<8;n++)await Promise.resolve();
 t.mock.timers.tick(limits.abortDrainMs);
 const result=await pending;
 assert.equal(result.runStatus,'transport_stalled');
 assert.equal(result.clinics.every(c=>c.result.phone.action!=='propose'),true);
 assert.equal(result.clinics[0].result.phone.reason,'run_interrupted');
 assert.equal(result.coverage.telefono1.propose,0);
 // Link candidates are never 'propose'; they remain editorial review items.
 for(const c of result.clinics)for(const d of Object.values(c.result.socialReviews))assert.notEqual(d.action as string,'propose');
 const summary=summarizeBatchResult(result);
 assert.equal(summary.runStatus,'transport_stalled');
 assert.deepEqual(summary.clinics.map(c=>c.runStatus),['transport_stalled','transport_stalled']);
 assert.equal(summary.clinics[0].phoneReason,'run_interrupted');
 assert.equal(JSON.stringify(summary).includes('h283'),false,'no slugs, URLs or values in the public summary');
});

// ---- Brand profile versus branch profile; output contract ---------------------------------
test('H28.3 brand profiles shared across branches raise a warning in the public contract, never a change',async()=>{
 const catalog=[a,b];
 const brand='https://facebook.com/h283-brand';
 const clinicOf=(anchor:BranchAnchor,current:string):BatchClinic=>({target:anchor.slug,now,requests:[{id:'s1',url:anchor.branchUrls[0],provenanceId:'p1',reuse:'public_fact'}],
  allowedUrls:new Set([anchor.branchUrls[0]]),currentPhone:{current:anchor.phones[0]},currentSocials:{facebook:{current}}});
 const doc=(anchor:BranchAnchor)=>({'@type':'VeterinaryCare',name:anchor.name,url:anchor.branchUrls[0],telephone:anchor.phones[0],
  address:{addressLocality:anchor.zone,streetAddress:anchor.address},sameAs:[brand,'https://facebook.com/'+anchor.slug]});
 const batch=await simulateClinicBatch(catalog,[clinicOf(a,''),clinicOf(b,brand)],async(u,o)=>({status:200,finalUrl:u,contentType:'application/ld+json',
  body:Buffer.from(JSON.stringify(doc(o.scope?.target===a.slug?a:b)))}));
 // Two profiles in one page: ambiguous, no candidate at all, therefore no warning from a candidate;
 // the baseline of the second branch is not compared with an absent candidate.
 assert.deepEqual(batch.clinics.map(c=>c.result.socialReviews.facebook?.candidates),[[],[]]);
 // Single shared brand profile: the page declares only the brand profile.
 const single=await simulateClinicBatch(catalog,[clinicOf(a,''),clinicOf(b,'')],async(u,o)=>({status:200,finalUrl:u,contentType:'application/ld+json',
  body:Buffer.from(JSON.stringify({...doc(o.scope?.target===a.slug?a:b),sameAs:[brand]}))}));
 assert.deepEqual(single.clinics.map(c=>c.linkWarnings),[{facebook:'cross_branch_candidate'},{facebook:'cross_branch_candidate'}]);
 assert.deepEqual(single.clinics.map(c=>c.result.socialReviews.facebook?.action),['review','review']);
 const summary=summarizeBatchResult(single);
 assert.deepEqual(summary.clinics.map(c=>c.linkWarnings),[['facebook'],['facebook']]);
 assert.equal(summary.runStatus,null);
 assert.equal(JSON.stringify(summary).includes('h283'),false);
 // A www/m alias of the same brand profile is the same collision.
 const alias=await simulateClinicBatch(catalog,[clinicOf(a,''),clinicOf(b,'https://m.facebook.com/H283-Brand/')],async(u,o)=>({status:200,finalUrl:u,contentType:'application/ld+json',
  body:Buffer.from(JSON.stringify({...doc(o.scope?.target===a.slug?a:b),sameAs:[brand]}))}));
 assert.equal(alias.clinics[0].linkWarnings.facebook,'cross_branch_candidate');
 // A profile tracking-parameter variant is also the same profile for warning purposes.
 const tracked=await simulateClinicBatch(catalog,[clinicOf(a,''),clinicOf(b,brand+'?ref=page_internal')],async(u,o)=>({status:200,finalUrl:u,contentType:'application/ld+json',
  body:Buffer.from(JSON.stringify({...doc(o.scope?.target===a.slug?a:b),sameAs:[brand]}))}));
 assert.equal(tracked.clinics[0].linkWarnings.facebook,'cross_branch_candidate');
});
