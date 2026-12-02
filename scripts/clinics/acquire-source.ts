import { extractJsonLd } from './html-jsonld.ts';
import { canonicalFieldValue } from './field-values.ts';
import { resolveBranchIdentity, type BranchAnchor, type SourceIdentity, type IdentityResult } from './branch-identity.ts';

/** No live transport is bundled. The transport must enforce DNS/IP policy,
 * redirect prohibition, streaming byte limits and cancellation at the socket.
 * This module only handles bounded, already retrieved structured documents. */
export type SourceRequest={ id:string; url:string; provenanceId:string; reuse:'public_fact'|'candidate_only' };
export type TransportResponse={ status:number; finalUrl:string; contentType:string; body:Uint8Array; retryAfter?:string };
export type SourceTransport=(url:string, options:{signal:AbortSignal; maxBytes:number; redirect:'error'})=>Promise<TransportResponse>;
export const limits={maxBytes:262144,maxRequests:8,timeoutMs:5000,maxNodes:128} as const;
type Code='available'|'invalid_request'|'redirect'|'inaccessible'|'rate_limited'|'temporary_failure'|'oversized'|'unsupported_content'|'invalid_document'|'identity_unresolved'|'candidate_only'|'no_entity';
type SocialCandidate={field:'facebook'|'instagram';value:string};
type ContactCandidate={field:'telefono1';value:string};
export type AcquisitionResult={id:string;code:Code;retryAt:string|null;identity:IdentityResult|null;observed:SourceIdentity|null;contacts:ContactCandidate[];socials:SocialCandidate[]};
const empty=(id:string,code:Code,retryAt:string|null=null):AcquisitionResult=>({id,code,retryAt,identity:null,observed:null,contacts:[],socials:[]});
const object=(x:unknown):x is Record<string,unknown>=>x!==null && typeof x==='object' && !Array.isArray(x);
const text=(x:unknown):string|undefined=>typeof x==='string'&&x.length<=500&&x.trim()?x.trim():undefined;
const urlSafe=(v:string):boolean=>{
  if(v.length>2048||/[\s\\]/.test(v))return false;
  try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.hostname.includes('.')&&!/^[\d.]+$/.test(u.hostname)&&!/\.(?:local|localhost|internal|test|invalid)$/.test(u.hostname);}catch{return false;}
};
function retryAt(header:string|undefined, now:Date):string|null{
  if(!header)return null;
  const at=/^\d{1,9}$/.test(header)?now.getTime()+Number(header)*1000:Date.parse(header);
  return Number.isFinite(at)&&at>=now.getTime()&&at<=8.64e15?new Date(at).toISOString():null;
}
type Entity={observed:SourceIdentity;contacts:ContactCandidate[];socials:SocialCandidate[]};
function entities(raw:unknown):Entity[]{
  // Never resolve @context, @id or remote references; no concatenation across nodes.
  const queue:unknown[]=Array.isArray(raw)?[...raw]:[raw];
  const out:Entity[]=[];
  let visited=0;
  while(queue.length){
    if(++visited>limits.maxNodes||queue.length>limits.maxNodes)throw new Error('node_limit');
    const x=queue.shift();
    if(!object(x))continue;
    if(Array.isArray(x['@graph']))queue.push(...x['@graph']);
    const types=Array.isArray(x['@type'])?x['@type']:[x['@type']];
    if(!types.some(t=>typeof t==='string'&&['VeterinaryCare','https://schema.org/VeterinaryCare','http://schema.org/VeterinaryCare'].includes(t)))continue;
    const a=object(x.address)?x.address:null;
    const phone=canonicalFieldValue('telefono1',x.telephone);
    const observed:SourceIdentity={name:text(x.name),zone:text(a?.addressLocality),address:text(a?.streetAddress),
      phones:phone?[phone]:[],branchUrl:text(x.url)};
    const socials:SocialCandidate[]=[];
    const sameAs=typeof x.sameAs==='string'?[x.sameAs]:Array.isArray(x.sameAs)?x.sameAs.slice(0,32):[];
    for(const value of sameAs){
      if(typeof value!=='string'||!/^https:\/\//i.test(value)||!urlSafe(value))continue;
      for(const field of ['facebook','instagram'] as const){
        const normalized=canonicalFieldValue(field,value);
        if(normalized&&!socials.some(s=>s.field===field&&s.value===normalized))socials.push({field,value:normalized});
      }
    }
    // The declared telephone has no emergency role; it is only an ordinary contact candidate.
    out.push({observed,contacts:phone?[{field:'telefono1',value:phone}]:[],socials});
  }
  return out;
}
export async function acquireSource(request:SourceRequest,target:string,catalog:readonly BranchAnchor[],
  allowedUrls:ReadonlySet<string>,transport:SourceTransport,now:Date):Promise<AcquisitionResult>{
  if(!Number.isFinite(now.getTime())||!urlSafe(request.url)||!allowedUrls.has(request.url)||
    !/^[a-zA-Z0-9_-]{1,32}$/.test(request.id)||! /^[a-zA-Z0-9_-]{1,32}$/.test(request.provenanceId))return empty(request.id,'invalid_request');
  if(request.reuse!=='public_fact'&&request.reuse!=='candidate_only')return empty(request.id,'invalid_request');
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let r:TransportResponse;
  try{
    r=await Promise.race([transport(request.url,{signal:controller.signal,maxBytes:limits.maxBytes,redirect:'error'}),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'));},limits.timeoutMs);})]);
  }catch{return empty(request.id,'temporary_failure');}
  finally{if(timer!==undefined)clearTimeout(timer);controller.abort();}
  if(r.finalUrl!==request.url||(r.status>=300&&r.status<400))return empty(request.id,'redirect');
  if(r.status===429)return empty(request.id,'rate_limited',retryAt(r.retryAfter,now));
  if(r.status>=500)return empty(request.id,'temporary_failure',retryAt(r.retryAfter,now));
  if(r.status!==200)return empty(request.id,'inaccessible');
  if(!(r.body instanceof Uint8Array)||r.body.byteLength>limits.maxBytes)return empty(request.id,'oversized');
  const mime=r.contentType.split(';')[0].trim().toLowerCase();
  if(!['application/ld+json','application/json','text/html'].includes(mime))return empty(request.id,'unsupported_content');
  let found:Entity[];
  try{
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(r.body);
    const documents=mime==='text/html'?extractJsonLd(text):[JSON.parse(text)];
    found=entities(documents.flatMap(d=>Array.isArray(d)?d:[d]));
  }
  catch{return empty(request.id,'invalid_document');}
  if(!found.length)return empty(request.id,'no_entity');
  const evaluated=found.map(e=>({e,identity:resolveBranchIdentity(target,catalog,e.observed)}));
  const matched=evaluated.filter(e=>e.identity.status==='matched');
  // Multiple matching entities may carry contradictory contacts. Do not merge them.
  if(matched.length!==1)return empty(request.id,'identity_unresolved');
  const {e,identity}=matched[0];
  if(request.reuse==='candidate_only')return {...empty(request.id,'candidate_only'),identity};
  return {id:request.id,code:'available',retryAt:null,identity,observed:e.observed,contacts:e.contacts,socials:e.socials};
}
/** Serial bounded requests. No immediate retry, redirects or crawling. A rate
 * limit or server retry hint defers later requests to the same host this run. */
export async function acquireBatch(requests:readonly SourceRequest[],target:string,catalog:readonly BranchAnchor[],
  allowedUrls:ReadonlySet<string>,transport:SourceTransport,now:Date):Promise<AcquisitionResult[]>{
  if(requests.length>limits.maxRequests||new Set(requests.map(r=>r.id)).size!==requests.length)throw new Error('request_budget_or_duplicate');
  const results:AcquisitionResult[]=[],deferred=new Map<string,string|null>();
  for(const request of requests){
    const host=urlSafe(request.url)?new URL(request.url).hostname:'';
    if(host&&deferred.has(host)){results.push(empty(request.id,'rate_limited',deferred.get(host)??null));continue;}
    const r=await acquireSource(request,target,catalog,allowedUrls,transport,now);
    results.push(r);
    if(host&&(r.code==='rate_limited'||r.code==='temporary_failure'))deferred.set(host,r.retryAt);
  }
  return results;
}
