import { clinicPageHref, type ClinicLinkField } from '../clinic-links.ts';
import { evaluateClinicLink, type LinkReview, type LinkReviewDecision } from '../clinic-link-review.ts';

const fields=['web','facebook','instagram'] as const;
export type LinkSnapshot={slug:string;baseCommit:string;blobSha:string|null};
export type TrustedLinkReviewContext={
  // Supplied ONLY by a future authenticated server-side review repository,
  // not deserialized from a client or agent request body.
  snapshot:LinkSnapshot;
  reviews:readonly LinkReview[];
  retiredHrefs:Partial<Record<ClinicLinkField,readonly string[]>>;
  retiredHosts:Partial<Record<ClinicLinkField,readonly string[]>>;
  // Exact snapshot history, not a permanent cross-snapshot retirement.
  unresolvedNegativeHrefs?:Partial<Record<ClinicLinkField,readonly string[]>>;
  // The exact committed public cache for snapshot.baseCommit.
  linkzip:Readonly<Record<string,string>>;
};
export type ProposalLinkDiagnostic={
  field:ClinicLinkField;
  change:'unchanged'|'remove'|'replace';
  disposition:'preserve'|'allow_removal'|'ready_for_editor'|'hold';
  reason:LinkReviewDecision['reason']|'unchanged'|'explicit_removal'|'snapshot_mismatch'|'shortener_review_required'|'ambiguous_review'|'unresolved_negative_review';
};
const snapshotMatches=(a:LinkSnapshot,b:LinkSnapshot)=>a.slug===b.slug&&a.baseCommit===b.baseCommit&&a.blobSha===b.blobSha;
const own=(o:object,key:PropertyKey)=>Object.hasOwn(o,key);
const validSnapshot=(s:LinkSnapshot)=>/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.slug)&&/^[a-f0-9]{40}$/.test(s.baseCommit)&&(s.blobSha===null||/^[a-f0-9]{40}$/.test(s.blobSha));

/** Pure candidate for both admin/API and the future runner. It has no network,
 * D1 or Git write capability. current and snapshot come from trusted storage,
 * patch is untrusted; extra fields (including review metadata) have no effect.
 * Do not treat ready_for_editor as a publication or persistence authorization.
 * New destinations using a shortener require a separate alias review contract,
 * deliberately unsupported here. Legacy unchanged values are diagnostics only. */
export function diagnoseProposalLinks(snapshot:LinkSnapshot,current:Readonly<Record<string,unknown>>|null,
  patch:Readonly<Record<string,unknown>>,trusted:TrustedLinkReviewContext|null,now:Date){
  const snapshotValid=validSnapshot(snapshot)&&(snapshot.blobSha===null)===(current===null);
  const context=snapshotValid&&trusted&&snapshotMatches(snapshot,trusted.snapshot)?trusted:null;
  const diagnostics:ProposalLinkDiagnostic[]=fields.map(field=>{
    const before=current?.[field]??'';
    const proposed=own(patch,field)?patch[field]:before;
    const unchanged=proposed===before;
    const result=(change:ProposalLinkDiagnostic['change'],disposition:ProposalLinkDiagnostic['disposition'],reason:ProposalLinkDiagnostic['reason']):ProposalLinkDiagnostic=>({field,change,disposition,reason});
    if(!snapshotValid)return result(unchanged?'unchanged':'replace','hold','snapshot_mismatch');
    if(typeof proposed!=='string'||typeof before!=='string')return result(unchanged?'unchanged':'replace','hold','invalid_link');
    if(proposed==='')return unchanged?result('unchanged','preserve','unchanged'):result('remove','allow_removal','explicit_removal');
    const href=unchanged?clinicPageHref(field,proposed):proposed;
    const oldHref=clinicPageHref(field,before);
    const reviews=context?.reviews.filter(r=>r.slug===snapshot.slug&&r.field===field&&r.href===href)??[];
    if(reviews.length>1)return result(unchanged?'unchanged':'replace',unchanged?'preserve':'hold','ambiguous_review');
    const decision=evaluateClinicLink({slug:snapshot.slug,field,proposedHref:href,currentHref:oldHref,
      retiredHrefs:context?.retiredHrefs[field],retiredHosts:context?.retiredHosts[field],review:reviews[0]},now);
    if(decision.reason==='shortener_review_required')return result(unchanged?'unchanged':'replace','hold',decision.reason);
    if(unchanged&&href&&context?.unresolvedNegativeHrefs?.[field]?.includes(href)){
      const reason=['retired_link','unrelated_content','expired_domain','wrong_branch'].includes(decision.reason)
       ?decision.reason:'unresolved_negative_review';
      return result('unchanged','hold',reason);
    }
    if(unchanged)return result('unchanged','preserve',decision.reason==='matched_branch'?'unchanged':decision.reason);
    if(decision.action!=='ready_for_editor')return result('replace','hold',decision.reason);
    if(!context)return result('replace','hold','review_required');
    // Never validate the direct URL and then silently publish a different
    // cached short URL. Existing unchanged aliases are not re-certified.
    if(own(context.linkzip,proposed)&&context.linkzip[proposed]!==proposed)
      return result('replace','hold','shortener_review_required');
    return result('replace','ready_for_editor','matched_branch');
  });
  return {status:diagnostics.some(x=>x.disposition==='hold')?'hold' as const:'ready_for_editor' as const,diagnostics};
}
