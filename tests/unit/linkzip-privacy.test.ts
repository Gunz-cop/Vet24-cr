import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';

const root=resolve(import.meta.dirname,'../..');
const script=join(root,'scripts/shorten-links.js');
function fixture(fn:(dir:string,sha:string)=>void){
 const dir=mkdtempSync(join(tmpdir(),'vet24-linkzip-'));
 try{
  const git=(...args:string[])=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  git('init','-b','main');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
  mkdirSync(join(dir,'src/content/clinicas'),{recursive:true});
  writeFileSync(join(dir,'src/linkzip-cache.json'),'{}');
  writeFileSync(join(dir,'src/content/clinicas/sede.md'),[
   '---','nombre: PRIVATE_TITLE_MARKER','web: https://public-vet.com/',
   'facebook: https://facebook.com/profile.php?id=123&token=PRIVATE_QUERY_MARKER',
   'instagram: https://instagram.com/sede#PRIVATE_FRAGMENT_MARKER','---','PRIVATE_BODY_MARKER',''
  ].join('\n'));
  git('add','src');git('commit','-m','fixture');const sha=git('rev-parse','HEAD');git('update-ref','refs/remotes/origin/main',sha);
  // Mock is outside git status via .git, and never calls the actual network.
  writeFileSync(join(dir,'.git/mock.mjs'),"import fs from 'node:fs';globalThis.fetch=async(url,init)=>{fs.appendFileSync('.git/requests',JSON.stringify({url,body:JSON.parse(init.body),redirect:init.redirect})+'\\n');if(process.env.FIXTURE_FAILURE==='1')throw Error('PRIVATE_REMOTE_ERROR');return Response.json({shortUrl:'https://linkzip.uk/fixture123'});};");
  fn(dir,sha);
 }finally{rmSync(dir,{recursive:true,force:true});}
}
const execute=(dir:string,args:string[],failure=false)=>spawnSync(process.execPath,['--import',join(dir,'.git/mock.mjs'),script,...args],{
 cwd:dir,encoding:'utf8',env:{...process.env,LINKZIP_API_KEY:'PRIVATE_API_KEY',FIXTURE_FAILURE:failure?'1':'0'},timeout:15000
});
test('ordinary build has no automatic shortener and no-arg CLI performs no request',()=>fixture((dir)=>{
 const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
 assert.equal(pkg.scripts.build,'astro build');
 assert.equal(pkg.scripts['build:no-shorten'],'astro build');
 const run=execute(dir,[]);assert.equal(run.status,0,run.stderr);
 assert.match(run.stdout,/LINKZIP_DISABLED/);
 assert.throws(()=>readFileSync(join(dir,'.git/requests')));
 assert.equal(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8'),'{}');
}));
test('explicit shortener refuses mismatched commit and dirty working tree',()=>fixture((dir,sha)=>{
 const bad=execute(dir,['--public-commit','a'.repeat(40),'--confirm-public']);assert.equal(bad.status,1);
 writeFileSync(join(dir,'src/content/clinicas/sede.md'),'PRIVATE_UNCOMMITTED_MARKER');
 const dirty=execute(dir,['--public-commit',sha,'--confirm-public']);assert.equal(dirty.status,1);
 assert.throws(()=>readFileSync(join(dir,'.git/requests')));
 assert.doesNotMatch(bad.stdout+bad.stderr+dirty.stdout+dirty.stderr,/PRIVATE_|public-vet/);
}));
test('explicit public checkout sends only accepted URL and generic metadata; logs contain codes',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public']);assert.equal(run.status,0,run.stderr+run.stdout);
 const sent=readFileSync(join(dir,'.git/requests'),'utf8').trim().split('\n').map(l=>JSON.parse(l));
 assert.deepEqual(sent,[{url:'https://linkzip.uk/api/v1/links',body:{longUrl:'https://public-vet.com/',title:'Vet24 web',category:'Vet24 web'},redirect:'error'}]);
 assert.doesNotMatch(run.stdout+run.stderr,/PRIVATE_|public-vet|fixture123/);
 assert.deepEqual(JSON.parse(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8')),{'https://public-vet.com/':'https://linkzip.uk/fixture123'});
}));
test('remote failure reports a code without exception, URL, name or secret; cache unchanged',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public'],true);assert.equal(run.status,1);
 assert.match(run.stdout,/LINKZIP_REQUEST_FAILED/);
 assert.doesNotMatch(run.stdout+run.stderr,/PRIVATE_|public-vet|fixture123/);
 assert.equal(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8'),'{}');
}));
