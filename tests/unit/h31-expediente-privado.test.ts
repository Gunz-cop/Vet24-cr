import {resealedExport} from './h31-fixture.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createSimulatedDossierStore,dossierLimits,DossierError,restoreSimulatedDossierStore,type DossierActor,type DossierStore} from '../../scripts/clinics/private-dossier.ts';

// H31.1 — private dossier contracts. Local, pure, simulated persistence. Synthetic markers only.
const t0=new Date('2026-11-29T12:00:00Z');
const engine:DossierActor={role:'engine',id:'engine-bot'},editor:DossierActor={role:'editor',id:'editor-one'},viewer:DossierActor={role:'viewer',id:'viewer-one'};
const day=(n:number)=>new Date(t0.getTime()+n*86_400_000);
const code=async(fn:()=>unknown)=>{try{await fn();return null;}catch(e){return e instanceof DossierError?e.code:'other:'+String(e);}};
const open=async(store:DossierStore,slug='sede-uno')=>await store.open(editor,slug,t0);
const web=(value:string)=>({kind:'candidate' as const,field:'web' as const,value,sourceRef:'s1'});

test('H31.1 roles: engine writes candidates and evidence but cannot read; viewer reads only; editor decides',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await open(store);
 const c1=await store.append(engine,id,web('https://a.example.org/'),t0);
 await store.append(engine,id,{kind:'raw_evidence',sourceRef:'s1',content:'PRIVATE_MARKER_RAW'},t0);
 await store.append(engine,id,{kind:'observation',text:'PRIVATE_MARKER_NOTE'},t0);
 assert.equal(await code(async()=>await store.read(engine,id,t0)),'not_permitted');
 assert.equal(await code(async()=>await store.append(engine,id,{kind:'decision',candidateId:c1,outcome:'approve',reviewRef:'review-one'},t0)),'not_permitted');
 assert.equal(await code(async()=>await store.append(engine,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_NAME'}},t0)),'not_permitted');
 assert.equal(await code(async()=>await store.append(viewer,id,web('https://b.example.org/'),t0)),'not_permitted');
 assert.equal((await store.read(viewer,id,t0)).entries.length,3);
 assert.equal(await code(async()=>await store.open(engine,'otra',t0)),'not_permitted');
 assert.equal(await code(async()=>await store.open(viewer,'otra',t0)),'not_permitted');
 assert.equal(await code(async()=>await store.approvedLinkPatch(viewer,id,t0)),'not_permitted');
 assert.equal(await code(async()=>await store.approvedLinkPatch(engine,id,t0)),'not_permitted');
 assert.equal((await store.append(editor,id,{kind:'decision',candidateId:c1,outcome:'approve',reviewRef:'review-one'},t0)).startsWith('e-'),true);
 for(const bad of [null,{role:'admin',id:'editor-one'},{role:'editor',id:'X'},{role:'editor',id:'ok'},{role:'editor'},'editor'])
  assert.equal(await code(async()=>await store.read(bad as never,id,t0)),'invalid_actor');
});

test('H31.1 entries are strictly validated: unknown keys and kinds, bad types, controls and oversize are refused',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await open(store);
 const bad:unknown[]=[null,[],'x',{kind:'candidate'},{kind:'other'},{...web('https://a.example.org/'),extra:1},{...web('https://a.example.org/'),id:'e-0001'},
  {...web('https://a.example.org/'),field:'telefono9'},{...web('https://a.example.org/'),value:''},{...web('https://a.example.org/'),value:'https://a.example.org/\u0000'},
  {...web('https://a.example.org/'),sourceRef:'S 1'},{kind:'candidate',field:'nombre',value:'x'.repeat(dossierLimits.maxValueChars+1),sourceRef:'s1'},
  {kind:'observation',text:'x'.repeat(dossierLimits.maxTextChars+1)},{kind:'observation',text:''},
  {kind:'raw_evidence',sourceRef:'s1',content:'x'.repeat(dossierLimits.maxRawChars+1)},
  {kind:'decision',candidateId:'zz',outcome:'approve',reviewRef:'review-one'},{kind:'decision',candidateId:'e-0001',outcome:'maybe',reviewRef:'review-one'},
  {kind:'decision',candidateId:'e-0001',outcome:'approve',reviewRef:'free text'},
  JSON.parse('{"kind":"candidate","field":"nombre","value":"x","sourceRef":"s1","__proto__":{"a":1}}'),
  Object.create({kind:'observation',text:'inherited'})];
 for(const entry of bad)assert.notEqual(await code(async()=>await store.append(engine,id,entry as never,t0)),null,JSON.stringify(entry));
 assert.equal(await code(async()=>await store.append(editor,id,{kind:'informant',contact:{}},t0)),'invalid_entry');
 assert.equal(await code(async()=>await store.append(editor,id,{kind:'informant',contact:{fax:'1'}} as never,t0)),'invalid_entry');
 assert.equal((await store.read(editor,id,t0)).entries.length,0,'nothing was stored by a refused call');
 assert.equal(await code(async()=>await store.append(editor,'dos-ffff',{kind:'observation',text:'x'},t0)),'unknown_dossier');
 assert.equal(await code(async()=>await store.append(editor,id,{kind:'observation',text:'x'},new Date(NaN))),'invalid_clock');
});

test('H31.1 a link candidate must already be a public, parameter-free, non-shortened href; the rejected value is never stored or echoed',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await open(store);
 for(const [field,value] of [['web','https://a.example.org/?token=PRIVATE_MARKER_TOKEN'],['web','https://user:PRIVATE_MARKER_PW@a.example.org/'],['web','https://a.example.org/#PRIVATE_MARKER_HASH'],
  ['web','http://a.example.org/'],['web','https://bit.ly/abc'],['facebook','https://facebook.com/page?ref=PRIVATE_MARKER_REF'],['instagram','javascript:alert(1)']] as const){
  const error=await (async()=>{try{await store.append(engine,id,{kind:'candidate',field,value,sourceRef:'s1'},t0);return null;}catch(e){return e as DossierError;}})();
  assert.equal(error?.code,'value_not_allowed',value);
  assert.equal(error?.message,'value_not_allowed');
  assert.equal(JSON.stringify(await store.audit()).includes('PRIVATE_MARKER'),false);
 }
 assert.equal((await store.read(editor,id,t0)).entries.length,0);
 // Non-link fields keep free values (a phone is private here), still bounded.
 await store.append(engine,id,{kind:'candidate',field:'telefono1',value:'2222-3333',sourceRef:'s1'},t0);
 assert.equal((await store.read(editor,id,t0)).entries.length,1);
});

test('H31.1 decisions are append-only, the latest wins, and only one approved value can exist per field',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await open(store);
 const a=await store.append(engine,id,web('https://a.example.org/'),t0),b=await store.append(engine,id,web('https://b.example.org/'),t0);
 const decide=async(candidateId:string,outcome:'approve'|'reject')=>await store.append(editor,id,{kind:'decision',candidateId,outcome,reviewRef:'review-two'},t0);
 assert.equal(await code(async()=>await decide('e-0fff','approve')),'unknown_candidate');
 await decide(a,'approve');
 assert.deepEqual(await store.approvedLinkPatch(editor,id,t0),{web:'https://a.example.org/'});
 assert.equal(await code(async()=>await decide(b,'approve')),'conflicting_approval','a second web value cannot be approved beside the first');
 await decide(a,'reject'); // a later rejection revokes
 assert.deepEqual(await store.approvedLinkPatch(editor,id,t0),{});
 await decide(b,'approve');
 assert.deepEqual(await store.approvedLinkPatch(editor,id,t0),{web:'https://b.example.org/'});
 // History is preserved; nothing was overwritten.
 assert.equal((await store.read(editor,id,t0)).entries.filter(e=>e.kind==='decision').length,3);
 // Approving a decision on a decision id is not a candidate.
 const decisionId=(await store.read(editor,id,t0)).entries.find(e=>e.kind==='decision')!.id;
 assert.equal(await code(async()=>await decide(decisionId,'approve')),'unknown_candidate');
});

test('H31.1 only web, facebook and instagram can ever appear in the approved patch; other approved fields stay private',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await open(store);
 const ids:string[]=[];
 for(const [field,value] of [['telefono1','2222-3333'],['telefono2','2222-4444'],['whatsapp','8888-1111'],['nombre','Nombre'],['zona','Zona'],['direccion','Calle'],['provincia','Heredia'],['ubicacion','9.9,-84.1']])
  ids.push(await store.append(engine,id,{kind:'candidate',field:field as never,value,sourceRef:'s1'},t0));
 const fb=await store.append(engine,id,{kind:'candidate',field:'facebook',value:'https://facebook.com/sede',sourceRef:'s1'},t0);
 for(const candidateId of [...ids,fb])await store.append(editor,id,{kind:'decision',candidateId,outcome:'approve',reviewRef:'review-three'},t0);
 const patch=await store.approvedLinkPatch(editor,id,t0);
 assert.deepEqual(patch,{facebook:'https://facebook.com/sede'});
 assert.equal(Object.getPrototypeOf(patch),Object.prototype,'a plain object, as the projector requires');
});

test('H31.1 retention is explicit: expired dossiers refuse every operation and are purged whole',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await store.open(editor,'sede-corta',t0,30);
 await store.append(engine,id,web('https://a.example.org/'),t0);
 assert.equal((await store.read(editor,id,day(29))).entries.length,1);
 for(const op of [async()=>await store.read(editor,id,day(30)),async()=>await store.append(engine,id,web('https://b.example.org/'),day(30)),async()=>await store.approvedLinkPatch(editor,id,day(31))])
  assert.equal(await code(op),'dossier_expired');
 // The slug stays reserved until the expired dossier is purged; purge removes everything.
 assert.equal(await code(async()=>await store.open(editor,'sede-corta',day(31))),'duplicate_slug');
 assert.equal(await store.purgeExpired(editor,day(31)),1);
 assert.equal(await code(async()=>await store.read(editor,id,day(31))),'unknown_dossier');
 assert.equal(JSON.parse(await store.serialize(editor,day(31))).dossiers.length,0);
 for(const days of [0,-1,366,1.5,Number.NaN])assert.equal(await code(async()=>await store.open(editor,'otra',day(31),days)),'invalid_retention',String(days));
 assert.equal(await code(async()=>await store.open(editor,'Bad Slug',day(31))),'invalid_slug');
});

test('H31.1 limits: dossiers per store and entries per dossier',async()=>{
 const store=await createSimulatedDossierStore();
 for(let i=0;i<dossierLimits.maxDossiers;i++)await store.open(editor,'sede-'+i,t0);
 assert.equal(await code(async()=>await store.open(editor,'una-mas',t0)),'dossier_limit');
 const small=await createSimulatedDossierStore();
 const id=await open(small);
 for(let i=0;i<dossierLimits.maxEntries;i++)await small.append(engine,id,{kind:'observation',text:'n'+i},t0);
 assert.equal(await code(async()=>await small.append(engine,id,{kind:'observation',text:'x'},t0)),'entry_limit');
});

test('H31.1 simulated persistence round-trips through the same validation; any tampering refuses the whole snapshot',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await open(store);
 const a=await store.append(engine,id,web('https://a.example.org/'),t0);
 await store.append(editor,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_NAME',email:'x@example.invalid'}},t0);
 await store.append(editor,id,{kind:'decision',candidateId:a,outcome:'approve',reviewRef:'review-four'},t0);
 const text=await store.serialize(editor,t0);
 const restored=await restoreSimulatedDossierStore(text);
 assert.deepEqual(await restored.read(editor,id,t0),await store.read(editor,id,t0));
 assert.equal(await restored.serialize(editor,t0),text,'a restore is lossless and deterministic');
 // Counters survive, so a new entry never reuses an old identifier.
 const next=await restored.append(engine,id,web('https://c.example.org/'),t0);
 assert.equal((await store.read(editor,id,t0)).entries.some(e=>e.id===next),false);
 // H36 (H35-04): edits are re-signed with the fixture key so each one reaches the semantic validation.
 const mutate=(fn:(x:any)=>void)=>resealedExport(text,fn);
 const unsigned=JSON.parse(text);delete unsigned.mac;delete unsigned.keyId;
 for(const tampered of ['{','null','[]','{"schemaVersion":2}',JSON.stringify(unsigned),JSON.stringify({...unsigned,schemaVersion:1}),
  text.replace('review-four','review-fivx'),
  mutate(x=>{x.dossiers[0].entries[0].kind='mystery';}),
  mutate(x=>{x.dossiers[0].entries[0].extra=1;}),
  mutate(x=>{x.dossiers[0].entries[0].value='http://a.example.org/?q=PRIVATE_MARKER';}),
  mutate(x=>{x.dossiers[0].entries[2].candidateId='e-0fff';}),
  mutate(x=>{x.dossiers[0].entries.push({...x.dossiers[0].entries[0]});}),
  mutate(x=>{x.dossiers[0].retentionUntil='2030-01-01T00:00:00.000Z';}),
  mutate(x=>{x.dossiers[0].retentionUntil=x.dossiers[0].openedAt;}),
  mutate(x=>{x.dossiers[0].slug='Bad Slug';}),
  mutate(x=>{x.dossiers.push({...x.dossiers[0],dossierId:'dos-00aa'});}),
  mutate(x=>{x.counters.entry='1';}),
  mutate(x=>{x.lastTime=null;}),
  mutate(x=>{x.dossiers[0].revision=0;})])
  assert.equal(await code(async()=>await restoreSimulatedDossierStore(await tampered)),'invalid_snapshot',String(await tampered).slice(0,60));
 // Two effective approvals for one field cannot be smuggled in by editing the snapshot.
 const two=await createSimulatedDossierStore();
 const d2=await open(two);
 const x1=await two.append(engine,d2,web('https://a.example.org/'),t0),x2=await two.append(engine,d2,web('https://b.example.org/'),t0);
 await two.append(editor,d2,{kind:'decision',candidateId:x1,outcome:'approve',reviewRef:'review-five'},t0);
 const forged=await resealedExport(await two.serialize(editor,t0),x=>{
  x.dossiers[0].entries.push({kind:'decision',id:'e-0fe0',candidateId:x2,outcome:'approve',reviewRef:'review-five'});});
 assert.equal(await code(async()=>await restoreSimulatedDossierStore(forged)),'invalid_snapshot');
});

test('H31.1 the audit trail and every error hold fixed codes only, never values, slugs or identifiers',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await store.open(editor,'sede-PRIVATE-marker'.toLowerCase(),t0);
 await store.append(engine,id,web('https://a.example.org/'),t0);
 await store.append(editor,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_NAME',phone:'8888-0000',email:'private@example.invalid'}},t0);
 await store.append(editor,id,{kind:'observation',text:'PRIVATE_MARKER_NOTE'},t0);
 for(const fn of [async()=>await store.read(engine,id,t0),async()=>await store.append(editor,id,{kind:'observation',text:'PRIVATE_MARKER_BAD\u0000'},t0),async()=>await store.append(engine,id,web('https://a.example.org/?q=PRIVATE_MARKER_Q'),t0)])await code(fn);
 const trail=JSON.stringify(await store.audit());
 for(const forbidden of ['PRIVATE','marker','8888','example','sede',id,'e-0'])assert.equal(trail.includes(forbidden),false,forbidden);
 assert.deepEqual(Object.keys((await store.audit())[0]).sort(),['op','outcome','role','seq']);
 assert.deepEqual([...new Set((await store.audit()).map(r=>r.outcome))].sort(),['not_permitted','ok','invalid_entry','value_not_allowed'].sort());
 // Reading returns copies: mutating a result never changes the stored dossier.
 const copy=await store.read(editor,id,t0);
 copy.entries.length=0;(copy as {slug:string}).slug='changed';
 assert.equal((await store.read(editor,id,t0)).entries.length>0,true);
 assert.equal((await store.read(editor,id,t0)).slug,'sede-private-marker');
});
