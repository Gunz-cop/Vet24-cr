import {readLinkPublicationIntent,linkPublicationIntentFingerprint} from '../../src/lib/admin/link-publication-outbox.ts';

import {planJournaledLinkStages} from './simulate-journaled-link-stage.ts';
import {inspectClinicDocument} from './clinic-frontmatter.ts';
import {proposalLinkTargets} from '../../src/lib/admin/proposal-link-authorization.ts';
import {activeApprovalSql,activeEditorialReceiptSql} from './simulated-link-approval-sql.ts';
import {prepareLinkReviewQueries} from '../../src/lib/admin/link-review-store.ts';

type Source=Parameters<typeof planJournaledLinkStages>[2];
type Authority=Parameters<typeof planJournaledLinkStages>[3];
type Stage='blob'|'tree'|'commit'|'ref'|'pr';
type Result={status:'no_journal_observed'|'unavailable'|'missing'}|
 {status:'synthetic_prefix_matched'|'synthetic_complete_matched';verifiedStages:number}|
 {status:'reconcile_required';reason:'prepared'|'quarantined'|'legacy'|'inconsistent'|'lease'|'approval'|'verification'|'digest_mismatch'|'observation_changed'|'receipt_changed'|'journal_window';stage:Stage};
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
  const journal=(session:D1DatabaseSession)=>session.prepare("SELECT j.*,s.status AS current_status,s.state_version AS current_version,s.lease_owner AS current_owner,s.lease_until AS current_until,s.updated_at AS current_updated,i.intent_digest AS current_digest,a.intent_digest AS decision_digest,a.approval_ref AS decision_ref,a.actor_ref AS decision_actor,a.decided_at AS decision_at,a.expires_at AS decision_expires,a.revoked_at AS decision_revoked,a.revoked_by AS decision_revoker FROM (SELECT operation_id,0 AS stage,lease_owner,lease_version,approval_digest,status,prepared_at,finished_at,expected_sha256 AS effect_digest,expected_blob_sha AS blob_sha FROM admin_link_blob_simulations UNION ALL SELECT operation_id,stage,lease_owner,lease_version,approval_digest,status,prepared_at,finished_at,effect_digest,NULL AS blob_sha FROM admin_link_stage_simulations) j JOIN admin_link_publication_state s USING(operation_id) JOIN admin_link_publication_intents i USING(operation_id) LEFT JOIN admin_link_publication_approvals a USING(operation_id) WHERE j.operation_id=? ORDER BY j.stage").bind(operationId);
  const result=await journal(db.withSession('first-primary')).all();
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
  // Confirmed stages must fall within the exact lease and decision window.
  // Quarantined rows are never promoted, even if their timestamps are outside it.
  for(const [n,r] of rows.entries()){
   if(typeof r.prepared_at!=='number'||typeof r.finished_at!=='number'||
    r.prepared_at<Math.max(s.updatedAt,first.decision_at)||r.finished_at>=Math.min(s.until,i.expiresAt))
    return {status:'reconcile_required',reason:'journal_window',stage:names[n]};
  }
  if(first.decision_at>s.updatedAt)return {status:'reconcile_required',reason:'journal_window',stage:'blob'};
  if(!(source.sourceBytes instanceof Uint8Array)||source.sourceBytes.byteLength>256*1024)
   return {status:'reconcile_required',reason:'verification',stage:'blob'};
  const stableSource={...source,sourceBytes:Uint8Array.from(source.sourceBytes)};
  const current=inspectClinicDocument('src/content/clinicas/'+i.snapshot.slug+'.md',stableSource.sourceBytes).clinic;
  if(!current)return {status:'reconcile_required',reason:'verification',stage:'blob'};
  const {targets}=proposalLinkTargets({current},i.patch);
  // Read journal and exact receipt inputs together, on the primary. Both
  // observations bracket the ordinary approved plan/receipt validation.
  const observe=async(editorial?:ReturnType<typeof activeEditorialReceiptSql>)=>{
   const session=db.withSession('first-primary');
   const queries=await prepareLinkReviewQueries(session,i.snapshot,targets);
   if(!queries)return null;
   const statements=[journal(session),...queries.statements];
   // Evaluate the three live gates in one SQL statement, using the same
   // database clock as the executor. Exact journal rows are compared below
   // in the same primary batch; 'last' is their maximum finished_at.
   if(editorial)statements.push(session.prepare("SELECT CASE WHEN s.status='leased' AND s.state_version=? AND s.lease_owner=? AND s.lease_until=? AND s.updated_at=? AND s.updated_at<=unixepoch('now') AND s.lease_until>unixepoch('now') AND ?>=s.updated_at AND ?<=unixepoch('now') THEN 1 ELSE 0 END AS lease_active, CASE WHEN i.approved_at<=unixepoch('now') AND i.expires_at>unixepoch('now') AND "+activeApprovalSql+" THEN 1 ELSE 0 END AS approval_active, CASE WHEN "+editorial.sql+" THEN 1 ELSE 0 END AS receipt_active FROM admin_link_publication_intents i JOIN admin_link_publication_state s USING(operation_id) WHERE i.operation_id=? AND i.intent_digest=? AND i.approved_at=? AND i.expires_at=?")
    .bind(s.version,s.owner,s.until,s.updatedAt,last,last,...editorial.bindings,operationId,digest,i.approvedAt,i.expiresAt));
   const batch=await session.batch<Record<string,unknown>>(statements);
   if(batch.length!==statements.length||batch.some(r=>!r.success))return null;
   const live=editorial?batch.at(-1)?.results:undefined;
   return {journal:batch[0].results,reviews:batch.slice(1,1+queries.statements.length).map(r=>r.results),
    live:live?.length===1?live[0]:null};
  };
  const before=await observe();
  if(!before)return {status:'unavailable'};
  if(JSON.stringify(before.journal)!==JSON.stringify(rows))return {status:'reconcile_required',reason:'observation_changed',stage};
  const plan=await planJournaledLinkStages(db,{operationId,owner:s.owner,version:s.version},stableSource,authority,clock);
  if(!plan||plan.approvalDigest!==digest||plan.blobSha!==i.projectedBlobSha||plan.sha256!==i.projectedSha256||plan.digests.length!==4)
   return {status:'reconcile_required',reason:'verification',stage:'blob'};
  for(let n=1;n<verified;n++){
   if(rows[n].effect_digest!==plan.digests[n-1])return {status:'reconcile_required',reason:'digest_mismatch',stage:names[n]};
  }
  // Detect changes to observed journal/intent state/decision during replay.
  // This is a read-only observation, not an atomic cross-system guarantee.
  const again=await observe(activeEditorialReceiptSql(plan.receiptDigest,plan.observation));
  if(!again)return {status:'unavailable'};
  if(JSON.stringify(again.journal)!==JSON.stringify(rows))return {status:'reconcile_required',reason:'observation_changed',stage};
  if(!again.live)return {status:'reconcile_required',reason:'observation_changed',stage};
  if(again.live.approval_active!==1)return {status:'reconcile_required',reason:'approval',stage};
  if(again.live.lease_active!==1)return {status:'reconcile_required',reason:'lease',stage};
  if(again.live.receipt_active!==1||JSON.stringify(again.reviews)!==JSON.stringify(before.reviews))return {status:'reconcile_required',reason:'receipt_changed',stage};
  const end=sec(clock());
  if(!Number.isSafeInteger(end)||end<t||end>=s.until)return {status:'reconcile_required',reason:'lease',stage};
  // A review can expire without a new row. Every observed latest review
  // that was active at the start must remain active through the final read.
  for(let n=0;n<again.reviews.length;n+=2){
   for(const review of again.reviews[n]){
    if(typeof review.expires_at!=='number'||typeof review.recorded_at!=='number'||review.recorded_at>t||
     (review.finding!=='revoked'&&review.expires_at>t&&review.expires_at<=end))
     return {status:'reconcile_required',reason:'receipt_changed',stage};
   }
  }
  return {status:verified===5?'synthetic_complete_matched':'synthetic_prefix_matched',verifiedStages:verified};
 }catch{return {status:'unavailable'};}
}
