import {validLinkzipCache} from '../linkzip-cache-contract.ts';
import { clinicPageHref,type ClinicLinkField } from '../clinic-links.ts';
import { parsedClinicReviewHref } from '../clinic-link-review.ts';
import { diagnoseProposalLinks,type LinkSnapshot,type ProposalLinkDiagnostic } from './proposal-link-review.ts';
import { loadLinkReviewContext,type LinkReviewObservation } from './link-review-store.ts';

const fields=['web','facebook','instagram'] as const;
const validSnapshot=(s:LinkSnapshot)=>/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.slug)&&s.slug.length<=160&&
 /^[a-f0-9]{40}$/.test(s.baseCommit)&&(s.blobSha===null||/^[a-f0-9]{40}$/.test(s.blobSha));
type TrustedBase={snapshot:LinkSnapshot;current:Readonly<Record<string,unknown>>|null;linkzip:Readonly<Record<string,string>>};
type Receipt={version:1;digest:string};
type CheckResult={status:'ready_for_editor';diagnostics:ProposalLinkDiagnostic[];receipt:Receipt;observation:LinkReviewObservation}|
 {status:'hold'|'unavailable'|'invalid';diagnostics:ProposalLinkDiagnostic[]};
const digest=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
/** Shared exact field selection for receipt evaluation and reconciliation. */
export function proposalLinkTargets(base:Pick<TrustedBase,'current'>,patch:Readonly<Record<string,unknown>>){
 const {current}=base;
 const targets:{field:ClinicLinkField;href:string}[]=[];
 const values=fields.map(field=>{
  const before=current?.[field]??'';
  const proposed=Object.hasOwn(patch,field)?patch[field]:before;
  if(typeof before==='string'&&typeof proposed==='string'&&proposed){
   const href=before===proposed?clinicPageHref(field,proposed):proposed;
   if(href&&parsedClinicReviewHref(field,href))targets.push({field,href});
  }
  return {field,before,proposed};
 });
 return {targets,values};
}
/** The caller must obtain base from verified committed content and the exact
 * cache for that commit, not from an HTTP body or D1 proposal payload.
 * Receipt covers only the three link fields and current review decisions.
 * It is NOT a MAC, approval of an entire proposal, or publication authority.
 * Persist it only in trusted private storage, never accept it from a client. */
export async function checkProposalLinkAuthorization(db:D1Database,base:TrustedBase,
 patch:Readonly<Record<string,unknown>>,now:Date):Promise<CheckResult>{
 const {snapshot,current,linkzip}=base;
 if(!validLinkzipCache(linkzip)||!validSnapshot(snapshot)||(snapshot.blobSha===null)!==(current===null)||!Number.isFinite(now.getTime()))return {status:'invalid',diagnostics:[]};
 const {targets,values}=proposalLinkTargets(base,patch);
 const read=await loadLinkReviewContext(db,snapshot,targets,linkzip,now);
 if(read.status!=='available')return {status:read.status,diagnostics:[]};
 const result=diagnoseProposalLinks(snapshot,current,patch,read.context,now);
 // A known misleading or retired link cannot be silently carried into a
 // fresh publication proposal. An explicit removal remains possible.
 const blockedExisting=result.diagnostics.some(d=>d.change==='unchanged'&&
  ['retired_link','unrelated_content','expired_domain','wrong_branch'].includes(d.reason));
 if(result.status==='hold'||blockedExisting)return {status:'hold',diagnostics:result.diagnostics};
 try{
  const decisionBinding=values.map(v=>{
   const target=targets.find(t=>t.field===v.field);
   const r=target?read.context.reviews.find(r=>r.field===target.field&&r.href===target.href):undefined;
   const alias=target&&Object.hasOwn(linkzip,target.href)?linkzip[target.href]:null;
   // Use fixed ordering and bind every actual link field (including omissions
   // resolved against base), exact snapshot and the current review identity.
   return [v.field,v.before,v.proposed,alias,r?.reviewRef??null,r?.finding??null,r?.expiresAt??null];
  });
  const receipt={version:1 as const,digest:await digest(JSON.stringify(['vet24:proposal-links:exact-rows:v1',snapshot.slug,snapshot.baseCommit,snapshot.blobSha,decisionBinding,read.observation.targets]))};
  return {status:'ready_for_editor',diagnostics:result.diagnostics,receipt,observation:read.observation};
 }catch{return {status:'unavailable',diagnostics:[]};}
}
/** Always re-read D1. A later review (even a positive one), expiry, retirement,
 * revoked decision, changed base, changed link/alias or unavailable store
 * cannot reuse the previous receipt. Caller must run before EVERY relevant
 * side effect. This is not an atomic cross-system transaction: a revocation
 * after this read can still race a GitHub request. No side effects here. */
export async function revalidateProposalLinks(db:D1Database,base:TrustedBase,
 patch:Readonly<Record<string,unknown>>,expected:Receipt,now:Date){
 if(expected?.version!==1||!/^[a-f0-9]{64}$/.test(expected.digest))return {status:'invalid' as const,diagnostics:[]};
 const fresh=await checkProposalLinkAuthorization(db,base,patch,now);
 if(fresh.status!=='ready_for_editor')return fresh;
 if(fresh.receipt.digest!==expected.digest)return {status:'hold' as const,diagnostics:fresh.diagnostics};
 return fresh;
}
