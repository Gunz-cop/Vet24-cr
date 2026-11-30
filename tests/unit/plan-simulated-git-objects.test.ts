import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {planSimulatedGitObjects} from '../../scripts/clinics/plan-simulated-git-objects.ts';
import {planSimulatedGitRef} from '../../scripts/clinics/plan-simulated-git-ref.ts';
type Input=Parameters<typeof planSimulatedGitObjects>[0];
function fixture(fn:(x:Input,git:(args:string[],input?:string|Uint8Array)=>string)=>void){
 const dir=mkdtempSync(join(tmpdir(),'vet24-sim-git-'));
 const git=(args:string[],input?:string|Uint8Array)=>execFileSync('git',['-C',dir,...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
 try{
  git(['init','--quiet','--object-format=sha1']);
  const leaf=(s:string)=>git(['hash-object','-w','--stdin'],s);
  const path='src/content/clinicas/sede.md',old=leaf('old public'),other=leaf('other public'),sidecar=leaf('existing sidecar'),prefix=leaf('prefix sort');
  const entries:Input['baseEntries']=[{path,mode:'100644',sha:old},{path:'src/content/clinicas/otra.md',mode:'100644',sha:other},
   {path:'src/content/clinicas.json',mode:'100644',sha:prefix},{path:'research/sede.json',mode:'100644',sha:sidecar}];
  const tree=(items:Input['baseEntries'])=>{
   git(['read-tree','--empty']);
   git(['update-index','--index-info'],items.map(e=>e.mode+' '+e.sha+'\t'+e.path+'\n').join(''));
   return git(['write-tree']);
  };
  const root=tree(entries);
  const baseCommitBytes=Buffer.from('tree '+root+'\nauthor Fixture <fixture@example.invalid> 0 +0000\ncommitter Fixture <fixture@example.invalid> 0 +0000\n\nFixture\n');
  const baseCommit=git(['hash-object','-t','commit','-w','--stdin'],baseCommitBytes);
  const bytes=Buffer.from('new public'),blobSha=git(['hash-object','-w','--stdin'],bytes);
  const x:Input={snapshot:{slug:'sede',baseCommit,blobSha:old},baseCommitBytes,baseEntries:entries,
   projected:{status:'ready_for_simulated_blob',path,bytes,blobSha,sha256:createHash('sha256').update(bytes).digest('hex')},simulatedBlobSha:blobSha};
  fn(x,git);
 }finally{rmSync(dir,{recursive:true,force:true});}
}
test('simulated tree and commit match native Git object identifiers and exactly one changed path',()=>fixture((x,git)=>{
 const r=planSimulatedGitObjects(x);assert.equal(r.status,'planned',r.status==='hold'?r.reason:'planned');if(r.status!=='planned')return;
 const entries=x.baseEntries.map(e=>e.path===r.changedPath?{...e,sha:x.projected.blobSha}:e);
 git(['read-tree','--empty']);git(['update-index','--index-info'],entries.map(e=>e.mode+' '+e.sha+'\t'+e.path+'\n').join(''));
 const expected=git(['write-tree']);assert.equal(r.treeSha,expected);
 assert.equal(r.commitSha,git(['hash-object','-t','commit','--stdin'],r.commitBytes));
 assert.equal(git(['diff-tree','--no-commit-id','--name-only','-r',r.baseTreeSha,r.treeSha]),x.projected.path);
 assert.match(Buffer.from(r.commitBytes).toString(),new RegExp('^tree '+r.treeSha+'\\nparent '+x.snapshot.baseCommit+'\\n'));
 assert.equal(planSimulatedGitObjects({...x,baseEntries:[...x.baseEntries].reverse()}).status,'planned');
}));
test('tree planning rejects missing, duplicate, overlapping, divergent and unsafe entries',()=>fixture(x=>{
 const leaf=x.baseEntries[0];
 for(const entries of [x.baseEntries.slice(1),[...x.baseEntries,leaf],[...x.baseEntries,{...leaf,path:'src/content'}],
  [...x.baseEntries,{...leaf,path:'../outside'}],[...x.baseEntries,{...leaf,path:'src/.git/config'}],
  x.baseEntries.map(e=>e===leaf?{...e,mode:'100755' as const}:e)]){
  assert.equal(planSimulatedGitObjects({...x,baseEntries:entries}).status,'hold');
 }
 assert.equal(planSimulatedGitObjects({...x,baseCommitBytes:Buffer.from('PRIVATE_MARKER')}).status,'hold');
}));
test('object plan rejects an unconfirmed blob, mismatched hash or unexpected path',()=>fixture(x=>{
 for(const input of [{...x,simulatedBlobSha:'0'.repeat(40)},
  {...x,projected:{...x.projected,sha256:'0'.repeat(64)}},{...x,projected:{...x.projected,bytes:Buffer.from('PRIVATE_MARKER')}},
  {...x,projected:{...x.projected,path:'research/sede.json'}},
  {...x,snapshot:{...x.snapshot,blobSha:'0'.repeat(40)}}]){
  const r=planSimulatedGitObjects(input);assert.equal(r.status,'hold');assert.ok(!JSON.stringify(r).includes('PRIVATE_MARKER'));
 }
}));

const operationId='12345678-1234-4234-8234-123456789abc';
const simulatedRef=(id:string)=>'refs/heads/vet24-sim-'+createHash('sha256').update('vet24:sim-ref:v1\0'+id).digest('hex');
test('simulated ref is deterministic and native Git accepts its name; no ref is created',()=>fixture((x,git)=>{
 const objects=planSimulatedGitObjects(x);assert.equal(objects.status,'planned');if(objects.status!=='planned')return;
 const ref=simulatedRef(operationId);
 const input={operationId,objects:x,currentBaseCommit:x.snapshot.baseCommit,simulatedCommitSha:objects.commitSha,
  observation:{ref,status:'complete' as const,entries:[]}};
 const planned=planSimulatedGitRef(input);assert.deepEqual(planned,{status:'planned',ref,commitSha:objects.commitSha});
 assert.deepEqual(planSimulatedGitRef(input),planned);
 assert.ok(!JSON.stringify(planned).includes(operationId));
 const other='12345678-1234-4234-8234-123456789abd',otherRef=simulatedRef(other);
 assert.notEqual(otherRef,ref);
 assert.deepEqual(planSimulatedGitRef({...input,operationId:other,observation:{...input.observation,ref:otherRef}}),{status:'planned',ref:otherRef,commitSha:objects.commitSha});
 assert.equal(git(['check-ref-format',ref]),'');assert.equal(git(['for-each-ref','--format=%(refname)']), '');
}));
test('simulated ref rejects stale base, wrong commit, invalid operation and incomplete observation',()=>fixture(x=>{
 const objects=planSimulatedGitObjects(x);assert.equal(objects.status,'planned');if(objects.status!=='planned')return;
 const ref=simulatedRef(operationId);
 const input={operationId,objects:x,currentBaseCommit:x.snapshot.baseCommit,simulatedCommitSha:objects.commitSha,
  observation:{ref,status:'complete' as const,entries:[]}};
 for(const i of [{...input,currentBaseCommit:'0'.repeat(40)},{...input,simulatedCommitSha:'0'.repeat(40)},
  {...input,operationId:'PRIVATE_MARKER'},{...input,observation:{...input.observation,status:'unavailable' as const}},
  {...input,observation:{...input.observation,ref:ref+'-other'}},
  {...input,observation:{...input.observation,entries:[{ref:'refs/heads/main',sha:objects.commitSha}]}},
  {...input,objects:{...x,baseEntries:x.baseEntries.slice(1)}}]){
  const r=planSimulatedGitRef(i);assert.equal(r.status,'hold');assert.ok(!JSON.stringify(r).includes('PRIVATE_MARKER'));
 }
}));
test('existing exact or divergent refs and namespace collisions require reconciliation',()=>fixture(x=>{
 const objects=planSimulatedGitObjects(x);assert.equal(objects.status,'planned');if(objects.status!=='planned')return;
 const ref=simulatedRef(operationId);
 const input={operationId,objects:x,currentBaseCommit:x.snapshot.baseCommit,simulatedCommitSha:objects.commitSha,
  observation:{ref,status:'complete' as const,entries:[] as {ref:string;sha:string}[]}};
 const existing={ref,sha:objects.commitSha};
 assert.deepEqual(planSimulatedGitRef({...input,observation:{...input.observation,entries:[existing]}}),{status:'reconcile_required',reason:'ref_exists'});
 for(const entry of [{ref,sha:'0'.repeat(40)},{ref:ref+'/nested',sha:objects.commitSha}])
  assert.deepEqual(planSimulatedGitRef({...input,observation:{...input.observation,entries:[entry]}}),{status:'reconcile_required',reason:'ref_conflict'});
 assert.equal(planSimulatedGitRef({...input,observation:{...input.observation,entries:[existing,existing]}}).status,'hold');
}));
