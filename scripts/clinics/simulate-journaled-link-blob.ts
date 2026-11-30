import {createHash} from 'node:crypto';
import {prepareApprovedProvenancedSimulatedLinkBlob} from './prepare-provenanced-simulated-link-blob.ts';
import {activeApprovalSql,activeEditorialReceiptSql} from './simulated-link-approval-sql.ts';

type Lease=Parameters<typeof prepareApprovedProvenancedSimulatedLinkBlob>[1];
type Source=Parameters<typeof prepareApprovedProvenancedSimulatedLinkBlob>[2];
type Authority=Parameters<typeof prepareApprovedProvenancedSimulatedLinkBlob>[3];
type Outcome='confirmed'|'lost_response'|'wrong_blob';
type Result={status:'simulated_verified';blobSha:string}|
 {status:'hold'|'unavailable'|'reconcile_required';reason:'preflight'|'journal'|'duplicate'|'uncertain_effect'|'postflight'};
const seconds=(d:Date)=>Math.floor(d.getTime()/1000);
const gitBlob=(b:Uint8Array)=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const sha256=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
/** Test-only simulation. No Git adapter, network, credentials, external
 * callbacks or production runner. The journal records that a simulated
 * effect was prepared before deriving its fake response. There is no
 * automatic resume: an existing journal row always prevents another attempt.
 * In a crash, prepared stays prepared and requires manual reconciliation.
 * Does not advance outbox state or grant authority to publish. */
export async function simulateJournaledLinkBlob(db:D1Database,lease:Lease,source:Source,authority:Authority,clock:()=>Date,
 outcome:Outcome='confirmed'):Promise<Result>{
 if(!['confirmed','lost_response','wrong_blob'].includes(outcome))return {status:'hold',reason:'preflight'};
 let reserved=false,reservationAttempted=false,preparedAt=0;
 const quarantine=async(reason:'uncertain_effect'|'postflight'|'journal'):Promise<Result>=>{
  try{
   const t=seconds(clock());
   if(!Number.isSafeInteger(t)||t<preparedAt)return {status:'reconcile_required',reason};
   await db.prepare("UPDATE admin_link_blob_simulations SET status='reconcile_required',finished_at=unixepoch('now') WHERE operation_id=? AND lease_owner=? AND lease_version=? AND status='prepared' AND prepared_at<=unixepoch('now')")
    .bind(lease.operationId,lease.owner,lease.version).run();
  }catch{/* prepared remains non-retryable; never claim cleanup succeeded */}
  return {status:'reconcile_required',reason};
 };
 try{
  const first=await prepareApprovedProvenancedSimulatedLinkBlob(db,lease,source,authority,clock);
  if(first.status!=='ready_for_simulated_blob')return {status:first.status,reason:'preflight'};
  const t=seconds(clock());
  if(!Number.isSafeInteger(t)||t<0)return {status:'hold',reason:'preflight'};
  preparedAt=t;
  const editorial=activeEditorialReceiptSql(first.receiptDigest,first.observation);
  reservationAttempted=true;
  const insert=await db.prepare("INSERT INTO admin_link_blob_simulations (operation_id,lease_owner,lease_version,expected_blob_sha,expected_sha256,status,prepared_at,approval_digest) SELECT i.operation_id,s.lease_owner,s.state_version,i.projected_blob_sha,i.projected_sha256,'prepared',unixepoch('now'),i.intent_digest FROM admin_link_publication_intents i JOIN admin_link_publication_state s USING(operation_id) WHERE i.operation_id=? AND s.status='leased' AND s.lease_owner=? AND s.state_version=? AND s.updated_at<=unixepoch('now') AND s.lease_until>unixepoch('now') AND i.approved_at<=unixepoch('now') AND i.expires_at>unixepoch('now') AND i.projected_blob_sha=? AND i.projected_sha256=? AND i.intent_digest=? AND "+activeApprovalSql+" AND "+editorial.sql+" ON CONFLICT(operation_id) DO NOTHING")
   .bind(lease.operationId,lease.owner,lease.version,first.blobSha,first.sha256,first.approvalDigest,...editorial.bindings).run();
  if(!insert.success)return {status:'reconcile_required',reason:'journal'};
  if(Number(insert.meta.changes)!==1)return {status:'hold',reason:'duplicate'};
  reserved=true;
  // Repeat the full preflight after the durable reservation.
  const checked=await prepareApprovedProvenancedSimulatedLinkBlob(db,lease,source,authority,clock);
  if(checked.status!=='ready_for_simulated_blob'||checked.blobSha!==first.blobSha||checked.sha256!==first.sha256||checked.approvalDigest!==first.approvalDigest||checked.receiptDigest!==first.receiptDigest)
   return quarantine('postflight');
  if(gitBlob(checked.bytes)!==first.blobSha||sha256(checked.bytes)!==first.sha256)return quarantine('postflight');
  // The fake response is derived locally; no bytes are sent anywhere.
  if(outcome==='lost_response')return quarantine('uncertain_effect');
  const responseSha=outcome==='wrong_blob'?'0'.repeat(40):gitBlob(checked.bytes);
  if(responseSha!==first.blobSha)return quarantine('uncertain_effect');
  const after=await prepareApprovedProvenancedSimulatedLinkBlob(db,lease,source,authority,clock);
  if(after.status!=='ready_for_simulated_blob'||after.blobSha!==first.blobSha||after.sha256!==first.sha256||after.approvalDigest!==first.approvalDigest||after.receiptDigest!==first.receiptDigest)return quarantine('postflight');
  const finished=seconds(clock());
  if(!Number.isSafeInteger(finished)||finished<preparedAt)return quarantine('postflight');
  const confirmation=activeEditorialReceiptSql(after.receiptDigest,{...after.observation,
   notBefore:Math.max(first.observation.notBefore,checked.observation.notBefore,after.observation.notBefore)});
  const result=await db.prepare("UPDATE admin_link_blob_simulations SET status='simulated_verified',finished_at=unixepoch('now') WHERE operation_id=? AND lease_owner=? AND lease_version=? AND status='prepared' AND prepared_at<=unixepoch('now') AND expected_blob_sha=? AND expected_sha256=? AND approval_digest=? AND EXISTS (SELECT 1 FROM admin_link_publication_state s JOIN admin_link_publication_intents i USING(operation_id) WHERE s.operation_id=? AND s.status='leased' AND s.lease_owner=? AND s.state_version=? AND s.updated_at<=unixepoch('now') AND s.lease_until>unixepoch('now') AND i.approved_at<=unixepoch('now') AND i.expires_at>unixepoch('now') AND i.intent_digest=? AND i.projected_blob_sha=? AND i.projected_sha256=? AND "+activeApprovalSql+" AND "+confirmation.sql+")")
   .bind(lease.operationId,lease.owner,lease.version,first.blobSha,first.sha256,first.approvalDigest,lease.operationId,lease.owner,lease.version,first.approvalDigest,first.blobSha,first.sha256,...confirmation.bindings).run();
  if(!result.success||Number(result.meta.changes)!==1)return quarantine('journal');
  return {status:'simulated_verified',blobSha:first.blobSha};
 }catch{return reserved?quarantine('journal'):reservationAttempted?{status:'reconcile_required',reason:'journal'}:{status:'unavailable',reason:'journal'};}
}
