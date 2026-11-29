import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBranchIdentity, type BranchAnchor, type SourceIdentity } from '../../scripts/clinics/branch-identity.ts';
import { reviewEvidenceField } from '../../scripts/clinics/evidence-observations.ts';
import { parseEvidence } from '../../src/lib/clinic-evidence.ts';

// Synthetic branch fixtures model the real PETS+ shared phone/domain pattern;
// values here are intentionally not asserted as verified clinic data.
const a:BranchAnchor={slug:'pets-a',name:'PETS+ San Antonio',zone:'Belén',address:'100 m de la escuela A',phones:['4000-0000','2222-1111'],branchUrls:['https://pets.example/san-antonio']};
const b:BranchAnchor={slug:'pets-b',name:'PETS+ Gravilias',zone:'Gravilias',address:'200 m de la escuela B',phones:['4000-0000','2222-2222'],branchUrls:['https://pets.example/gravilias']};
const catalog=[a,b];
test('shared phone and brand homepage do not identify a branch',()=>{
  assert.equal(resolveBranchIdentity(a.slug,catalog,{phones:['4000-0000'],branchUrl:'https://pets.example'}).status,'ambiguous');
  assert.equal(resolveBranchIdentity(a.slug,catalog,{name:a.name,zone:a.zone}).status,'insufficient');
});
test('requires two signal kinds and a unique branch-specific anchor',()=>{
  const r=resolveBranchIdentity(a.slug,catalog,{address:a.address,zone:a.zone});
  assert.deepEqual(r,{status:'matched',target:a.slug,reason:'branch_specific_match',signals:['address','zone'],conflictingSlugs:[]});
  assert.equal(resolveBranchIdentity(a.slug,catalog,{address:a.address}).status,'insufficient');
  assert.equal(resolveBranchIdentity(a.slug,catalog,{branchUrl:a.branchUrls[0]+'/?utm_source=x',phones:['4000 0000']}).status,'matched');
});
test('other branch and contradictory signals never match target',()=>{
  assert.equal(resolveBranchIdentity(a.slug,catalog,{address:b.address,zone:b.zone}).status,'mismatch');
  const r=resolveBranchIdentity(a.slug,catalog,{name:a.name,address:b.address,phones:['4000-0000']});
  assert.equal(r.status,'ambiguous');assert.deepEqual(r.conflictingSlugs,[b.slug]);
  assert.equal(resolveBranchIdentity(a.slug,[a,a],{}).reason,'invalid_catalog');
});
const at='2026-11-01T12:00:00Z', now=new Date('2026-11-29T12:00:00Z');
const source={id:'s1',kind:'official_site',url:'https://pets.example/contact',consultedAt:at,capturedBy:'operator',scope:'branch',branchSlug:a.slug,provenanceId:'p1',reuse:'public_fact',access:'available'};
const raw={schemaVersion:2,slug:a.slug,observedAt:at,identity:{},sources:[source],
facts:[{field:'telefono1',value:'2222-3333',status:'reported',confidence:'medium',sources:['s1'],observedAt:at,reviewBy:'2026-12-01'}],conflicts:[],checks:[],pending:[]};
test('self-asserted scope alone cannot propose; independent context is required',()=>{
  const p=parseEvidence(raw,a.slug);assert.ok(p.success);
  const input={current:'2222-1111'};
  assert.deepEqual(reviewEvidenceField(p.data,'telefono1',now,input),{action:'review',current:input.current,candidates:[],reason:'identity_unresolved'});
  const decision=(observed:SourceIdentity)=>reviewEvidenceField(p.data,'telefono1',now,input,{catalog,bySource:new Map([['s1',observed]])});
  assert.equal(decision({address:b.address,zone:b.zone}).reason,'identity_unresolved');
  assert.equal(decision({address:a.address,zone:a.zone}).action,'propose');
});

test('a shared provenance cannot hide another source with wrong identity',()=>{
  const p=parseEvidence({...raw,sources:[source,{...source,id:'s2'}],facts:[{...raw.facts[0],sources:['s1','s2']}]},a.slug);
  assert.ok(p.success);
  const r=reviewEvidenceField(p.data,'telefono1',now,{current:'2222-1111'},
    {catalog,bySource:new Map([['s1',{address:a.address,zone:a.zone}],['s2',{address:b.address,zone:b.zone}]])});
  assert.equal(r.reason,'identity_unresolved');
});
test('a phone under review cannot count as its own corroborating anchor',()=>{
  const p=parseEvidence(raw,a.slug);assert.ok(p.success);
  const r=reviewEvidenceField(p.data,'telefono1',now,{current:'2222-1111'},
    {catalog,bySource:new Map([['s1',{address:a.address,phones:['2222-1111']}]])});
  assert.equal(r.reason,'identity_unresolved');
});
