import { z } from 'zod';
import { pilotSlugs } from './prepare-p1.ts';
import type { FetchGrant } from './reviewed-transport.ts';
import { MAX_REQUESTS_PER_CLINIC,parseReviewedUrl,sourcePlanIssues } from './request-plan.ts';

const sha=z.string().regex(/^[a-f0-9]{40}$/);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const slug=z.enum(pilotSlugs);
// Generated opaque references only; no names, numbers or private messages.
const ref=z.string().regex(/^review-[a-z]{8,48}$/);
const provenance=z.string().regex(/^src-[a-z]{8,24}$/);
const instant=z.iso.datetime({precision:0}).refine(v=>{
  const t=Date.parse(v);return Number.isFinite(t)&&new Date(t).toISOString().replace('.000Z','Z')===v;
});
const reviewedUrl=z.string().refine(raw=>parseReviewedUrl(raw)!==null);
const review=z.strictObject({reviewRef:ref,reviewedAt:instant,expiresAt:instant});
const source=z.strictObject({url:reviewedUrl,provenanceId:provenance,review:review,
  access:z.literal('approved'),reuse:z.enum(['public_fact','candidate_only']),
  robots:z.literal('reviewed_allowed'),terms:z.literal('reviewed_allowed')});
const identity=z.strictObject({review:review,provenanceId:provenance,
  signals:z.array(z.enum(['name','zone','address','branch_url'])).min(2).max(4),
  anchorSetSha256:digest});
const record=z.strictObject({slug,recordSha256:digest,identity,
  sources:z.array(source).max(MAX_REQUESTS_PER_CLINIC),disposition:z.enum(['acquire','abstain_no_permitted_source'])});
export const privatePilotSchema=z.strictObject({schemaVersion:z.literal(1),
  scope:z.literal('private-p1-preflight'),
  baselineCommit:sha,executionCommit:sha,catalogAnchorSha256:digest,
  environment:z.strictObject({review:review,egress:z.literal('reviewed_restricted'),secrets:z.literal('absent'),
    gitWrite:z.literal('disabled'),output:z.literal('private_only'),resume:z.literal('stop_on_restart')}),
  cases:z.array(record).length(6)});
export type PrivatePilot=z.output<typeof privatePilotSchema>;
type Snapshot={baselineCommit:string;executionCommit:string;catalogAnchorSha256:string;
  records:readonly {slug:string;recordSha256:string;anchorSetSha256:string}[]};
export type PreflightResult={status:'blocked'|'ready_for_operator_review';issues:string[]};
/** This is a consistency check, NOT approval or attestation verification.
 * The trusted operator must authenticate review references, environment and
 * anchor-set hashes externally. Never publish raw input or grants. No network. */
export function checkPilotPreflight(raw:unknown,snapshot:Snapshot,now:Date):PreflightResult{
  const parsed=privatePilotSchema.safeParse(raw);
  return parsed.success?evaluatePilotPlan(parsed.data,snapshot,now):{status:'blocked',issues:['invalid_private_manifest']};
}
function evaluatePilotPlan(m:PrivatePilot,snapshot:Snapshot,now:Date):PreflightResult{
  const issues=new Set<string>(),at=now.getTime();
  if(!Number.isFinite(at))return {status:'blocked',issues:['invalid_clock']};
  const validReview=(r:z.output<typeof review>)=>{
    const start=Date.parse(r.reviewedAt),end=Date.parse(r.expiresAt);
    return start<=at&&at<end&&end>start&&end-start<=30*86400000;
  };
  if(m.baselineCommit!==snapshot.baselineCommit||m.executionCommit!==snapshot.executionCommit||
     m.catalogAnchorSha256!==snapshot.catalogAnchorSha256)issues.add('snapshot_mismatch');
  if(!validReview(m.environment.review))issues.add('environment_review_invalid');
  const bySlug=new Map(snapshot.records.map(r=>[r.slug,r]));
  if(bySlug.size!==snapshot.records.length||bySlug.size!==6||new Set(m.cases.map(c=>c.slug)).size!==6)issues.add('invalid_sample');
  for(const issue of sourcePlanIssues(m.cases.flatMap(c=>c.sources.map(s=>s.url))))issues.add(issue);
  const allRefs=new Set<string>();
  const uniqueRef=(r:string)=>{if(allRefs.has(r))issues.add('duplicate_review_reference');allRefs.add(r);};
  uniqueRef(m.environment.review.reviewRef);
  for(const c of m.cases){
    const base=bySlug.get(c.slug);
    if(!base||base.recordSha256!==c.recordSha256||base.anchorSetSha256!==c.identity.anchorSetSha256)issues.add('record_or_anchor_changed');
    if(!validReview(c.identity.review))issues.add('identity_review_invalid');
    uniqueRef(c.identity.review.reviewRef);
    const signals=new Set(c.identity.signals);
    if(signals.size!==c.identity.signals.length||signals.size<2||(!signals.has('address')&&!signals.has('branch_url')))issues.add('insufficient_identity_anchors');
    if((c.disposition==='acquire')!==Boolean(c.sources.length))issues.add('source_disposition_mismatch');
    for(const s of c.sources){
      uniqueRef(s.review.reviewRef);
      if(!validReview(s.review))issues.add('source_review_invalid');
      if(s.provenanceId===c.identity.provenanceId)issues.add('circular_identity_provenance');
      if(Date.parse(s.review.expiresAt)>Date.parse(c.identity.review.expiresAt)||
         Date.parse(s.review.expiresAt)>Date.parse(m.environment.review.expiresAt))issues.add('source_outlives_review');
    }
  }
  return {status:issues.size?'blocked':'ready_for_operator_review',issues:[...issues].sort()};
}
// Only for an authenticated private operator after successful consistency
// checking and independent approval; not exported as a network entry point.
export function plannedGrants(raw:unknown,snapshot:Snapshot,now:Date):FetchGrant[]{
  const parsed=privatePilotSchema.safeParse(raw);
  if(!parsed.success||evaluatePilotPlan(parsed.data,snapshot,now).status!=='ready_for_operator_review')throw Error('preflight_blocked');
  const manifest=parsed.data;
  return manifest.cases.flatMap(c=>c.sources.map(s=>({url:s.url,target:c.slug,provenanceId:s.provenanceId,
    expiresAt:s.review.expiresAt,reviewRef:s.review.reviewRef,access:s.access,reuse:s.reuse})));
}
