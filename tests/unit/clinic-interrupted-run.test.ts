import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {limits,type SourceTransport,type TransportResponse} from '../../scripts/clinics/acquire-source.ts';
import {simulateClinic} from '../../scripts/clinics/simulate-clinic.ts';
import {simulateClinicBatch} from '../../scripts/clinics/simulate-clinic-batch.ts';
import {batchCatalog,batchInputs} from '../../scripts/clinics/synthetic-batch.ts';

function responder(initial:number){
 const entered=Promise.withResolvers<void>(),late=Promise.withResolvers<TransportResponse>();
 const calls:string[]=[];
 let stalledSignal:AbortSignal|undefined;
 const transport:SourceTransport=async(url,options)=>{
  const target=options.scope?.target;
  const anchor=batchCatalog.find(c=>c.slug===target)!;
  calls.push(url);
  if(calls.length>initial){
   stalledSignal=options.signal;
   entered.resolve();
   return late.promise;
  }
  return {status:200,finalUrl:url,contentType:'application/ld+json',body:Buffer.from(JSON.stringify({
   '@type':'VeterinaryCare',url,name:anchor.name,address:{addressLocality:anchor.zone,streetAddress:anchor.address},
   telephone:'2222-3333'
  }))};
 };
 return {calls,transport,late,async expire(t:TestContext){
  await entered.promise;
  t.mock.timers.tick(limits.timeoutMs);
  assert.equal(stalledSignal?.aborted,true);
  for(let n=0;n<8;n++)await Promise.resolve();
  t.mock.timers.tick(limits.abortDrainMs);
 }};
}

test('H28.2f: stall after usable evidence keeps the current phone',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const anchor=batchInputs[0],slowUrl='https://slow.example.org/fixture';
 const input={...anchor,catalog:batchCatalog,requests:[...anchor.requests,{...anchor.requests[0],id:'s2',url:slowUrl}],
  allowedUrls:new Set([...anchor.allowedUrls,slowUrl])};
 // A responsive transport would produce the proposal from the first source.
 const working=responder(1);
 const complete=await simulateClinic(input,async(url,options)=>url===slowUrl
  ?{status:404,finalUrl:url,contentType:'text/plain',body:Buffer.alloc(0)}
  :working.transport(url,options));
 assert.equal(complete.phone.action,'propose');
 const stub=responder(1),pending=simulateClinic(input,stub.transport);
 await stub.expire(t);
 const result=await pending;
 assert.deepEqual(result.sources.map(s=>s.code),['available','transport_stalled']);
 assert.deepEqual(result.phone,{action:'keep',reason:'run_interrupted',current:anchor.currentPhone.current,candidates:[]});
 assert.equal(result.runStatus,'transport_stalled');
});

test('H28.2f: a stall in a later branch vetoes earlier proposals, preserves protected review and cannot resume',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const [a,,c,d,e,f]=batchInputs;
 const stub=responder(2);
 const pending=simulateClinicBatch(batchCatalog,[a,{...c,currentPhone:{...c.currentPhone,protectedDecision:true}},d,e,f],stub.transport);
 await stub.expire(t);
 const result=await pending;
 assert.deepEqual(result.clinics.map(x=>x.result.sources[0]?.code),
  ['available','available','transport_stalled','transport_stalled',undefined]);
 assert.deepEqual(result.clinics.map(x=>x.result.phone.action),['keep','review','keep','keep','keep']);
 assert.deepEqual(result.clinics.map(x=>x.result.phone.current),[a,c,d,e,f].map(x=>x.currentPhone.current));
 assert.equal(result.clinics[0].result.phone.reason,'run_interrupted');
 assert.deepEqual(result.clinics[0].result.phone.candidates,[]);
 assert.equal(result.clinics[1].result.phone.reason,'protected_decision');
 assert.deepEqual(result.clinics[1].result.phone.candidates,['2222-3333']);
 assert.deepEqual(result.clinics.map(x=>x.result.runStatus),Array(5).fill('transport_stalled'));
 assert.equal(result.runStatus,'transport_stalled');
 assert.equal(result.coverage.telefono1.propose,0);
 stub.late.resolve({status:200,finalUrl:d.requests[0].url,contentType:'application/json',body:Buffer.from('{}')});
 for(let n=0;n<8;n++)await Promise.resolve();
 assert.equal(stub.calls.length,3);
 assert.equal(result.transportCalls,3);
});

test('H28.2f: late settlement does not rearm a shared run even across calls',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const [a,,c]=batchInputs;
 const run={transportStalled:false},stub=responder(0);
 const pending=simulateClinic({...a,catalog:batchCatalog},stub.transport,run);
 await stub.expire(t);
 await pending;
 stub.late.resolve({status:200,finalUrl:a.requests[0].url,contentType:'application/json',body:Buffer.from('{}')});
 for(let n=0;n<8;n++)await Promise.resolve();
 const later=await simulateClinic({...c,catalog:batchCatalog},stub.transport,run);
 assert.equal(stub.calls.length,1);
 assert.equal(later.sources[0].code,'transport_stalled');
 assert.equal(later.phone.action,'keep');
 assert.equal(later.runStatus,'transport_stalled');
});
