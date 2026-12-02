import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireSource, acquireBatch, limits, type SourceTransport, type TransportResponse } from '../../scripts/clinics/acquire-source.ts';
import type { BranchAnchor } from '../../scripts/clinics/branch-identity.ts';
const a:BranchAnchor={slug:'sede-a',name:'Clínica A',zone:'Belén',address:'Calle A',phones:['2222-1111'],branchUrls:['https://clinic.example/a']};
const b:BranchAnchor={slug:'sede-b',name:'Clínica B',zone:'Gravilias',address:'Calle B',phones:['2222-1111'],branchUrls:['https://clinic.example/b']};
const catalog=[a,b],now=new Date('2026-11-29T12:00:00Z');
const req={id:'s1',url:'https://clinic.example/a',provenanceId:'p1',reuse:'public_fact' as const};
const allowed=new Set([req.url]);
const entity={'@type':'VeterinaryCare',name:a.name,address:{streetAddress:a.address,addressLocality:a.zone},telephone:'2222-3333',url:req.url,
 sameAs:['https://facebook.com/clinic-a','https://instagram.com/clinic.a','https://facebook.com/share/123','javascript:alert(1)'],
 openingHours:'Mo-Su 00:00-23:59',description:'PRIVATE_SYNTHETIC_MARKER'};
function transport(body:unknown,patch:Partial<TransportResponse>={}):SourceTransport{
 return async(url,options)=>{assert.equal(options.redirect,'error');assert.equal(options.maxBytes,limits.maxBytes);return {status:200,finalUrl:url,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body)),...patch};};
}
const acquire=(t:SourceTransport)=>acquireSource(req,a.slug,catalog,allowed,t,now);
test('single matched entity yields bounded ordinary contacts and social candidates only',async()=>{
 const r=await acquire(transport({'@graph':[entity,{...entity,name:b.name,address:{streetAddress:b.address,addressLocality:b.zone},url:b.branchUrls[0]}]}));
 assert.equal(r.code,'available');assert.deepEqual(r.contacts,[{field:'telefono1',value:'2222-3333'}]);assert.equal(r.socials.length,2);
 assert.ok(!JSON.stringify(r).includes('PRIVATE_SYNTHETIC_MARKER'));assert.ok(!JSON.stringify(r).includes('openingHours'));
});
test('wrong branch, multiple matching entities and parked site abstain',async()=>{
 for(const body of [{...entity,name:b.name,address:{streetAddress:b.address,addressLocality:b.zone},url:b.branchUrls[0]},[entity,entity]])assert.equal((await acquire(transport(body))).code,'identity_unresolved');
 assert.equal((await acquire(transport({'@type':'WebSite',name:'Domain for sale'}))).code,'no_entity');
});
test('no allowlist match means no transport; candidate-only is not a fact',async()=>{
 let calls=0;const t:SourceTransport=async()=>{calls++;throw Error('unexpected');};
 assert.equal((await acquireSource(req,a.slug,catalog,new Set(),t,now)).code,'invalid_request');assert.equal(calls,0);
 const r=await acquireSource({...req,reuse:'candidate_only'},a.slug,catalog,allowed,transport(entity),now);
 assert.equal(r.code,'candidate_only');assert.deepEqual(r.contacts,[]);
});
test('inaccessible, redirect, oversized and invalid inputs do not become negative facts',async()=>{
 for(const [patch,code] of [[{status:403},'inaccessible'],[{finalUrl:'https://other.example/'},'redirect'],
 [{body:Buffer.alloc(limits.maxBytes+1)},'oversized'],[{contentType:'text/plain'},'unsupported_content'],
 [{body:Buffer.from('{')},'invalid_document']] as const){
 const r=await acquire(transport(entity,patch));assert.equal(r.code,code);assert.deepEqual(r.contacts,[]);}
});
test('429 defers same host, continues another host, never retries immediately',async()=>{
 const second={...req,id:'s2',url:'https://clinic.example/b'},third={...req,id:'s3',url:'https://other.example/a'};
 let calls=0;const t:SourceTransport=async(url)=>{calls++;return {status:url===req.url?429:403,finalUrl:url,contentType:'application/json',body:Buffer.alloc(0),retryAfter:'120'};};
 const r=await acquireBatch([req,second,third],a.slug,catalog,new Set([req.url,second.url,third.url]),t,now);
 assert.equal(calls,2);assert.deepEqual(r.map(x=>x.code),['rate_limited','rate_limited','inaccessible']);assert.equal(r[1].retryAt,'2026-11-29T12:02:00.000Z');
 await assert.rejects(acquireBatch([req,req],a.slug,catalog,allowed,t,now),/request_budget_or_duplicate/);
});
