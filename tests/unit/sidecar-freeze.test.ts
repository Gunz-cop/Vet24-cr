import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {sidecarMigrationIssue} from '../../scripts/clinics/check-sidecar-migration.ts';

const gate=resolve(import.meta.dirname,'../../scripts/clinics/check-sidecar-migration.ts');
const v1=JSON.stringify({schemaVersion:1,slug:'sede-a',observedAt:'2026-11-29T12:00:00Z',fuentes:[],facts:[{field:'privateNote',value:'PRIVATE_MARKER',references:[],confidence:'high'}],conflicts:[]});
function fixture(fn:(dir:string,commit:()=>void,run:()=>import('node:child_process').SpawnSyncReturns<string>)=>void){
 const dir=mkdtempSync(join(tmpdir(),'vet24-sidecar-'));
 try{
  const git=(...args:string[])=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','ignore']});
  git('init','-b','main');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
  writeFileSync(join(dir,'README.md'),'synthetic');
  const commit=()=>{git('add','-A');git('commit','-m','synthetic fixture');};
  commit();
  const run=()=>spawnSync(process.execPath,[gate,'HEAD'],{cwd:dir,encoding:'utf8',timeout:10000});
  fn(dir,commit,run);
 }finally{rmSync(dir,{recursive:true,force:true});}
}
test('frozen evidence gate permits empty committed namespace, ignores uncommitted files',()=>fixture((dir,_commit,run)=>{
 assert.equal(run().status,0);
 mkdirSync(join(dir,'research/clinics'),{recursive:true});writeFileSync(join(dir,'research/clinics/sede-a.json'),v1);
 assert.equal(run().status,0);
}));
test('format-valid v1 cannot be introduced into frozen evidence namespace',()=>fixture((dir,commit,run)=>{
 assert.equal(sidecarMigrationIssue('research/clinics/sede-a.json',Buffer.from(v1)),null);
 mkdirSync(join(dir,'research/clinics'),{recursive:true});writeFileSync(join(dir,'research/clinics/sede-a.json'),v1);commit();
 const result=run();assert.equal(result.status,1);assert.match(result.stdout,/sidecar_persistence_frozen/);
 assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE_MARKER|privateNote|sede-a/);
}));
test('frozen evidence gate rejects arbitrary extensions and nested paths without echoing names',()=>fixture((dir,commit,run)=>{
 mkdirSync(join(dir,'research/clinics/nested'),{recursive:true});writeFileSync(join(dir,'research/clinics/nested/PRIVATE_MARKER.txt'),'private');commit();
 const result=run();assert.equal(result.status,1);assert.match(result.stdout,/sidecar_persistence_frozen/);
 assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE_MARKER/);
}));
test('frozen evidence gate rejects symlink at research root',()=>fixture((dir,commit,run)=>{
 symlinkSync('README.md',join(dir,'research'));commit();
 const result=run();assert.equal(result.status,1);assert.match(result.stdout,/research_root_not_directory/);
}));
test('frozen evidence gate rejects symlink at sidecar directory',()=>fixture((dir,commit,run)=>{
 mkdirSync(join(dir,'research'));symlinkSync('../README.md',join(dir,'research/clinics'));commit();
 const result=run();assert.equal(result.status,1);assert.match(result.stdout,/sidecar_persistence_frozen/);
}));
test('frozen sidecar gate does not block unrelated research metadata',()=>fixture((dir,commit,run)=>{
 mkdirSync(join(dir,'research'));writeFileSync(join(dir,'research/README.md'),'synthetic public instructions');commit();
 assert.equal(run().status,0);
}));
