import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyCommittedLinkCache} from '../../src/lib/admin/verified-link-cache.ts';
const cache={'https://clinic.example.org':'https://short.example.org/a'};
const make=(value:unknown)=>{
 const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');
 return {type:'file',path:'src/linkzip-cache.json',encoding:'base64',size:bytes.length,content:bytes.toString('base64'),sha:createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')};
};
test('committed cache verifies byte hash and exact bundled mapping',async()=>{
 const x=make(cache);
 assert.deepEqual(await verifyCommittedLinkCache(x,cache),{status:'verified',cache});
 assert.equal((await verifyCommittedLinkCache({...x,sha:'a'.repeat(40)},cache)).status,'mismatch');
 assert.equal((await verifyCommittedLinkCache(x,{})).status,'mismatch');
 assert.equal((await verifyCommittedLinkCache(make({...cache,extra:'value'}),cache)).status,'mismatch');
});
test('cache metadata, base64, byte count and shape fail closed',async()=>{
 const x=make(cache);
 for(const raw of [{...x,path:'elsewhere.json'},{...x,encoding:'none'},{...x,size:x.size+1},{...x,content:'!!!!'},{...x,type:'symlink'},make({a:null}),make(JSON.parse('{"__proto__":"value"}')),null])
  assert.equal((await verifyCommittedLinkCache(raw,cache)).status,'invalid');
});
