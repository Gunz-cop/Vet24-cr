import {z} from 'zod';
import type {AdminIdentity} from './auth.ts';
import {authorizeEditorialRole} from './editorial-authorization.ts';
import {parsedClinicReviewHref} from '../clinic-link-review.ts';
import {isKnownShortenerHref} from '../known-shortener.ts';

const fields=['web','facebook','instagram'] as const;
const hex40=z.string().regex(/^[a-f0-9]{40}$/),hex64=z.string().regex(/^[a-f0-9]{64}$/);
const uuid=z.uuidv4(),sec=z.number().int().min(0).max(253402300799);
const snapshot=z.strictObject({slug:z.string().max(160).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),baseCommit:hex40,blobSha:hex40});
const patch=z.strictObject({web:z.string().max(2048).optional(),facebook:z.string().max(2048).optional(),instagram:z.string().max(2048).optional()})
 .refine(p=>fields.some(f=>typeof p[f]==='string')&&fields.every(f=>!Object.hasOwn(p,f)||typeof p[f]==='string'&&(p[f]===''||(!!parsedClinicReviewHref(f,p[f])&&!isKnownShortenerHref(p[f])))));
const approved=z.strictObject({snapshot,patch,approvalRef:z.string().regex(/^approval-[a-z]{8,48}$/),
 receiptDigest:hex64,projectedSha256:hex64,projectedBlobSha:hex40,policyVersion:z.literal(1),expiresAt:sec});
type Approved=z.output<typeof approved>;
const intent=approved.extend({operationId:uuid,actorRef:z.string().regex(/^actor-[a-z]{8,48}$/),approvedAt:sec});
type Intent=z.output<typeof intent>;
const time=(now:Date)=>Math.floor(now.getTime()/1000);
const sha=async(x:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,'0')).join('');
export const linkPublicationIntentFingerprint=(i:Intent)=>sha(JSON.stringify(['vet24:link-publication:v1',i.operationId,i.approvalRef,i.actorRef,i.snapshot.slug,i.snapshot.baseCommit,i.snapshot.blobSha,
 fields.map(f=>i.patch[f]??null),i.receiptDigest,i.projectedSha256,i.projectedBlobSha,i.policyVersion,i.approvedAt,i.expiresAt]));
const validWindow=(i:Intent,t:number)=>sec.safeParse(t).success&&i.approvedAt<=t&&t<i.expiresAt&&i.expiresAt-i.approvedAt<=86400;
type Outcome={status:'recorded';operationId:string}|{status:'denied'|'invalid'|'conflict'|'unavailable'};
/** Internal seam only. approvedArtifact is produced by a trusted approval
 * service after human approval of exact bytes, projection and fresh review.
 * This module validates the envelope, NOT the semantic truth of approval,
 * nor the supplied hashes against actual bytes. No HTTP caller or executor.
 * Neither digest nor role alone constitutes authority to write Git. */
export async function enqueueApprovedLinkIntent(db:D1Database,identity:AdminIdentity|null,registry:unknown,approvedArtifact:unknown,now:Date):Promise<Outcome>{
 const auth=authorizeEditorialRole(identity,registry,'publish_links');
 if(auth.status!=='allowed')return {status:auth.status};
 const parsed=approved.safeParse(approvedArtifact),t=time(now);
 if(!parsed.success||!sec.safeParse(t).success)return {status:'invalid'};
 const i:Intent={...parsed.data,operationId:crypto.randomUUID(),actorRef:auth.actorRef,approvedAt:t};
 if(!validWindow(i,t)||i.projectedBlobSha===i.snapshot.blobSha)return {status:'invalid'};
 try{
  const d=await linkPublicationIntentFingerprint(i);
  const result=await db.batch([
   db.prepare('INSERT INTO admin_link_publication_intents (operation_id,approval_ref,actor_ref,slug,base_commit,blob_sha,web,facebook,instagram,receipt_digest,projected_sha256,projected_blob_sha,intent_digest,policy_version,approved_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(approval_ref) DO NOTHING')
    .bind(i.operationId,i.approvalRef,i.actorRef,i.snapshot.slug,i.snapshot.baseCommit,i.snapshot.blobSha,i.patch.web??null,i.patch.facebook??null,i.patch.instagram??null,i.receiptDigest,i.projectedSha256,i.projectedBlobSha,d,i.policyVersion,i.approvedAt,i.expiresAt),
   db.prepare("INSERT INTO admin_link_publication_state (operation_id,status,state_version,updated_at) SELECT operation_id,'ready',0,? FROM admin_link_publication_intents WHERE operation_id=?")
    .bind(t,i.operationId)
  ]);
  if(result.length!==2||result.some(x=>!x.success))return {status:'unavailable'};
  const changes=result.map(x=>Number(x.meta.changes));
  return changes[0]===1&&changes[1]===1?{status:'recorded',operationId:i.operationId}:
   changes[0]===0&&changes[1]===0?{status:'conflict'}:{status:'unavailable'};
 }catch{return {status:'unavailable'};}
}
const row=z.strictObject({operation_id:uuid,approval_ref:z.string(),actor_ref:z.string(),slug:z.string(),base_commit:hex40,blob_sha:hex40,
 web:z.string().nullable(),facebook:z.string().nullable(),instagram:z.string().nullable(),receipt_digest:hex64,projected_sha256:hex64,projected_blob_sha:hex40,intent_digest:hex64,
 policy_version:z.literal(1),approved_at:sec,expires_at:sec,status:z.enum(['ready','leased','hold','reconcile_required','cancelled']),
 state_version:z.number().int().nonnegative(),lease_owner:uuid.nullable(),lease_until:sec.nullable(),updated_at:sec});
type ReadResult={status:'available';intent:Intent;state:{status:z.output<typeof row>['status'];version:number;owner:string|null;until:number|null;updatedAt:number}}|{status:'invalid'|'unavailable'|'missing'};
export async function readLinkPublicationIntent(db:D1Database,operationId:string):Promise<ReadResult>{
 if(!uuid.safeParse(operationId).success)return {status:'invalid'};
 try{
  const raw=await db.withSession('first-primary').prepare('SELECT i.*,s.status,s.state_version,s.lease_owner,s.lease_until,s.updated_at FROM admin_link_publication_intents i JOIN admin_link_publication_state s USING(operation_id) WHERE i.operation_id=?').bind(operationId).first();
  if(!raw)return {status:'missing'};
  const x=row.parse(raw);
  const p=Object.fromEntries(fields.flatMap(f=>x[f]===null?[]:[[f,x[f]]]));
  const i=intent.parse({operationId:x.operation_id,approvalRef:x.approval_ref,actorRef:x.actor_ref,snapshot:{slug:x.slug,baseCommit:x.base_commit,blobSha:x.blob_sha},patch:p,
   receiptDigest:x.receipt_digest,projectedSha256:x.projected_sha256,projectedBlobSha:x.projected_blob_sha,policyVersion:x.policy_version,approvedAt:x.approved_at,expiresAt:x.expires_at});
  if(!validWindow(i,i.approvedAt)||i.projectedBlobSha===i.snapshot.blobSha||await linkPublicationIntentFingerprint(i)!==x.intent_digest||x.updated_at<i.approvedAt||
    (x.status==='leased'?(x.lease_owner===null||x.lease_until===null||x.lease_until<=x.updated_at||x.lease_until>i.expiresAt):(x.lease_owner!==null||x.lease_until!==null)))return {status:'invalid'};
  return {status:'available',intent:i,state:{status:x.status,version:x.state_version,owner:x.lease_owner,until:x.lease_until,updatedAt:x.updated_at}};
 }catch{return {status:'unavailable'};}
}
type Mutation={status:'claimed';owner:string;version:number;until:number}|{status:'held'|'reconcile_required'|'conflict'|'invalid'|'unavailable'};
/** Claim a single exact operation. No discovery, Git, auto-retry or advancement
 * of an expired lease. A live claim requires an exact unrevoked decision in
 * the same SQL CAS. Missing approval leaves ready unchanged. An expired
 * intent can only move to hold. SQL returns its actual lease timestamps;
 * a fresh primary observation is required before reporting claimed. Claim
 * is not authority for a remote effect, nor a guarantee against later expiry. */
export async function claimLinkPublicationIntent(db:D1Database,operationId:string,expectedVersion:number,now:Date):Promise<Mutation>{
 const t=time(now);
 if(!sec.safeParse(t).success||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=Number.MAX_SAFE_INTEGER)return {status:'invalid'};
 const read=await readLinkPublicationIntent(db,operationId);
 if(read.status!=='available')return {status:read.status==='unavailable'?'unavailable':'invalid'};
 if(read.state.status!=='ready'||read.state.version!==expectedVersion||read.state.updatedAt>t)return {status:'conflict'};
 const owner=crypto.randomUUID();
 try{
  const digest=await linkPublicationIntentFingerprint(read.intent);
  // SQLite evaluates 'now' consistently within each statement. The app
  // timestamp is not the authority for expiry or lease duration.
  const dbNow="unixepoch('now')";
  const expired=read.intent.expiresAt;
  const exactIntent="EXISTS (SELECT 1 FROM admin_link_publication_intents i WHERE i.operation_id=admin_link_publication_state.operation_id AND i.intent_digest=? AND i.approval_ref=? AND i.actor_ref=? AND i.approved_at=? AND i.expires_at=? AND i.approved_at<="+dbNow+" AND (i.expires_at<="+dbNow+" OR EXISTS (SELECT 1 FROM admin_link_publication_approvals a WHERE a.operation_id=i.operation_id AND a.approval_ref=i.approval_ref AND a.intent_digest=i.intent_digest AND a.actor_ref=i.actor_ref AND a.decided_at>=i.approved_at AND a.decided_at<="+dbNow+" AND a.expires_at=i.expires_at AND a.expires_at>"+dbNow+" AND a.revoked_at IS NULL AND a.revoked_by IS NULL)))";
  const result=await db.prepare("UPDATE admin_link_publication_state SET status=CASE WHEN ?<="+dbNow+" THEN 'hold' ELSE 'leased' END,state_version=state_version+1,lease_owner=CASE WHEN ?<="+dbNow+" THEN NULL ELSE ? END,lease_until=CASE WHEN ?<="+dbNow+" THEN NULL ELSE min("+dbNow+"+120,?) END,updated_at="+dbNow+" WHERE operation_id=? AND status='ready' AND state_version=? AND updated_at<="+dbNow+" AND "+exactIntent+" RETURNING status,state_version,lease_owner,lease_until,updated_at")
   .bind(expired,expired,owner,expired,expired,operationId,expectedVersion,digest,read.intent.approvalRef,read.intent.actorRef,read.intent.approvedAt,expired)
   .all<{status:string;state_version:number;lease_owner:string|null;lease_until:number|null;updated_at:number}>();
  if(!result.success)return {status:'reconcile_required'};
  if(result.results.length===0)return {status:'conflict'};
  if(result.results.length!==1)return {status:'reconcile_required'};
  const saved=result.results[0];
  if(saved.state_version!==expectedVersion+1||!sec.safeParse(saved.updated_at).success)return {status:'reconcile_required'};
  if(saved.status==='hold'&&saved.lease_owner===null&&saved.lease_until===null&&saved.updated_at>=expired)return {status:'held'};
  if(saved.status!=='leased'||saved.lease_owner!==owner||saved.lease_until===null||
   saved.lease_until!==Math.min(saved.updated_at+120,expired)||saved.lease_until<=saved.updated_at)return {status:'reconcile_required'};
  // A delayed or lost acknowledgement must not return an expired lease as
  // usable. Observe the primary again with its own fresh clock and decision.
  const observed=await db.withSession('first-primary').prepare("SELECT s.lease_until FROM admin_link_publication_state s JOIN admin_link_publication_intents i USING(operation_id) JOIN admin_link_publication_approvals a USING(operation_id) WHERE s.operation_id=? AND s.status='leased' AND s.state_version=? AND s.lease_owner=? AND s.lease_until=? AND s.updated_at=? AND s.updated_at<=unixepoch('now') AND s.lease_until>unixepoch('now') AND i.intent_digest=? AND i.approved_at<=unixepoch('now') AND i.expires_at>unixepoch('now') AND a.approval_ref=i.approval_ref AND a.actor_ref=i.actor_ref AND a.intent_digest=i.intent_digest AND a.decided_at>=i.approved_at AND a.decided_at<=unixepoch('now') AND a.expires_at=i.expires_at AND a.revoked_at IS NULL AND a.revoked_by IS NULL")
   .bind(operationId,saved.state_version,owner,saved.lease_until,saved.updated_at,digest).first<{lease_until:number}>();
  if(observed?.lease_until!==saved.lease_until)return {status:'reconcile_required'};
  return {status:'claimed',owner,version:saved.state_version,until:saved.lease_until};
 }catch{return {status:'reconcile_required'};}
}
/** Expired lease never returns to ready. A future operator must reconcile any
 * uncertain effects; this candidate has no executor and no resume path. */
export async function quarantineExpiredLinkLease(db:D1Database,operationId:string,expectedVersion:number,owner:string,now:Date):Promise<Mutation>{
 const t=time(now);
 if(!uuid.safeParse(operationId).success||!uuid.safeParse(owner).success||!sec.safeParse(t).success||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||expectedVersion>=Number.MAX_SAFE_INTEGER)return {status:'invalid'};
 try{
  const result=await db.prepare("UPDATE admin_link_publication_state SET status='reconcile_required',state_version=state_version+1,lease_owner=NULL,lease_until=NULL,updated_at=unixepoch('now') WHERE operation_id=? AND status='leased' AND state_version=? AND lease_owner=? AND lease_until<=unixepoch('now') AND updated_at<=unixepoch('now')")
   .bind(operationId,expectedVersion,owner).run();
  if(!result.success)return {status:'unavailable'};
  return Number(result.meta.changes)===1?{status:'reconcile_required'}:{status:'conflict'};
 }catch{return {status:'unavailable'};}
}
