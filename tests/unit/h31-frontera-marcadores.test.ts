import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join,relative} from 'node:path';
import {DossierError,type DossierActor} from '../../scripts/clinics/private-dossier.ts';
import {editorQueue,ingestEngineCandidates,proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import {inspectClinicDocument} from '../../scripts/clinics/clinic-frontmatter.ts';
import {planSimulatedGitObjects} from '../../scripts/clinics/plan-simulated-git-objects.ts';
import {planSimulatedGitRef} from '../../scripts/clinics/plan-simulated-git-ref.ts';
import {planSimulatedDraftPr} from '../../scripts/clinics/plan-simulated-draft-pr.ts';
import {projectReviewedLinkPatch} from '../../scripts/clinics/project-reviewed-link-patch.ts';
import {buildAgentCatalog,toAgentClinic} from '../../src/lib/agent-content.ts';
import {renderClinicMarkdown} from '../../src/lib/agent-markdown.ts';
import {buildClinicMetaDescription} from '../../src/lib/metaDescription.ts';
import {runProposalRunner} from '../../src/lib/admin/proposal-runner.ts';
import {anchor,clinicBytes,containsMarker,engineResult,MARKERS,markerValues,now,operationId,withGit} from './h31-fixture.ts';
import {createStore,restoreStore,testRegistry,type StoreOptions,type StorageHandle} from '../helpers/dossier-backend.ts';

// H31.2 — boundary tests with synthetic private markers across every simulated public surface.
// A marker anywhere in Git bodies, blobs, trees, commits, PR text, logs, HTML/JSON-LD/Markdown renderers or errors fails.
const engine:DossierActor={role:'engine',id:'engine-bot'},editor:DossierActor={role:'editor',id:'editor-one'};
const root=new URL('../../',import.meta.url).pathname;
const walk=(dir:string,out:string[]=[]):string[]=>{
 for(const name of readdirSync(dir)){
  if(['node_modules','dist','.git','.astro','.wrangler'].includes(name))continue;
  const full=join(dir,name),st=statSync(full);
  if(st.isDirectory())walk(full,out);else out.push(full);
 }
 return out;
};

/** A dossier that holds a private marker in every private slot it supports. */
async function loadedDossier(){
 const store=await createStore();
 const snapshot=withGit(base=>base.snapshot);
 const id=await store.open(editor,'sede',now,90,snapshot);
 await ingestEngineCandidates(store,engine,id,await engineResult(anchor,snapshot),now,clinicBytes);
 await store.append(engine,id,{kind:'raw_evidence',sourceRef:'s1',content:'<html><script type="application/ld+json">{"description":"'+MARKERS.raw+'"}</script></html>'},now);
 await store.append(engine,id,{kind:'observation',text:MARKERS.note},now);
 const sources=[{id:'s1',provenanceId:'p1'}];
 // H34: a bound dossier verifies each candidate field's baseline against the snapshot bytes.
 const verified={source:clinicBytes,baseline:{telefono2:{current:'',protected:false,retired:[]},web:{current:'https://old.example.org/',protected:false,retired:[]}}};
 await store.ingest(engine,id,'sede',snapshot,[{kind:'candidate',field:'telefono2',value:MARKERS.privateField,sourceRef:'s1',sources}],false,now,verified);
 await store.append(editor,id,{kind:'informant',contact:{name:MARKERS.name,email:MARKERS.email,phone:MARKERS.phone}},now);
 await store.append(editor,id,{kind:'observation',text:MARKERS.note+' editor'},now);
 // Candidates carrying a marker inside a link are refused at the door.
 for(const value of ['https://sede.example.org/?x='+MARKERS.query,'https://u:'+MARKERS.credential+'@sede.example.org/'])
  assert.deepEqual(await store.ingest(engine,id,'sede',snapshot,[{kind:'candidate',field:'web',value,sourceRef:'s1',sources}],false,now,verified),{appended:0,skippedNotAllowed:1,skippedCapacity:0});
 const queue=await editorQueue(store,editor,id,now);
 // The editor approves every public link and also the private-only values.
 for(const item of queue)await store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-boundary'},now,
  {expectedRevision:(await store.read(editor,id,now)).revision});
 return {store,id};
}

test('H31.2 positive control: the dossier really holds every marker, so a clean scan is meaningful',async()=>{
 const {store,id}=await loadedDossier();
 const text=JSON.stringify(await store.read(editor,id,now));
 for(const marker of [MARKERS.name,MARKERS.email,MARKERS.phone,MARKERS.note,MARKERS.raw,MARKERS.privateField])assert.equal(text.includes(marker),true,marker);
 assert.equal(text.includes(MARKERS.query)||text.includes(MARKERS.credential),false,'refused link values were never stored');
 assert.equal(containsMarker('x PRIVATE_MARKER_ANYTHING y'),true);
 assert.equal(markerValues.length,8);
});

test('H31.2 no marker reaches the projected bytes, blob, tree, commit, ref, PR text, audit trail or console, and exactly one path changes',async t=>{
 const {store,id}=await loadedDossier();
 const logged:string[]=[];
 for(const name of ['log','info','warn','error','debug'] as const)t.mock.method(console,name,(...args:unknown[])=>{logged.push(args.map(String).join(' '));});
 const written:string[]=[];
 t.mock.method(process.stdout,'write',((chunk:unknown)=>{written.push(String(chunk));return true;}) as never);
 t.mock.method(process.stderr,'write',((chunk:unknown)=>{written.push(String(chunk));return true;}) as never);
 const surfaces:Record<string,string>={};
 await withGit(async base=>{
  const patch=await store.approvedLinkPatch(editor,id,now);
  surfaces.patch=JSON.stringify(patch);
  const proposal=await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now);
  assert.equal(proposal.status,'ready_for_authorization');if(proposal.status!=='ready_for_authorization')return;
  assert.ok(proposal.privateOnlyApproved>=4,'private-only values were approved and stayed private');
  surfaces.proposal=JSON.stringify({...proposal,bytes:new TextDecoder().decode(proposal.bytes)});
  const blobSha=base.hash(proposal.bytes);
  const objects:Parameters<typeof planSimulatedGitObjects>[0]={snapshot:base.snapshot,baseCommitBytes:base.baseCommitBytes,baseEntries:base.baseEntries,
   projected:{status:'ready_for_simulated_blob',path:proposal.path,bytes:proposal.bytes,blobSha,sha256:proposal.sha256},simulatedBlobSha:blobSha};
  const planned=planSimulatedGitObjects(objects);
  assert.equal(planned.status,'planned');if(planned.status!=='planned')return;
  surfaces.objects=JSON.stringify({...planned,commitBytes:Buffer.from(planned.commitBytes).toString('utf8')});
  // Every blob the planner could mention: the new bytes and the other entries' shas and paths.
  surfaces.entries=JSON.stringify(base.baseEntries)+blobSha;
  const refPlan={operationId,objects,currentBaseCommit:base.snapshot.baseCommit,simulatedCommitSha:planned.commitSha,
   observation:{ref:'refs/heads/vet24-sim-'+createHash('sha256').update('vet24:sim-ref:v1\0'+operationId).digest('hex'),status:'complete' as const,entries:[]}};
  const ref=planSimulatedGitRef(refPlan);
  surfaces.ref=JSON.stringify(ref);
  assert.equal(ref.status,'planned');if(ref.status!=='planned')return;
  const pr=planSimulatedDraftPr({refPlanInput:refPlan,refConfirmation:{status:'complete',repository:'Gunz-cop/Vet24-cr',ref:ref.ref,sha:ref.commitSha},
   observation:{status:'complete',repository:'Gunz-cop/Vet24-cr',headRef:ref.ref,scope:'all',baseRef:'refs/heads/main',baseSha:base.snapshot.baseCommit,entries:[]}});
  surfaces.pr=JSON.stringify(pr);
  assert.equal(pr.status,'planned');
  // Exactly one path changes between the base tree and the new tree, and it is the clinic file.
  base.git(['hash-object','-w','--stdin'],proposal.bytes);
  const nativeEntries=base.baseEntries.map(e=>e.path===planned.changedPath?{...e,sha:blobSha}:e);
  base.git(['read-tree','--empty']);base.git(['update-index','--index-info'],nativeEntries.map(e=>e.mode+' '+e.sha+'\t'+e.path+'\n').join(''));
  assert.equal(base.git(['write-tree']),planned.treeSha);
  assert.equal(base.git(['diff-tree','--no-commit-id','--name-only','-r',planned.baseTreeSha,planned.treeSha]),'src/content/clinicas/sede.md');
  // The commit message and identity are fixed and carry no private approval, actor or review data.
  assert.match(Buffer.from(planned.commitBytes).toString('utf8'),/\n\nSimulated link-only change\n$/);
  assert.equal(/review-boundary|editor-one|engine-bot|dos-0/.test(JSON.stringify(surfaces)),false,'no actor, review reference or dossier id in any Git-bound surface');
 });
 surfaces.audit=JSON.stringify(await store.audit());
 surfaces.console=logged.join('\n')+written.join('\n');
 for(const [name,text] of Object.entries(surfaces))assert.equal(containsMarker(text),false,name);
 assert.deepEqual(Object.keys(surfaces).sort(),['audit','console','entries','objects','patch','pr','proposal','ref']);
});

test('H31.2 public renderers built from the projected record (JSON catalog, Markdown mirror, meta description) carry no marker',async()=>{
 const {store,id}=await loadedDossier();
 await withGit(async base=>{
  const proposal=await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now);
  assert.equal(proposal.status,'ready_for_authorization');if(proposal.status!=='ready_for_authorization')return;
  const inspected=inspectClinicDocument(proposal.path,proposal.bytes);
  assert.ok(inspected.clinic&&inspected.body!==null);
  const entry={data:{...inspected.clinic} as never,body:inspected.body!};
  const clinic=toAgentClinic(entry);
  const catalog=buildAgentCatalog([entry]);
  const rendered=[JSON.stringify(clinic),JSON.stringify(catalog),renderClinicMarkdown(clinic),
   buildClinicMetaDescription({nombre:inspected.clinic!.nombre,zona:inspected.clinic!.zona,provincia:inspected.clinic!.provincia})].join('\n');
  assert.equal(containsMarker(rendered),false);
  // The approved public links are there; the private-only approved values are not.
  assert.equal(rendered.includes('https://sede.example.org/'),true);
  assert.equal(rendered.includes('2222-9999'),false,'an approved phone candidate is not a record change');
  assert.equal(rendered.includes('8888-1111'),false);
 });
});

test('H31.2 every hostile path fails closed with fixed codes and no marker in any error, result or log of the projector and planners',async()=>{
 const {store,id}=await loadedDossier();
 const hostile:unknown[]=[{web:'https://sede.example.org/?x='+MARKERS.query},{web:'https://u:'+MARKERS.credential+'@sede.example.org/'},{evidence:{note:MARKERS.note}},
  {bodyMarkdown:MARKERS.raw},{telefono1:MARKERS.phone},{web:MARKERS.privateField},JSON.parse('{"web":"https://sede.example.org/","__proto__":{"x":"'+MARKERS.note+'"}}')];
 const outputs:string[]=[];
 await withGit(async base=>{
  for(const patch of hostile){
   const result=projectReviewedLinkPatch(base.snapshot,clinicBytes,patch);
   assert.equal(result.status,'blocked');
   outputs.push(JSON.stringify(result));
  }
  // Planners with a poisoned base commit or projected bytes hold with fixed reasons only.
  const bad=Buffer.from(MARKERS.raw);
  const objects:Parameters<typeof planSimulatedGitObjects>[0]={snapshot:base.snapshot,baseCommitBytes:bad,baseEntries:base.baseEntries,
   projected:{status:'ready_for_simulated_blob',path:'src/content/clinicas/sede.md',bytes:bad,blobSha:base.hash(bad),sha256:createHash('sha256').update(bad).digest('hex')},simulatedBlobSha:base.hash(bad)};
  outputs.push(JSON.stringify(planSimulatedGitObjects(objects)));
  outputs.push(JSON.stringify(planSimulatedGitObjects({...objects,baseCommitBytes:base.baseCommitBytes})));
 });
 for(const attempt of [async()=>await store.read(engine,id,now),async()=>await store.append(engine,id,{kind:'decision',candidateId:'e-0001',outcome:'approve',reviewRef:'review-x'},now),
  async()=>await store.append(editor,id,{kind:'informant',contact:{name:MARKERS.name,fax:MARKERS.phone}} as never,now),async()=>await store.append(editor,id,{kind:'observation',text:MARKERS.note+'\u0000'},now),
  async()=>await store.open(editor,('Bad '+MARKERS.name) as never,now)]){
  try{await attempt();assert.fail('expected a refusal');}catch(e){outputs.push(e instanceof Error?e.message+'|'+e.name:String(e));}
 }
 for(const out of outputs)assert.equal(containsMarker(out),false,out.slice(0,80));
 assert.equal(outputs.length,hostile.length+2+5);
});

test('H31.2 the legacy writer is inert: no env read, no network, fixed result, no cron and no Git write endpoint anywhere in runtime code',async()=>{
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=(async()=>{calls++;throw Error('network_forbidden');}) as typeof fetch;
 try{
  const env=new Proxy({},{get(){throw Error('env_read_forbidden');}});
  assert.deepEqual(await runProposalRunner(env),{processed:0,skipped:true,reason:'LEGACY_WRITER_RETIRED'});
  assert.equal(calls,0);
 }finally{globalThis.fetch=original;}
 const worker=readFileSync(join(root,'src/worker.ts'),'utf8');
 assert.doesNotMatch(worker,/runProposalRunner|async scheduled\s*\(/);
 // No runtime module may speak the Git write API.
 const runtime=[...walk(join(root,'src')),...walk(join(root,'scripts'))].filter(f=>/\.(ts|mjs|js|astro)$/.test(f));
 const offenders=runtime.filter(f=>/git\/(?:blobs|trees|commits|refs)|\/pulls\b|\/merge\b/.test(readFileSync(f,'utf8'))).map(f=>relative(root,f));
 assert.deepEqual(offenders,[]);
});

test('H31.2 import graph: the dossier and the editorial bridge are local and pure, and no runtime or public module can reach them',async()=>{
 // H36: the dossier is now split into a pure core, ports, the service and the simulated adapters.
 const files=['scripts/clinics/private-dossier.ts','scripts/clinics/editorial-bridge.ts','scripts/clinics/dossier/core.ts',
  'scripts/clinics/dossier/ports.ts','scripts/clinics/dossier/service.ts','scripts/clinics/dossier/simulated.ts'];
 const forbiddenBuiltins=/node:(?:fs|fs\/promises|net|http|https|http2|dgram|dns|dns\/promises|tls|child_process|worker_threads|cluster|vm|readline|process)\b/;
 for(const file of files){
  const text=readFileSync(join(root,file),'utf8');
  const imports=[...text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/g)].map(m=>m[1]);
  assert.ok(imports.length>0,file);
  for(const spec of imports){
   assert.equal(forbiddenBuiltins.test(spec),false,file+' imports '+spec);
   assert.equal(/^(?:\.|\.\.)\//.test(spec)||spec.startsWith('node:'),true,file+' has a non-local import '+spec);
  }
  assert.doesNotMatch(text,/\bfetch\s*\(|XMLHttpRequest|WebSocket|process\.env|Deno\.|\beval\s*\(|new Function\s*\(/,file);
 }
 // H38 composes these private ports in one local fixture module. The
 // transitive engine gate independently excludes every scripts/ module from runtime.
 const fixtureComposition='scripts/clinics/dossier/git-reconciliation.ts';
 const reachable=[...walk(join(root,'src')),...walk(join(root,'scripts')),...walk(join(root,'.github'))]
  .filter(f=>/\.(ts|mjs|js|astro|ya?ml|json)$/.test(f))
  .filter(f=>!files.includes(relative(root,f))&&relative(root,f)!==fixtureComposition)
  .filter(f=>/private-dossier|editorial-bridge|clinics\/dossier\//.test(readFileSync(f,'utf8')))
  .map(f=>relative(root,f));
 assert.deepEqual(reachable,[],'no other runtime, build or CI file references the private dossier or the bridge');
 // Package scripts do not expose it either.
 assert.doesNotMatch(readFileSync(join(root,'package.json'),'utf8'),/private-dossier|editorial-bridge/);
});
