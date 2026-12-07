import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=resolve(process.env.H39_REPO??process.cwd());
const load=p=>import(pathToFileURL(join(root,p)));
const {freshD1,faultyD1}=await load('tests/helpers/dossier-backend.ts');
const {createD1DossierStore,restoreD1DossierStore,d1DatabaseClock,d1Registry,d1Storage}=await load('scripts/clinics/dossier/d1.ts');
const {dossierLimits}=await load('scripts/clinics/dossier/core.ts');
const {fixtureGitReconciliation}=await load('scripts/clinics/dossier/git-reconciliation.ts');
const {fixtureGitJournal}=await load('scripts/clinics/dossier/git-journal.ts');
const {createLocalGitFixture}=await load('scripts/clinics/git-fixtures/local.ts');
const {GitFixtureFault}=await load('scripts/clinics/git-fixtures/fault.ts');
const {recordLinkRetirement}=await load('src/lib/admin/link-review-store.ts');
const {proposeLinkChange}=await load('scripts/clinics/editorial-bridge.ts');
const {sealStore}=await load('scripts/clinics/dossier/service.ts');
const {fixtureIntegrity}=await load('scripts/clinics/dossier/simulated.ts');
const {clinicBytes}=await load('tests/unit/h31-fixture.ts');
const editor={role:'editor',id:'editor-h39-fixture'};
const engine={role:'engine',id:'engine-h39-fixture'};
const web='https://sede-h39.example.org/';
const fb='https://www.facebook.com/sede.h39';
const ig='https://www.instagram.com/sede.h39/';
const schema=readFileSync(join(root,'scripts/clinics/dossier/migrations/0010_fixture_git_journal.sql'),'utf8');
const operations='dossier_git_fixture_operations';
const events='dossier_git_fixture_events';

async function database(){
  const db=await freshD1();
  for(const sql of schema.split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
  return db;
}

async function fixture(t){
  const repo=createLocalGitFixture('sede',clinicBytes);
  t.after(repo.dispose);
  const git=(args,input)=>execFileSync('git',args,{cwd:repo.directory,input,stdio:['pipe','pipe','pipe']});
  const {slug,baseCommit,blobSha}=await repo.target.readBase('sede');
  const snapshot={slug,baseCommit,blobSha};
  const db=await database();
  const store=await createD1DossierStore(db,{clock:d1DatabaseClock(db)});
  const now=new Date();
  const id=await store.open(editor,slug,now,90,snapshot);
  const registry=d1Registry(db);
  const operationId=randomUUID();
  const request={operationId,slug,dossierId:id};
  const ref='refs/heads/vet24-sim-'+createHash('sha256').update('vet24:sim-ref:v1\0'+operationId).digest('hex');
  const receipt=ref.replace('refs/heads/','refs/vet24-fixture-receipts/');
  const read=()=>store.read(editor,id,now);
  const patch=()=>store.approvedLinkPatch(editor,id,now);
  const ingest=entries=>store.ingest(engine,id,slug,snapshot,entries,false,now,{source:clinicBytes,
    baseline:{web:{current:'https://old.example.org/',protected:false,retired:[]},
      facebook:{current:'',protected:false,retired:[]},instagram:{current:'',protected:false,retired:[]}}});
  const add=async(value,field='web')=>{
    await ingest([{kind:'candidate',field,value,sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]}]);
    return (await read()).entries.find(e=>e.kind==='candidate'&&e.value===value).id;
  };
  const decide=async(candidateId,outcome='approve')=>store.append(editor,id,{kind:'decision',candidateId,outcome,
    reviewRef:'review-h39-fixture'},now,{expectedRevision:(await read()).revision});
  const candidate=await add(web);
  await decide(candidate);
  const row=()=>fixtureGitJournal(db).get(repo.target.fixtureId);
  const run=(extra={},req=request)=>fixtureGitReconciliation({db,store,git:repo.target,editor,...extra})(req);
  const expire=()=>db.prepare('UPDATE '+operations+' SET lease_until=0').run();
  return {repo,git,db,store,now,id,snapshot,registry,request,ref,receipt,read,patch,ingest,add,decide,candidate,row,run,expire};
}

test('S01 retirar A, aprobar B y hacer clear deja dos aprobaciones y un respaldo auténtico que no restaura',async t=>{
  const f=await fixture(t);
  const second=await f.add('https://otra-h39.example.org/');
  await f.registry.set('sede',{web:{protected:false,retired:[web]}});
  await f.decide(second);
  assert.deepEqual(Object.values(await f.patch()),['https://otra-h39.example.org/']);
  await assert.rejects(restoreD1DossierStore(await freshD1(),await f.store.serialize(editor,f.now)),{code:'invalid_snapshot'});
  await f.registry.set('sede',{});
  const view=await f.store.editorialView(editor,f.id,f.now);
  assert.equal(view.states.get(f.candidate),'approve');
  assert.equal(view.states.get(second),'approve');
  assert.equal(view.approvedPatch.web,'https://otra-h39.example.org/');
});

test('S02 el respaldo actual del expediente separado del registro revive retiros propios y 0003',async t=>{
  const f=await fixture(t);
  await f.decide(await f.add(fb,'facebook'));
  await f.registry.set('sede',{web:{protected:false,retired:[web]}});
  assert.equal((await recordLinkRetirement(f.db,{slug:'sede',field:'facebook',scope:'href',href:fb,
    reason:'unrelated_content',actorRef:'actor-hsynthetic',reviewRef:'review-retiring',provenanceRef:'src-synthetic'},f.now)).status,'recorded');
  assert.deepEqual(await f.patch(),{});
  const restored=await restoreD1DossierStore(await freshD1(),await f.store.serialize(editor,f.now));
  assert.deepEqual(Object.keys(await restored.approvedLinkPatch(editor,f.id,f.now)).sort(),['facebook','web']);
});

test('S03 una restauración parcial deja al coordinador sin conocimiento del despacho anterior',async t=>{
  const f=await fixture(t);
  const serialized=await f.store.serialize(editor,f.now);
  let calls=0;
  const git={...f.repo.target,async stageRef(){calls++;throw new GitFixtureFault('outcome_unknown','ref_possible');}};
  assert.equal((await f.run({git})).status,'reconcile_required');
  assert.equal((await f.row()).ref_attempted,1);
  assert.equal((await f.run({git})).status,'reconcile_required');
  assert.equal(calls,1);
  const db=await database();
  const store=await restoreD1DossierStore(db,serialized,{clock:d1DatabaseClock(db)});
  assert.equal((await f.run({git,db,store})).status,'reconcile_required');
  assert.equal(calls,2);
});

test('S04 falla el lote de compensación, se pierde la divergencia observada y se confirma otra vez',async t=>{
  const f=await fixture(t);
  assert.equal((await f.run()).status,'verified');
  const sha=(await f.row()).commit_sha;
  f.git(['update-ref',f.ref,f.snapshot.baseCommit,sha]);
  const db=faultyD1(f.db,{batch:sql=>sql[0].includes('SET state=')
    ?{replace:1,sql:'INSERT INTO '+events+' (fixture_id) VALUES (NULL)'}:'pass'});
  assert.equal((await f.run({db})).observation,'receipt_only');
  assert.equal((await f.row()).state,'verified');
  assert.equal((await f.row()).observation,'matching');
  f.git(['update-ref',f.ref,sha,f.snapshot.baseCommit]);
  await f.expire();
  assert.equal((await f.run()).status,'verified');
});

test('S05 ABA de base con el mismo blob y pérdida del testigo previo; testigo incompatible sí retiene la cuarentena',async t=>{
  const f=await fixture(t);
  assert.equal((await f.run()).status,'verified');
  const {baseCommit,blobSha}=f.snapshot;
  const sha=(await f.row()).commit_sha;
  const bytes=Buffer.concat([f.git(['cat-file','commit',baseCommit]),Buffer.from('\nOtro commit sintético\n')]);
  const other=f.git(['hash-object','-t','commit','-w','--stdin'],bytes).toString().trim();
  f.git(['update-ref','refs/heads/fixture-base',other,baseCommit]);
  assert.equal((await f.repo.target.readBase('sede')).blobSha,blobSha);
  assert.equal((await f.run()).status,'reconcile_required');
  assert.equal((await f.row()).reason,'conflict');
  f.git(['update-ref','refs/heads/fixture-base',baseCommit,other]);
  assert.equal((await f.run()).status,'verified');
  f.git(['update-ref','-d',f.receipt,sha]);
  assert.equal((await f.run()).observation,'tip_only');
  f.git(['update-ref',f.receipt,sha]);
  assert.equal((await f.run()).status,'verified');
  f.git(['update-ref',f.receipt,baseCommit,sha]);
  assert.equal((await f.run()).observation,'diverged');
  f.git(['update-ref',f.receipt,sha,baseCommit]);
  assert.equal((await f.run()).status,'reconcile_required');
});

test('S06 Unicode y JSON: el bloqueo por presupuesto se sella cerca de 1 MiB y sobrevive restauración',async t=>{
  const f=await fixture(t);
  const text='界🦴"\\\ud800'.repeat(dossierLimits.maxRawChars).slice(0,dossierLimits.maxRawChars);
  let appended=0;
  while(true){
    try{await f.store.append(engine,f.id,{kind:'raw_evidence',sourceRef:'s1',content:text},f.now);}
    catch(e){assert.equal(e.code,'storage_constraint');break;}
    assert.ok(++appended<300);
  }
  assert.ok(appended>0);
  const values=Array.from({length:64},(_,n)=>'https://h39.example.org/'+n+'/'+'界'.repeat(1800));
  assert.deepEqual(await f.patch(),{web});
  await f.ingest([{kind:'finding',field:'web',reason:'retired_value',complete:false,values}]);
  const row=await f.db.prepare('SELECT body,length(CAST(body AS BLOB)) AS bytes FROM dossier_rows WHERE dossier_id=?').bind(f.id).first();
  assert.equal(row.bytes,Buffer.byteLength(row.body));
  assert.ok(row.bytes<=1024*1024);
  assert.equal(JSON.parse(row.body).capacityBlocked,true);
  assert.deepEqual(await f.patch(),{});
  const restored=await restoreD1DossierStore(await freshD1(),await f.store.serialize(editor,f.now));
  assert.deepEqual(await restored.approvedLinkPatch(editor,f.id,f.now),{});
});

test('S07 privacidad de tres campos con inventario completo, incluidos objetos sin ref',async t=>{
  const canaries=['Orquidea-H39-Nombre','h39-orbita@example.invalid','Nube-H39-Evidencia',
    'Viento-H39-Observacion','private_marker_h39_lapislazuli','actor-hnuevereserva'];
  for(const lost of [false,true]){
    const f=await fixture(t);
    await f.decide(await f.add(fb,'facebook'));
    await f.decide(await f.add(ig,'instagram'));
    await f.store.append(editor,f.id,{kind:'informant',contact:{name:canaries[0],email:canaries[1]}},f.now);
    await f.store.append(engine,f.id,{kind:'raw_evidence',sourceRef:'s1',content:canaries[2]},f.now);
    await f.store.append(engine,f.id,{kind:'observation',text:canaries[3]},f.now);
    await f.registry.set('sede',{facebook:{protected:false,retired:['https://facebook.com/'+canaries[4]]}},canaries[5]);
    const marks=(await f.registry.lookup('sede')).fields.facebook.retired;
    const secrets=[...canaries,...marks,editor.id,engine.id,'review-h39-fixture',f.id];
    const check=(data,tokens=secrets)=>{for(const token of tokens)assert.equal(Buffer.from(data).includes(Buffer.from(token)),false,token);};
    const privateData=JSON.stringify(await f.read());
    for(const token of canaries.slice(0,4))assert.ok(privateData.includes(token));
    const proposal=await proposeLinkChange(f.store,editor,f.id,f.snapshot,clinicBytes,f.now);
    assert.deepEqual(proposal.changedFields,['web','facebook','instagram']);
    const git={...f.repo.target,async stageObjects(plan,guard){
      assert.deepEqual(Object.keys(plan).sort(),['baseCommit','blob','objects','ref']);
      assert.deepEqual(Buffer.from(plan.blob.bytes),Buffer.from(proposal.bytes));
      for(const bytes of [plan.blob.bytes,plan.objects.commitBytes,...plan.objects.trees.values()])check(bytes);
      await f.repo.target.stageObjects(plan,guard);
    },async stageRef(plan){
      if(lost)throw Error(canaries[2]);
      await f.repo.target.stageRef(plan);
    }};
    const messages=[];
    const methods=['error','log','warn'];
    const saved=Object.fromEntries(methods.map(key=>[key,console[key]]));
    for(const key of methods)console[key]=(...args)=>messages.push(args.map(String).join(' '));
    let answer;
    try{answer=await f.run({git});}finally{Object.assign(console,saved);}
    assert.equal(answer.status,lost?'reconcile_required':'verified');
    assert.equal(answer.authorization,'not_granted');
    check(JSON.stringify([answer,messages,await f.store.audit(),(await f.db.prepare('SELECT * FROM '+events).all()).results]));
    check(f.git(['for-each-ref','--format=%(refname) %(objectname) %(symref)']));
    const lines=f.git(['cat-file','--batch-all-objects','--batch-check=%(objectname) %(objecttype)']).toString().trim().split('\n');
    assert.equal(lines.length,12);
    for(const line of lines){
      const [sha,kind]=line.split(' ');
      check(f.git(['cat-file',kind,sha]));
    }
    assert.equal(f.git(['fsck','--unreachable','--no-reflogs']).toString().includes((await f.row()).commit_sha),lost);
    const walk=dir=>{for(const item of readdirSync(dir,{withFileTypes:true})){
      const path=join(dir,item.name);
      if(item.isDirectory())walk(path);
      else check(readFileSync(path),[...canaries,...marks]);
    }};
    if(process.env.H39_BUNDLE)walk(process.env.H39_BUNDLE);
  }
});

test('S08 D15 detecta metadata incoherente en la respuesta de un lote local confirmado',async()=>{
  const db=await freshD1();
  await createD1DossierStore(db);
  const real=d1Storage(db);
  const initial=await real.head();
  const {head}=await sealStore(fixtureIntegrity(),{...initial.value,version:1},[]);
  const wrapped=new Proxy(db,{get(target,key){
    if(key==='batch')return async statements=>{
      const result=await target.batch(statements);
      return result.map((r,i)=>i===1?{...r,meta:{...r.meta,changes:0}}:r);
    };
    const value=Reflect.get(target,key);
    return typeof value==='function'?value.bind(target):value;
  }});
  await assert.rejects(d1Storage(wrapped).commit({expectedVersion:0,head,keyId:head.keyId,writes:[],
    audit:{op:'read',outcome:'ok',role:'editor'}}),{kind:'outcome_unknown'});
  assert.equal(await real.committed(1,head.seal),true);
});

test('S09 dos sustituciones concurrentes del registro propio producen una unión ajena a ambos estados solicitados',async()=>{
  const db=await freshD1();
  let arrived=0;
  let release;
  const barrier=new Promise(r=>{release=r;});
  const wrapped=new Proxy(db,{get(target,key){
    if(key==='batch')return async statements=>{
      const result=await target.batch(statements);
      if(++arrived<=2){
        if(arrived===2)release();
        await barrier;
      }
      return result;
    };
    const value=Reflect.get(target,key);
    return typeof value==='function'?value.bind(target):value;
  }});
  const registry=d1Registry(wrapped);
  await Promise.all([
    registry.set('sede',{web:{protected:false,retired:[web]}}),
    registry.set('sede',{web:{protected:false,retired:['https://otra-h39.example.org/']}}),
  ]);
  const record=await d1Registry(db).lookup('sede');
  assert.equal(record.fields.web.retired.length,2);
});
