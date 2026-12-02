import { z } from 'zod';
import { parsedClinicReviewHref, type LinkReview } from '../clinic-link-review.ts';
import {isKnownShortenerHref} from '../known-shortener.ts';
import type { ClinicLinkField } from '../clinic-links.ts';
import type { LinkSnapshot, TrustedLinkReviewContext } from './proposal-link-review.ts';

const fieldSchema=z.enum(['web','facebook','instagram']);
const slugSchema=z.string().max(160).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const sha=z.string().regex(/^[a-f0-9]{40}$/);
const snapshotSchema=z.strictObject({slug:slugSchema,baseCommit:sha,blobSha:sha.nullable()});
const refs={
  reviewRef:z.string().regex(/^review-[a-z]{8,48}$/),
  provenanceRef:z.string().regex(/^src-[a-z]{8,24}$/),
  actorRef:z.string().regex(/^actor-[a-z]{8,48}$/),
};
const sec=z.number().int().min(0).max(253402300799);
const findingSchema=z.enum(['matched_branch','redirect','unrelated_content','expired_domain','wrong_branch','unavailable','ambiguous','revoked']);
const reviewSchema=z.strictObject({snapshot:snapshotSchema,field:fieldSchema,href:z.string().max(2048),
  expectedRevision:z.number().int().min(0).max(2147483646),finding:findingSchema,
  observedAt:sec,expiresAt:sec,...refs});
const retirementSchema=z.strictObject({slug:slugSchema,field:fieldSchema,href:z.string().max(2048),
  scope:z.enum(['href','host']),reason:z.enum(['unrelated_content','expired_domain','wrong_branch']),...refs});
type WriteResult={status:'recorded';revision?:number}|{status:'invalid'|'conflict'|'unavailable'};
type ReadResult={status:'available';context:TrustedLinkReviewContext;observation:LinkReviewObservation}|{status:'invalid'|'unavailable'};
const nowSeconds=(now:Date)=>Math.floor(now.getTime()/1000);
const validClock=(t:number)=>sec.safeParse(t).success;
const date=(t:number)=>new Date(t*1000).toISOString().replace('.000Z','Z');
const digest=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
const hostKey=(url:URL)=>url.hostname.replace(/^www\./,'').replace(/\.$/,'');
const reviewKey=async(href:string)=>digest('vet24:review:href:v1\0'+href);
const retiredKey=async(scope:'href'|'host',url:URL)=>digest('vet24:retired:'+scope+':v1\0'+(scope==='host'?hostKey(url):url.href));

/** Internal repository candidate. Authentication/authorization and independent
 * verification of finding/provenance/actor must occur BEFORE this boundary.
 * actorRef is an opaque operator reference resolved by private trusted storage.
 * No endpoint or runner calls this module yet. No network or Git writes.
 * Hashes are minimization, not anonymization; the DB remains private. */
export async function appendLinkReview(db:D1Database,raw:unknown,now:Date):Promise<WriteResult>{
 const parsed=reviewSchema.safeParse(raw),t=nowSeconds(now);
 if(!parsed.success||!validClock(t))return {status:'invalid'};
 const x=parsed.data;
 if(!parsedClinicReviewHref(x.field,x.href)||(x.finding==='matched_branch'&&isKnownShortenerHref(x.href))||x.observedAt>t||x.expiresAt<=t||x.expiresAt-x.observedAt>2592000)return {status:'invalid'};
 try{
  const key=await reviewKey(x.href),blob=x.snapshot.blobSha??'';
  // Atomic optimistic concurrency. Only one writer with the expected revision
  // can append; previous rows are retained. No UPDATE or DELETE in this module.
  const r=await db.prepare("INSERT INTO admin_link_review_events (slug,field,base_commit,blob_sha,href_sha256,revision,finding,review_ref,provenance_ref,actor_ref,observed_at,recorded_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE COALESCE((SELECT MAX(revision) FROM admin_link_review_events WHERE slug=? AND field=? AND base_commit=? AND blob_sha=? AND href_sha256=?),0)=? AND NOT EXISTS (SELECT 1 FROM admin_link_review_events WHERE slug=? AND field=? AND base_commit=? AND blob_sha=? AND href_sha256=? AND (recorded_at>? OR observed_at>?)) ON CONFLICT DO NOTHING")
    .bind(x.snapshot.slug,x.field,x.snapshot.baseCommit,blob,key,x.expectedRevision+1,x.finding,x.reviewRef,x.provenanceRef,x.actorRef,x.observedAt,t,x.expiresAt,x.snapshot.slug,x.field,x.snapshot.baseCommit,blob,key,x.expectedRevision,x.snapshot.slug,x.field,x.snapshot.baseCommit,blob,key,t,x.observedAt).run();
  if(!r.success)return {status:'unavailable'};
  return Number(r.meta.changes)===1?{status:'recorded',revision:x.expectedRevision+1}:{status:'conflict'};
 }catch{return {status:'unavailable'};}
}

export async function recordLinkRetirement(db:D1Database,raw:unknown,now:Date):Promise<WriteResult>{
 const parsed=retirementSchema.safeParse(raw),t=nowSeconds(now);
 if(!parsed.success||!validClock(t))return {status:'invalid'};
 const x=parsed.data,u=parsedClinicReviewHref(x.field,x.href);
 if(!u)return {status:'invalid'};
 try{
  const key=await retiredKey(x.scope,u);
  const r=await db.prepare("INSERT INTO admin_link_retirements (slug,field,scope,value_sha256,reason,review_ref,provenance_ref,actor_ref,recorded_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
   .bind(x.slug,x.field,x.scope,key,x.reason,x.reviewRef,x.provenanceRef,x.actorRef,t).run();
  if(!r.success)return {status:'unavailable'};
  return Number(r.meta.changes)===1?{status:'recorded'}:{status:'conflict'};
 }catch{return {status:'unavailable'};}
}
const reviewRow=z.strictObject({field:fieldSchema,revision:z.number().int().min(1).max(2147483647),
 finding:findingSchema,review_ref:refs.reviewRef,provenance_ref:refs.provenanceRef,actor_ref:refs.actorRef,
 observed_at:sec,recorded_at:sec,expires_at:sec,has_negative:z.union([z.literal(0),z.literal(1)])});
const retireRow=z.strictObject({scope:z.enum(['href','host']),recorded_at:sec});
type Target={field:ClinicLinkField;href:string};
type ReviewRow=z.output<typeof reviewRow>;
const reviewFields=Object.keys(reviewRow.shape) as (keyof ReviewRow)[];
const reviewColumns=reviewFields.join(',');
// Retain the existence of a confirmed adverse finding in the exact snapshot's
// append-only history. An inconclusive/revoked/expired successor is not a
// positive resolution. Bind the history bit along with the latest row in CAS.
const reviewBaseColumns=reviewFields.filter(field=>field!=='has_negative').join(',');
const latestReviewSql=`SELECT ${reviewBaseColumns}, EXISTS (
 SELECT 1 FROM admin_link_review_events n WHERE n.slug=e.slug AND n.field=e.field
 AND n.base_commit=e.base_commit AND n.blob_sha=e.blob_sha AND n.href_sha256=e.href_sha256
 AND n.finding IN ('unrelated_content','expired_domain','wrong_branch')
 ) AS has_negative FROM admin_link_review_events e
 WHERE slug=? AND field=? AND base_commit=? AND blob_sha=? AND href_sha256=? ORDER BY revision DESC LIMIT 1`;
const retirementsSql=`SELECT scope,recorded_at FROM admin_link_retirements
 WHERE slug=? AND field=? AND ((scope='href' AND value_sha256=?) OR (scope='host' AND value_sha256=?))`;
const reviewValues=(row:ReviewRow)=>reviewFields.map(field=>row[field]);
export type LinkReviewObservation={
 targets:readonly {reviewKey:string[];retirementKeys:string[];latest:ReturnType<typeof reviewValues>|null}[];
 notBefore:number;
 expiresAt:number|null;
};

/** Compare the exact latest rows read for a validated receipt, including
 * absent rows. Review/retirement keys and lookup order match the primary read. */
export function observedLinkReviewsSql(observation:LinkReviewObservation){
 const targets=observation.targets.map(target=>({
  sql:`(SELECT json_array(${reviewColumns}) FROM (${latestReviewSql})) IS ?
       AND NOT EXISTS (${retirementsSql})`,
  bindings:[...target.reviewKey,target.latest===null?null:JSON.stringify(target.latest),...target.retirementKeys],
 }));
 const now="unixepoch('now')";
 return {
  sql:[`${now}>=?`,`(? IS NULL OR ${now}<?)`,...targets.map(target=>target.sql)].join(' AND '),
  bindings:[observation.notBefore,observation.expiresAt,observation.expiresAt,...targets.flatMap(target=>target.bindings)],
 };
}
/** Internal read-only query builder shared by receipt evaluation and the
 * synthetic inspector. Exact target keys only, at most six statements.
 * Caller must use a primary session. No private values leave the caller. */
export async function prepareLinkReviewQueries(session:D1DatabaseSession,snapshot:LinkSnapshot,targets:readonly Target[]){
 if(!snapshotSchema.safeParse(snapshot).success||targets.length>3||new Set(targets.map(x=>x.field)).size!==targets.length)return null;
  const keys=await Promise.all(targets.map(async x=>{
   if(!fieldSchema.safeParse(x.field).success||typeof x.href!=='string')return null;
   const u=parsedClinicReviewHref(x.field,x.href);
   return u?{x,u,key:await reviewKey(x.href),retiredHref:await retiredKey('href',u),retiredHost:await retiredKey('host',u)}:null;
  }));
  if(keys.some(k=>k===null))return null;
  const matched=keys.filter(k=>k!==null).map(k=>({...k,
   reviewKey:[snapshot.slug,k.x.field,snapshot.baseCommit,snapshot.blobSha??'',k.key],
   retirementKeys:[snapshot.slug,k.x.field,k.retiredHref,k.retiredHost],
  }));
  const statements=matched.flatMap(k=>[
   session.prepare(latestReviewSql).bind(...k.reviewKey),
   session.prepare(retirementsSql+' ORDER BY scope').bind(...k.retirementKeys)
  ]);
  return {matched,statements};
}
/** Read only exact requested targets, bounded to three. Read all latest events
 * and retirement matches in one D1 batch on the primary. Never select an old
 * approval just because its latest replacement expired or was revoked.
 * linkzip must be the committed trusted cache for the same snapshot. */
export async function loadLinkReviewContext(db:D1Database,snapshot:LinkSnapshot,targets:readonly Target[],
 linkzip:Readonly<Record<string,string>>,now:Date):Promise<ReadResult>{
 const t=nowSeconds(now);
 if(!snapshotSchema.safeParse(snapshot).success||!validClock(t)||targets.length>3||new Set(targets.map(x=>x.field)).size!==targets.length)return {status:'invalid'};
 const context:TrustedLinkReviewContext={snapshot:{...snapshot},reviews:[],retiredHrefs:{},retiredHosts:{},unresolvedNegativeHrefs:{},linkzip};
 const reviews:LinkReview[]=[];
 try{
  const session=db.withSession('first-primary');
  const queries=await prepareLinkReviewQueries(session,snapshot,targets);
  if(!queries)return {status:'invalid'};
  const {matched,statements}=queries;
  const results=await session.batch<Record<string,unknown>>([...statements,session.prepare("SELECT unixepoch('now') AS effective_at")]);
  if(results.length!==statements.length+1||results.some(r=>!r.success))return {status:'unavailable'};
  const databaseTime=results[statements.length].results[0]?.effective_at;
  if(typeof databaseTime!=='number'||!validClock(databaseTime))return {status:'unavailable'};
  let notBefore=databaseTime,expiresAt:number|null=null;
  const observedTargets:LinkReviewObservation['targets'][number][]=[];
  for(let i=0;i<matched.length;i++){
   const {x,u,reviewKey,retirementKeys}=matched[i];
   for(const row of results[i*2+1].results){
    const r=retireRow.parse(row);
    // An unexpected clock regression must not permit a retired value.
    if(r.recorded_at>t)return {status:'unavailable'};
    if(r.scope==='host')context.retiredHosts[x.field]=[hostKey(u)];
    else context.retiredHrefs[x.field]=[x.href];
   }
   const rows=results[i*2].results;
   if(rows.length>1)return {status:'unavailable'};
   const r=rows.length?reviewRow.parse(rows[0]):null;
   observedTargets.push({reviewKey,retirementKeys,latest:r?reviewValues(r):null});
   if(!r)continue;
   if(r.field!==x.field||r.observed_at>r.recorded_at||r.recorded_at>t||r.expires_at<=r.recorded_at||r.expires_at-r.observed_at>2592000)return {status:'unavailable'};
   notBefore=Math.max(notBefore,r.recorded_at);
   if(r.has_negative===1&&(r.finding!=='matched_branch'||r.expires_at<=t))
    context.unresolvedNegativeHrefs![x.field]=[x.href];
   if(r.finding==='revoked')continue;
   if(r.expires_at<=t){notBefore=Math.max(notBefore,r.expires_at);continue;}
   expiresAt=Math.min(expiresAt??r.expires_at,r.expires_at);
   reviews.push({slug:snapshot.slug,field:x.field,href:x.href,
     finalHref:r.finding==='matched_branch'?x.href:undefined,
     finding:r.finding,authority:'editor_reviewed',observedAt:date(r.observed_at),expiresAt:date(r.expires_at),reviewRef:r.review_ref});
  }
  return {status:'available',context:{...context,reviews},observation:{targets:observedTargets,notBefore,expiresAt}};
 }catch{return {status:'unavailable'};}
}
