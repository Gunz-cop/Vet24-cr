import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEvidence } from '../../src/lib/clinic-evidence.ts';
import { sidecarMigrationIssue } from '../../scripts/clinics/check-sidecar-migration.ts';
const at='2026-11-01T12:00:00Z';
const source={id:'s1',kind:'direct_confirmation',reference:'case-abc',method:'telefono',consultedAt:at,capturedBy:'operator'};
const doc={schemaVersion:2,slug:'sede',observedAt:at,identity:{},sources:[source],facts:[],conflicts:[],checks:[],pending:[]};
const ok=(v:unknown)=>parseEvidence(v,'sede').success;
test('H-10: referencia no admite teléfono con separadores',()=>{
  assert.equal(ok(doc),true);
  for(const reference of ['8888-8888','506-8888-8888','8.8.8.8.8.8.8.8']) assert.equal(ok({...doc,sources:[{...source,reference}]}),false);
});
test('H-13: ubicación válida y atómica, 0,0 y fuera de rango fallan',()=>{
  const fact={field:'location',value:{lat:9.9,lng:-84.1,location_source:'operator_pin'},status:'reported',confidence:'low',sources:['s1'],observedAt:at,reviewBy:'2026-12-01'};
  assert.equal(ok({...doc,facts:[fact]}),true);
  for(const value of [{...fact.value,lat:0,lng:0},{...fact.value,lat:999}]) assert.equal(ok({...doc,facts:[{...fact,value}]}),false);
  assert.equal(ok({...doc,facts:[{...fact,field:'location.lat',value:9.9}]}),false);
});
test('H-14: temporalidad, referencias de decisiones y límites',()=>{
  const fact={field:'telefono1',value:'2222-1234',status:'reported',confidence:'low',sources:['s1'],observedAt:at,reviewBy:'2026-12-01'};
  assert.equal(ok({...doc,facts:[fact]}),true);
  for(const patch of [{observedAt:'2026-11-02T00:00:00Z'},{decisionId:'d2',supersedes:'d1'},{value:'x'.repeat(4097)}]) assert.equal(ok({...doc,facts:[{...fact,...patch}]}),false);
  assert.equal(ok({...doc,sources:[{...source,publishedAt:'2026-11-02T00:00:00Z'}]}),false);
  assert.equal(ok({...doc,facts:Array(257).fill(fact)}),false);
});
test('H-11/H-12: ningún sidecar v2 se autoriza en Git durante la migración',()=>{
  const path='research/clinics/sede.json';
  const b=(x:unknown)=>Buffer.from(JSON.stringify(x));
  assert.equal(sidecarMigrationIssue(path,b(doc)),'v2_persistence_not_enabled');
  assert.equal(sidecarMigrationIssue(path,b({...doc,sources:[{...source,note:'PRIVATE_SYNTHETIC_MARKER'}]})),'v2_persistence_not_enabled');
  const v1={schemaVersion:1,slug:'sede',observedAt:at,fuentes:[],facts:[],conflicts:[]};
  assert.equal(sidecarMigrationIssue(path,b(v1)),null);
  assert.equal(sidecarMigrationIssue('research/clinics/otra.json',b(v1)),'invalid_legacy_sidecar');
});
