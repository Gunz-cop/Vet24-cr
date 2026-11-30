import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseDocument, isMap, isScalar } from 'yaml';

const cachePath='src/linkzip-cache.json';
const maxBytes=256*1024;
const fields=['web','facebook','instagram'];
const git=(args,maxBuffer=2*1024*1024)=>execFileSync('git',args,{encoding:'utf8',maxBuffer,stdio:['ignore','pipe','ignore']});
const report=(code)=>console.log(code);
const fatal=(code)=>{report(code);process.exitCode=1;};
function publicUrl(field,value){
 if(typeof value!=='string'||!value||value.length>2048||/[\s\\]/.test(value))return null;
 // Preserve the public page's legacy cache key, never rewrite the destination.
 const raw=value.startsWith('http')?value:field==='instagram'?'https://instagram.com/'+value.replace('@',''):'https://'+value;
 try{
  const u=new URL(raw);
  if(!/^https:\/\//.test(raw)||u.protocol!=='https:'||u.username||u.password||u.port||u.hash||raw.includes('#')||
   !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)||
   /\.(?:local|localhost|internal|invalid|test|example|onion|arpa)$/.test(u.hostname)||
   u.hostname==='linkzip.uk'||u.hostname.endsWith('.linkzip.uk'))return null;
  if(raw.includes('?')&&!(field==='facebook'&&u.pathname==='/profile.php'&&/^\?id=\d{1,24}$/.test(u.search)))return null;
  if(field!=='web'&&(![field+'.com','www.'+field+'.com','m.'+field+'.com'].includes(u.hostname)||
   u.pathname==='/'||/^\/(?:share|sharer(?:\.php)?|share\.php|dialog)(?:\/|$)/i.test(u.pathname)))return null;
  return raw;
 }catch{return null;}
}
function readLinks(text){
 if(Buffer.byteLength(text)>maxBytes)return [];
 const opening=/^---[ \t]*\r?\n/.exec(text);if(!opening)return [];
 const rest=text.slice(opening[0].length),closing=/^---[ \t]*(?:\r?\n|$)/m.exec(rest);if(!closing)return [];
 const doc=parseDocument(rest.slice(0,closing.index),{strict:true,uniqueKeys:true,merge:false});
 if(doc.errors.length||doc.warnings.length||!isMap(doc.contents))return [];
 return fields.flatMap(field=>{
  const node=doc.get(field,true);
  const url=isScalar(node)&&!node.tag?publicUrl(field,node.value):null;
  return url?[{url,field}]:[];
 });
}
const alias=(value)=>typeof value==='string'&&/^https:\/\/linkzip\.uk\/[A-Za-z0-9_-]{1,128}$/.test(value);
// The cache is a one-to-one mapping: never accept an alias owned by a
// different exact destination, even if both URLs have the same host.
function validCache(cache){
 if(!cache||typeof cache!=='object'||Array.isArray(cache)||Object.keys(cache).length>4096)return false;
 const entries=Object.entries(cache);
 return entries.every(([key,val])=>!!key&&key.length<=2048&&!['__proto__','constructor','prototype'].includes(key)&&alias(val))&&
  new Set(entries.map(([,val])=>val)).size===entries.length;
}
function exactCheckout(commit){
 return git(['rev-parse','--verify','refs/remotes/origin/main^{commit}']).trim()===commit&&
  git(['rev-parse','--verify','HEAD^{commit}']).trim()===commit&&
  git(['symbolic-ref','--quiet','HEAD']).trim()==='refs/heads/main'&&
  git(['status','--porcelain','--untracked-files=normal']).trim()==='';
}
// Cooperating CLI executions serialize the entire batch via an exclusive
// per-worktree lock. Never break a stale lock automatically.
function acquireLock(){
 const lock=join(git(['rev-parse','--absolute-git-dir']).trim(),'vet24-linkzip.lock');
 const fd=fs.openSync(lock,'wx',0o600);
 try{fs.writeFileSync(fd,String(process.pid),'utf8');fs.fsyncSync(fd);}
 catch(err){fs.closeSync(fd);fs.unlinkSync(lock);throw err;}
 return ()=>{fs.closeSync(fd);fs.unlinkSync(lock);};
}
// Publish the complete validated batch once, via a same-directory temporary
// file and atomic rename. The lock prevents competing CLI writers, not
// arbitrary editors that ignore it. Recheck the original bytes just before rename.
function replaceCache(cache,expected){
 if(!validCache(cache))throw Error('CACHE_INVALID');
 const data=JSON.stringify(cache,null,2);
 if(Buffer.byteLength(data)>maxBytes)throw Error('CACHE_LIMIT');
 const stat=fs.lstatSync(cachePath);
 if(!stat.isFile()||fs.readFileSync(cachePath,'utf8')!==expected)throw Error('CACHE_CHANGED');
 const temp=join(dirname(cachePath),'.linkzip-cache-'+randomUUID()+'.tmp');
 let fd=null,created=false;
 try{
  fd=fs.openSync(temp,'wx',stat.mode&0o777);created=true;
  fs.writeFileSync(fd,data,'utf8');fs.fsyncSync(fd);fs.closeSync(fd);fd=null;
  if(!fs.lstatSync(cachePath).isFile()||fs.readFileSync(cachePath,'utf8')!==expected)throw Error('CACHE_CHANGED');
  fs.renameSync(temp,cachePath);created=false;
 }finally{
  if(fd!==null)fs.closeSync(fd);
  if(created)fs.unlinkSync(temp);
 }
}
async function run(){
 // Ordinary build and no-argument maintenance never read credentials or send data.
 const args=process.argv.slice(2);
 if(args.length===0){report('LINKZIP_DISABLED_EXPLICIT_PUBLIC_COMMIT_REQUIRED');return;}
 if(args.length!==3||args[0]!=='--public-commit'||!/^[a-f0-9]{40}$/.test(args[1])||args[2]!=='--confirm-public'){
  fatal('LINKZIP_INVALID_ARGUMENTS');return;
 }
 const commit=args[1];
 // Local main tracking ref is not proof of public deployment. Require the
 // operator to attest that every destination in the exact commit is public.
 // Refuse branch/working-tree research and do not contact Git to fetch refs.
 let release;
 try{release=acquireLock();}catch{fatal('LINKZIP_LOCK_UNAVAILABLE');return;}
 try{
 if(!exactCheckout(commit)){
  fatal('LINKZIP_PUBLIC_CHECKOUT_REQUIRED');return;
 }
 const apiKey=process.env.LINKZIP_API_KEY;
 if(!apiKey){fatal('LINKZIP_KEY_REQUIRED');return;}
 const expected=git(['show',commit+':'+cachePath],maxBytes);
 const cache=JSON.parse(expected);
 if(!validCache(cache)||!fs.lstatSync(cachePath).isFile()||fs.readFileSync(cachePath,'utf8')!==expected){
  fatal('LINKZIP_CACHE_INVALID');return;
 }
 const usedAliases=new Set(Object.values(cache));
 const entries=git(['ls-tree','-r','-z',commit,'--','src/content/clinicas']).split('\0').filter(Boolean);
 if(entries.length>8192){fatal('LINKZIP_CATALOG_LIMIT');return;}
 const missing=new Map();
 let skipped=0;
 for(const entry of entries){
  const m=/^100644 blob ([a-f0-9]{40})\t(src\/content\/clinicas\/[a-z0-9-]+\.mdx?)$/.exec(entry);
  if(!m){skipped++;continue;}
  const size=Number(git(['cat-file','-s',m[1]],1024).trim());
  if(!Number.isSafeInteger(size)||size>maxBytes){skipped++;continue;}
  for(const item of readLinks(git(['cat-file','blob',m[1]],maxBytes+1024))){
   if(!Object.hasOwn(cache,item.url)&&!missing.has(item.url))missing.set(item.url,item);
  }
 }
 if(Object.keys(cache).length+missing.size>4096){fatal('LINKZIP_CATALOG_LIMIT');return;}
 report('LINKZIP_CANDIDATES_'+missing.size+'_SKIPPED_FILES_'+skipped);
 let success=0,failed=0;
 for(const [index,item] of [...missing.values()].entries()){
  try{
   // Only the public URL and a generic type are sent. No clinic title, body,
   // evidence, credentials in URL, or arbitrary provider error in logs.
   const response=await fetch('https://linkzip.uk/api/v1/links',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({longUrl:item.url,title:'Vet24 '+item.field,category:'Vet24 '+item.field})
   });
   if(!response.ok){void response.body?.cancel().catch(()=>{});throw Error('HTTP');}
   const reader=response.body?.getReader();if(!reader)throw Error('BODY');
   const bytes=new Uint8Array(8192);let used=0;
   try{
    while(true){const chunk=await reader.read();if(chunk.done)break;
     if(chunk.value.byteLength>bytes.length-used)throw Error('SIZE');
     bytes.set(chunk.value,used);used+=chunk.value.byteLength;}
   }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used)));
   if(!alias(data?.shortUrl))throw Error('ALIAS');
   if(usedAliases.has(data.shortUrl)){
    failed++;report('LINKZIP_ALIAS_COLLISION');break;
   }
   usedAliases.add(data.shortUrl);
   cache[item.url]=data.shortUrl;
   success++;
  }catch{failed++;report('LINKZIP_REQUEST_FAILED');break;}
  if(index<missing.size-1)await new Promise(resolve=>setTimeout(resolve,1500));
 }
 // Fail the entire local batch if any provider result was uncertain or
 // collided: even the first alias in a collision may resolve incorrectly.
 if(failed){fatal('LINKZIP_BATCH_DISCARDED');return;}
 if(success){
  if(!exactCheckout(commit)){fatal('LINKZIP_CHECKOUT_CHANGED');return;}
  try{replaceCache(cache,expected);}catch{fatal('LINKZIP_CACHE_WRITE_FAILED');return;}
 }
 report('LINKZIP_COMPLETE_'+success+'_FAILED_0');
 }finally{release();}
}
run().catch(()=>fatal('LINKZIP_FATAL'));
