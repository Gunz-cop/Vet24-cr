import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseLinkzipCache,validLinkzipCache,LINKZIP_CACHE_MAX_BYTES} from '../../src/lib/linkzip-cache-contract.ts';
test('H26.4-02 committed cache conforms to shared contract',()=>{
 const raw=readFileSync(new URL('../../src/linkzip-cache.json',import.meta.url));
 const cache=parseLinkzipCache(raw);assert.ok(cache);assert.ok(validLinkzipCache(cache));
 assert.deepEqual(cache,JSON.parse(raw.toString('utf8')));
});
test('H26.4-02 valid flat maps preserve exact destination strings',()=>{
 assert.deepEqual(parseLinkzipCache(' { "https://a.example.org/" : "https://linkzip.uk/x" } \n'),{'https://a.example.org/':'https://linkzip.uk/x'});
 assert.deepEqual(parseLinkzipCache('{}'),{});
});
test('H26.4-02 strict parser rejects duplicate decoded keys and aliases',()=>{
 for(const raw of [
  '{"a":"https://linkzip.uk/x","a":"https://linkzip.uk/y"}',
  '{"a":"https://linkzip.uk/x","\\u0061":"https://linkzip.uk/y"}',
  '{"a":"https://linkzip.uk/x","b":"https://linkzip.uk/\\u0078"}',
  '{"a":"https://other.example/x"}',
  '{"a":"https://linkzip.uk/x?z"}',
  '{"__proto__":"https://linkzip.uk/x"}',
  '{"a":null}','{"a":{"b":"https://linkzip.uk/x"}}',
  '{"a":"https://linkzip.uk/x",}','[]','{}{}','\uFEFF{}','{\u00a0}'
 ])assert.equal(parseLinkzipCache(raw),null);
});
test('H26.4-02 byte and entry limits and invalid UTF8 fail closed',()=>{
 assert.equal(parseLinkzipCache(new Uint8Array([0xff])),null);
 assert.equal(parseLinkzipCache(' '.repeat(LINKZIP_CACHE_MAX_BYTES+1)),null);
 const oversized=Object.fromEntries(Array.from({length:4097},(_,i)=>['k'+i,'https://linkzip.uk/a'+i]));
 assert.equal(parseLinkzipCache(JSON.stringify(oversized)),null);
 assert.equal(validLinkzipCache(oversized),false);
});
test('H26.4-02 build config checks original cache before bundling',()=>{
 const config=readFileSync(new URL('../../astro.config.mjs',import.meta.url),'utf8');
 assert.match(config,/parseLinkzipCache\(readFileSync\(new URL\('\.\/src\/linkzip-cache\.json',import\.meta\.url\)\)\)/);
});
