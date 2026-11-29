import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJsonLd } from '../../scripts/clinics/html-jsonld.ts';
import { acquireSource, type SourceTransport } from '../../scripts/clinics/acquire-source.ts';
const entity={'@type':'VeterinaryCare',name:'Sede',address:{streetAddress:'Calle A',addressLocality:'Zona A'},telephone:'2222-3333'};
const script='<script TYPE="application/ld+json">'+JSON.stringify(entity)+'</script>';
test('inert HTML parser ignores comments, templates, executable and external scripts',()=>{
 const html='<!--'+script+'--><template>'+script+'</template><noscript>'+script+'</noscript><script>throw Error("never executed")</script><script type="application/ld+json" src="https://other.example/a"></script>'+script;
 assert.deepEqual(extractJsonLd(html),[entity]);
});
test('malformed JSON-LD and script budget fail closed',()=>{
 assert.throws(()=>extractJsonLd('<script type="application/ld+json">{</script>'));
 assert.throws(()=>extractJsonLd(script.repeat(17)),/jsonld_script_limit/);
});
test('acquisition extracts actual HTML without treating page text as facts',async()=>{
 const url='https://clinic.example/a';
 const t:SourceTransport=async()=>({status:200,finalUrl:url,contentType:'text/html; charset=utf-8',body:Buffer.from('<p>PRIVATE_SYNTHETIC_MARKER</p>'+script)});
 const r=await acquireSource({id:'s1',url,provenanceId:'p1',reuse:'public_fact'},'sede',
 [{slug:'sede',name:'Sede',zone:'Zona A',address:'Calle A',phones:[],branchUrls:[]}],new Set([url]),t,new Date('2026-11-29T12:00:00Z'));
 assert.equal(r.code,'available');assert.deepEqual(r.contacts,[{field:'telefono1',value:'2222-3333'}]);assert.ok(!JSON.stringify(r).includes('PRIVATE_SYNTHETIC_MARKER'));
});

test('JSON-LD rejects duplicate decoded keys and excessively nested objects', () => {
  const wrap = (json: string) => '<script type="application/ld+json">' + json + '</script>';
  assert.throws(() => extractJsonLd(wrap('{"name":"A","\\u006eame":"B"}')), /duplicate_json_key/);
  assert.throws(() => extractJsonLd(wrap('['.repeat(129) + '0' + ']'.repeat(129))), /json_depth_limit/);
});
