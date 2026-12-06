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
 // H34 (H33-06): the B node has its own phone and profile; copying A's would make A's source abstain.
 const r=await acquire(transport({'@graph':[entity,{...entity,name:b.name,address:{streetAddress:b.address,addressLocality:b.zone},url:b.branchUrls[0],
  telephone:'2222-4444',sameAs:['https://facebook.com/clinic-b']}]}));
 assert.equal(r.code,'available');assert.deepEqual(r.contacts,[{field:'telefono1',value:'2222-3333'}]);assert.equal(r.socials.length,2);
 assert.ok(!JSON.stringify(r).includes('PRIVATE_SYNTHETIC_MARKER'));assert.ok(!JSON.stringify(r).includes('openingHours'));
});
test('H34 (H33-06) a B node that repeats the A node\'s phone and profiles makes the A source abstain',async()=>{
 const r=await acquire(transport({'@graph':[entity,{...entity,name:b.name,address:{streetAddress:b.address,addressLocality:b.zone},url:b.branchUrls[0]}]}));
 assert.equal(r.code,'identity_unresolved');assert.deepEqual([r.contacts,r.socials],[[],[]]);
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

test('strict Retry-After and batch deferral preserve temporary-failure semantics', async () => {
  for (const [hint, expected] of [
    [' Sun, 29 Nov 2026 12:02:00 GMT ', '2026-11-29T12:02:00.000Z'],
    ['Sun, 29 Nov 2026 11:59:59 GMT', now.toISOString()],
    ['0000000000000120', '2026-11-29T12:02:00.000Z'],
    ['2026-11-29T12:02:00Z', null],
    ['120, 240', null],
    ['99999999999999999999999999999999', null],
  ] as const) {
    const response = await acquire(transport(null, { status: 503, retryAfter: hint }));
    assert.equal(response.code, 'temporary_failure');
    assert.equal(response.retryAt, expected);
  }
  const results = await acquireBatch([req, { ...req, id: 's2' }, { ...req, id: 's3', reuse: 'invalid' as never }],
    a.slug, catalog, allowed, transport(null, { status: 408 }), now);
  assert.deepEqual(results.map(result => result.code), ['temporary_failure', 'temporary_failure', 'invalid_request']);
});

test('acquisition keeps arbitrary strings out of diagnostics and exported identity', async () => {
  const marker = 'PRIVATE_SYNTHETIC_MARKER';
  const invalid = await acquireSource({ ...req, id: marker + '!' }, a.slug, catalog, allowed, transport(entity), now);
  assert.equal(invalid.id, '');
  const failure = await acquire(async () => { throw Error(marker); });
  assert.equal(failure.code, 'temporary_failure');
  const result = await acquire(transport({ ...entity, name: marker, url: req.url, sameAs: [
    'https://instagram.com/sede.a?x=' + marker,
  ] }));
  assert.equal(result.code, 'available');
  assert.ok(!JSON.stringify([invalid, failure, result]).includes(marker));
});

test('unreviewed cross-page identity claims cannot supply the branch anchor', async () => {
  const source = { ...req, url: 'https://clinic.example/info' };
  const result = await acquireSource(source, a.slug, catalog, new Set([source.url]),
    transport({ '@type': 'VeterinaryCare', name: a.name, url: req.url }), now);
  assert.equal(result.code, 'identity_unresolved');
});

test('HTML fallback requires exact branch page and a single self-contained contact block', async () => {
  const block = '<address><p>Calle A</p><a href="tel:+50622223333">Teléfono</a>' +
    '<a href="https://instagram.com/clinic.a">Instagram</a></address>';
  const fromHtml = (html: string) => transport(null, { body: Buffer.from(html), contentType: 'text/html' });
  const result = await acquire(fromHtml(block));
  assert.equal(result.code, 'available');
  assert.deepEqual(result.contacts, [{ field: 'telefono1', value: '2222-3333' }]);
  assert.deepEqual(result.socials, [{ field: 'instagram', value: 'https://instagram.com/clinic.a' }]);
  for (const html of [block + '<address><p>Calle B</p></address>', '<div hidden>' + block + '</div>',
    block.replace('Calle A', 'Calle B'), block + '<script type="application/ld+json">{</script>']) {
    const rejected = await acquire(fromHtml(html));
    assert.deepEqual(rejected.contacts, []);
    assert.deepEqual(rejected.socials, []);
  }
});

test('caller cancellation settles the current source and skips the rest of the batch', async () => {
  const controller = new AbortController();
  let calls = 0;
  const source: SourceTransport = async (_, options) => {
    calls++;
    controller.abort();
    assert.equal(options.signal.aborted, true);
    return new Promise(() => {});
  };
  const results = await acquireBatch([req, { ...req, id: 's2' }], a.slug, catalog, allowed, source, now, controller.signal);
  assert.equal(calls, 1);
  assert.deepEqual(results.map(result => result.code), ['cancelled', 'cancelled']);
});

test('H27.4 candidate capture is explicit, bounded and separate from acquisition diagnostics',async()=>{
 const marker='PRIVATE_SYNTHETIC_MARKER';
 const captured:import('../../scripts/clinics/identity-candidate-review.ts').IdentityCandidate[]=[];
 const capture={fields:['nombre'] as const,accept:(c:typeof captured[number])=>captured.push(c)};
 const t=transport({...entity,name:marker});
 const ordinary=await acquire(t);
 assert.ok(!JSON.stringify(ordinary).includes(marker));
 const result=await acquireSource(req,a.slug,catalog,allowed,t,now,undefined,undefined,capture);
 assert.equal(result.code,'available');
 assert.deepEqual(captured,[{sourceId:'s1',field:'nombre',value:marker}]);
 assert.deepEqual(result,ordinary);
 captured.length=0;
 for(const [request,body] of [
  [{...req,reuse:'candidate_only' as const},entity],
  [req,{...entity,name:b.name,address:{streetAddress:b.address,addressLocality:b.zone},url:b.branchUrls[0]}],
  [req,{...entity,name:'x'.repeat(161)}]
 ] as const){
  await acquireSource(request,a.slug,catalog,allowed,transport(body),now,undefined,undefined,capture);
  assert.deepEqual(captured,[]);
 }
});
