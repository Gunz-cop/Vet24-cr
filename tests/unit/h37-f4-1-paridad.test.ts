import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {anchor,other,now,clinicBytes,MARKERS} from './h31-fixture.ts';
import {simulateClinic} from '../../scripts/clinics/simulate-clinic.ts';
import * as D from '../../scripts/clinics/private-dossier.ts';
import {canonicalJson} from '../../scripts/clinics/dossier/core.ts';
import {editorQueue,ingestEngineCandidates,proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import {BACKEND,createStore,restoreStore,testRegistry,type StorageHandle,type StoreOptions} from '../helpers/dossier-backend.ts';

// H37 (F4.1, Bloques 2 y 3) — invariants added by H37, run against the store selected by
// VET24_DOSSIER_BACKEND (A: simulated, B: D1/Miniflare). Same assertions for both: nothing is relaxed
// to obtain parity. D1-only behaviour (server clock, batch faults, restart, 0003) is in h37-f4-1-d1.

const editor={role:'editor',id:'editor-aaaa'} as const,engine={role:'engine',id:'engine-aaaa'} as const,viewer={role:'viewer',id:'viewer-aaaa'} as const;
const url=anchor.branchUrls[0],OLD='https://old.example.org/';
const blobSha=createHash('sha1').update('blob '+clinicBytes.length+'\0').update(clinicBytes).digest('hex');
const snapshot={slug:'sede',baseCommit:'b'.repeat(40),blobSha};
const entity={'@type':'VeterinaryCare',name:anchor.name,address:{addressLocality:anchor.zone,streetAddress:anchor.address},telephone:'2222-1111',url};
const transport=async(u:string)=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity))});
const run=(currentWeb:Record<string,unknown>,t:Date=now)=>simulateClinic({target:'sede',catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],
 allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},currentWeb:currentWeb as never,editorialSnapshot:snapshot,now:t},transport);
const later=(d:number)=>new Date(now.getTime()+d*86_400_000);
const code=async(fn:()=>unknown)=>{try{await fn();return null;}catch(e){return (e as {code?:string}).code??String(e);}};
const rev=async(s:D.DossierStore,id:string,t:Date=now)=>({expectedRevision:(await s.read(editor,id,t)).revision});
async function withHandle(options:StoreOptions={}){
 let h!:StorageHandle;
 const s=await createStore({...options,onStorage:x=>{h=x;options.onStorage?.(x);}});
 return {s,h};
}
async function pendingWeb(options:StoreOptions={}){
 const {s,h}=await withHandle(options);
 const id=await s.open(editor,'sede',now,90,snapshot);
 await ingestEngineCandidates(s,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
 const item=(await editorQueue(s,editor,id,now)).find(i=>i.field==='web')!;
 return {s,h,id,item};
}

test(`[${BACKEND}] H37 2.6 integridad estructural: borrar una fila auténtica se detecta en lecturas y en operaciones de lista`,async()=>{
 const {s,h}=await withHandle();
 const a=await s.open(editor,'sede',now),b=await s.open(editor,'otra',now);
 const row=(await h.row(a))!;
 await h.deleteRow(a);
 for(const op of [()=>s.read(editor,a,now),()=>s.append(engine,a,{kind:'observation',text:'x'},now),()=>s.serialize(editor,now),()=>s.purgeExpired(editor,now),
  ()=>s.open(editor,'tercera',now)])
  assert.equal(await code(op),'integrity_failure');
 // The other dossier, read alone, is still authentic and readable: detection does not destroy data.
 assert.equal((await s.read(editor,b,now)).dossierId,b);
 // Putting the authentic row back restores service.
 await h.setRow(a,row);
 assert.equal((await s.read(editor,a,now)).dossierId,a);
});

test(`[${BACKEND}] H37 2.6 integridad estructural: una versión anterior auténtica de una fila (restauración parcial) se detecta`,async()=>{
 const {s,h}=await withHandle();
 const a=await s.open(editor,'sede',now),b=await s.open(editor,'otra',now);
 const oldA=(await h.row(a))!,oldB=(await h.row(b))!,oldHead=await h.headRow();
 await s.append(editor,a,{kind:'observation',text:'decision posterior'},now);
 await s.append(editor,b,{kind:'observation',text:'b posterior'},now);
 const newA=(await h.row(a))!,newB=(await h.row(b))!,newHead=await h.headRow();
 // An older authentic row under the current head: a valid seal, but not the row the head vouches for.
 await h.setRow(a,oldA);
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
 assert.equal(await code(()=>s.serialize(editor,now)),'integrity_failure');
 await h.setRow(a,newA);
 // The older authentic head over the newer rows.
 await h.setHeadRow(oldHead);
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
 assert.equal(await code(()=>s.read(editor,b,now)),'integrity_failure');
 // Partial restore of an authentic backup (old head + old b, but a is newer): b alone is consistent,
 // a and every whole-store operation are not.
 await h.setRow(b,oldB);
 assert.equal((await s.read(editor,b,now)).entries.length,0);
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
 assert.equal(await code(()=>s.purgeExpired(editor,now)),'integrity_failure');
 await h.setHeadRow(newHead);await h.setRow(b,newB);
 assert.equal((await s.read(editor,b,now)).entries.length,1);
});

test(`[${BACKEND}] H37 2.6 integridad estructural: una fila auténtica de OTRO almacén con la misma clave no entra`,async()=>{
 const {s,h}=await withHandle();
 const a=await s.open(editor,'sede',now);
 const {s:s2,h:h2}=await withHandle();
 await s2.open(editor,'sede',now);const foreignId=await s2.open(editor,'otra',now);
 // Same key, same domain, valid seal: only the head manifest says it does not belong here.
 await h.setRow(foreignId,(await h2.row(foreignId))!);
 assert.equal(await code(()=>s.read(editor,foreignId,now)),'integrity_failure');
 assert.equal(await code(()=>s.serialize(editor,now)),'integrity_failure');
 await h.deleteRow(foreignId);
 assert.equal((await s.read(editor,a,now)).dossierId,a);
});

test(`[${BACKEND}] H37 2.6 defensa en profundidad: una fila auténtica bajo otro id, con la cabecera re-sellada con la clave, sigue siendo integrity_failure`,async()=>{
 // Only a key holder (or a buggy writer) can produce this: the manifest vouches for the row's seal under
 // the wrong id. The row's own dossierId is the last guard (H36 V03 / H37 N10).
 const {s,h}=await withHandle();
 const a=await s.open(editor,'sede',now),b=await s.open(editor,'otra',now);
 const head=await h.headRow(),rowB=(await h.row(b))!;
 await h.deleteRow(a);await h.deleteRow(b);
 await h.setRow(a,rowB);
 const manifest={[a]:head.manifest[b]};
 const integrity=D.fixtureIntegrity();
 await h.setHeadRow({...head,manifest,seal:await integrity.seal(D.INTEGRITY_DOMAINS.head,canonicalJson({head:head.value,manifest}))});
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
 assert.equal(await code(()=>s.serialize(editor,now)),'integrity_failure');
});

test(`[${BACKEND}] H37 2.6 integridad: una fila con un keyId desconocido o una cabecera con otro keyId se rechazan`,async()=>{
 const {s,h}=await withHandle();
 const a=await s.open(editor,'sede',now);
 const row=(await h.row(a))!;
 await h.setRow(a,{...row,keyId:'fixture:otra'});
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
 await h.setRow(a,row);
 const head=await h.headRow();
 await h.setHeadRow({...head,keyId:'fixture:otra'});
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
 await h.setHeadRow(head);
 assert.equal((await s.read(editor,a,now)).dossierId,a);
});

test(`[${BACKEND}] H37 2.6/2.8 retroceso completo: sin referencia externa pasa (límite declarado); con testigo, rollback_detected`,async()=>{
 for(const withWitness of [false,true]){
  const witness=withWitness?D.simulatedWitness():undefined;
  const {s,h}=await withHandle({witness});
  const a=await s.open(editor,'sede',now,1);
  const oldHead=await h.headRow(),oldRow=(await h.row(a))!;
  await s.append(editor,a,{kind:'observation',text:'x'},now);
  await s.read(editor,a,later(2)).catch(()=>{});
  await s.purgeExpired(editor,later(2));
  // Whole storage back to an older AUTHENTIC state (head and every row): integrity cannot tell.
  await h.setHeadRow(oldHead);await h.setRow(a,oldRow);
  if(!withWitness)assert.equal((await s.read(editor,a,now)).dossierId,a,'undetectable without an external reference: the purged dossier is back');
  else for(const op of [()=>s.read(editor,a,now),()=>s.append(engine,a,{kind:'observation',text:'x'},now),()=>s.serialize(editor,later(2))])
   assert.equal(await code(op),'rollback_detected');
 }
});

test(`[${BACKEND}] H37 2.4 operaciones sin efecto: almacenamiento idéntico byte a byte y una sola lectura consistente`,async()=>{
 const {s,h,id}=await pendingWeb({clock:D.callerAttestedClock({attestingRoles:[]})});
 const before=await h.dump();
 // No role attests: reads, views and patches commit nothing at all.
 await s.read(editor,id,now);await s.read(viewer,id,now);await s.editorialView(editor,id,now);await s.approvedLinkPatch(editor,id,now);
 await s.serialize(editor,now);await s.purgeExpired(editor,now);
 assert.equal(await h.dump(),before);
 // With the default clock, an editor's read only advances the clock: one commit, no row changes.
 const {s:t,h:th,id:tid}=await pendingWeb();
 const rows=JSON.stringify(await th.row(tid)),v=(await th.headRow()).value.version;
 await t.read(editor,tid,later(1));
 assert.equal((await th.headRow()).value.version,v+1);
 assert.equal((await th.headRow()).value.lastTime,later(1).getTime());
 assert.equal(JSON.stringify(await th.row(tid)),rows);
 assert.equal((await t.audit()).at(-1)?.outcome,'ok');
});

test(`[${BACKEND}] H37 2.5 carrera: un retiro registrado entre la lectura del registro y la confirmación de una aprobación la hace fallar`,async()=>{
 const registry=testRegistry();
 const {s,h,id,item}=await pendingWeb({registry});
 const r=await rev(s,id);
 let fired=false;
 // The retirement lands after the service read the registry and planned, before the commit.
 h.beforeCommit=async()=>{if(!fired){fired=true;await registry.set('sede',{web:{protected:false,retired:[url]}});}};
 assert.equal(await code(()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,r)),'value_retired');
 h.beforeCommit=undefined;
 assert.equal(fired,true);
 assert.deepEqual(await s.approvedLinkPatch(editor,id,now),{});
 assert.equal((await proposeLinkChange(s,editor,id,snapshot,clinicBytes,now)).status,'nothing_approved');
 // Control: without the retirement the same approval lands.
 await registry.set('sede',{});
 assert.equal(await code(async()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,await rev(s,id))),null);
});

test(`[${BACKEND}] H37 2.5 carrera: un cambio del registro durante una vista sin efectos obliga a releer (una vista, un estado del registro)`,async()=>{
 const registry=testRegistry();
 const {s,id,item}=await pendingWeb({registry,clock:D.callerAttestedClock({attestingRoles:[]})});
 await s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,await rev(s,id));
 // A registry whose lookup retires the value right after answering once: the view must not mix states.
 let calls=0;
 const realSet=registry.set;
 const view=await (async()=>{
  const p=s.editorialView(editor,id,now);
  if(++calls===1)await realSet('sede',{web:{protected:false,retired:[url]}});
  return p;
 })();
 const state=view.states.get(item.candidateId);
 // Either the whole view predates the retirement (approved, patch present) or follows it (invalidated, no patch).
 assert.ok((state==='approve'&&view.approvedPatch.web===url)||(state==='invalidated'&&view.approvedPatch.web===undefined),String(state));
 assert.equal((await s.editorialView(editor,id,now)).states.get(item.candidateId),'invalidated');
});

test(`[${BACKEND}] H37 2.4 una vista sin efectos que consulta el registro refleja el expediente vigente en el instante de esa consulta`,async()=>{
 const {s,h,id}=await pendingWeb({clock:D.callerAttestedClock({attestingRoles:[]})});
 const r0=(await s.read(editor,id,now)).revision;
 // Right after the row is read (and before the registry is), another writer commits to the dossier.
 const get=h.storage.get;let once=true;
 h.storage.get=async dossierId=>{const row=await get(dossierId);if(once){once=false;await s.append(editor,id,{kind:'observation',text:'concurrente'},now);}return row;};
 const view=await s.editorialView(editor,id,now);
 h.storage.get=get;
 assert.equal(view.dossier.revision,r0+1,'the registry was read after the concurrent commit: the view must include it');
});

test(`[${BACKEND}] H37 2.6 integridad estructural: quitar una fila Y su entrada del manifiesto se detecta por el sello de la cabecera`,async()=>{
 const {s,h}=await withHandle();
 const a=await s.open(editor,'sede',now),b=await s.open(editor,'otra',now);
 const head=await h.headRow();
 const {[a]:_,...rest}=head.manifest;
 await h.deleteRow(a);
 await h.setHeadRow({...head,manifest:rest});
 assert.equal(await code(()=>s.read(editor,b,now)),'integrity_failure');
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
});

test(`[${BACKEND}] H37 2.3 auditoría: si falla dentro de la confirmación no se aplica nada; si falla sin efectos responde audit_unavailable`,async()=>{
 let fail=false;
 const {s,h}=await withHandle({auditFault:()=>fail});
 const id=await s.open(editor,'sede',now);
 const before=await h.dump();
 fail=true;
 // A transition whose audit record cannot be written is not applied, and is never reported as a success.
 assert.equal(await code(()=>s.append(engine,id,{kind:'observation',text:'x'},now)),'audit_unavailable');
 assert.equal(await h.dump(),before);
 // An effect-free success that cannot be audited is not released.
 const quiet=await withHandle({auditFault:()=>fail,clock:D.callerAttestedClock({attestingRoles:[]})});
 fail=false;const qid=await quiet.s.open(editor,'sede',now);fail=true;
 assert.equal(await code(()=>quiet.s.read(viewer,qid,now)),'audit_unavailable');
 // A rejection that cannot be audited is still a rejection that applied nothing.
 assert.equal(await code(()=>s.read(engine,id,now)),'audit_unavailable');
 fail=false;
 assert.equal((await s.read(editor,id,now)).entries.length,0);
 const trail=await s.audit();
 assert.equal(trail.filter(r=>r.op==='append').length,0,'no audit record of an operation that was not applied');
});

test(`[${BACKEND}] H37 2.2 un CAS perdido no es un fallo: N escritores concurrentes, una confirmación cada uno, sin conflicto visible`,async()=>{
 const {s,h}=await withHandle();
 const a=await s.open(editor,'sede',now),b=await s.open(editor,'otra',now);
 let conflicts=0;const commit=h.storage.commit;
 h.storage.commit=async c=>{const ok=await commit(c);if(!ok)conflicts++;return ok;};
 h.beforeCommit=()=>new Promise(r=>setImmediate(r));
 const ids=await Promise.all(Array.from({length:12},(_,i)=>s.append(engine,i%2?a:b,{kind:'observation',text:'n'+i},now)));
 h.beforeCommit=undefined;
 assert.equal(new Set(ids).size,12);
 assert.ok(conflicts>0,'the race happened');
 assert.equal((await h.headRow()).value.version,2+12);
 assert.equal((await s.read(editor,a,now)).entries.length+(await s.read(editor,b,now)).entries.length,12);
 // Two simultaneous opens of the same sede: exactly one dossier.
 h.beforeCommit=()=>new Promise(r=>setImmediate(r));
 const opened=await Promise.all([s.open(editor,'tercera',now),s.open(editor,'tercera',now)].map(p=>p.then(()=>'ok',e=>e.code)));
 h.beforeCommit=undefined;
 assert.deepEqual(opened.sort(),['duplicate_slug','ok']);
 assert.equal(JSON.parse(await s.serialize(editor,now)).dossiers.filter((d:{slug:string})=>d.slug==='tercera').length,1);
});

test(`[${BACKEND}] H37 2.7 respuesta perdida tras aplicar: el servicio confirma por la versión y el sello y no duplica`,async()=>{
 const {s,h}=await withHandle();
 const id=await s.open(editor,'sede',now);
 const commit=h.storage.commit;let lose=1;
 h.storage.commit=async c=>{const ok=await commit(c);if(lose-->0)throw new Error('lost answer');return ok;};
 const eid=await s.append(engine,id,{kind:'observation',text:'una vez'},now);
 const d=await s.read(editor,id,now);
 assert.deepEqual(d.entries.map(e=>e.id),[eid],'applied exactly once');
 assert.equal(d.revision,2);
 // Lost before reaching the storage: confirmed NOT applied, re-planned and applied once.
 let drop=1;
 h.storage.commit=async c=>{if(drop-->0)throw new Error('connection reset');return commit(c);};
 await s.append(engine,id,{kind:'observation',text:'otra'},now);
 assert.equal((await s.read(editor,id,now)).entries.length,2);
 // Lost and the confirmation unavailable too: commit_outcome_unknown, never success nor a clean failure.
 const committed=h.storage.committed;
 h.storage.commit=async c=>{await commit(c);throw new Error('lost answer');};
 h.storage.committed=async()=>{throw new Error('still unreachable');};
 const r=await rev(s,id);
 assert.equal(await code(()=>s.append(editor,id,{kind:'observation',text:'incierta'},now,r)),'commit_outcome_unknown');
 h.storage.commit=commit;h.storage.committed=committed;
 // Recovery: re-read; a retry with the same precondition cannot apply it twice.
 const after=await s.read(editor,id,now);
 assert.equal(after.entries.length,3,'it was in fact applied');
 assert.equal(await code(()=>s.append(editor,id,{kind:'observation',text:'incierta'},now,r)),'revision_conflict');
 assert.equal((await s.audit()).some(e=>e.outcome==='commit_outcome_unknown'),true);
});

test(`[${BACKEND}] H37 2.2 fallos de infraestructura: lectura inaccesible → storage_unavailable; fallos repetidos sin aplicar no se presentan como conflicto`,async()=>{
 const {s,h}=await withHandle();
 const id=await s.open(editor,'sede',now);
 const head=h.storage.head;
 h.storage.head=async()=>{throw new Error('unreachable');};
 assert.equal(await code(()=>s.read(editor,id,now)),'storage_unavailable');
 h.storage.head=head;
 const before=await h.dump();
 h.storage.commit=async()=>{throw new Error('connection reset');};
 assert.equal(await code(()=>s.append(engine,id,{kind:'observation',text:'x'},now)),'storage_unavailable');
 assert.equal(await h.dump(),before);
 h.storage.commit=async()=>{throw new D.StorageFault('constraint');};
 assert.equal(await code(()=>s.append(engine,id,{kind:'observation',text:'x'},now)),'storage_constraint');
 // A storage that KNOWS it was not reached is not retried nor asked to settle: one attempt, one answer.
 let calls=0,settles=0;const committed=h.storage.committed;
 h.storage.commit=async()=>{calls++;throw new D.StorageFault('unavailable');};
 h.storage.committed=async(v,seal)=>{settles++;return committed(v,seal);};
 assert.equal(await code(()=>s.append(engine,id,{kind:'observation',text:'x'},now)),'storage_unavailable');
 assert.deepEqual([calls,settles],[1,0]);
 h.storage.committed=committed;
 assert.deepEqual((await s.audit()).slice(-4).map(r=>r.outcome),['storage_unavailable','storage_unavailable','storage_constraint','storage_unavailable']);
});

test(`[${BACKEND}] H37 respaldo: exportar y restaurar conserva el expediente, el reloj y la cadena de integridad; el testigo impide revivir`,async()=>{
 const witness=D.simulatedWitness();
 const {s,id}=await pendingWeb({witness});
 await s.append(editor,id,{kind:'informant',contact:{name:MARKERS.name}},now);
 const backup=await s.serialize(editor,now);
 const restored=await restoreStore(backup);
 assert.deepEqual(await restored.read(editor,id,now),await s.read(editor,id,now));
 assert.equal(await code(()=>restored.read(editor,id,new Date(now.getTime()-1))),'invalid_clock');
 // Later work moves the witness; the old backup is now a rollback.
 await s.append(editor,id,{kind:'observation',text:'posterior'},later(1));
 assert.equal(await code(()=>restoreStore(backup,{witness})),'rollback_detected');
 const fresh=await s.serialize(editor,later(1));
 assert.equal(await code(()=>restoreStore(fresh,{witness})),null);
});

test(`[${BACKEND}] H37 2.8 confidencialidad ≠ integridad: el sello no cifra; la auditoría y la exportación sin marcadores fuera del cuerpo`,async()=>{
 const {s,h,id}=await pendingWeb();
 await s.append(editor,id,{kind:'informant',contact:{name:MARKERS.name,email:MARKERS.email}},now);
 const stored=JSON.stringify(await h.row(id));
 // Integrity (HMAC) authenticates; it does NOT hide: the private value is in clear at rest.
 assert.ok(stored.includes(MARKERS.name),'not encrypted: confidentiality depends on access control, not on the seal');
 assert.ok(!JSON.stringify(await s.audit()).includes('PRIVATE_MARKER'));
 assert.ok(!JSON.stringify(await h.headRow()).includes('PRIVATE_MARKER'),'the head and its manifest carry digests only');
});
