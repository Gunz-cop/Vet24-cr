import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {planSimulatedGitObjects} from '../../scripts/clinics/plan-simulated-git-objects.ts';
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
