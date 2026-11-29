import test from 'node:test';
import assert from 'node:assert/strict';
import { HostCooldowns,DEFAULT_COOLDOWN_MS,MIN_COOLDOWN_MS } from '../../scripts/clinics/host-cooldowns.ts';
import { acquireBatch, type SourceTransport } from '../../scripts/clinics/acquire-source.ts';

const epoch=new Date('2026-11-29T12:00:00Z');
const at=(ms:number)=>new Date(epoch.getTime()+ms);
const a='https://clinic.example/a',b='https://clinic.example/b',c='https://other.example/a';
const req=(url:string,id:string)=>({url,id,provenanceId:id,reuse:'public_fact' as const});
test('honor long Retry-After without shortening; default and minimum delay',()=>{
 const state=new HostCooldowns();
 const long=at(2*86400000).toISOString();
 assert.equal(state.defer(a,'rate_limited',long,epoch).retryAt,long);
 assert.equal(state.defer(b,'temporary_failure',at(1000).toISOString(),epoch).retryAt,long);
 assert.equal(state.get(b,at(2*86400000-1))?.retryAt,long);
 assert.equal(state.get(b,at(2*86400000)),null);
 const t=at(2*86400000);
 assert.equal(state.defer(a,'rate_limited',null,t).retryAt,new Date(t.getTime()+DEFAULT_COOLDOWN_MS).toISOString());
 const other=new HostCooldowns();
 assert.equal(other.defer(a,'rate_limited',epoch.toISOString(),epoch).retryAt,at(MIN_COOLDOWN_MS).toISOString());
});
test('shared host cooldown survives different branch batches and does not defer other hosts',async()=>{
 const state=new HostCooldowns();let calls=0;
 const transport:SourceTransport=async url=>{calls++;return {status:url===a?429:403,finalUrl:url,contentType:'application/json',body:Buffer.alloc(0),retryAfter:'120'};};
 const allowed=new Set([a,b,c]);
 const first=await acquireBatch([req(a,'s1')],'sede-a',[],allowed,transport,epoch,undefined,state);
 assert.equal(first[0].code,'rate_limited');
 const second=await acquireBatch([req(b,'s2'),req(c,'s3')],'sede-b',[],allowed,transport,at(119000),undefined,state);
 assert.equal(calls,2);assert.deepEqual(second.map(x=>x.code),['rate_limited','inaccessible']);
 assert.equal(second[0].retryAt,at(120000).toISOString());
 const third=await acquireBatch([req(b,'s2')],'sede-b',[],allowed,transport,at(120000),undefined,state);
 assert.equal(calls,3);assert.equal(third[0].code,'inaccessible');
});
test('temporary failure without a header defers next batch; regressing clock fails closed',async()=>{
 const state=new HostCooldowns();let calls=0;
 const t:SourceTransport=async url=>{calls++;return {status:503,finalUrl:url,contentType:'text/plain',body:Buffer.alloc(0)};};
 await acquireBatch([req(a,'s1')],'sede-a',[],new Set([a]),t,epoch,undefined,state);
 const result=await acquireBatch([req(b,'s2')],'sede-b',[],new Set([b]),t,at(1000),undefined,state);
 assert.equal(calls,1);assert.equal(result[0].code,'temporary_failure');assert.equal(result[0].retryAt,at(DEFAULT_COOLDOWN_MS).toISOString());
 await assert.rejects(acquireBatch([req(b,'s2')],'sede-b',[],new Set([b]),t,epoch,undefined,state),/invalid_or_regressed_clock/);
 assert.equal(calls,1);
});

test('real clock seam counts Retry-After from completion and reports effective deadline on first result',async()=>{
 const state=new HostCooldowns();let elapsed=0;
 const clock=()=>at(elapsed);
 const t:SourceTransport=async url=>{elapsed=4000;return {status:429,finalUrl:url,contentType:'text/plain',body:Buffer.alloc(0),retryAfter:'120'};};
 const r=await acquireBatch([req(a,'s1')],'sede-a',[],new Set([a]),t,epoch,undefined,state,clock);
 assert.equal(r[0].retryAt,at(124000).toISOString());
 assert.equal(state.get(a,at(123999))?.retryAt,at(124000).toISOString());
});
