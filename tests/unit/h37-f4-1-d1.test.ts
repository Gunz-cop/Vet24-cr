import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {anchor,other,now,clinicBytes,MARKERS} from './h31-fixture.ts';
import {simulateClinic} from '../../scripts/clinics/simulate-clinic.ts';
import * as D from '../../scripts/clinics/private-dossier.ts';
import {applyPrivateDossierSchema,createD1DossierStore,d1DatabaseClock,d1Registry,d1Storage,restoreD1DossierStore,serverClock,
 type D1Storage} from '../../scripts/clinics/dossier/d1.ts';
import {editorQueue,ingestEngineCandidates} from '../../scripts/clinics/editorial-bridge.ts';
import {recordLinkRetirement} from '../../src/lib/admin/link-review-store.ts';
import {dumpD1,faultyD1,freshD1} from '../helpers/dossier-backend.ts';

// H37 (F4.1) — behaviour that only the D1 adapter has, ALWAYS against Miniflare's local D1 (whatever
// VET24_DOSSIER_BACKEND says). What these tests observe is Miniflare's SQLite, not D1: they are
// evidence for the adapter's logic and for local atomicity, not a verified guarantee of remote D1.

const editor={role:'editor',id:'editor-aaaa'} as const,engine={role:'engine',id:'engine-aaaa'} as const,viewer={role:'viewer',id:'viewer-aaaa'} as const;
const url=anchor.branchUrls[0],OLD='https://old.example.org/';
const blobSha=createHash('sha1').update('blob '+clinicBytes.length+'\0').update(clinicBytes).digest('hex');
const snapshot={slug:'sede',baseCommit:'b'.repeat(40),blobSha};
const entity={'@type':'VeterinaryCare',name:anchor.name,address:{addressLocality:anchor.zone,streetAddress:anchor.address},telephone:'2222-1111',url};
const transport=async(u:string)=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity))});
const run=(currentWeb:Record<string,unknown>,t:Date=now)=>simulateClinic({target:'sede',catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],
 allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},currentWeb:currentWeb as never,editorialSnapshot:snapshot,now:t},transport);
const code=async(fn:()=>unknown)=>{try{await fn();return null;}catch(e){return (e as {code?:string}).code??String(e);}};
const attested=()=>D.callerAttestedClock();
const m0003=readFileSync(new URL('../../migrations/0003_private_link_reviews.sql',import.meta.url),'utf8');
const m0009=readFileSync(new URL('../../scripts/clinics/dossier/migrations/0009_private_dossier.sql',import.meta.url),'utf8');
const rows=async(db:D1Database,sql:string)=>(await db.prepare(sql).all()).results;

test('H37 la migración es privada y local: fuera de migrations/, sin binding en wrangler.toml, sin tablas del expediente en las migraciones públicas',()=>{
 const pub=readdirSync(new URL('../../migrations/',import.meta.url));
 assert.equal(pub.some(f=>/dossier|0009/.test(f)),false);
 for(const f of pub)assert.doesNotMatch(readFileSync(new URL('../../migrations/'+f,import.meta.url),'utf8'),/dossier_/,f);
 const wrangler=readFileSync(new URL('../../wrangler.toml',import.meta.url),'utf8');
 assert.doesNotMatch(wrangler,/dossier|migrations_dir|\[triggers\]|crons/i);
 assert.equal((wrangler.match(/\[\[d1_databases\]\]/g)??[]).length,1,'only the existing DB binding');
 assert.match(m0009,/LOCAL TESTS ONLY/);
 assert.ok(existsSync(new URL('../../scripts/clinics/dossier/d1.ts',import.meta.url)));
});

test('H37 reloj de servidor: el now del llamador se ignora, todos los roles atestiguan y un reloj que retrocede no confirma nada',async()=>{
 let t=now.getTime();
 const db=await freshD1();
 const s=await createD1DossierStore(db,{clock:serverClock(()=>t)});
 const id=await s.open(editor,'sede',new Date(0));
 assert.equal((await s.read(viewer,id,new Date(8.64e15))).openedAt,now.toISOString(),'the requested time is not the reading');
 t+=60_000;
 await s.read(viewer,id,new Date(0));
 assert.equal((await d1Storage(db).head()).value.lastTime,t,'a viewer read on the server clock advances it');
 const before=await dumpD1(db);
 t-=1;
 assert.equal(await code(()=>s.read(editor,id,now)),'invalid_clock');
 assert.equal(await code(()=>s.append(engine,id,{kind:'observation',text:'x'},now)),'invalid_clock');
 assert.equal(await dumpD1(db),before,'a backwards server clock commits nothing');
 // Expiry follows the SERVER clock: no caller can keep a dossier alive by sending an old `now`.
 t=now.getTime()+91*86_400_000;
 assert.equal(await code(()=>s.read(editor,id,now)),'dossier_expired');
 assert.equal(await s.purgeExpired(editor,now),1);
 // The database clock is also a server clock.
 const reading=await d1DatabaseClock(db).read({role:'viewer',requested:new Date(0)});
 assert.equal(reading.attested,true);
 assert.ok(Math.abs(reading.t-Date.now())<60_000);
});

test('H37 2.1 atomicidad: un fallo en CUALQUIER sentencia del lote no deja estado parcial (restricción o error de infraestructura)',async()=>{
 for(const kind of ['constraint','infrastructure'] as const){
  let target=-1,total=0;
  const base=await freshD1();
  const db=faultyD1(base,{batch:sql=>{
   if(!sql.some(x=>x.startsWith('UPDATE dossier_head')))return 'pass';
   total=sql.length;
   return target>=0?{replace:target,sql:kind==='constraint'?'INSERT INTO dossier_cas_guard (ok) VALUES (2)':'SELECT * FROM injected_missing_table'}:'pass';
  }});
  const s=await createD1DossierStore(db,{clock:attested()});
  const id=await s.open(editor,'sede',now,90,snapshot);
  await ingestEngineCandidates(s,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
  const item=(await editorQueue(s,editor,id,now)).find(i=>i.field==='web')!;
  const r={expectedRevision:(await s.read(editor,id,now)).revision};
  const before=await dumpD1(base),okAppends=async()=>(await rows(base,"SELECT * FROM dossier_audit WHERE op='append' AND outcome='ok'")).length;
  const appendsBefore=await okAppends();
  assert.ok(total>=9,'the approval batch has every step');
  for(target=0;target<total;target++){
   const got=await code(()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,r));
   assert.equal(got,kind==='constraint'?'storage_constraint':'storage_unavailable',kind+' at statement '+target);
   assert.equal(await dumpD1(base),before,kind+' at statement '+target+': nothing applied');
  }
  target=-1;
  // Never an `ok` audit record for a transition that did not happen.
  assert.equal(await okAppends(),appendsBefore);
  assert.equal(await code(()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,r)),null,'control');
 }
});

test('H37 2.1/2.2 CAS en el puerto: dos confirmaciones con la misma versión, exactamente una gana; la revisión obsoleta no aplica ni la cabecera',async()=>{
 const db=await freshD1();
 await createD1DossierStore(db);
 const storage=d1Storage(db,{auditInCommit:true});
 const sx=(c:string)=>c.repeat(64),keyId='fixture:cas',audit={op:'open',outcome:'ok',role:'editor'};
 const headAt=(version:number,dossier:number)=>({value:{version,lastTime:0,counters:{dossier,entry:0}},manifest:{},seal:sx(String(version%10)),keyId});
 const dossier=(n:number,slug:string)=>({schemaVersion:1 as const,dossierId:'dos-000'+n,slug,openedAt:now.toISOString(),retentionUntil:new Date(now.getTime()+86_400_000).toISOString(),revision:1,entries:[]});
 const results=await Promise.all([1,2].map(n=>storage.commit({expectedVersion:0,head:headAt(1,1),keyId,audit,writes:[{write:{kind:'put',dossier:dossier(n,'s'+n),expectedRevision:null},seal:sx('b')}]})));
 assert.deepEqual(results.sort(),[false,true]);
 assert.equal((await rows(db,'SELECT * FROM dossier_rows')).length,1);
 const before=await dumpD1(db);
 const id=(await rows(db,'SELECT dossier_id FROM dossier_rows'))[0].dossier_id as string;
 const stale={...dossier(Number(id.slice(-1)),'x'),dossierId:id,revision:3};
 assert.equal(await storage.commit({expectedVersion:1,head:headAt(2,1),keyId,audit,writes:[{write:{kind:'put',dossier:stale,expectedRevision:2},seal:sx('c')}]}),false);
 assert.equal(await dumpD1(db),before);
 assert.deepEqual(await rows(db,'SELECT * FROM dossier_cas_guard'),[],'the guard table is empty after a failed batch');
 // A delete under a stale revision applies nothing either, under the right head version.
 assert.equal(await storage.commit({expectedVersion:1,head:headAt(2,1),keyId,audit,writes:[{write:{kind:'delete',dossierId:id,expectedRevision:2}}]}),false);
 assert.equal(await dumpD1(db),before);
 // Settling an unanswered commit: by version and seal; a version not reached is "not applied".
 assert.equal(await storage.committed(1,sx('1')),true);
 assert.equal(await storage.committed(1,sx('9')),false);
 assert.equal(await storage.committed(5,sx('1')),false);
 await db.prepare('DELETE FROM dossier_commit_log').run();
 // A version already passed whose log entry is gone cannot be settled.
 await assert.rejects(()=>storage.committed(1,sx('1')),(e:unknown)=>e instanceof D.StorageFault&&e.kind==='outcome_unknown');
});

test('H37 2.2 restricciones inesperadas e integridad de columnas: cuerpo de más de 1 MiB, revisión o slug de columna manipulados, cabecera borrada',async()=>{
 const db=await freshD1();
 const s=await createD1DossierStore(db,{clock:attested()});
 const id=await s.open(editor,'sede',now);
 for(let i=0;i<16;i++)await s.append(engine,id,{kind:'raw_evidence',sourceRef:'s1',content:'x'.repeat(65_000)},now);
 const before=await dumpD1(db);
 // D1 has a size limit the memory store does not: a deliberate infrastructure difference, reported as such.
 assert.equal(await code(()=>s.append(engine,id,{kind:'raw_evidence',sourceRef:'s1',content:'y'.repeat(65_000)},now)),'storage_constraint');
 assert.equal(await dumpD1(db),before);
 assert.equal((await rows(db,"SELECT outcome FROM dossier_audit ORDER BY seq DESC LIMIT 1"))[0].outcome,'storage_constraint');
 const small=await freshD1();
 const t=await createD1DossierStore(small,{clock:attested()});
 const a=await t.open(editor,'sede',now);
 await small.prepare('UPDATE dossier_rows SET revision=revision+1').run();
 assert.equal(await code(()=>t.read(editor,a,now)),'integrity_failure','the conditioned column disagrees with the sealed body');
 await small.prepare('UPDATE dossier_rows SET revision=revision-1, slug=?').bind('otra').run();
 assert.equal(await code(()=>t.read(editor,a,now)),'integrity_failure');
 await small.prepare("UPDATE dossier_rows SET slug='sede'").run();
 assert.equal((await t.read(editor,a,now)).dossierId,a);
 await small.prepare('DELETE FROM dossier_head').run();
 assert.equal(await code(()=>t.read(editor,a,now)),'integrity_failure');
 // Re-opening the store does not silently re-create an empty head over existing rows.
 const again=await createD1DossierStore(small,{clock:attested()});
 assert.equal(await code(()=>again.read(editor,a,now)),'integrity_failure');
 assert.equal((await rows(small,'SELECT * FROM dossier_head')).length,0);
});

test('H37 2.7 lote real: respuesta perdida después de aplicar y conexión cortada antes de enviar, sin duplicados',async()=>{
 const base=await freshD1();
 let mode:'pass'|'fail_before'|'fail_after'='pass';
 const db=faultyD1(base,{batch:sql=>{if(!sql.some(x=>x.startsWith('UPDATE dossier_head')))return 'pass';const m=mode;mode='pass';return m;}});
 const s=await createD1DossierStore(db,{clock:attested()});
 const id=await s.open(editor,'sede',now);
 mode='fail_after';
 await s.append(engine,id,{kind:'observation',text:'una'},now);
 mode='fail_before';
 await s.append(engine,id,{kind:'observation',text:'dos'},now);
 const d=await s.read(editor,id,now);
 assert.deepEqual(d.entries.map(e=>e.kind==='observation'?e.text:''),['una','dos']);
 assert.equal(d.revision,3);
 assert.equal((await rows(base,"SELECT * FROM dossier_audit WHERE op='append' AND outcome='ok'")).length,2,'one audit record per applied transition');
});

test('H37 2.7 reinicio: el estado, la versión, el reloj y el testigo sobreviven a un reinicio con persistencia local',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'vet24-h37-'));
 after(()=>rmSync(dir,{recursive:true,force:true}));
 const start=()=>new Miniflare(convertV4MiniflareOptions({name:'h37-restart',script:"export default { fetch() { return new Response('ok') } }",modules:true,
  d1Databases:['DB'],resourcePersistencePath:dir} as never));
 const witness=D.simulatedWitness();
 let t=now.getTime();
 let mf=start();
 let db=await mf.getD1Database('DB') as unknown as D1Database;
 await applyPrivateDossierSchema(db,{m0003,m0009});
 let s=await createD1DossierStore(db,{clock:serverClock(()=>t),witness});
 const id=await s.open(editor,'sede',now);
 t+=1000;
 await s.append(editor,id,{kind:'observation',text:'antes del reinicio'},now);
 const version=(await d1Storage(db).head()).value.version;
 await mf.dispose();
 mf=start();
 try{
  db=await mf.getD1Database('DB') as unknown as D1Database;
  s=await createD1DossierStore(db,{clock:serverClock(()=>t),witness});
  assert.equal((await d1Storage(db).head()).value.version,version);
  assert.equal((await s.read(editor,id,now)).entries.length,1);
  // A server clock behind the persisted accepted clock after the restart: refused, nothing committed.
  t-=5000;
  assert.equal(await code(()=>s.append(editor,id,{kind:'observation',text:'x'},now)),'invalid_clock');
  t+=10_000;
  await s.append(editor,id,{kind:'observation',text:'después'},now);
  assert.equal(witness.current()?.minVersion,(await d1Storage(db).head()).value.version);
 }finally{await mf.dispose();}
});

test('H37 registro persistente: los retiros de 0003 (href y host) se respetan por hash, sin valores en claro, y protected queda desconocido',async()=>{
 const db=await freshD1();
 const registry=d1Registry(db);
 const t=Math.floor(now.getTime()/1000);
 const refs={reviewRef:'review-retiring',provenanceRef:'src-synthetic',actorRef:'actor-synthetic'};
 assert.equal((await recordLinkRetirement(db,{slug:'sede',field:'web',href:url,scope:'href',reason:'unrelated_content',...refs},now)).status,'recorded');
 const rec=await registry.lookup('sede');
 assert.equal(rec.source,'registry');
 assert.equal(rec.fields.web?.protected,null);
 assert.ok(D.registryRetires(rec,'web',url));
 assert.equal(D.registryRetires(rec,'web','https://sede.example.org/otra'),true,'H38: without the original href, equivalence cannot be ruled out');
 assert.equal(t>0,true);
 // H38: isolate host-only behavior from the conservative exact-href hold.
 await recordLinkRetirement(db,{slug:'sede-host',field:'web',href:'https://www.vieja.example.org/x',scope:'host',reason:'expired_domain',...refs,reviewRef:'review-hostwide'},now);
 const host=await registry.lookup('sede-host');
 assert.ok(D.registryRetires(host,'web','https://vieja.example.org/cualquier/pagina'),'host scope retires every link on the host, www alias included');
 // Own registry events store marks only.
 await registry.set('sede',{web:{protected:true,retired:['http://Retirado.example.org']},telefono1:{protected:false,retired:['2222-0000']}});
 const own=await registry.lookup('sede');
 assert.equal(own.fields.web?.protected,true);
 assert.ok(D.registryRetires(own,'web','https://retirado.example.org/'),'equivalent forms share the mark');
 assert.ok(D.registryRetires(own,'telefono1','+506 2222 0000'));
 assert.ok(D.registryRetires(own,'web',url),'0003 retirements survive a set: they are permanent');
 const dump=JSON.stringify([await rows(db,'SELECT * FROM dossier_registry_events'),await rows(db,'SELECT * FROM admin_link_retirements')]);
 for(const raw of ['retirado.example.org','vieja.example.org','sede.example.org','2222'])assert.equal(dump.includes(raw),false,raw);
});

test('H37 registro 0003 en el flujo: aprobación de un valor retirado, corrida sin base y carrera con una escritura de 0003',async()=>{
 const db=await freshD1();
 let fire:(()=>Promise<void>)|undefined;
 let storage!:D1Storage;
 const s=await createD1DossierStore(db,{clock:attested(),onStorage:x=>{storage=x;}});
 const commit=storage.commit;
 storage.commit=async c=>{if(fire){const f=fire;fire=undefined;await f();}return commit(c);};
 const id=await s.open(editor,'sede',now,90,snapshot);
 await ingestEngineCandidates(s,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
 const item=(await editorQueue(s,editor,id,now)).find(i=>i.field==='web')!;
 const r={expectedRevision:(await s.read(editor,id,now)).revision};
 // A 0003 retirement written by the existing repository between the registry read and the commit.
 fire=async()=>{assert.equal((await recordLinkRetirement(db,{slug:'sede',field:'web',href:url,scope:'href',reason:'wrong_branch',
  reviewRef:'review-concurrent',provenanceRef:'src-synthetic',actorRef:'actor-synthetic'},now)).status,'recorded');};
 assert.equal(await code(()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,r)),'value_retired');
 // A run without a baseline cannot touch the field; with the baseline it must declare the retirement.
 const u=await s.open(editor,'otra-sede',now);
 await recordLinkRetirement(db,{slug:'otra-sede',field:'web',href:url,scope:'href',reason:'wrong_branch',reviewRef:'review-otrasede',provenanceRef:'src-synthetic',actorRef:'actor-synthetic'},now);
 const cand=[{kind:'candidate' as const,field:'web' as const,value:'https://otra.example.org/',sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]}];
 assert.equal(await code(()=>s.ingest(engine,u,'otra-sede',undefined,cand,false,now)),'baseline_unverified');
 assert.equal(await code(()=>s.ingest(engine,u,'otra-sede',undefined,cand,false,now,{source:new Uint8Array(),baseline:{web:{current:'',protected:true,retired:[]}}})),'retirement_mismatch');
 assert.equal((await s.ingest(engine,u,'otra-sede',undefined,cand,false,now,{source:new Uint8Array(),baseline:{web:{current:'',protected:true,retired:[url]}}})).appended,1,
  'protected is unknown in 0003, so either declaration is accepted; the retirement must be declared');
});

test('H37 respaldo D1: restaurar en una base vacía, nunca sobre un almacén vivo; el cuerpo exportado conserva marcadores solo dentro del expediente',async()=>{
 const db=await freshD1();
 const s=await createD1DossierStore(db,{clock:attested()});
 const id=await s.open(editor,'sede',now);
 await s.append(editor,id,{kind:'informant',contact:{name:MARKERS.name}},now);
 const backup=await s.serialize(editor,now);
 assert.equal(await code(()=>restoreD1DossierStore(db,backup,{clock:attested()})),'invalid_snapshot','not over a live store');
 const fresh=await freshD1();
 const r=await restoreD1DossierStore(fresh,backup,{clock:attested()});
 assert.deepEqual(await r.read(editor,id,now),await s.read(editor,id,now));
 assert.deepEqual((await rows(fresh,'SELECT op,outcome,role FROM dossier_audit'))[0],{op:'restore',outcome:'ok',role:'system'});
 for(const table of ['dossier_head','dossier_audit','dossier_commit_log','dossier_registry_events'])
  assert.equal(JSON.stringify(await rows(fresh,'SELECT * FROM '+table)).includes('PRIVATE_MARKER'),false,table);
});
