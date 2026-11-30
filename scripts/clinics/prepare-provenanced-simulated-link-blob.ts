import {verifyCommittedLinkInputs} from './plan-simulated-git-objects.ts';
import {prepareEditoriallyBoundSimulatedLinkBlob} from './prepare-simulated-link-blob.ts';
import {readLinkPublicationIntent} from '../../src/lib/admin/link-publication-outbox.ts';

import {checkExactLinkApproval} from '../../src/lib/admin/link-publication-approval.ts';

type Lease=Parameters<typeof prepareEditoriallyBoundSimulatedLinkBlob>[1];
type Authority=Pick<Parameters<typeof prepareEditoriallyBoundSimulatedLinkBlob>[2],'publisher'|'registry'|'approvalRef'>;
type Source=Omit<Parameters<typeof verifyCommittedLinkInputs>[0],'snapshot'>&{
 observation:{status:'complete'|'unavailable';repository:string;ref:string;headSha:string};
};
type Result=Awaited<ReturnType<typeof prepareEditoriallyBoundSimulatedLinkBlob>>|
 {status:'hold';reason:'provenance'|'cache'|'ref_observation'};
/** Read-only candidate. Verify exact committed bytes before interpreting the
 * cache; do not accept caller-supplied alias maps or a claimed cache SHA.
 * The ref observation and authority still require a trusted server adapter;
 * this is neither a remote read nor proof of a human publication decision.
 * No writes or changes to the existing synthetic executor. */
async function prepareBoundProvenancedSimulatedLinkBlob(db:D1Database,lease:Lease,source:Source,authority:Authority,clock:()=>Date):Promise<Result>{
 try{
  const read=await readLinkPublicationIntent(db,lease.operationId);
  if(read.status!=='available')return {status:read.status==='unavailable'?'unavailable':'hold',reason:'intent'};
  const snapshot=read.intent.snapshot,obs=source.observation;
  if(obs.status!=='complete'||obs.repository!=='Gunz-cop/Vet24-cr'||obs.ref!=='refs/heads/main'||obs.headSha!==snapshot.baseCommit)
   return {status:'hold',reason:'ref_observation'};
  if(!(source.sourceBytes instanceof Uint8Array)||source.sourceBytes.byteLength>256*1024||
   !(source.cacheBytes instanceof Uint8Array)||source.cacheBytes.byteLength>256*1024)return {status:'hold',reason:'provenance'};
  const sourceBytes=Uint8Array.from(source.sourceBytes),cacheBytes=Uint8Array.from(source.cacheBytes);
  if(!verifyCommittedLinkInputs({snapshot,baseCommitBytes:source.baseCommitBytes,baseEntries:source.baseEntries,sourceBytes,cacheBytes}))
   return {status:'hold',reason:'provenance'};
  let linkzip:Record<string,string>;
  try{
   const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(cacheBytes));
   if(!value||typeof value!=='object'||Array.isArray(value))return {status:'hold',reason:'cache'};
   const entries=Object.entries(value);
   if(entries.length>4096||entries.some(([k,v])=>!k||k.length>2048||['__proto__','constructor','prototype'].includes(k)||
    typeof v!=='string'||!v||v.length>2048))return {status:'hold',reason:'cache'};
   linkzip=Object.assign(Object.create(null),Object.fromEntries(entries));
  }catch{return {status:'hold',reason:'cache'};}
  return await prepareEditoriallyBoundSimulatedLinkBlob(db,lease,{baseHead:obs.headSha,sourcePath:'src/content/clinicas/'+snapshot.slug+'.md',
   sourceBytes,linkzip,publisher:authority.publisher,registry:authority.registry,approvalRef:authority.approvalRef},clock);
 }catch{return {status:'unavailable',reason:'storage'};}
}

export async function prepareProvenancedSimulatedLinkBlob(db:D1Database,lease:Lease,source:Source,authority:Authority,clock:()=>Date){
 const result=await prepareBoundProvenancedSimulatedLinkBlob(db,lease,source,authority,clock);
 if(result.status!=='ready_for_simulated_blob')return result;
 const {status,path,bytes,blobSha,sha256}=result;
 return {status,path,bytes,blobSha,sha256};
}

type ApprovedResult=(Omit<Extract<Result,{status:'ready_for_simulated_blob'}>,'intentDigest'>&{approvalDigest:string})|Exclude<Result,{status:'ready_for_simulated_blob'}>;

/** Candidate combined gate. Check independent approval before and after the
 * exact committed projection. Still no trusted live Git adapter or atomic
 * cross-system guarantee; the journal enforces the returned editorial binding in its own CAS. */
export async function prepareApprovedProvenancedSimulatedLinkBlob(db:D1Database,lease:Lease,source:Source,authority:Authority,clock:()=>Date):Promise<ApprovedResult>{
 try{
  const before=await checkExactLinkApproval(db,authority.publisher,authority.registry,lease.operationId,clock());
  if(before.status!=='approved')return {status:before.status==='unavailable'?'unavailable':'hold',reason:'approval'};
  const projected=await prepareBoundProvenancedSimulatedLinkBlob(db,lease,source,authority,clock);
  if(projected.status!=='ready_for_simulated_blob')return projected;
  const after=await checkExactLinkApproval(db,authority.publisher,authority.registry,lease.operationId,clock());
  if(after.status!=='approved'||after.intentDigest!==before.intentDigest||after.intentDigest!==projected.intentDigest)return {status:after.status==='unavailable'?'unavailable':'hold',reason:'approval'};
  const {intentDigest,...artifact}=projected;
  return {...artifact,approvalDigest:intentDigest};
 }catch{return {status:'unavailable',reason:'storage'};}
}
