import {legacyDossierSnapshot} from './h31-fixture.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createSimulatedDossierStore,dossierLimits,DossierError,restoreSimulatedDossierStore,type DossierActor,type DossierStore} from '../../scripts/clinics/private-dossier.ts';

// H31.1 — private dossier contracts. Local, pure, simulated persistence. Synthetic markers only.
const t0=new Date('2026-11-29T12:00:00Z');
const engine:DossierActor={role:'engine',id:'engine-bot'},editor:DossierActor={role:'editor',id:'editor-one'},viewer:DossierActor={role:'viewer',id:'viewer-one'};
const day=(n:number)=>new Date(t0.getTime()+n*86_400_000);
const code=(fn:()=>unknown)=>{try{fn();return null;}catch(e){return e instanceof DossierError?e.code:'other:'+String(e);}};
const open=(store:DossierStore,slug='sede-uno')=>store.open(editor,slug,t0);
const web=(value:string)=>({kind:'candidate' as const,field:'web' as const,value,sourceRef:'s1'});

test('H31.1 roles: engine writes candidates and evidence but cannot read; viewer reads only; editor decides',()=>{
 const store=createSimulatedDossierStore();
 const id=open(store);
 const c1=store.append(engine,id,web('https://a.example.org/'),t0);
 store.append(engine,id,{kind:'raw_evidence',sourceRef:'s1',content:'PRIVATE_MARKER_RAW'},t0);
 store.append(engine,id,{kind:'observation',text:'PRIVATE_MARKER_NOTE'},t0);
 assert.equal(code(()=>store.read(engine,id,t0)),'not_permitted');
 assert.equal(code(()=>store.append(engine,id,{kind:'decision',candidateId:c1,outcome:'approve',reviewRef:'review-one'},t0)),'not_permitted');
 assert.equal(code(()=>store.append(engine,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_NAME'}},t0)),'not_permitted');
 assert.equal(code(()=>store.append(viewer,id,web('https://b.example.org/'),t0)),'not_permitted');
 assert.equal(store.read(viewer,id,t0).entries.length,3);
 assert.equal(code(()=>store.open(engine,'otra',t0)),'not_permitted');
 assert.equal(code(()=>store.open(viewer,'otra',t0)),'not_permitted');
 assert.equal(code(()=>store.approvedLinkPatch(viewer,id,t0)),'not_permitted');
 assert.equal(code(()=>store.approvedLinkPatch(engine,id,t0)),'not_permitted');
 assert.equal(store.append(editor,id,{kind:'decision',candidateId:c1,outcome:'approve',reviewRef:'review-one'},t0).startsWith('e-'),true);
 for(const bad of [null,{role:'admin',id:'editor-one'},{role:'editor',id:'X'},{role:'editor',id:'ok'},{role:'editor'},'editor'])
  assert.equal(code(()=>store.read(bad as never,id,t0)),'invalid_actor');
});

test('H31.1 entries are strictly validated: unknown keys and kinds, bad types, controls and oversize are refused',()=>{
 const store=createSimulatedDossierStore();
 const id=open(store);
 const bad:unknown[]=[null,[],'x',{kind:'candidate'},{kind:'other'},{...web('https://a.example.org/'),extra:1},{...web('https://a.example.org/'),id:'e-0001'},
  {...web('https://a.example.org/'),field:'telefono9'},{...web('https://a.example.org/'),value:''},{...web('https://a.example.org/'),value:'https://a.example.org/\u0000'},
  {...web('https://a.example.org/'),sourceRef:'S 1'},{kind:'candidate',field:'nombre',value:'x'.repeat(dossierLimits.maxValueChars+1),sourceRef:'s1'},
  {kind:'observation',text:'x'.repeat(dossierLimits.maxTextChars+1)},{kind:'observation',text:''},
  {kind:'raw_evidence',sourceRef:'s1',content:'x'.repeat(dossierLimits.maxRawChars+1)},
  {kind:'decision',candidateId:'zz',outcome:'approve',reviewRef:'review-one'},{kind:'decision',candidateId:'e-0001',outcome:'maybe',reviewRef:'review-one'},
  {kind:'decision',candidateId:'e-0001',outcome:'approve',reviewRef:'free text'},
  JSON.parse('{"kind":"candidate","field":"nombre","value":"x","sourceRef":"s1","__proto__":{"a":1}}'),
  Object.create({kind:'observation',text:'inherited'})];
 for(const entry of bad)assert.notEqual(code(()=>store.append(engine,id,entry as never,t0)),null,JSON.stringify(entry));
 assert.equal(code(()=>store.append(editor,id,{kind:'informant',contact:{}},t0)),'invalid_entry');
 assert.equal(code(()=>store.append(editor,id,{kind:'informant',contact:{fax:'1'}} as never,t0)),'invalid_entry');
 assert.equal(store.read(editor,id,t0).entries.length,0,'nothing was stored by a refused call');
 assert.equal(code(()=>store.append(editor,'dos-ffff',{kind:'observation',text:'x'},t0)),'unknown_dossier');
 assert.equal(code(()=>store.append(editor,id,{kind:'observation',text:'x'},new Date(NaN))),'invalid_clock');
});

test('H31.1 a link candidate must already be a public, parameter-free, non-shortened href; the rejected value is never stored or echoed',()=>{
 const store=createSimulatedDossierStore();
 const id=open(store);
 for(const [field,value] of [['web','https://a.example.org/?token=PRIVATE_MARKER_TOKEN'],['web','https://user:PRIVATE_MARKER_PW@a.example.org/'],['web','https://a.example.org/#PRIVATE_MARKER_HASH'],
  ['web','http://a.example.org/'],['web','https://bit.ly/abc'],['facebook','https://facebook.com/page?ref=PRIVATE_MARKER_REF'],['instagram','javascript:alert(1)']] as const){
  const error=(()=>{try{store.append(engine,id,{kind:'candidate',field,value,sourceRef:'s1'},t0);return null;}catch(e){return e as DossierError;}})();
  assert.equal(error?.code,'value_not_allowed',value);
  assert.equal(error?.message,'value_not_allowed');
  assert.equal(JSON.stringify(store.audit()).includes('PRIVATE_MARKER'),false);
 }
 assert.equal(store.read(editor,id,t0).entries.length,0);
 // Non-link fields keep free values (a phone is private here), still bounded.
 store.append(engine,id,{kind:'candidate',field:'telefono1',value:'2222-3333',sourceRef:'s1'},t0);
 assert.equal(store.read(editor,id,t0).entries.length,1);
});

test('H31.1 decisions are append-only, the latest wins, and only one approved value can exist per field',()=>{
 const store=createSimulatedDossierStore();
 const id=open(store);
 const a=store.append(engine,id,web('https://a.example.org/'),t0),b=store.append(engine,id,web('https://b.example.org/'),t0);
 const decide=(candidateId:string,outcome:'approve'|'reject')=>store.append(editor,id,{kind:'decision',candidateId,outcome,reviewRef:'review-two'},t0);
 assert.equal(code(()=>decide('e-0fff','approve')),'unknown_candidate');
 decide(a,'approve');
 assert.deepEqual(store.approvedLinkPatch(editor,id,t0),{web:'https://a.example.org/'});
 assert.equal(code(()=>decide(b,'approve')),'conflicting_approval','a second web value cannot be approved beside the first');
 decide(a,'reject'); // a later rejection revokes
 assert.deepEqual(store.approvedLinkPatch(editor,id,t0),{});
 decide(b,'approve');
 assert.deepEqual(store.approvedLinkPatch(editor,id,t0),{web:'https://b.example.org/'});
 // History is preserved; nothing was overwritten.
 assert.equal(store.read(editor,id,t0).entries.filter(e=>e.kind==='decision').length,3);
 // Approving a decision on a decision id is not a candidate.
 const decisionId=store.read(editor,id,t0).entries.find(e=>e.kind==='decision')!.id;
 assert.equal(code(()=>decide(decisionId,'approve')),'unknown_candidate');
});

test('H31.1 only web, facebook and instagram can ever appear in the approved patch; other approved fields stay private',()=>{
 const store=createSimulatedDossierStore();
 const id=open(store);
 const ids=[['telefono1','2222-3333'],['telefono2','2222-4444'],['whatsapp','8888-1111'],['nombre','Nombre'],['zona','Zona'],['direccion','Calle'],['provincia','Heredia'],['ubicacion','9.9,-84.1']]
  .map(([field,value])=>store.append(engine,id,{kind:'candidate',field:field as never,value,sourceRef:'s1'},t0));
 const fb=store.append(engine,id,{kind:'candidate',field:'facebook',value:'https://facebook.com/sede',sourceRef:'s1'},t0);
 for(const candidateId of [...ids,fb])store.append(editor,id,{kind:'decision',candidateId,outcome:'approve',reviewRef:'review-three'},t0);
 const patch=store.approvedLinkPatch(editor,id,t0);
 assert.deepEqual(patch,{facebook:'https://facebook.com/sede'});
 assert.equal(Object.getPrototypeOf(patch),Object.prototype,'a plain object, as the projector requires');
});

test('H31.1 retention is explicit: expired dossiers refuse every operation and are purged whole',()=>{
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede-corta',t0,30);
 store.append(engine,id,web('https://a.example.org/'),t0);
 assert.equal(store.read(editor,id,day(29)).entries.length,1);
 for(const op of [()=>store.read(editor,id,day(30)),()=>store.append(engine,id,web('https://b.example.org/'),day(30)),()=>store.approvedLinkPatch(editor,id,day(31))])
  assert.equal(code(op),'dossier_expired');
 // The slug stays reserved until the expired dossier is purged; purge removes everything.
 assert.equal(code(()=>store.open(editor,'sede-corta',day(31))),'duplicate_slug');
 assert.equal(store.purgeExpired(editor,day(31)),1);
 assert.equal(code(()=>store.read(editor,id,day(31))),'unknown_dossier');
 assert.equal(JSON.parse(store.serialize(editor,day(31))).dossiers.length,0);
 for(const days of [0,-1,366,1.5,Number.NaN])assert.equal(code(()=>store.open(editor,'otra',day(31),days)),'invalid_retention',String(days));
 assert.equal(code(()=>store.open(editor,'Bad Slug',day(31))),'invalid_slug');
});

test('H31.1 limits: dossiers per store and entries per dossier',()=>{
 const store=createSimulatedDossierStore();
 for(let i=0;i<dossierLimits.maxDossiers;i++)store.open(editor,'sede-'+i,t0);
 assert.equal(code(()=>store.open(editor,'una-mas',t0)),'dossier_limit');
 const small=createSimulatedDossierStore();
 const id=open(small);
 for(let i=0;i<dossierLimits.maxEntries;i++)small.append(engine,id,{kind:'observation',text:'n'+i},t0);
 assert.equal(code(()=>small.append(engine,id,{kind:'observation',text:'x'},t0)),'entry_limit');
});

test('H31.1 simulated persistence round-trips through the same validation; any tampering refuses the whole snapshot',()=>{
 const store=createSimulatedDossierStore();
 const id=open(store);
 const a=store.append(engine,id,web('https://a.example.org/'),t0);
 store.append(editor,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_NAME',email:'x@example.invalid'}},t0);
 store.append(editor,id,{kind:'decision',candidateId:a,outcome:'approve',reviewRef:'review-four'},t0);
 const text=store.serialize(editor,t0);
 const restored=restoreSimulatedDossierStore(text);
 assert.deepEqual(restored.read(editor,id,t0),store.read(editor,id,t0));
 assert.equal(restored.serialize(editor,t0),text,'a restore is lossless and deterministic');
 // Counters survive, so a new entry never reuses an old identifier.
 const next=restored.append(engine,id,web('https://c.example.org/'),t0);
 assert.equal(store.read(editor,id,t0).entries.some(e=>e.id===next),false);
 const parsed=()=>legacyDossierSnapshot(text);
 const mutate=(fn:(x:any)=>void)=>{const x=parsed();fn(x);return JSON.stringify(x);};
 for(const tampered of ['{','null','[]','{"schemaVersion":2}',
  mutate(x=>{x.dossiers[0].entries[0].kind='mystery';}),
  mutate(x=>{x.dossiers[0].entries[0].extra=1;}),
  mutate(x=>{x.dossiers[0].entries[0].value='http://a.example.org/?q=PRIVATE_MARKER';}),
  mutate(x=>{x.dossiers[0].entries[2].candidateId='e-0fff';}),
  mutate(x=>{x.dossiers[0].entries.push({...x.dossiers[0].entries[0]});}),
  mutate(x=>{x.dossiers[0].retentionUntil='2030-01-01T00:00:00.000Z';}),
  mutate(x=>{x.dossiers[0].retentionUntil=x.dossiers[0].openedAt;}),
  mutate(x=>{x.dossiers[0].slug='Bad Slug';}),
  mutate(x=>{x.dossiers.push({...x.dossiers[0],dossierId:'dos-00aa'});}),
  mutate(x=>{x.counters.entry='1';})])
  assert.equal(code(()=>restoreSimulatedDossierStore(tampered)),'invalid_snapshot',tampered.slice(0,60));
 // Two effective approvals for one field cannot be smuggled in by editing the snapshot.
 const two=createSimulatedDossierStore();
 const d2=open(two);
 const x1=two.append(engine,d2,web('https://a.example.org/'),t0),x2=two.append(engine,d2,web('https://b.example.org/'),t0);
 two.append(editor,d2,{kind:'decision',candidateId:x1,outcome:'approve',reviewRef:'review-five'},t0);
 const forged=legacyDossierSnapshot(two.serialize(editor,t0));
 forged.dossiers[0].entries.push({kind:'decision',id:'e-0fe0',candidateId:x2,outcome:'approve',reviewRef:'review-five'});
 assert.equal(code(()=>restoreSimulatedDossierStore(JSON.stringify(forged))),'invalid_snapshot');
});

test('H31.1 the audit trail and every error hold fixed codes only, never values, slugs or identifiers',()=>{
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede-PRIVATE-marker'.toLowerCase(),t0);
 store.append(engine,id,web('https://a.example.org/'),t0);
 store.append(editor,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_NAME',phone:'8888-0000',email:'private@example.invalid'}},t0);
 store.append(editor,id,{kind:'observation',text:'PRIVATE_MARKER_NOTE'},t0);
 for(const fn of [()=>store.read(engine,id,t0),()=>store.append(editor,id,{kind:'observation',text:'PRIVATE_MARKER_BAD\u0000'},t0),()=>store.append(engine,id,web('https://a.example.org/?q=PRIVATE_MARKER_Q'),t0)])code(fn);
 const trail=JSON.stringify(store.audit());
 for(const forbidden of ['PRIVATE','marker','8888','example','sede',id,'e-0'])assert.equal(trail.includes(forbidden),false,forbidden);
 assert.deepEqual(Object.keys(store.audit()[0]).sort(),['op','outcome','role','seq']);
 assert.deepEqual([...new Set(store.audit().map(r=>r.outcome))].sort(),['not_permitted','ok','invalid_entry','value_not_allowed'].sort());
 // Reading returns copies: mutating a result never changes the stored dossier.
 const copy=store.read(editor,id,t0);
 copy.entries.length=0;(copy as {slug:string}).slug='changed';
 assert.equal(store.read(editor,id,t0).entries.length>0,true);
 assert.equal(store.read(editor,id,t0).slug,'sede-private-marker');
});
