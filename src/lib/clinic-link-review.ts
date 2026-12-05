import { normalizeClinicLink, type ClinicLinkField } from './clinic-links.ts';
import {isKnownShortenerHref} from './known-shortener.ts';

export type LinkFinding = 'matched_branch'|'redirect'|'unrelated_content'|'expired_domain'|'wrong_branch'|'unavailable'|'ambiguous';
export type LinkReview = {
  slug:string; field:ClinicLinkField;
  // Exact public href to be checked, not an arbitrary search result.
  href:string; finalHref?:string;
  finding:LinkFinding; authority:'automated_candidate'|'editor_reviewed';
  observedAt:string; expiresAt:string; reviewRef:string;
};
export type LinkReviewInput = {
  slug:string; field:ClinicLinkField; proposedHref:string|null; currentHref:string|null;
  retiredHrefs?:readonly string[];
  // Explicit reviewed domain retirements. Never infer from arbitrary failure.
  retiredHosts?:readonly string[];
  review?:LinkReview|null;
};
export type LinkReviewDecision = {
  action:'omit'|'hold'|'ready_for_editor'|'propose_remove';
  reason:'no_link'|'invalid_link'|'retired_link'|'review_required'|'review_stale'|
    'redirect_review'|'shortener_review_required'|'unrelated_content'|'expired_domain'|'wrong_branch'|'unavailable'|'ambiguous'|'matched_branch';
};
/** This is a pure editorial decision, not an SSRF filter or network client.
 * The caller must obtain an independently reviewed finding using the approved
 * private acquisition environment, never from arbitrary panel input. */
export function parsedClinicReviewHref(field:ClinicLinkField,raw:string):URL|null {
  if(raw.length>2048||!/^https:\/\//.test(raw)||/[\s\\]/.test(raw)||!normalizeClinicLink(field,raw))return null;
  try {
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)||
      /\.(?:local|localhost|internal|invalid|test|example|onion|arpa)$/.test(u.hostname))return null;
    // Pilot policy: no query strings except an explicit Facebook profile ID.
    if(raw.includes('?')&&!(field==='facebook'&&u.pathname==='/profile.php'&&/^\?id=\d{1,24}$/.test(u.search)))return null;
    if(field!=='web'&&/^\/(?:share|sharer|share\.php|dialog)(?:\/|$)/i.test(u.pathname))return null;
    return u;
  }catch{return null;}
}
const hostKey=(host:string)=>host.toLowerCase().replace(/^www\./,'').replace(/\.$/,'');
const iso=(v:string):number=>{
  const t=Date.parse(v);
  if(!Number.isFinite(t)||new Date(t).toISOString().replace('.000Z','Z')!==v)return NaN;
  return t;
};
export function evaluateClinicLink(input:LinkReviewInput,now:Date):LinkReviewDecision{
  const out=(action:LinkReviewDecision['action'],reason:LinkReviewDecision['reason']):LinkReviewDecision=>({action,reason});
  const raw=input.proposedHref;
  if(raw===null||raw==='')return out('omit','no_link');
  if(isKnownShortenerHref(raw))return out('hold','shortener_review_required');
  const u=parsedClinicReviewHref(input.field,raw);
  if(!u)return out('hold','invalid_link');
  const current=input.currentHref===raw;
  const retired=(input.retiredHrefs??[]).some(v=>parsedClinicReviewHref(input.field,v)?.href===u.href)||
    (input.retiredHosts??[]).some(h=>hostKey(h)===hostKey(u.hostname));
  // An explicit retirement always needs a separate reviewed reinstatement,
  // even if an apparently healthy page is rediscovered.
  if(retired)return out(current?'propose_remove':'hold','retired_link');
  const r=input.review;
  if(!r||r.slug!==input.slug||r.field!==input.field||r.href!==raw||
    !/^review-[a-z]{8,48}$/.test(r.reviewRef))return out('hold','review_required');
  const at=now.getTime(),seen=iso(r.observedAt),expires=iso(r.expiresAt);
  if(!Number.isFinite(at)||!(seen<=at&&at<expires&&expires-seen<=30*86400000))return out('hold','review_stale');
  // Any different destination needs a fresh independent review of that exact
  // URL, even a same-host path. Never follow/replace it here.
  if(r.finding==='redirect'||(r.finalHref!==undefined&&r.finalHref!==raw&&r.finding==='matched_branch'))return out('hold','redirect_review');
  if(r.finding==='unrelated_content'||r.finding==='expired_domain'||r.finding==='wrong_branch'){
    return out(current&&r.authority==='editor_reviewed'?'propose_remove':'hold',r.finding);
  }
  if(r.finding==='unavailable'||r.finding==='ambiguous')return out('hold',r.finding);
  if(r.finding==='matched_branch'&&r.authority==='editor_reviewed'&&r.finalHref===raw)return out('ready_for_editor','matched_branch');
  return out('hold','review_required');
}
