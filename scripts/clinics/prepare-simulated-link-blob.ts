import {createHash} from 'node:crypto';
import type {AdminIdentity} from '../../src/lib/admin/auth.ts';
import {authorizeEditorialRole} from '../../src/lib/admin/editorial-authorization.ts';
import {linkPublicationIntentFingerprint,readLinkPublicationIntent} from '../../src/lib/admin/link-publication-outbox.ts';
import {revalidateProposalLinks} from '../../src/lib/admin/proposal-link-authorization.ts';
import {inspectClinicDocument} from './clinic-frontmatter.ts';
import {projectReviewedLinkPatch} from './project-reviewed-link-patch.ts';

const sha40=/^[a-f0-9]{40}$/;
type Lease={operationId:string;owner:string;version:number};
/** All inputs below are from the future trusted source/approval service,
 * never request JSON or a legacy payload. This seam does not fetch/verify
 * a Git commit or cache itself. The caller must prove the snapshot and cache
 * belong to the current base and the approval record covers the exact artifact. */
type VerifiedContext={
 baseHead:string;
 sourcePath:string;
 sourceBytes:Uint8Array;
 linkzip:Readonly<Record<string,string>>;
 publisher:AdminIdentity|null;
 registry:unknown;
 approvalRef:string;
};
type Result={status:'ready_for_simulated_blob';path:string;bytes:Uint8Array;blobSha:string;sha256:string}|
 {status:'hold'|'unavailable';reason:'intent'|'lease'|'clock'|'base'|'publisher'|'approval'|'projection'|'receipt'|'state_changed'|'storage'};
type EditorialBinding={
 intentDigest:string;
 receiptDigest:string;
 observation:Extract<Awaited<ReturnType<typeof revalidateProposalLinks>>,{status:'ready_for_editor'}>['observation'];
};
type BoundResult=(Extract<Result,{status:'ready_for_simulated_blob'}>&EditorialBinding)|Exclude<Result,{status:'ready_for_simulated_blob'}>;
type Read=Awaited<ReturnType<typeof readLinkPublicationIntent>>;
type Available=Extract<Read,{status:'available'}>;
const reject=(reason:Extract<Result,{status:'hold'|'unavailable'}>['reason'],unavailable=false):Exclude<Result,{status:'ready_for_simulated_blob'}>=>({status:unavailable?'unavailable':'hold',reason});
const seconds=(d:Date)=>Math.floor(d.getTime()/1000);
const validLease=(r:Available,l:Lease,t:number)=>Number.isSafeInteger(t)&&t>=r.state.updatedAt&&t>=r.intent.approvedAt&&
 r.state.status==='leased'&&r.state.owner===l.owner&&r.state.version===l.version&&r.state.until!==null&&t<r.state.until&&t<r.intent.expiresAt;
const gitBlob=(b:Uint8Array)=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');

/** Pre-effect candidate only; no network, no mutation of D1 or Git.
 * Recompute bytes from committed source and the strict private outbox patch,
 * rather than accepting pre-rendered body or evidence. A successful result
 * is NOT a permission token or proof against a race after this return.
 * Future writer must persist an effect intention via CAS and revalidate
 * trusted inputs and authorization again at each side effect. */
export async function prepareEditoriallyBoundSimulatedLinkBlob(db:D1Database,lease:Lease,verified:VerifiedContext,clock:()=>Date):Promise<BoundResult>{
 try{
  const first=await readLinkPublicationIntent(db,lease.operationId);
  if(first.status!=='available')return reject('intent',first.status==='unavailable');
  const started=seconds(clock()),i=first.intent;
  if(!Number.isSafeInteger(started))return reject('clock');
  if(!validLease(first,lease,started))return reject('lease');
  if(!sha40.test(verified.baseHead)||verified.baseHead!==i.snapshot.baseCommit||verified.sourcePath!=='src/content/clinicas/'+i.snapshot.slug+'.md')return reject('base');
  const role=authorizeEditorialRole(verified.publisher,verified.registry,'publish_links');
  if(role.status!=='allowed'||role.actorRef!==i.actorRef)return reject('publisher',role.status==='unavailable');
  if(verified.approvalRef!==i.approvalRef)return reject('approval');
  // Copy once so the original source buffer cannot change across awaits.
  if(verified.sourceBytes.byteLength>256*1024)return reject('projection');
  const source=Uint8Array.from(verified.sourceBytes);
  const current=inspectClinicDocument(verified.sourcePath,source).clinic;
  if(!current)return reject('projection');
  const projected=projectReviewedLinkPatch(i.snapshot,source,i.patch);
  if(projected.status!=='projected'||projected.path!==verified.sourcePath||projected.sha256!==i.projectedSha256||
    gitBlob(projected.bytes)!==i.projectedBlobSha)return reject('projection');
  const now=clock(),checked=seconds(now);
  if(checked<started||!Number.isSafeInteger(checked))return reject('clock');
  if(!validLease(first,lease,checked))return reject('lease');
  const auth=await revalidateProposalLinks(db,{snapshot:i.snapshot,current,linkzip:verified.linkzip},i.patch,{version:1,digest:i.receiptDigest},now);
  if(auth.status!=='ready_for_editor')return reject('receipt',auth.status==='unavailable');
  const fresh=await readLinkPublicationIntent(db,lease.operationId),finished=seconds(clock());
  if(!Number.isSafeInteger(finished)||finished!==checked)return reject('clock');
  // If a second boundary passed during validation, abstain and recompute:
  // a review might have expired during the read.
  if(fresh.status!=='available')return reject('storage',fresh.status==='unavailable');
  if(!validLease(fresh,lease,finished)||JSON.stringify(fresh.intent)!==JSON.stringify(i))return reject('state_changed');
  return {status:'ready_for_simulated_blob',path:projected.path,bytes:projected.bytes,blobSha:i.projectedBlobSha,sha256:projected.sha256,intentDigest:await linkPublicationIntentFingerprint(i),receiptDigest:auth.receipt.digest,observation:auth.observation};
 }catch{return reject('storage',true);}
}

export async function prepareSimulatedLinkBlob(db:D1Database,lease:Lease,verified:VerifiedContext,clock:()=>Date):Promise<Result>{
 const result=await prepareEditoriallyBoundSimulatedLinkBlob(db,lease,verified,clock);
 if(result.status!=='ready_for_simulated_blob')return result;
 const {status,path,bytes,blobSha,sha256}=result;
 return {status,path,bytes,blobSha,sha256};
}
