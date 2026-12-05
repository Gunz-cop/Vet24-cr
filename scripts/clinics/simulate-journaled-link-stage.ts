import {createHash} from 'node:crypto';
import {prepareApprovedProvenancedSimulatedLinkBlob} from './prepare-provenanced-simulated-link-blob.ts';
import {activeApprovalSql,activeEditorialReceiptSql} from './simulated-link-approval-sql.ts';
import {planSimulatedGitObjects} from './plan-simulated-git-objects.ts';
import {planSimulatedGitRef} from './plan-simulated-git-ref.ts';
import {planSimulatedDraftPr} from './plan-simulated-draft-pr.ts';
import {linkPublicationIntentFingerprint,readLinkPublicationIntent} from '../../src/lib/admin/link-publication-outbox.ts';

type Lease=Parameters<typeof prepareApprovedProvenancedSimulatedLinkBlob>[1];
type Source=Parameters<typeof prepareApprovedProvenancedSimulatedLinkBlob>[2];
type Authority=Parameters<typeof prepareApprovedProvenancedSimulatedLinkBlob>[3];
type Stage='tree'|'commit'|'ref'|'pr';
type Outcome='confirmed'|'lost_response'|'wrong_effect';
type Result={status:'simulated_verified';stage:Stage}|
 {status:'hold'|'unavailable'|'reconcile_required';reason:'preflight'|'plan'|'journal'|'predecessor'|'duplicate'|'uncertain_effect'|'postflight'};
const stages:readonly Stage[]=['tree','commit','ref','pr'];
const seconds=(d:Date)=>Math.floor(d.getTime()/1000);
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
type Plan={digests:string[];blobSha:string;sha256:string;approvalDigest:string}&Pick<Extract<Awaited<ReturnType<typeof prepareApprovedProvenancedSimulatedLinkBlob>>,
 {status:'ready_for_simulated_blob'}>,'receiptDigest'|'observation'>;
/** Recompute the synthetic effect chain from the approved committed projection; no writes. */
export async function planJournaledLinkStages(db:D1Database,lease:Lease,source:Source,authority:Authority,clock:()=>Date):Promise<Plan|null>{
 const projected=await prepareApprovedProvenancedSimulatedLinkBlob(db,lease,source,authority,clock);
 if(projected.status!=='ready_for_simulated_blob')return null;
 const read=await readLinkPublicationIntent(db,lease.operationId);
 if(read.status!=='available'||await linkPublicationIntentFingerprint(read.intent)!==projected.approvalDigest)return null;
 const objectsInput={baseCommitBytes:source.baseCommitBytes,baseEntries:source.baseEntries,snapshot:read.intent.snapshot,projected,simulatedBlobSha:projected.blobSha};
 const objects=planSimulatedGitObjects(objectsInput);
 if(objects.status!=='planned')return null;
 const ref='refs/heads/vet24-sim-'+createHash('sha256').update('vet24:sim-ref:v1\0'+lease.operationId).digest('hex');
 // Empty synthetic observations are fixture-only, NOT remote absence checks.
 const refPlanInput={operationId:lease.operationId,objects:objectsInput,currentBaseCommit:source.observation.headSha,
  simulatedCommitSha:objects.commitSha,observation:{ref,status:'complete' as const,entries:[]}};
 const refPlan=planSimulatedGitRef(refPlanInput);
 if(refPlan.status!=='planned')return null;
 const repository='Gunz-cop/Vet24-cr',baseRef='refs/heads/main';
 const pr=planSimulatedDraftPr({refPlanInput,refConfirmation:{status:'complete',repository,ref,sha:objects.commitSha},
  observation:{status:'complete',repository,headRef:ref,scope:'all',baseRef,baseSha:source.observation.headSha,entries:[]}});
 if(pr.status!=='planned')return null;
 const digests:string[]=[];
 let previous=digest(['vet24:sim-chain:v2',lease.operationId,source.observation.headSha,projected.blobSha,projected.sha256,projected.approvalDigest]);
 for(const effect of [objects.treeSha,objects.commitSha,refPlan,pr]){
  previous=digest(['vet24:sim-stage:v1',previous,effect]);digests.push(previous);
 }
 return {digests,blobSha:projected.blobSha,sha256:projected.sha256,approvalDigest:projected.approvalDigest,receiptDigest:projected.receiptDigest,observation:projected.observation};
}
/** Only one synthetic stage per call. The first blob must already be verified.
 * Recompute all plans before reservation, after reservation and before
 * confirmation. The prior verified stage and live lease gate both SQL writes.
 * No Git transport, no real PR, no auto-resume or outbox transition.
 * Context provenance/approval semantics still depend on a trusted fixture. */
export async function simulateJournaledLinkStage(db:D1Database,lease:Lease,source:Source,authority:Authority,clock:()=>Date,stage:Stage,outcome:Outcome='confirmed'):Promise<Result>{
 const n=stages.indexOf(stage)+1;
 if(n<1||!['confirmed','lost_response','wrong_effect'].includes(outcome))return {status:'hold',reason:'preflight'};
 let reserved=false,reservationAttempted=false,preparedAt=0,expected='';
 const quarantine=async(reason:'journal'|'uncertain_effect'|'postflight'):Promise<Result>=>{
  try{
   const t=seconds(clock());
   if(Number.isSafeInteger(t)&&t>=preparedAt)await db.prepare("UPDATE admin_link_stage_simulations SET status='reconcile_required',finished_at=unixepoch('now') WHERE operation_id=? AND stage=? AND lease_owner=? AND lease_version=? AND effect_digest=? AND status='prepared' AND prepared_at<=unixepoch('now')")
    .bind(lease.operationId,n,lease.owner,lease.version,expected).run();
  }catch{/* prepared also blocks replay; never assert quarantine persisted */}
  return {status:'reconcile_required',reason};
 };
 try{
  const first=await planJournaledLinkStages(db,lease,source,authority,clock);
  if(!first)return {status:'hold',reason:'preflight'};
  expected=first.digests[n-1];
  const same=(p:Plan|null):p is Plan=>!!p&&p.blobSha===first.blobSha&&p.sha256===first.sha256&&p.approvalDigest===first.approvalDigest&&p.receiptDigest===first.receiptDigest&&p.digests.every((d,i)=>d===first.digests[i]);
  const t=seconds(clock());
  if(!Number.isSafeInteger(t)||t<0)return {status:'hold',reason:'preflight'};
  preparedAt=t;
  // Every earlier stage must match the exact same lease, approval and plan.
  // Both writes repeat the full prefix check, not just the immediate predecessor.
  const live=(editorial:ReturnType<typeof activeEditorialReceiptSql>)=>"EXISTS (SELECT 1 FROM admin_link_publication_state s JOIN admin_link_publication_intents i USING(operation_id) JOIN admin_link_blob_simulations b USING(operation_id) WHERE s.operation_id=? AND s.status='leased' AND s.lease_owner=? AND s.state_version=? AND s.updated_at<=unixepoch('now') AND s.lease_until>unixepoch('now') AND i.approved_at<=unixepoch('now') AND i.expires_at>unixepoch('now') AND b.lease_owner=s.lease_owner AND b.lease_version=s.state_version AND b.status='simulated_verified' AND b.prepared_at>=s.updated_at AND b.finished_at>=b.prepared_at AND b.finished_at<=unixepoch('now') AND b.expected_blob_sha=i.projected_blob_sha AND b.expected_sha256=i.projected_sha256 AND b.expected_blob_sha=? AND b.expected_sha256=? AND b.approval_digest=i.intent_digest AND i.intent_digest=? AND "+activeApprovalSql+" AND "+editorial.sql+")";
  const prior=stages.slice(0,n-1);
  const predecessor=prior.length?prior.map(()=>"EXISTS (SELECT 1 FROM admin_link_stage_simulations p WHERE p.operation_id=? AND p.stage=? AND p.lease_owner=? AND p.lease_version=? AND p.effect_digest=? AND p.approval_digest=? AND p.status='simulated_verified' AND p.finished_at>=p.prepared_at AND p.finished_at<=unixepoch('now'))").join(' AND '):'1=1';
  const gate=(editorial:ReturnType<typeof activeEditorialReceiptSql>)=>[lease.operationId,lease.owner,lease.version,first.blobSha,first.sha256,first.approvalDigest,...editorial.bindings,...prior.flatMap((_,i)=>[lease.operationId,i+1,lease.owner,lease.version,first.digests[i],first.approvalDigest])];
  const editorial=activeEditorialReceiptSql(first.receiptDigest,first.observation);
  reservationAttempted=true;
  const ins=await db.prepare("INSERT INTO admin_link_stage_simulations (operation_id,stage,lease_owner,lease_version,effect_digest,status,prepared_at,approval_digest) SELECT ?,?,?,?,?,'prepared',unixepoch('now'),? WHERE "+live(editorial)+" AND "+predecessor+" ON CONFLICT(operation_id,stage) DO NOTHING")
   .bind(lease.operationId,n,lease.owner,lease.version,expected,first.approvalDigest,...gate(editorial)).run();
  if(!ins.success)return {status:'reconcile_required',reason:'journal'};
  if(Number(ins.meta.changes)!==1)return {status:'hold',reason:'predecessor'};
  reserved=true;
  const checked=await planJournaledLinkStages(db,lease,source,authority,clock);
  if(!same(checked))return quarantine('postflight');
  // No transport: fake outcome is local, never sent to Git.
  if(outcome!=='confirmed')return quarantine('uncertain_effect');
  const after=await planJournaledLinkStages(db,lease,source,authority,clock);
  if(!same(after))return quarantine('postflight');
  const confirmation=activeEditorialReceiptSql(after.receiptDigest,{...after.observation,
   notBefore:Math.max(first.observation.notBefore,checked.observation.notBefore,after.observation.notBefore)});
  const finished=seconds(clock());
  if(!Number.isSafeInteger(finished)||finished<preparedAt)return quarantine('postflight');
  const result=await db.prepare("UPDATE admin_link_stage_simulations SET status='simulated_verified',finished_at=unixepoch('now') WHERE operation_id=? AND stage=? AND lease_owner=? AND lease_version=? AND effect_digest=? AND approval_digest=? AND status='prepared' AND prepared_at<=unixepoch('now') AND "+live(confirmation)+" AND "+predecessor)
   .bind(lease.operationId,n,lease.owner,lease.version,expected,first.approvalDigest,...gate(confirmation)).run();
  if(!result.success||Number(result.meta.changes)!==1)return quarantine('journal');
  return {status:'simulated_verified',stage};
 }catch{return reserved?quarantine('journal'):reservationAttempted?{status:'reconcile_required',reason:'journal'}:{status:'unavailable',reason:'journal'};}
}
