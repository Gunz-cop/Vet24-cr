import type {AdminIdentity} from './auth.ts';
import {authorizeEditorialRole} from './editorial-authorization.ts';
import {readLinkPublicationIntent,linkPublicationIntentFingerprint} from './link-publication-outbox.ts';

const hex64=/^[a-f0-9]{64}$/;
const seconds=(d:Date)=>Math.floor(d.getTime()/1000);
const validTime=(t:number)=>Number.isSafeInteger(t)&&t>=0&&t<=253402300799;
type Result={status:'approved';intentDigest:string}|{status:'recorded'|'revoked'|'denied'|'hold'|'conflict'|'unavailable'};
/** Internal candidate. The authenticated publisher must explicitly approve
 * the exact displayed artifact in a trusted future service. expectedDigest
 * binds the whole immutable intent, not just an approval reference. This
 * module does not itself authenticate Access or demonstrate human interaction.
 * No endpoint, no automatic approvals, no Git or legacy migration. */
export async function recordExactLinkApproval(db:D1Database,identity:AdminIdentity|null,registry:unknown,
 operationId:string,expectedDigest:string,now:Date):Promise<Result>{
 try{
  const role=authorizeEditorialRole(identity,registry,'publish_links'),t=seconds(now);
  if(role.status!=='allowed')return {status:role.status};
  if(typeof expectedDigest!=='string'||!hex64.test(expectedDigest)||!validTime(t))return {status:'hold'};
  const read=await readLinkPublicationIntent(db,operationId);
  if(read.status!=='available')return {status:read.status==='unavailable'?'unavailable':'hold'};
  const i=read.intent;
  if(role.actorRef!==i.actorRef)return {status:'denied'};
  if(read.state.status!=='ready'||t<read.state.updatedAt||t<i.approvedAt||t>=i.expiresAt||
   await linkPublicationIntentFingerprint(i)!==expectedDigest)return {status:'hold'};
  const result=await db.prepare("INSERT INTO admin_link_publication_approvals (approval_ref,operation_id,intent_digest,actor_ref,decided_at,expires_at) SELECT i.approval_ref,i.operation_id,i.intent_digest,i.actor_ref,?,i.expires_at FROM admin_link_publication_intents i JOIN admin_link_publication_state s USING(operation_id) WHERE i.operation_id=? AND i.intent_digest=? AND i.actor_ref=? AND i.approval_ref=? AND i.approved_at<=? AND i.expires_at>? AND s.status='ready' AND s.state_version=? AND s.updated_at<=? ON CONFLICT DO NOTHING")
   .bind(t,operationId,expectedDigest,role.actorRef,i.approvalRef,t,t,read.state.version,t).run();
  if(!result.success)return {status:'unavailable'};
  return {status:Number(result.meta.changes)===1?'recorded':'conflict'};
 }catch{return {status:'unavailable'};}
}
/** Re-read from primary. Exact intent, current role, decision and expiry must
 * all match. Approval is necessary, never sufficient for a remote effect. */
export async function checkExactLinkApproval(db:D1Database,identity:AdminIdentity|null,registry:unknown,operationId:string,now:Date):Promise<Result>{
 try{
  const role=authorizeEditorialRole(identity,registry,'publish_links'),t=seconds(now);
  if(role.status!=='allowed')return {status:role.status};
  if(!validTime(t))return {status:'hold'};
  const read=await readLinkPublicationIntent(db,operationId);
  if(read.status!=='available')return {status:read.status==='unavailable'?'unavailable':'hold'};
  const i=read.intent;
  if(role.actorRef!==i.actorRef)return {status:'denied'};
  if(!['ready','leased'].includes(read.state.status)||t<read.state.updatedAt||t<i.approvedAt||t>=i.expiresAt)return {status:'hold'};
  const digest=await linkPublicationIntentFingerprint(i);
  const found=await db.withSession('first-primary').prepare("SELECT a.approval_ref FROM admin_link_publication_approvals a JOIN admin_link_publication_intents i USING(operation_id) JOIN admin_link_publication_state s USING(operation_id) WHERE a.operation_id=? AND a.approval_ref=? AND a.approval_ref=i.approval_ref AND a.intent_digest=? AND a.intent_digest=i.intent_digest AND a.actor_ref=? AND a.actor_ref=i.actor_ref AND a.decided_at>=i.approved_at AND a.decided_at<=? AND a.expires_at=i.expires_at AND a.expires_at>? AND a.revoked_at IS NULL AND a.revoked_by IS NULL AND s.state_version=? AND s.status=? AND s.updated_at<=?")
   .bind(operationId,i.approvalRef,digest,role.actorRef,t,t,read.state.version,read.state.status,t).first();
  return found?.approval_ref===i.approvalRef?{status:'approved',intentDigest:digest}:{status:'hold'};
 }catch{return {status:'unavailable'};}
}
/** Same authorized publisher may permanently revoke their own decision.
 * Losing that role separately blocks revalidation. No reactivation/replay. */
export async function revokeExactLinkApproval(db:D1Database,identity:AdminIdentity|null,registry:unknown,operationId:string,now:Date):Promise<Result>{
 try{
  const role=authorizeEditorialRole(identity,registry,'publish_links'),t=seconds(now);
  if(role.status!=='allowed')return {status:role.status};
  if(!validTime(t))return {status:'hold'};
  const read=await readLinkPublicationIntent(db,operationId);
  if(read.status!=='available')return {status:read.status==='unavailable'?'unavailable':'hold'};
  if(read.intent.actorRef!==role.actorRef)return {status:'denied'};
  const result=await db.prepare("UPDATE admin_link_publication_approvals SET revoked_at=?,revoked_by=? WHERE operation_id=? AND approval_ref=? AND actor_ref=? AND intent_digest=? AND decided_at<=? AND revoked_at IS NULL AND revoked_by IS NULL")
   .bind(t,role.actorRef,operationId,read.intent.approvalRef,role.actorRef,await linkPublicationIntentFingerprint(read.intent),t).run();
  if(!result.success)return {status:'unavailable'};
  return {status:Number(result.meta.changes)===1?'revoked':'conflict'};
 }catch{return {status:'unavailable'};}
}
