// H35 — sondas independientes sobre 3408fe2 con argumentos VÁLIDOS bajo el contrato H34.
// Cada prueba afirma el comportamiento OBSERVADO en 3408fe2: las marcadas «hallazgo» pasan mientras el defecto existe
// y deben invertirse cuando se corrija. Sin red, Git, D1 ni Cloudflare. Fuera del árbol auditado:
//   PR65=/ruta/worktree/3408fe2 node --test docs/admin/auditorias/h35-sondas.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const W=(process.env.PR65??(()=>{throw Error('PR65')})()).replace(/\/?$/,'/');
const load=(p:string)=>import(pathToFileURL(W+p).href);
const fx=await load('tests/unit/h31-fixture.ts');
const {simulateClinic}=await load('scripts/clinics/simulate-clinic.ts');
const D=await load('scripts/clinics/private-dossier.ts');
const {ingestEngineCandidates,editorQueue,editorFindings,proposeLinkChange}=await load('scripts/clinics/editorial-bridge.ts');
const F=await load('scripts/clinics/evaluation-freeze.ts');
const {anchor,other,now,clinicBytes}=fx;
const editor={role:'editor',id:'editor-aaaa'},engine={role:'engine',id:'engine-aaaa'},viewer={role:'viewer',id:'viewer-aaaa'};
const url=anchor.branchUrls[0],OLD='https://old.example.org/';
const blobSha=createHash('sha1').update('blob '+clinicBytes.length+'\0').update(clinicBytes).digest('hex');
const snapshot={slug:'sede',baseCommit:'b'.repeat(40),blobSha};
const entity={'@type':'VeterinaryCare',name:anchor.name,address:{addressLocality:anchor.zone,streetAddress:anchor.address},telephone:'2222-1111',url};
const transport=async(u:string)=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity))});
const run=(currentWeb:any,t:Date=now)=>simulateClinic({target:'sede',catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],
 allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},currentWeb,editorialSnapshot:snapshot,now:t},transport);
const later=(d:number)=>new Date(now.getTime()+d*86_400_000);
const code=(fn:()=>unknown)=>{try{fn();return null;}catch(e:any){return e.code??String(e.message);}};
const key=new Uint8Array(createHash('sha256').update('h35 key').digest());

// ---------- P1-1 H33-01 con argumentos válidos
test('H35 P1-1 control negativo: base obsoleta y base vacía con bytes auténticos → baseline_mismatch',async()=>{
 for(const w of [{current:url,candidateSourceIds:['s1']},{current:'',candidateSourceIds:['s1'],protectedDecision:false}]){
  const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now,90,snapshot);
  const r=await run(w);
  assert.equal(code(()=>ingestEngineCandidates(s,engine,id,r,now,clinicBytes)),'baseline_mismatch');
 }
});
test('H35 P1-1 control: el eco de la base no se puede falsear aparte del resultado (bytes reales, decisión calculada con otra base)',async()=>{
 // El motor decide con current=url (falso «agrees») y se reescribe el eco a la base auténtica.
 const r=await run({current:url,candidateSourceIds:['s1']});
 assert.equal(r.websiteReview.reason,'agrees');
 const forged={...r,baseline:{...r.baseline,web:{current:OLD,protected:false,retired:[]}}};
 const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now,90,snapshot);
 const out=ingestEngineCandidates(s,engine,id,forged,now,clinicBytes);
 // Resultado: se ingiere (0 entradas), sin rastro de la discrepancia. Riesgo limitado: no hay candidato que publicar.
 assert.equal(out.appended,0);
 assert.deepEqual(proposeLinkChange(s,editor,id,snapshot,clinicBytes,now),{status:'nothing_approved'});
});
test('H35 P1-1 límite: en un expediente nuevo la protección vuelve a ser la palabra del llamador',async()=>{
 const unprot=await run({current:OLD,candidateSourceIds:['s1'],protectedDecision:false});
 const prot=await run({current:OLD,candidateSourceIds:['s1'],protectedDecision:true});
 assert.notEqual(unprot.websiteReview.reason,prot.websiteReview.reason);
 const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now,90,snapshot);
 assert.ok(ingestEngineCandidates(s,engine,id,unprot,now,clinicBytes).appended>=1); // aceptada: nada en bytes ni en expediente la contradice
});

// ---------- P1-2 H33-02b
async function approved(){
 const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now,90,snapshot);
 ingestEngineCandidates(s,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
 const item=editorQueue(s,editor,id,now).find((i:any)=>i.field==='web');
 s.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now);
 return {s,id,item};
}
test('H35 P1-2 positivo: retiro posterior con base auténtica invalida; restaurar conserva; reaprobar y re-retirar vuelve a invalidar',async()=>{
 const {s,id,item}=await approved();
 const r2=await run({current:OLD,retiredHrefs:[url],candidateSourceIds:['s1']},later(1));
 ingestEngineCandidates(s,engine,id,r2,later(1),clinicBytes);
 assert.equal(proposeLinkChange(s,editor,id,snapshot,clinicBytes,later(1)).reason,'approval_invalidated');
 const R=D.restoreSimulatedDossierStore(s.serialize(editor,later(1)));
 assert.equal(proposeLinkChange(R,editor,id,snapshot,clinicBytes,later(1)).reason,'approval_invalidated');
 R.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-bbb'},later(2));
 assert.equal(proposeLinkChange(R,editor,id,snapshot,clinicBytes,later(2)).status,'ready_for_authorization');
 ingestEngineCandidates(R,engine,id,r2,later(3),clinicBytes);  // reingesta de la misma evidencia tras la reaprobación
 assert.equal(proposeLinkChange(R,editor,id,snapshot,clinicBytes,later(3)).reason,'approval_invalidated');
 // reingesta del candidato original no resucita la aprobación
 ingestEngineCandidates(R,engine,id,await run({current:OLD,candidateSourceIds:['s1']},later(4)),later(4),clinicBytes);
 assert.equal(proposeLinkChange(R,editor,id,snapshot,clinicBytes,later(4)).reason,'approval_invalidated');
});
test('H35 P1-2 equivalencia: retiro escrito en forma equivalente (http, www, sin barra, mayúsculas) invalida',async()=>{
 const u=new URL(url);
 for(const v of ['http://'+u.host+u.pathname,'https://'+u.host.toUpperCase()+u.pathname.replace(/\/$/,'')]){
  const {s,id}=await approved();
  const r2=await run({current:OLD,retiredHrefs:[v],candidateSourceIds:['s1']},later(1));
  ingestEngineCandidates(s,engine,id,r2,later(1),clinicBytes);
  assert.equal(proposeLinkChange(s,editor,id,snapshot,clinicBytes,later(1)).status,'blocked',v);
 }
});
test('H35 P1-2 hallazgo: con más de 8 valores retirados el retiro del valor aprobado puede no llegar al expediente',async()=>{
 const {s,id}=await approved();
 const filler=Array.from({length:8},(_,i)=>'https://a'+i+'.example.org/');
 const r2=await run({current:OLD,retiredHrefs:[...filler,url],candidateSourceIds:['s1']},later(1));
 assert.equal(r2.websiteReview.reason,'retired_value');            // el motor SÍ detecta el retiro del valor aprobado
 ingestEngineCandidates(s,engine,id,r2,later(1),clinicBytes);
 const f=editorFindings(s,editor,id,later(1));
 assert.equal(f.length,1);
 assert.ok(!f[0].values.includes(url));                              // el valor relevante se truncó (slice(0,8))
 const p=proposeLinkChange(s,editor,id,snapshot,clinicBytes,later(1));
 assert.equal(p.status,'ready_for_authorization');                   // la aprobación sobrevive a evidencia negativa posterior
});

// ---------- P1-3 H33-04 con clave válida y evidencia aportada
test('H35 P1-3 hallazgo: muestra escogida a mano verifica ok/derived contra el catálogo completo con clave válida',()=>{
 const all=F.syntheticCandidates(112),seed='semilla-honesta';
 const easy=(c:any)=>['Zona 0','Zona 1','Zona 2'].includes(String(c.reference.zona));
 const picked=['historical_flag','control'].flatMap(st=>{const p=all.filter((c:any)=>c.stratum===st);return [...p.filter(easy),...p.filter((c:any)=>!easy(c))].slice(0,21);});
 const honest=F.freezeEvaluationSet(all,seed,7,key,F.poolCommitment(all));
 const manip=F.freezeEvaluationSet(picked,seed,7,key,F.poolCommitment(picked));  // compromiso «previo» del pool elegido a mano
 const hs=new Set(honest.entries.map((e:any)=>e.slug));
 assert.ok(manip.entries.filter((e:any)=>hs.has(e.slug)).length<42);
 const v=F.verifyFreeze(manip,all,key,{seed,pool:picked});           // `current` = catálogo completo de 112
 assert.deepEqual([v.ok,v.selection,v.issues],[true,'derived',[]]);
 // Control: con el pool completo como evidencia sí falla.
 assert.ok(F.verifyFreeze(manip,all,key,{seed,pool:all}).issues.includes('pool_mismatch'));
});
test('H35 P1-3 límite declarado: el «grinding» de semilla no es detectable (no es hallazgo)',()=>{
 const all=F.syntheticCandidates(112);
 const easyCount=(m:any)=>m.entries.filter((e:any)=>e.holdout).length;
 let best='';for(let i=0;i<50;i++){const s='semilla-'+String(i).padStart(4,'0');if(!best)best=s;}
 const m=F.freezeEvaluationSet(all,best,7,key);
 assert.equal(F.verifyFreeze(m,all,key,{seed:best,pool:all}).entropy,'not_demonstrated');
 assert.equal(easyCount(m),14);
});
test('H35 dominios: etiquetas distintas y sin colisión de concatenación seed/slug',()=>{
 const vals=Object.values(F.FREEZE_DOMAINS);assert.equal(new Set(vals).size,vals.length);
 assert.ok(vals.every((v:any)=>!v.includes('\0')));
});

// ---------- H33-03 reloj / vencimiento
test('H35 reloj: operaciones rechazadas no mueven el reloj (positivo/negativo)',()=>{
 const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now);
 assert.equal(code(()=>s.append(engine,id,{kind:'decision',candidateId:'e-0001',outcome:'approve',reviewRef:'review-aaa'},later(5))),'not_permitted');
 assert.equal(code(()=>s.append(editor,id,{kind:'decision',candidateId:'e-9999',outcome:'approve',reviewRef:'review-x'},later(5))),'unknown_candidate');
 assert.doesNotThrow(()=>s.read(editor,id,later(1)));
 assert.equal(code(()=>s.read(editor,id,now)),'invalid_clock');     // una operación aceptada sí avanza
});
test('H35 hallazgo: una lectura de viewer con reloj erróneo vence y purga irreversiblemente un expediente vigente',()=>{
 const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now,90);
 s.append(editor,id,{kind:'observation',text:'trabajo editorial'},now);
 assert.equal(code(()=>s.read(viewer,id,later(3650))),'dossier_expired');   // operación RECHAZADA, menor privilegio
 assert.equal(code(()=>s.read(editor,id,later(1))),'dossier_expired');     // el editor, a la hora legítima, ya no puede
 assert.equal(JSON.parse(s.serialize(editor,later(1))).dossiers.length,0);  // y la exportación lo omite
 assert.equal(s.purgeExpired(editor,later(1)),1);                           // y se purga 89 días antes de su retención
 // mismo efecto desde el motor (rol sin lectura) con una ingesta legítima en forma
 const t=D.createSimulatedDossierStore(),it=t.open(editor,'sede',now);
 assert.equal(code(()=>t.append(engine,it,{kind:'observation',text:'x'},later(3650))),'dossier_expired');
 assert.equal(code(()=>t.read(editor,it,later(1))),'dossier_expired');
});
test('H35 reloj: restaurar una serialización previa reabre un vencimiento observado (límite declarado: expiredSeen en memoria)',()=>{
 const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now,1);
 const snap=s.serialize(editor,now);
 assert.equal(code(()=>s.read(editor,id,later(2))),'dossier_expired');
 const R=D.restoreSimulatedDossierStore(snap);
 assert.equal(code(()=>R.read(editor,id,later(2))),'dossier_expired');      // con reloj real no revive
 const R2=D.restoreSimulatedDossierStore(snap);
 assert.doesNotThrow(()=>R2.read(editor,id,now));                           // con un reloj ≥ lastTime pero anterior al vencimiento, sí
});
test('H35 restauración: una serialización legacy (schema 1) se acepta sin integridad ni reloj y permite retroceder el reloj',()=>{
 const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now);
 s.read(editor,id,later(10));
 const body=JSON.parse(s.serialize(editor,later(10)));
 const legacy=JSON.stringify({schemaVersion:1,counters:body.counters,dossiers:body.dossiers.map((d:any)=>{const {snapshot,...r}=d;return r;})});
 const R=D.restoreSimulatedDossierStore(legacy);
 assert.doesNotThrow(()=>R.read(editor,id,now));                            // reloj anterior al último aceptado
 // y se puede editar el contenido sin recalcular ningún hash
 const tampered=JSON.parse(legacy);tampered.dossiers[0].retentionUntil=new Date(now.getTime()+365*86_400_000).toISOString();
 assert.doesNotThrow(()=>D.restoreSimulatedDossierStore(JSON.stringify(tampered)));
});

// ---------- H33-05 límites de la lista de denegación (dentro del límite declarado)
test('H35 H33-05 control y límite: mensajería y teléfono rechazados; Google Maps en google.co.cr y g.page aceptados para web',async()=>{
 const {linkSemanticIssue}=await load('scripts/clinics/link-semantic-gate.ts');
 for(const v of ['https://wa.me/50688881111','https://api.whatsapp.com/send/50688881111','https://example.org/c/8888.1111'])assert.notEqual(linkSemanticIssue('web',v),null,v);
 for(const v of ['https://www.google.co.cr/maps/place/Clinica+Perez','https://maps.google.co.cr/maps/place/x','https://g.page/clinica-perez'])assert.equal(linkSemanticIssue('web',v),null,v);
});

// ---------- B08 equivalencia (muestra exhaustiva de vacíos/blancos por campo)
test('H35 B08: quitar la guarda de vacíos no cambia sameValue en ningún campo de la línea base',async()=>{
 const {canonicalFieldValue}=await load('scripts/clinics/field-values.ts');
 const {baselineFields}=await load('scripts/clinics/editorial-baseline.ts');
 const samples=['',' ','\t','\n','0','0,0',',',' , ','null','-','https://x.example.org/','2222-1111','San José','9.93,-84.08'];
 for(const f of baselineFields)for(const a of samples)for(const b of samples){
  if(a===b||(a&&b))continue;
  let alt;
  if(f==='ubicacion'){const [x,y]=[a,b].map(v=>v.split(',').map(Number));alt=x.length===2&&y.length===2&&x[0]===y[0]&&x[1]===y[1];}
  else{const x=canonicalFieldValue(f,a),y=canonicalFieldValue(f,b);alt=x!==null&&x===y;}
  assert.equal(alt,false,f+' '+JSON.stringify([a,b]));
 }
});
