import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';

const root=resolve(import.meta.dirname,'../..');
const script=join(root,'scripts/shorten-links.js');
function fixture(fn:(dir:string,sha:string)=>void,options:{cache?:string;second?:boolean;web?:string}={}){
 const dir=mkdtempSync(join(tmpdir(),'vet24-linkzip-'));
 try{
  const git=(...args:string[])=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  git('init','-b','main');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
  mkdirSync(join(dir,'src/content/clinicas'),{recursive:true});
  writeFileSync(join(dir,'src/linkzip-cache.json'),options.cache??'{}');
  writeFileSync(join(dir,'src/content/clinicas/sede.md'),[
   '---','nombre: PRIVATE_TITLE_MARKER','web: '+(options.web??'https://public-vet.com/'),
   'facebook: https://facebook.com/profile.php?id=123&token=PRIVATE_QUERY_MARKER',
   'instagram: https://instagram.com/sede#PRIVATE_FRAGMENT_MARKER','---','PRIVATE_BODY_MARKER',''
  ].join('\n'));
  if(options.second)writeFileSync(join(dir,'src/content/clinicas/segunda.md'),'---\nweb: https://second-vet.com/\n---\n');
  git('add','src');git('commit','-m','fixture');const sha=git('rev-parse','HEAD');git('update-ref','refs/remotes/origin/main',sha);
  // Mock is outside git status via .git, and never calls the actual network.
  writeFileSync(join(dir,'.git/mock.mjs'),`import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
if(process.env.FIXTURE_MODE==='rename-failure')fs.renameSync=()=>{throw Error('PRIVATE_RENAME_FAILURE')};
globalThis.fetch=async(url,init)=>{
 fs.appendFileSync('.git/requests',JSON.stringify({url,body:JSON.parse(init.body),redirect:init.redirect})+'\\n');
 if(process.env.FIXTURE_FAILURE==='1')throw Error('PRIVATE_REMOTE_ERROR');
 if(process.env.FIXTURE_MODE==='concurrent'){
  const result=spawnSync(process.execPath,['--import',resolve('.git/mock.mjs'),...process.argv.slice(1)],{encoding:'utf8',env:{...process.env,FIXTURE_MODE:'nested'},timeout:5000});
  fs.writeFileSync('.git/nested',JSON.stringify({status:result.status,stdout:result.stdout}));
 }
 if(process.env.FIXTURE_MODE==='external-edit')fs.writeFileSync('src/linkzip-cache.json','{"https://external-vet.com/":"https://linkzip.uk/external"}');
 return Response.json({shortUrl:'https://linkzip.uk/fixture123'});
};`);
  fn(dir,sha);
 }finally{rmSync(dir,{recursive:true,force:true});}
}
const execute=(dir:string,args:string[],failure=false,mode='')=>spawnSync(process.execPath,['--import',join(dir,'.git/mock.mjs'),script,...args],{
 cwd:dir,encoding:'utf8',env:{...process.env,LINKZIP_API_KEY:'PRIVATE_API_KEY',FIXTURE_FAILURE:failure?'1':'0',FIXTURE_MODE:mode},timeout:15000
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

test('committed duplicate aliases fail before any provider request',()=>fixture((dir,sha)=>{
 const before=readFileSync(join(dir,'src/linkzip-cache.json'),'utf8');
 const run=execute(dir,['--public-commit',sha,'--confirm-public']);
 assert.equal(run.status,1);assert.match(run.stdout,/LINKZIP_CACHE_INVALID/);
 assert.ok(!existsSync(join(dir,'.git/requests')));
 assert.equal(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8'),before);
 assert.doesNotMatch(run.stdout+run.stderr,/public-vet|fixture123/);
},{cache:JSON.stringify({'https://one-vet.com/':'https://linkzip.uk/fixture123','https://two-vet.com/':'https://linkzip.uk/fixture123'})}));
test('alias collision with committed mapping rejects the entire batch',()=>fixture((dir,sha)=>{
 const before=readFileSync(join(dir,'src/linkzip-cache.json'),'utf8');
 const run=execute(dir,['--public-commit',sha,'--confirm-public']);
 assert.equal(run.status,1);assert.match(run.stdout,/LINKZIP_ALIAS_COLLISION/);
 assert.equal(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8'),before);
 assert.doesNotMatch(run.stdout+run.stderr,/public-vet|fixture123/);
},{cache:JSON.stringify({'https://other-vet.com/':'https://linkzip.uk/fixture123'})}));
test('two new destinations returning the same alias discard all local associations',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public']);
 assert.equal(run.status,1);assert.match(run.stdout,/LINKZIP_BATCH_DISCARDED/);
 assert.equal(readFileSync(join(dir,'.git/requests'),'utf8').trim().split('\n').length,2);
 assert.equal(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8'),'{}');
},{second:true}));
test('exclusive lock prevents a concurrent CLI from making a second provider request',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public'],false,'concurrent');
 assert.equal(run.status,0,run.stdout+run.stderr);
 const nested=JSON.parse(readFileSync(join(dir,'.git/nested'),'utf8'));
 assert.equal(nested.status,1);assert.match(nested.stdout,/LINKZIP_LOCK_UNAVAILABLE/);
 assert.equal(readFileSync(join(dir,'.git/requests'),'utf8').trim().split('\n').length,1);
 assert.ok(!existsSync(join(dir,'.git/vet24-linkzip.lock')));
}));
test('failed atomic replacement preserves original bytes and removes temporary file',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public'],false,'rename-failure');
 assert.equal(run.status,1);assert.match(run.stdout,/LINKZIP_CACHE_WRITE_FAILED/);
 assert.equal(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8'),'{}');
 assert.deepEqual(readdirSync(join(dir,'src')).sort(),['content','linkzip-cache.json']);
 assert.ok(!existsSync(join(dir,'.git/vet24-linkzip.lock')));
 assert.doesNotMatch(run.stdout+run.stderr,/PRIVATE_RENAME_FAILURE/);
}));
test('concurrent external edit observed before publication is not overwritten',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public'],false,'external-edit');
 assert.equal(run.status,1);assert.match(run.stdout,/LINKZIP_CHECKOUT_CHANGED/);
 assert.deepEqual(JSON.parse(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8')),{'https://external-vet.com/':'https://linkzip.uk/external'});
}));
test('stale lock requires manual reconciliation and blocks all requests',()=>fixture((dir,sha)=>{
 writeFileSync(join(dir,'.git/vet24-linkzip.lock'),'99999999');
 const run=execute(dir,['--public-commit',sha,'--confirm-public']);
 assert.equal(run.status,1);assert.match(run.stdout,/LINKZIP_LOCK_UNAVAILABLE/);
 assert.ok(!existsSync(join(dir,'.git/requests')));
 assert.equal(readFileSync(join(dir,'.git/vet24-linkzip.lock'),'utf8'),'99999999');
}));

test('H26.4-02 duplicate decoded destination keys fail before any provider request',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public']);
 assert.equal(run.status,1);assert.match(run.stdout,/LINKZIP_CACHE_INVALID/);
 assert.ok(!existsSync(join(dir,'.git/requests')));
},{cache:'{"a":"https://linkzip.uk/x","\\u0061":"https://linkzip.uk/y"}'}));

test('H26.4-04 CLI never shortens a known shortener again',()=>fixture((dir,sha)=>{
 const run=execute(dir,['--public-commit',sha,'--confirm-public']);
 assert.equal(run.status,0,run.stdout+run.stderr);
 assert.ok(!existsSync(join(dir,'.git/requests')));
 assert.equal(readFileSync(join(dir,'src/linkzip-cache.json'),'utf8'),'{}');
},{web:'https://bit.ly/x'}));
