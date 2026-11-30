import {readLinkPublicationIntent,linkPublicationIntentFingerprint} from '../../src/lib/admin/link-publication-outbox.ts';

import {planJournaledLinkStages} from './simulate-journaled-link-stage.ts';

type Source=Parameters<typeof planJournaledLinkStages>[2];
type Authority=Parameters<typeof planJournaledLinkStages>[3];
type Stage='blob'|'tree'|'commit'|'ref'|'pr';
type Result={status:'no_journal_observed'|'unavailable'|'missing'}|
 {status:'synthetic_prefix_matched'|'synthetic_complete_matched';verifiedStages:number}|
 {status:'reconcile_required';reason:'prepared'|'quarantined'|'legacy'|'inconsistent'|'lease'|'approval'|'verification'|'digest_mismatch'|'observation_changed';stage:Stage};
const names:readonly Stage[]=['blob','tree','commit','ref','pr'];
const hex64=/^[a-f0-9]{64}$/;
const sec=(d:Date)=>Math.floor(d.getTime()/1000);
/** Read-only comparison of journal state with a freshly computed synthetic
 * plan. Source/authority are trusted fixture inputs, not live Git evidence.
 * No journal observed does not prove no reservation was attempted. Matching
 * rows do not resolve a lost response, grant authority to resume, or prove
 * remote effects. No repair, retry, adoption or mutation is available. */
export async function inspectSimulatedLinkJournal(db:D1Database,operationId:string,source:Source,authority:Authority,clock:()=>Date):Promise<Result>{
 try{
  const t=sec(clock());
  if(!Number.isSafeInteger(t)||t<0)return {status:'unavailable'};
  const read=await readLinkPublicationIntent(db,operationId);
  if(read.status==='missing')return {status:'missing'};
  if(read.status!=='available')return {status:'unavailable'};
  const i=read.intent,s=read.state,digest=await linkPublicationIntentFingerprint(i);
  // Single primary query for the whole journal and approval observation.
  const observe=()=>db.withSession('first-primary').prepare("SELECT j.*,s.status AS current_status,s.state_version AS current_version,s.lease_owner AS current_owner,s.lease_until AS current_until,s.updated_at AS current_updated,i.intent_digest AS current_digest,a.intent_digest AS decision_digest,a.approval_ref AS decision_ref,a.actor_ref AS decision_actor,a.decided_at AS decision_at,a.expires_at AS decision_expires,a.revoked_at AS decision_revoked,a.revoked_by AS decision_revoker FROM (SELECT operation_id,0 AS stage,lease_owner,lease_version,approval_digest,status,prepared_at,finished_at,expected_sha256 AS effect_digest,expected_blob_sha AS blob_sha FROM admin_link_blob_simulations UNION ALL SELECT operation_id,stage,lease_owner,lease_version,approval_digest,status,prepared_at,finished_at,effect_digest,NULL AS blob_sha FROM admin_link_stage_simulations) j JOIN admin_link_publication_state s USING(operation_id) JOIN admin_link_publication_intents i USING(operation_id) LEFT JOIN admin_link_publication_approvals a USING(operation_id) WHERE j.operation_id=? ORDER BY j.stage").bind(operationId).all();
  const result=await observe();
  if(!result.success)return {status:'unavailable'};
  const rows=result.results;
  if(rows.length===0)return {status:'no_journal_observed'};
  let last=0,verified=0;
  for(const [n,r] of rows.entries()){
   const stage=names[n]??'pr';
   if(r.stage!==n||n>=names.length||r.current_digest!==digest||
     r.current_status!==s.status||r.current_version!==s.version||r.current_owner!==s.owner||
     r.current_until!==s.until||r.current_updated!==s.updatedAt)return {status:'reconcile_required',reason:'inconsistent',stage};
   if(r.approval_digest===null)return {status:'reconcile_required',reason:'legacy',stage};
   if(r.approval_digest!==digest||typeof r.effect_digest!=='string'||!hex64.test(r.effect_digest)||
     (n===0&&(r.effect_digest!==i.projectedSha256||r.blob_sha!==i.projectedBlobSha))||
     typeof r.prepared_at!=='number'||!Number.isSafeInteger(r.prepared_at)||r.prepared_at<last||r.prepared_at<i.approvedAt||r.prepared_at>t||
     r.lease_owner!==rows[0].lease_owner||r.lease_version!==rows[0].lease_version)
    return {status:'reconcile_required',reason:'inconsistent',stage};
   if(r.status==='prepared'||r.status==='reconcile_required')return {status:'reconcile_required',reason:r.status==='prepared'?'prepared':'quarantined',stage};
   if(r.status!=='simulated_verified'||typeof r.finished_at!=='number'||!Number.isSafeInteger(r.finished_at)||r.finished_at<r.prepared_at||r.finished_at>t)
    return {status:'reconcile_required',reason:'inconsistent',stage};
   last=r.finished_at;verified++;
  }
  const stage=names[Math.min(verified,4)],first=rows[0];
  if(first.decision_digest!==digest||first.decision_ref!==i.approvalRef||first.decision_actor!==i.actorRef||
   typeof first.decision_at!=='number'||first.decision_at<i.approvedAt||first.decision_at>t||
   first.decision_expires!==i.expiresAt||i.expiresAt<=t||first.decision_revoked!==null||first.decision_revoker!==null)
   return {status:'reconcile_required',reason:'approval',stage};
  if(s.status!=='leased'||s.owner===null||s.owner!==first.lease_owner||s.version!==first.lease_version||s.until===null||s.until<=t||s.updatedAt>t)
   return {status:'reconcile_required',reason:'lease',stage};
  const plan=await planJournaledLinkStages(db,{operationId,owner:s.owner,version:s.version},source,authority,clock);
  if(!plan||plan.approvalDigest!==digest||plan.blobSha!==i.projectedBlobSha||plan.sha256!==i.projectedSha256||plan.digests.length!==4)
   return {status:'reconcile_required',reason:'verification',stage:'blob'};
  for(let n=1;n<verified;n++){
   if(rows[n].effect_digest!==plan.digests[n-1])return {status:'reconcile_required',reason:'digest_mismatch',stage:names[n]};
  }
  // Detect changes to observed journal/intent state/decision during replay.
  // This is a read-only observation, not an atomic cross-system guarantee.
  const again=await observe();
  if(!again.success)return {status:'unavailable'};
  if(JSON.stringify(again.results)!==JSON.stringify(rows))return {status:'reconcile_required',reason:'observation_changed',stage};
  const end=sec(clock());
  if(!Number.isSafeInteger(end)||end<t||end>=s.until)return {status:'reconcile_required',reason:'lease',stage};
  return {status:verified===5?'synthetic_complete_matched':'synthetic_prefix_matched',verifiedStages:verified};
 }catch{return {status:'unavailable'};}
}
