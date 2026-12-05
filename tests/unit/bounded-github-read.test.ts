import test from 'node:test';
import assert from 'node:assert/strict';
import {readBoundedGithubJson} from '../../src/lib/admin/bounded-github-read.ts';

const url='https://api.github.test/repos/org/repo/commits/test';
const run=(ms=1000)=>readBoundedGithubJson(url,{},Date.now()+ms);
async function mock(fn:typeof fetch,body:()=>Promise<void>){
 const original=globalThis.fetch;globalThis.fetch=fn;
 try{await body();}finally{globalThis.fetch=original;}
}
test('bounded read parses valid UTF8 JSON, uses GET and refuses redirects',async()=>{
 await mock(async(_url,init)=>{
  assert.equal(init?.method,'GET');assert.equal(init?.redirect,'manual');
  return Response.json({sha:'fixture'});
 },async()=>assert.deepEqual(await run(),{status:200,value:{sha:'fixture'}}));
 await mock(async()=>new Response(null,{status:302,headers:{Location:'https://elsewhere.test/'}}),
  async()=>assert.deepEqual(await run(),{status:302,value:null}));
});
test('bounded read rejects declared oversize before pulling body',async()=>{
 let cancelled=false;
 await mock(async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers:{'content-length':'1048577'}}),
  async()=>await assert.rejects(run(),/GITHUB_READ_LIMIT/));
 assert.ok(cancelled);
});
test('bounded read rejects actual oversize without length and cancels stream',async()=>{
 let cancelled=false,pulls=0;
 await mock(async()=>new Response(new ReadableStream<Uint8Array>({
  pull(c){pulls++;c.enqueue(new Uint8Array(600*1024));},cancel(){cancelled=true;}
 })),async()=>await assert.rejects(run(),/GITHUB_READ_LIMIT/));
 assert.ok(cancelled);assert.ok(pulls<=3);
});
test('bounded read times out stalled body and fetch; expired budget makes no request',async()=>{
 let cancelled=false;
 await mock(async()=>new Response(new ReadableStream({cancel(){cancelled=true;}})),async()=>await assert.rejects(run(30),/GITHUB_READ_TIMEOUT/));
 assert.ok(cancelled);
 await mock(async()=>new Promise<Response>(()=>{}),async()=>await assert.rejects(run(30),/GITHUB_READ_TIMEOUT/));
 let calls=0;
 await mock(async()=>{calls++;return Response.json({});},async()=>await assert.rejects(run(-1),/GITHUB_READ_TIMEOUT/));
 assert.equal(calls,0);
});
test('bounded read rejects malformed JSON and UTF8',async()=>{
 await mock(async()=>new Response('{'),async()=>await assert.rejects(run()));
 await mock(async()=>new Response(Uint8Array.of(0xff)),async()=>await assert.rejects(run()));
});
