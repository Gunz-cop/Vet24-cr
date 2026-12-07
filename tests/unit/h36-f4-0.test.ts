import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {anchor,other,now,clinicBytes} from './h31-fixture.ts';
import {simulateClinic} from '../../scripts/clinics/simulate-clinic.ts';
import * as D from '../../scripts/clinics/private-dossier.ts';
import * as Core from '../../scripts/clinics/dossier/core.ts';
import {editorFindings,editorQueue,findingValues,ingestEngineCandidates,proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import * as F from '../../scripts/clinics/evaluation-freeze.ts';
import {linkSemanticGuarantee,linkSemanticIssue} from '../../scripts/clinics/link-semantic-gate.ts';

// H36 (F4.0) — regressions for H35-01..05 (the H35 probes, inverted, with VALID arguments), the
// protection registry (H35 O-1), integrity at rest, restoration and simulated concurrency.
// The original probes stay unchanged in docs/admin/auditorias/h35-sondas.test.ts (they run against
// the 3408fe2 tree). Fully synthetic: no network, Git, D1, Cloudflare or real data.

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
async function approved(options:D.SimulatedStoreOptions={}){
 const s=await D.createSimulatedDossierStore(options),id=await s.open(editor,'sede',now,90,snapshot);
 await ingestEngineCandidates(s,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
 const item=(await editorQueue(s,editor,id,now)).find(i=>i.field==='web')!;
 await s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,await rev(s,id));
 return {s,id,item};
}

// ================================================================ H35-01
const key=new Uint8Array(createHash('sha256').update('h35 key').digest());
const all=F.syntheticCandidates(112),seed='semilla-honesta';
const easy=(c:F.Candidate)=>['Zona 0','Zona 1','Zona 2'].includes(String(c.reference.zona));
const picked=(['historical_flag','control'] as const).flatMap(st=>{const p=all.filter(c=>c.stratum===st);return [...p.filter(easy),...p.filter(c=>!easy(c))].slice(0,21);});

test('H35-01 (invertido) una muestra escogida a mano y comprometida como «pool» ya no verifica contra el catálogo completo',()=>{
 const manip=F.freezeEvaluationSet(picked,seed,7,key,F.poolCommitment(picked));
 const v=F.verifyFreeze(manip,all,key,{seed,pool:picked});
 assert.equal(v.ok,false);
 assert.deepEqual(v.issues,['pool_not_catalog']);
 assert.equal(v.poolBinding,'unbound');
 assert.deepEqual(v.poolDrift,{added:112-42,removed:0},'counts only, never which sedes');
 // The selection itself still re-derives from (seed, pool): what fails is the pool's relation to the catalog.
 assert.equal(v.selection,'derived');
 // Control kept from H35: the full catalog as evidence is a pool mismatch.
 assert.ok(F.verifyFreeze(manip,all,key,{seed,pool:all}).issues.includes('pool_mismatch'));
 // Declaring the 70 missing sedes as "drift" does not make it verify: it is reported, never ok.
 const missing=all.filter(c=>!picked.includes(c)).map(c=>c.slug);
 const declared=F.verifyFreeze(manip,all,key,{seed,pool:picked,drift:{added:missing,removed:[]}});
 assert.deepEqual([declared.ok,declared.issues,declared.poolBinding],[false,['pool_drift'],'explicit_drift']);
 // A wrong declaration is not drift but an unbound pool.
 const wrong=F.verifyFreeze(manip,all,key,{seed,pool:picked,drift:{added:missing.slice(1),removed:[]}});
 assert.deepEqual([wrong.issues,wrong.poolBinding],[['pool_not_catalog'],'unbound']);
});

test('H35-01 positivo: el catálogo completo verifica como `catalog`; exclusiones autorizadas como `catalog_with_authorized_exclusions`',()=>{
 const honest=F.freezeEvaluationSet(all,seed,7,key,F.poolCommitment(all));
 const ok=F.verifyFreeze(honest,all,key,{seed,pool:all});
 assert.deepEqual([ok.ok,ok.poolBinding,ok.exclusions,honest.schemaVersion],[true,'catalog',0,4]);
 assert.equal(honest.selection.catalogCommitment,F.poolCommitment(all));
 const exclusions:F.FreezeExclusion[]=all.slice(0,5).map(c=>({slug:c.slug,stratum:c.stratum,reason:'closed'}));
 const pool=all.slice(5);
 const m=F.freezeEvaluationSet(all,seed,7,key,F.poolCommitment(pool),exclusions);
 assert.equal(m.selection.catalogCommitment,F.poolCommitment(all),'the manifest commits to the whole catalog');
 assert.equal(m.entries.some(e=>exclusions.some(x=>x.slug===e.slug)),false,'an excluded sede is never sampled');
 const v=F.verifyFreeze(m,all,key,{seed,pool});
 assert.deepEqual([v.ok,v.issues,v.poolBinding,v.exclusions],[true,[],'catalog_with_authorized_exclusions',5]);
 // The exclusions are signed: editing one breaks the MAC; forging a consistent set needs the key.
 const edited=structuredClone(m);edited.selection.exclusions[0].reason='duplicate';
 assert.ok(F.verifyFreeze(edited,all,key,{seed,pool}).issues.includes('manifest_altered'));
 // Using exclusions as a back door to hand-pick: more than 10 % of the catalog is refused at freeze time.
 const many=all.slice(0,F.maxExclusions(112)+1).map(c=>({slug:c.slug,stratum:c.stratum,reason:'out_of_scope' as const}));
 assert.throws(()=>F.freezeEvaluationSet(all,seed,7,key,undefined,many),/invalid_exclusions/);
 for(const bad of [[{slug:'no-such-sede',stratum:'control',reason:'closed'}],[{...exclusions[0],stratum:exclusions[0].stratum==='control'?'historical_flag':'control'}],
  [{...exclusions[0],reason:'because'}],[exclusions[0],exclusions[0]],[{...exclusions[0],note:'free text'}]])
  assert.throws(()=>F.freezeEvaluationSet(all,seed,7,key,undefined,bad as never),/invalid_exclusions/,JSON.stringify(bad));
 // An exclusion signed in the manifest but whose sede is missing from the evidence breaks the catalog commitment.
 const forged=F.freezeEvaluationSet(all,seed,7,key,undefined,exclusions);
 assert.ok(F.verifyFreeze(forged,all,key,{seed,pool:all}).issues.includes('pool_mismatch'));
});

test('H35-01 las sedes de ajuste (tuning) no forman parte del pool ni del catálogo comprometidos, estén o no en la evidencia',async()=>{
 const {pilotSlugs}=await import('../../scripts/clinics/prepare-p1.ts');
 const withTuning=[...all,...pilotSlugs.map((slug,i):F.Candidate=>({slug,stratum:i%2?'control':'historical_flag',reference:{telefono1:'20000000'}}))];
 assert.equal(F.poolCommitment(withTuning),F.poolCommitment(all));
 const m=F.freezeEvaluationSet(withTuning,seed,7,key,F.poolCommitment(all));
 assert.equal(m.selection.catalogCommitment,F.poolCommitment(all));
 // The evidence may carry the tuning sedes or not: same commitment, same binding.
 for(const pool of [all,withTuning]){
  const v=F.verifyFreeze(m,withTuning,key,{seed,pool});
  assert.deepEqual([v.ok,v.issues,v.poolBinding],[true,[],'catalog']);
 }
});

test('H35-01 el verificador no confía en la coherencia interna del congelador: un catálogo comprometido incoherente, aun firmado con la clave, no verifica',()=>{
 const exclusions:F.FreezeExclusion[]=all.slice(0,5).map(c=>({slug:c.slug,stratum:c.stratum,reason:'closed'}));
 const pool=all.slice(5);
 const m=F.freezeEvaluationSet(all,seed,7,key,undefined,exclusions);
 assert.equal(F.verifyFreeze(m,all,key,{seed,pool}).ok,true,'control');
 const forged=structuredClone(m);
 forged.selection.catalogCommitment=F.poolCommitment(pool);
 const {manifestFingerprint:_,...body}=forged;
 forged.manifestFingerprint=createHmac('sha256',key).update(F.FREEZE_DOMAINS.manifest+'\0').update(F.canonical(body)).digest('hex');
 const v=F.verifyFreeze(forged,all,key,{seed,pool});
 assert.equal(v.issues.includes('manifest_altered'),false,'re-sealed with the key');
 assert.ok(v.issues.includes('selection'));
 assert.equal(v.ok,false);
});

// ================================================================ H35-02
test('H35-02 (invertido) una lectura rechazada con reloj erróneo no vence ni purga un expediente vigente',async()=>{
 const s=await D.createSimulatedDossierStore(),id=await s.open(editor,'sede',now,90);
 await s.append(editor,id,{kind:'observation',text:'trabajo editorial'},now);
 assert.equal(await code(()=>s.read(viewer,id,later(3650))),'dossier_expired');
 assert.equal((await s.read(editor,id,later(1))).entries.length,1,'the editor still reads it at the legitimate time');
 assert.equal(JSON.parse(await s.serialize(editor,later(1))).dossiers.length,1,'and exports it');
 assert.equal(await s.purgeExpired(editor,later(1)),0,'and nothing is purged before its retention');
 // Same from the engine (no read permission) with a well-formed append.
 const t=await D.createSimulatedDossierStore(),it=await t.open(editor,'sede',now);
 assert.equal(await code(()=>t.append(engine,it,{kind:'observation',text:'x'},later(3650))),'dossier_expired');
 assert.equal((await t.read(editor,it,later(1))).entries.length,0);
});

test('H35-02 ningún rechazo produce efectos persistibles: almacenamiento idéntico byte a byte',async()=>{
 let storage!:D.MemoryStorage;
 const s=await D.createSimulatedDossierStore({onStorage:x=>{storage=x;}});
 const id=await s.open(editor,'sede',now,30);
 const before=JSON.stringify([storage.headRow(),[...storage.rows]]);
 for(const attempt of [()=>s.read(viewer,id,later(3650)),()=>s.append(engine,id,{kind:'observation',text:'x'},later(31)),()=>s.purgeExpired(viewer,later(3650)),
  ()=>s.serialize(engine,later(3650)),()=>s.open(viewer,'otra',later(3650)),()=>s.append(editor,id,{kind:'bogus'} as never,later(3650)),
  ()=>s.read(editor,'dos-ffff',later(3650)),()=>s.ingest(editor,id,'sede',undefined,[],false,later(3650))])
  assert.notEqual(await code(attempt),null);
 assert.equal(JSON.stringify([storage.headRow(),[...storage.rows]]),before,'no clock, no expiry, no purge, no row');
 // The only trace is the fixed-code audit trail.
 assert.deepEqual((await s.audit()).slice(-8).map(r=>r.outcome),['dossier_expired','dossier_expired','not_permitted','not_permitted','not_permitted','invalid_entry','unknown_dossier','not_permitted']);
});

test('H35-02 irreversibilidad conservada: un reloj ACEPTADO más allá de la retención vence para siempre; los roles sin atestación no mueven el reloj',async()=>{
 const s=await D.createSimulatedDossierStore(),short=await s.open(editor,'sede',now,10),long=await s.open(editor,'otra',now,365);
 // Accepted reads by a viewer and an append by the engine do not attest the clock.
 await s.read(viewer,long,later(100));
 await s.append(engine,long,{kind:'observation',text:'x'},later(100));
 assert.equal((await s.read(editor,short,later(1))).dossierId,short);
 // An editor's accepted operation at day 100 does.
 await s.read(editor,long,later(100));
 assert.equal(await code(()=>s.read(editor,short,later(100))),'dossier_expired');
 assert.equal(await code(()=>s.read(editor,short,later(1))),'invalid_clock');
 assert.equal(await code(()=>s.read(viewer,short,later(200))),'dossier_expired');
 assert.equal(await s.purgeExpired(editor,later(100)),1);
 // A store that lets every role attest behaves as H34 did for accepted operations (explicit choice).
 const open=await D.createSimulatedDossierStore({clock:D.callerAttestedClock({attestingRoles:['editor','viewer','engine']})});
 const x=await open.open(editor,'sede',now);
 await open.read(viewer,x,later(5));
 assert.equal(await code(()=>open.read(editor,x,later(1))),'invalid_clock');
});

test('H35-02 sin atestación el reloj no avanza, y aun así ninguna operación se acepta con un reloj anterior a la apertura del expediente',async()=>{
 const s=await D.createSimulatedDossierStore({clock:D.callerAttestedClock({attestingRoles:[]})}),id=await s.open(editor,'sede',now);
 const before=new Date(now.getTime()-60_000);
 for(const op of [()=>s.read(editor,id,before),()=>s.append(engine,id,{kind:'observation',text:'x'},before),()=>s.editorialView(editor,id,before)])
  assert.equal(await code(op),'invalid_clock');
 assert.equal((await s.read(editor,id,now)).entries.length,0);
});

// ================================================================ H35-03
test('H35-03 (invertido) con más de 8 valores retirados el retiro del valor aprobado llega al expediente e invalida',async()=>{
 const {s,id}=await approved();
 const filler=Array.from({length:8},(_,i)=>'https://a'+i+'.example.org/');
 const r2=await run({current:OLD,retiredHrefs:[...filler,url],candidateSourceIds:['s1']},later(1));
 assert.equal(r2.websiteReview?.reason,'retired_value');
 await ingestEngineCandidates(s,engine,id,r2,later(1),clinicBytes);
 const f=await editorFindings(s,editor,id,later(1));
 assert.equal(f.length,1);
 assert.ok(f[0].values.includes(url),'no truncation before the comparison');
 assert.equal(f[0].complete,true);
 assert.deepEqual(await proposeLinkChange(s,editor,id,snapshot,clinicBytes,later(1)),{status:'blocked',reason:'approval_invalidated',privateOnlyApproved:0});
});

test('H35-03 ningún límite de representación deja sobrevivir una aprobación contradicha',async()=>{
 // More retired values than a finding can hold: the finding is incomplete and covers the whole field.
 const many=Array.from({length:Core.dossierLimits.maxFindingValues+5},(_,i)=>'https://r'+String(i).padStart(3,'0')+'.example.org/');
 const base={slug:'sede',baseline:{web:{current:OLD,protected:false,retired:[...many,url]}}} as never;
 assert.equal(findingValues(base,'web','retired_value').complete,false);
 assert.equal(findingValues(base,'web','retired_value').values.length,Core.dossierLimits.maxFindingValues);
 // A value that cannot be represented (too long) also makes it incomplete; so does an empty set.
 assert.equal(findingValues({baseline:{web:{current:OLD,protected:false,retired:['https://x.example.org/'+'a'.repeat(2100)]}}} as never,'web','retired_value').complete,false);
 assert.equal(findingValues({baseline:{web:{current:OLD,protected:false,retired:[]}}} as never,'web','retired_value').complete,false);
 const {s,id,item}=await approved();
 const r2=await run({current:OLD,retiredHrefs:[...many,url],candidateSourceIds:['s1']},later(1));
 await ingestEngineCandidates(s,engine,id,r2,later(1),clinicBytes);
 const [f]=await editorFindings(s,editor,id,later(1));
 assert.equal(f.complete,false);
 assert.equal((await editorQueue(s,editor,id,later(1))).find(i=>i.candidateId===item.candidateId)!.state,'invalidated');
 assert.equal((await proposeLinkChange(s,editor,id,snapshot,clinicBytes,later(1))).status,'blocked');
 // The pure rule: an incomplete finding invalidates any approval of its field, not of another field.
 const entries=(await s.read(editor,id,later(1))).entries.filter(e=>e.kind!=='finding');
 const incomplete={kind:'finding' as const,id:'e-ffff',field:'web' as const,reason:'retired_value' as const,values:[],complete:false};
 assert.equal(Core.candidateStates([...entries,incomplete]).get(item.candidateId),'invalidated');
 assert.equal(Core.candidateStates([...entries,{...incomplete,field:'facebook'}]).get(item.candidateId),'approve');
 // A stored finding must say whether it is complete.
 assert.equal(Core.validateEntry({kind:'finding',id:'e-0001',field:'web',reason:'retired_value',values:[url]},true),null);
});

test('H35-03 un expediente lleno sigue registrando hallazgos (reserva) y, saturado, no deja salir nada',async()=>{
 const s=await D.createSimulatedDossierStore(),id=await s.open(editor,'sede',now);
 const c=await s.append(engine,id,{kind:'candidate',field:'web',value:url,sourceRef:'s1'},now);
 await s.append(editor,id,{kind:'decision',candidateId:c,outcome:'approve',reviewRef:'review-aaa'},now);
 while((await s.read(editor,id,now)).entries.length<Core.dossierLimits.maxEntries)await s.append(engine,id,{kind:'observation',text:'x'},now);
 assert.equal(await code(()=>s.append(engine,id,{kind:'observation',text:'x'},now)),'entry_limit');
 assert.deepEqual(await s.approvedLinkPatch(editor,id,now),{web:url});
 // The finding still fits in the reserve and invalidates the approval.
 await s.append(engine,id,{kind:'finding',field:'web',reason:'retired_value',values:[url]},now);
 assert.deepEqual(await s.approvedLinkPatch(editor,id,now),{});
 // Fill the reserve: the store refuses more, and a saturated dossier releases nothing at all.
 const t=await D.createSimulatedDossierStore(),it=await t.open(editor,'sede',now);
 const ct=await t.append(engine,it,{kind:'candidate',field:'web',value:url,sourceRef:'s1'},now);
 await t.append(editor,it,{kind:'decision',candidateId:ct,outcome:'approve',reviewRef:'review-aaa'},now);
 while((await t.read(editor,it,now)).entries.length<Core.dossierLimits.maxEntries)await t.append(engine,it,{kind:'observation',text:'x'},now);
 for(let i=0;i<Core.dossierLimits.findingReserve;i++)await t.append(engine,it,{kind:'finding',field:'facebook',reason:'retired_link',values:['https://facebook.com/x'+i]},now);
 assert.equal(await code(()=>t.append(engine,it,{kind:'finding',field:'web',reason:'retired_value',values:[url]},now)),'entry_limit');
 assert.deepEqual(await t.approvedLinkPatch(editor,it,now),{},'a dossier that cannot record more negative evidence releases nothing');
 assert.equal((await t.editorialView(editor,it,now)).saturated,true);
 // The proposal names the cause instead of a misleading "only private fields approved".
 assert.deepEqual(await proposeLinkChange(t,editor,it,snapshot,clinicBytes,now),{status:'blocked',reason:'dossier_saturated',privateOnlyApproved:0});
});

test('H35-03 un valor retirado no representable deja el hallazgo incompleto (cubre todo el campo)',()=>{
 for(const bad of ['x'.repeat(Core.dossierLimits.maxValueChars+1),'https://a.example/\u0001',42])
  assert.deepEqual(findingValues({baseline:{web:{current:'',protected:false,retired:['https://b.example/',bad]}}} as never,'web','retired_value'),
   {values:['https://b.example/'],complete:false},String(bad).slice(0,20));
 assert.deepEqual(findingValues({baseline:{web:{current:'',protected:false,retired:['https://b.example/']}}} as never,'web','retired_value'),{values:['https://b.example/'],complete:true});
});

test('H35-03 sin espacio, una corrida registra sus hallazgos (primero, en el espacio regular y luego en la reserva) y omite candidatos, nunca al revés',async()=>{
 const sources=[{id:'s1',provenanceId:'p1'}];
 const run=[{kind:'candidate' as const,field:'facebook' as const,value:'https://facebook.com/sede-a',sourceRef:'s1',sources},
  {kind:'candidate' as const,field:'instagram' as const,value:'https://instagram.com/sede-b',sourceRef:'s1',sources},
  {kind:'finding' as const,field:'web' as const,reason:'retired_value' as const,values:[url]}];
 for(const free of [1,0]){
  const s=await D.createSimulatedDossierStore(),id=await s.open(editor,'sede',now);
  const c=await s.append(engine,id,{kind:'candidate',field:'web',value:url,sourceRef:'s1'},now);
  await s.append(editor,id,{kind:'decision',candidateId:c,outcome:'approve',reviewRef:'review-aaa'},now);
  while((await s.read(editor,id,now)).entries.length<Core.dossierLimits.maxEntries-free)await s.append(engine,id,{kind:'observation',text:'x'},now);
  assert.deepEqual(await s.ingest(engine,id,'sede',undefined,run,false,now),{appended:1,skippedNotAllowed:0,skippedCapacity:2},'free='+free);
  const after=await s.read(editor,id,now);
  assert.equal(after.entries.at(-1)?.kind,'finding');
  assert.deepEqual(await s.approvedLinkPatch(editor,id,now),{},'the finding invalidates the approval');
 }
});

// ================================================================ H35-04
test('H35-04 (invertido) una serialización legacy (schema 1) o sin clave se rechaza; el reloj no retrocede',async()=>{
 const s=await D.createSimulatedDossierStore(),id=await s.open(editor,'sede',now);
 await s.read(editor,id,later(10));
 const text=await s.serialize(editor,later(10));
 const body=JSON.parse(text);
 const legacy=JSON.stringify({schemaVersion:1,counters:body.counters,dossiers:body.dossiers.map(({revision:_,...d}:{revision:number})=>d)});
 assert.equal(await code(()=>D.restoreSimulatedDossierStore(legacy)),'invalid_snapshot');
 const {mac:_,keyId:__,...unsigned}=body;
 const v2=createHash('sha256').update('vet24:simulated-dossier-store:v2\0').update(JSON.stringify(unsigned)).digest('hex');
 assert.equal(await code(()=>D.restoreSimulatedDossierStore(JSON.stringify({...unsigned,integrity:v2}))),'invalid_snapshot');
 // Signed with another key: refused. Tampered retention without re-signing: refused.
 assert.equal(await code(()=>D.restoreSimulatedDossierStore(text,{integrity:D.fixtureIntegrity('otra')})),'invalid_snapshot');
 const tampered=JSON.parse(text);tampered.dossiers[0].retentionUntil=new Date(now.getTime()+365*86_400_000).toISOString();
 assert.equal(await code(()=>D.restoreSimulatedDossierStore(JSON.stringify(tampered))),'invalid_snapshot');
 // The faithful export restores with its clock: no earlier time is accepted.
 const R=await D.restoreSimulatedDossierStore(text);
 assert.equal(await code(()=>R.read(editor,id,now)),'invalid_clock');
 assert.equal((await R.read(editor,id,later(10))).dossierId,id);
});

test('H35-04 restauración: una copia auténtica pero antigua (rollback) solo se detecta con una referencia externa confiable',async()=>{
 const s=await D.createSimulatedDossierStore(),id=await s.open(editor,'sede',now,1);
 const old=await s.serialize(editor,now);
 await s.serialize(editor,later(2)); // the live store moved past the retention
 assert.equal(await code(()=>s.read(editor,id,later(2))),'dossier_expired');
 // DECLARED LIMIT: integrity proves who wrote the export, not that it is the latest one.
 const revived=await D.restoreSimulatedDossierStore(old);
 assert.equal((await revived.read(editor,id,now)).dossierId,id,'an authentic older export is accepted without a reference');
 // With an external trusted reference of the last version/clock, the rollback is refused.
 const head=JSON.parse(await s.serialize(editor,later(2)));
 assert.equal(await code(()=>D.restoreSimulatedDossierStore(old,{rollbackReference:{minLastTime:head.lastTime}})),'rollback_detected');
 assert.equal(await code(()=>D.restoreSimulatedDossierStore(old,{rollbackReference:{minVersion:head.version}})),'rollback_detected');
 await assert.doesNotReject(()=>D.restoreSimulatedDossierStore(JSON.stringify(head),{rollbackReference:{minLastTime:head.lastTime,minVersion:head.version}}));
 // An export of a store whose clock passed the retention never carries the expired dossier.
 assert.equal(head.dossiers.length,0);
});

test('H35-04 una copia firmada con la misma clave pero otro identificador de clave (rotación) se rechaza',async()=>{
 const base=D.fixtureIntegrity();
 const s=await D.createSimulatedDossierStore({integrity:base});await s.open(editor,'sede',now);
 const exported=await s.serialize(editor,now);
 const renamed={...base,keyId:'fixture:rotated'};
 assert.equal(await code(()=>D.restoreSimulatedDossierStore(exported,{integrity:renamed})),'invalid_snapshot');
 assert.equal(await code(async()=>{await D.restoreSimulatedDossierStore(exported,{integrity:base});}),null,'control');
});

// ================================================================ H35-05
test('H35-05 (invertido) familias de Google Maps en dominios regionales y g.page se rechazan para web',async()=>{
 for(const v of ['https://www.google.co.cr/maps/place/Clinica+Perez','https://maps.google.co.cr/maps/place/x','https://g.page/clinica-perez',
  'https://www.google.com.mx/maps/@9.93,-84.08,15z','https://google.es/maps','https://maps.google.com/?cid=123','https://maps.app.goo.gl/abc',
  'https://g.co/kgs/abc','https://share.google/abc','https://clinica.business.site/','https://www.google.co.cr/local/place'])
  assert.equal(linkSemanticIssue('web',v),'map_listing',v);
 for(const v of ['https://www.google.co.cr/url?q=https://x.example.org/','https://www.google.com/search?q=veterinaria'])
  assert.equal(linkSemanticIssue('web',v),'search_or_redirect',v);
 // Look-alikes that are not Google and a Google Sites page (a real website) are not map listings.
 for(const v of ['https://notgoogle.co.cr/maps','https://google.example.org/maps','https://sede.example.org/maps','https://sites.google.com/view/clinica-perez'])
  assert.equal(linkSemanticIssue('web',v),null,v);
 // A pass is never a semantic proof: the module says so and the editor still decides.
 assert.equal(linkSemanticGuarantee,'deny_list_only_not_a_semantic_proof');
 const s=await D.createSimulatedDossierStore(),id=await s.open(editor,'sede',now);
 await s.append(engine,id,{kind:'candidate',field:'web',value:'https://sites.google.com/view/clinica-perez',sourceRef:'s1'},now);
 assert.deepEqual((await editorQueue(s,editor,id,now)).map(i=>i.state),['pending']);
 assert.deepEqual(await s.approvedLinkPatch(editor,id,now),{});
 assert.equal(await code(()=>s.append(engine,id,{kind:'candidate',field:'web',value:'https://www.google.co.cr/maps/place/x',sourceRef:'s1'},now)),'value_not_allowed');
});

// ================================================================ O-1 registry
test('O-1 las protecciones y retiros salen del registro, no solo de la corrida',async()=>{
 const registry=D.simulatedRegistry({sede:{web:{protected:true,retired:[]}}});
 const s=await D.createSimulatedDossierStore({registry}),id=await s.open(editor,'sede',now,90,snapshot);
 // The run claims the current value is not protected: the registry says it is.
 const unprot=await run({current:OLD,candidateSourceIds:['s1'],protectedDecision:false});
 assert.equal(await code(()=>ingestEngineCandidates(s,engine,id,unprot,now,clinicBytes)),'protection_mismatch');
 const prot=await run({current:OLD,candidateSourceIds:['s1'],protectedDecision:true});
 assert.equal(await code(()=>ingestEngineCandidates(s,engine,id,prot,now,clinicBytes)),null);
 // A retirement in the registry that the run omits is refused.
 registry.set('sede',{web:{protected:false,retired:['https://retirado.example.org/']}});
 const s2=await D.createSimulatedDossierStore({registry}),id2=await s2.open(editor,'sede',now,90,snapshot);
 assert.equal(await code(async()=>ingestEngineCandidates(s2,engine,id2,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes)),'retirement_mismatch');
 assert.equal(await code(async()=>ingestEngineCandidates(s2,engine,id2,await run({current:OLD,candidateSourceIds:['s1'],retiredHrefs:['http://retirado.example.org']}),now,clinicBytes)),null,
  'an equivalent form of the registry retirement counts');
 assert.equal((await s2.read(editor,id2,now)).entries.length>0,true);
});

test('O-1 una corrida sin base no puede tocar un campo que el registro protege o retira (falla cerrado)',async()=>{
 const sources=[{id:'s1',provenanceId:'p1'}];
 const cand=[{kind:'candidate' as const,field:'web' as const,value:url,sourceRef:'s1',sources}];
 for(const fields of [{web:{protected:true,retired:[]}},{web:{protected:false,retired:[OLD]}}]){
  const s=await D.createSimulatedDossierStore({registry:D.simulatedRegistry({sede:fields})}),id=await s.open(editor,'sede',now);
  assert.equal(await code(()=>s.ingest(engine,id,'sede',undefined,cand,false,now)),'baseline_unverified',JSON.stringify(fields));
  assert.equal(await code(()=>s.ingest(engine,id,'sede',undefined,cand,false,now,{source:new Uint8Array(),baseline:{}})),'baseline_unverified');
  assert.equal((await s.read(editor,id,now)).entries.length,0);
 }
 // Control: a field the registry says nothing about is unaffected.
 const s=await D.createSimulatedDossierStore({registry:D.simulatedRegistry({sede:{facebook:{protected:true,retired:[]}}})}),id=await s.open(editor,'sede',now);
 assert.equal((await s.ingest(engine,id,'sede',undefined,cand,false,now)).appended,1);
});

test('O-1 un retiro registrado invalida una aprobación vigente y bloquea aprobar ese valor',async()=>{
 const registry=D.simulatedRegistry();
 const {s,id,item}=await approved({registry});
 assert.equal((await proposeLinkChange(s,editor,id,snapshot,clinicBytes,now)).status,'ready_for_authorization');
 registry.set('sede',{web:{protected:false,retired:[url.toUpperCase()]}});
 assert.equal((await editorQueue(s,editor,id,now)).find(i=>i.candidateId===item.candidateId)!.state,'invalidated');
 assert.deepEqual(await proposeLinkChange(s,editor,id,snapshot,clinicBytes,now),{status:'blocked',reason:'approval_invalidated',privateOnlyApproved:0});
 assert.equal(await code(async()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-bbb'},now,await rev(s,id))),'value_retired');
 // Lifting the retirement in the registry (an editorial act) is what restores it, not the engine.
 registry.set('sede',{});
 assert.equal((await proposeLinkChange(s,editor,id,snapshot,clinicBytes,now)).status,'ready_for_authorization');
});

// ================================================================ concurrency and atomicity
test('Concurrencia: una aprobación decidida sobre una revisión anterior a un hallazgo se rechaza (revision_conflict)',async()=>{
 const s=await D.createSimulatedDossierStore(),id=await s.open(editor,'sede',now,90,snapshot);
 await ingestEngineCandidates(s,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
 const seen=await rev(s,id);
 const item=(await editorQueue(s,editor,id,now)).find(i=>i.field==='web')!;
 // Meanwhile the engine records that this value was retired.
 await ingestEngineCandidates(s,engine,id,await run({current:OLD,retiredHrefs:[url],candidateSourceIds:['s1']}),now,clinicBytes);
 assert.equal(await code(()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,seen)),'revision_conflict');
 assert.equal(await code(()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now)),'precondition_required');
 assert.equal((await proposeLinkChange(s,editor,id,snapshot,clinicBytes,now)).status,'nothing_approved');
 // A reviewer who has SEEN the finding (current revision) may still decide.
 const fresh=await rev(s,id);
 assert.ok(fresh.expectedRevision>seen.expectedRevision);
 assert.equal(await code(()=>s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'reject',reviewRef:'review-bbb'},now,fresh)),null);
});

test('Concurrencia simulada: operaciones intercaladas en sus await se serializan con CAS; nada se pierde ni se duplica',async()=>{
 let storage!:D.MemoryStorage;
 const s=await D.createSimulatedDossierStore({onStorage:x=>{storage=x;}}),id=await s.open(editor,'sede',now);
 // Every commit yields first, so all ten appends read the same head before any commits.
 let conflicts=0;const commit=storage.commit;
 storage.commit=async c=>{const ok=await commit(c);if(!ok)conflicts++;return ok;};
 storage.beforeCommit=()=>new Promise(r=>setImmediate(r));
 const ids=await Promise.all(Array.from({length:10},(_,i)=>s.append(engine,id,{kind:'observation',text:'n'+i},now)));
 assert.equal(new Set(ids).size,10,'distinct ids');
 assert.ok(conflicts>0,'the race really happened');
 const d=await s.read(editor,id,now);
 assert.equal(d.entries.length,10);
 assert.equal(d.revision,11);
 assert.equal(storage.headRow().value.version,11,'open + ten appends: one commit each, from version 0');
 // Two editors approve different values of the same field on the same revision: exactly one wins.
 const t=await D.createSimulatedDossierStore({onStorage:x=>{x.beforeCommit=()=>new Promise(r=>setImmediate(r));}}),it=await t.open(editor,'sede',now,90,snapshot);
 await t.ingest(engine,it,'sede',snapshot,[{kind:'candidate',field:'web',value:url,sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]},
  {kind:'candidate',field:'web',value:'https://otra.example.org/',sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]}],false,now,
  {source:clinicBytes,baseline:{web:{current:OLD,protected:false,retired:[]}}});
 const [a,b]=(await editorQueue(t,editor,it,now)).map(i=>i.candidateId);
 const r=await rev(t,it);
 const results=await Promise.all([a,b].map(candidateId=>code(()=>t.append(editor,it,{kind:'decision',candidateId,outcome:'approve',reviewRef:'review-aaa'},now,r))));
 assert.deepEqual(results.sort(),[null,'revision_conflict']);
 assert.equal(Object.keys(await t.approvedLinkPatch(editor,it,now)).length,1);
});

test('Concurrencia simulada: transiciones sobre expedientes distintos también se serializan por la versión de cabecera (ids únicos, contadores exactos)',async()=>{
 let storage!:D.MemoryStorage;
 const s=await D.createSimulatedDossierStore({onStorage:x=>{storage=x;}});
 const a=await s.open(editor,'sede',now),b=await s.open(editor,'otra-sede',now);
 storage.beforeCommit=()=>new Promise(r=>setImmediate(r));
 const ids=await Promise.all([a,b,a,b,a,b].map((id,i)=>s.append(engine,id,{kind:'observation',text:'n'+i},now)));
 assert.equal(new Set(ids).size,6,'entry ids are global: no two dossiers get the same id');
 storage.beforeCommit=undefined;
 assert.equal(storage.headRow().value.counters.entry,6);
 const restored=await D.restoreSimulatedDossierStore(await s.serialize(editor,now));
 assert.equal((await restored.read(editor,a,now)).entries.length+(await restored.read(editor,b,now)).entries.length,6);
});

test('Atomicidad: una transición que falla una precondición no aplica nada',async()=>{
 const storage=D.memoryStorage({value:{version:0,lastTime:null,counters:{dossier:0,entry:0}},seal:'x'});
 const dossier={schemaVersion:1 as const,dossierId:'dos-0001',slug:'sede',openedAt:now.toISOString(),retentionUntil:later(1).toISOString(),revision:1,entries:[]};
 assert.equal(await storage.commit({expectedVersion:0,head:{value:{version:1,lastTime:0,counters:{dossier:1,entry:0}},seal:'y'},writes:[{write:{kind:'put',dossier,expectedRevision:null},seal:'z'}]}),true);
 // Second write is fine, third has a stale revision: the whole commit is refused, the first write included.
 const other={...dossier,dossierId:'dos-0002',slug:'otra'};
 assert.equal(await storage.commit({expectedVersion:1,head:{value:{version:2,lastTime:0,counters:{dossier:2,entry:0}},seal:'y'},
  writes:[{write:{kind:'put',dossier:other,expectedRevision:null},seal:'z'},{write:{kind:'put',dossier:{...dossier,revision:2},expectedRevision:7},seal:'z'}]}),false);
 assert.equal(storage.rows.has('dos-0002'),false);
 assert.equal(storage.headRow().value.version,1);
 // A new dossier with a slug already taken is refused (the D1 UNIQUE constraint).
 assert.equal(await storage.commit({expectedVersion:1,head:{value:{version:2,lastTime:0,counters:{dossier:2,entry:0}},seal:'y'},
  writes:[{write:{kind:'put',dossier:{...other,slug:'sede'},expectedRevision:null},seal:'z'}]}),false);
});

// ================================================================ integrity at rest
test('Integridad: una fila, la cabecera o un intercambio de filas manipulados en el almacenamiento se detectan',async()=>{
 let storage!:D.MemoryStorage;
 const s=await D.createSimulatedDossierStore({onStorage:x=>{storage=x;}});
 const a=await s.open(editor,'sede',now,30),b=await s.open(editor,'otra',now,365);
 const row=storage.rows.get(a)!;
 storage.rows.set(a,{...row,value:{...row.value,retentionUntil:later(300).toISOString()}});
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure');
 storage.rows.set(a,row);
 assert.equal((await s.read(editor,a,now)).dossierId,a);
 storage.rows.set(a,storage.rows.get(b)!);
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure','a row stored under another id');
 storage.rows.set(a,row);
 const head=storage.headRow();
 storage.setHeadRow({...head,value:{...head.value,lastTime:0}});
 assert.equal(await code(()=>s.read(editor,a,now)),'integrity_failure','the clock cannot be rewound at rest');
 storage.setHeadRow(head);
 assert.equal((await s.read(editor,a,now)).dossierId,a);
});

// ================================================================ the proposal names its revision
test('La propuesta lleva la revisión del expediente con la que se construyó y sigue sin autorización',async()=>{
 const {s,id}=await approved();
 const p=await proposeLinkChange(s,editor,id,snapshot,clinicBytes,now);
 assert.equal(p.status,'ready_for_authorization');
 if(p.status!=='ready_for_authorization')return;
 assert.equal(p.dossierRevision,(await s.read(editor,id,now)).revision);
 assert.equal(p.authorization,'not_granted');
 await s.append(editor,id,{kind:'observation',text:'nota'},now);
 assert.notEqual((await s.read(editor,id,now)).revision,p.dossierRevision,'any later change is visible to an authorization step');
});

// ================================================================ the core is pure
test('Núcleo puro: sin E/S, sin reloj, sin azar, sin dependencia del adaptador; los planes no mutan su entrada',()=>{
 const root=new URL('../../scripts/clinics/dossier/',import.meta.url);
 const core=readFileSync(new URL('core.ts',root),'utf8');
 const imports=[...core.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/g)].map(m=>m[1]);
 assert.deepEqual(imports.filter(i=>/\.\/(?:ports|service|simulated)|d1|wrangler|cloudflare/.test(i)),[]);
 assert.deepEqual(imports.filter(i=>i.startsWith('node:')),['node:crypto']);
 assert.doesNotMatch(core,/createHmac|Date\.now\(|new Date\(\)|Math\.random|crypto\.getRandomValues|randomUUID|setTimeout|setImmediate|process\.|globalThis|\bfetch\s*\(/);
 for(const f of ['service.ts','simulated.ts'])
  assert.doesNotMatch(readFileSync(new URL(f,root),'utf8'),/candidateStates\(|linkValueAllowed\(|validateEntry\(|baselineMismatches\(|checkRunAgainstRegistry\(/,f+' must not re-implement a rule');
 const head:Core.StoreHead={version:3,lastTime:now.getTime(),counters:{dossier:1,entry:1}};
 const dossier:Core.Dossier={schemaVersion:1,dossierId:'dos-0001',slug:'sede',openedAt:now.toISOString(),retentionUntil:later(30).toISOString(),revision:2,
  entries:[{kind:'candidate',id:'e-0001',field:'web',value:url,sourceRef:'s1'}]};
 const deepFreeze=<T>(o:T):T=>{if(o&&typeof o==='object'){Object.freeze(o);for(const v of Object.values(o))deepFreeze(v);}return o;};
 deepFreeze(head);deepFreeze(dossier);
 const p=Core.planAppend({actor:editor,dossier,entry:{kind:'decision',candidateId:'e-0001',outcome:'approve',reviewRef:'review-aaa'},
  reading:{t:later(1).getTime(),attested:true},head,registry:Core.emptyRegistryRecord()});
 assert.equal(p.value,'e-0002');
 assert.deepEqual([p.head.lastTime,p.head.counters.entry,p.writes.length],[later(1).getTime(),2,1]);
 const w=p.writes[0];
 assert.ok(w.kind==='put'&&w.expectedRevision===2&&w.dossier.revision===3&&w.dossier.entries.length===2);
 // A refusal throws before any plan exists.
 assert.throws(()=>Core.planAppend({actor:viewer,dossier,entry:{kind:'observation',text:'x'},reading:{t:later(1).getTime(),attested:false},head,registry:Core.emptyRegistryRecord()}),{code:'not_permitted'});
 // Deterministic: the same inputs give the same plan.
 assert.deepEqual(Core.planAppend({actor:editor,dossier,entry:{kind:'decision',candidateId:'e-0001',outcome:'approve',reviewRef:'review-aaa'},
  reading:{t:later(1).getTime(),attested:true},head,registry:Core.emptyRegistryRecord()}),p);
});
