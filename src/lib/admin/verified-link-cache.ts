// Verify the bytes returned by GitHub's Contents API against its blob id
// and the cache actually bundled into the public page. Never follow cache URLs.
import {parseLinkzipCache,validLinkzipCache,LINKZIP_CACHE_MAX_BYTES as MAX_BYTES} from '../linkzip-cache-contract.ts';
const SHA=/^[a-f0-9]{40}$/;
type Result={status:'verified';cache:Readonly<Record<string,string>>}|{status:'invalid'|'mismatch'};
const cacheEntries=(value:Record<string,string>)=>Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0);
export async function verifyCommittedLinkCache(raw:unknown,bundled:unknown):Promise<Result>{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return {status:'invalid'};
 const x=raw as Record<string,unknown>;
 if(x.type!=='file'||x.path!=='src/linkzip-cache.json'||x.encoding!=='base64'||
 typeof x.sha!=='string'||!SHA.test(x.sha)||typeof x.content!=='string'||x.content.length>MAX_BYTES*2||
 typeof x.size!=='number'||!Number.isInteger(x.size)||x.size<0||x.size>MAX_BYTES)return {status:'invalid'};
 try{
  const encoded=x.content.replace(/\r?\n/g,'');
  if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))return {status:'invalid'};
  const bytes=Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0));
  if(bytes.length!==x.size)return {status:'invalid'};
  const header=new TextEncoder().encode('blob '+bytes.length+'\0');
  const input=new Uint8Array(header.length+bytes.length);input.set(header);input.set(bytes,header.length);
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',input)),b=>b.toString(16).padStart(2,'0')).join('');
  if(actual!==x.sha)return {status:'mismatch'};
  const parsed=parseLinkzipCache(bytes);
  if(!parsed||!validLinkzipCache(bundled))return {status:'invalid'};
  const remote=cacheEntries(parsed),local=cacheEntries(bundled);
  if(JSON.stringify(remote)!==JSON.stringify(local))return {status:'mismatch'};
  return {status:'verified',cache:Object.fromEntries(remote)};
 }catch{return {status:'invalid'};}
}
