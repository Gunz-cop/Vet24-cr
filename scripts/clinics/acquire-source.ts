import {extractStructuredSchedule} from './structured-schedule.ts';
import type {ScheduleObservation} from './schedule-candidate-review.ts';
import { HostCooldowns } from './host-cooldowns.ts';
import { MAX_REQUESTS_PER_CLINIC } from './request-plan.ts';
import { AcquisitionFailure, type AcquisitionFailureCode } from './acquisition-errors.ts';
import { extractHtml, parseStructuredJson } from './html-jsonld.ts';
import { canonicalFieldValue, fieldComparisonKey } from './field-values.ts';
import {extractAdditionalContacts,type AdditionalContact,type AdditionalContactCapture} from './additional-contact-review.ts';
import {identityCandidateFields,identityAnchorKey,type IdentityCandidateCapture} from './identity-candidate-review.ts';
import {extractGeoPoint,isGoogleSourceHost,near,type GeoPoint,type LocationCapture} from './location-candidate-review.ts';
import { resolveBranchIdentity, type BranchAnchor, type SourceIdentity, type IdentityResult } from './branch-identity.ts';

/** No live transport is bundled. The transport must enforce DNS/IP policy,
 * redirect prohibition, streaming byte limits and cancellation at the socket.
 * This module only handles bounded, already retrieved structured documents. */
export type SourceRequest={ id:string; url:string; provenanceId:string; reuse:'public_fact'|'candidate_only' };
export type TransportResponse={ status:number; finalUrl:string; contentType:string; body:Uint8Array; retryAfter?:string };
export type SourceTransport=(url:string, options:{
  signal:AbortSignal; maxBytes:number; redirect:'error';
  scope?: Pick<SourceRequest, 'provenanceId' | 'reuse'> & { target: string };
})=>Promise<TransportResponse>;
export const limits={maxBytes:262144,maxRequests:MAX_REQUESTS_PER_CLINIC,timeoutMs:5000,maxNodes:128,abortDrainMs:250} as const;
export type AcquisitionRun={transportStalled:boolean};
type Code=AcquisitionFailureCode|'transport_stalled'|'cancelled'|'available'|'invalid_request'|'redirect'|'inaccessible'|'rate_limited'|'temporary_failure'|'oversized'|'unsupported_content'|'invalid_document'|'identity_unresolved'|'candidate_only'|'no_entity';
type SocialCandidate={field:'facebook'|'instagram';value:string};
type ContactCandidate={field:'telefono1';value:string};
export type TargetPhoneConcern='conflict'|'unresolved';
export type AcquisitionResult={targetPhoneConcern?:TargetPhoneConcern;id:string;code:Code;retryAt:string|null;identity:IdentityResult|null;observed:SourceIdentity|null;contacts:ContactCandidate[];socials:SocialCandidate[]};
const empty=(id:string,code:Code,retryAt:string|null=null):AcquisitionResult=>({id,code,retryAt,identity:null,observed:null,contacts:[],socials:[]});
const object=(x:unknown):x is Record<string,unknown>=>x!==null && typeof x==='object' && !Array.isArray(x);
const text=(x:unknown):string|undefined=>typeof x==='string'&&x.length<=500&&x.trim()?x.trim():undefined;
const urlSafe=(v:string):boolean=>{
  if(v.length>2048||/[\s\\]/.test(v))return false;
  try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.hostname.includes('.')&&!/^[\d.]+$/.test(u.hostname)&&!/\.(?:local|localhost|internal|test|invalid)$/.test(u.hostname);}catch{return false;}
};
function retryAt(header: string | undefined, now: Date): string | null {
  if (!header || header.length > 128) return null;
  const value = header.trim();
  const time = now.getTime();
  let at: number;
  if (/^\d+$/.test(value)) {
    at = time + Number(value) * 1000;
  } else {
    at = Date.parse(value);
    // Reject non-HTTP formats, invalid calendar dates, weekday mismatches and duplicates.
    if (!Number.isFinite(at) || new Date(at).toUTCString() !== value) return null;
  }
  return Number.isFinite(at) && Math.abs(at) <= 8.64e15
    ? new Date(Math.max(at, time)).toISOString() : null;
}
type Entity={observed:SourceIdentity;contacts:ContactCandidate[];socials:SocialCandidate[];additionalContacts?:AdditionalContact[];geo?:GeoPoint;scheduleEntity?:Record<string,unknown>};
function entities(documents: readonly unknown[],captureAdditional=false,captureSchedule=false):Entity[]{
  // Never resolve @context, @id or remote references; no concatenation across nodes.
  const queue:unknown[]=[...documents];
  const out:Entity[]=[];
  let visited=0;
  while(queue.length){
    if(++visited>limits.maxNodes||queue.length>limits.maxNodes)throw new Error('node_limit');
    const x=queue.shift();
    const children = Array.isArray(x) ? x : object(x) && Array.isArray(x['@graph']) ? x['@graph'] : [];
    if (visited + queue.length + children.length > limits.maxNodes) throw Error('node_limit');
    queue.push(...children);
    if (!object(x)) continue;
    const types=Array.isArray(x['@type'])?x['@type']:[x['@type']];
    if(!types.some(t=>typeof t==='string'&&['VeterinaryCare','https://schema.org/VeterinaryCare','http://schema.org/VeterinaryCare'].includes(t)))continue;
    const a=object(x.address)?x.address:null;
    const phone=canonicalFieldValue('telefono1',x.telephone);
    const observed:SourceIdentity={name:text(x.name),zone:text(a?.addressLocality),address:text(a?.streetAddress),
      phones:phone?[phone]:[],branchUrl:text(x.url),region:text(a?.addressRegion)};
    const geo=extractGeoPoint(x.geo);
    const sameAs = typeof x.sameAs === 'string' ? [x.sameAs] : Array.isArray(x.sameAs) ? x.sameAs.slice(0, 32) : [];
    const socials = socialCandidates(sameAs);
    // The declared telephone has no emergency role; it is only an ordinary contact candidate.
    out.push({observed,contacts:phone?[{field:'telefono1',value:phone}]:[],socials,
      ...(geo?{geo}:{}),
      ...(captureSchedule?{scheduleEntity:x}:{}),
      ...(captureAdditional?{additionalContacts:extractAdditionalContacts(x.contactPoint)}:{})});
  }
  return out;
}
function socialCandidates(values: readonly unknown[]): SocialCandidate[] {
  const candidates: SocialCandidate[] = [];
  for (const value of values) {
    if (typeof value !== 'string' || !/^https:\/\//i.test(value) || !urlSafe(value)) continue;
    const url = new URL(value);
    for (const field of ['facebook', 'instagram'] as const) {
      const normalized = canonicalFieldValue(field, value);
      // Require a profile-shaped path. Discard user-supplied query data except Facebook profile IDs.
      const profileId = field === 'facebook' && url.pathname === '/profile.php' && /^\?id=\d{1,24}$/.test(url.search);
      const reserved = /^\/(?:about|accounts|challenge|developers|direct|explore|help|legal|login|p|privacy|reel|reels|stories|terms|watch|profile\.php)\/?$/i.test(url.pathname);
      if (!normalized || (!profileId && (reserved || url.search || !/^\/[a-z0-9._-]+\/?$/i.test(url.pathname)))) continue;
      if (!candidates.some(s => s.field === field && fieldComparisonKey(field,s.value) === fieldComparisonKey(field,normalized))) candidates.push({ field, value: normalized });
    }
  }
  return candidates.filter(candidate => candidates.filter(other => other.field === candidate.field).length === 1);
}

const secondaryKeys=(e:Entity)=>new Set([...e.contacts.map(c=>'tel:'+c.value),...(e.observed.phones??[]).map(p=>'tel:'+p),
  ...e.socials.map(c=>c.field+':'+(fieldComparisonKey(c.field,c.value)??c.value)),...(e.additionalContacts??[]).map(c=>'extra:'+c.value)]);
/** True when another node of the same document, resolving to another catalog sede, shares a
 * secondary signal (phone, social profile, extra contact or a point within tolerance) with `accepted`. */
function hybridWithOtherSede(accepted:Entity,found:readonly Entity[],target:string,catalog:readonly BranchAnchor[]):boolean{
  const mine=secondaryKeys(accepted);
  return found.some(other=>other!==accepted&&catalog.some(b=>b.slug!==target&&resolveBranchIdentity(b.slug,catalog,other.observed).status==='matched')&&
    ([...secondaryKeys(other)].some(k=>mine.has(k))||(accepted.geo!==undefined&&other.geo!==undefined&&near(accepted.geo,other.geo))));
}
const safeId = (id: string) => /^[a-zA-Z0-9_-]{1,32}$/.test(id) ? id : '';
function validRequest(request: SourceRequest, allowedUrls: ReadonlySet<string>, now: Date): boolean {
  return Number.isFinite(now.getTime()) && urlSafe(request.url) && allowedUrls.has(request.url) &&
    Boolean(safeId(request.id) && safeId(request.provenanceId)) &&
    (request.reuse === 'public_fact' || request.reuse === 'candidate_only');
}

export async function acquireSource(request:SourceRequest,target:string,catalog:readonly BranchAnchor[],
  allowedUrls:ReadonlySet<string>,transport:SourceTransport,now:Date,signal?:AbortSignal,completionClock:()=>Date=()=>now,capture?:IdentityCandidateCapture,additionalCapture?:AdditionalContactCapture,
  run:AcquisitionRun={transportStalled:false},geoCapture?:LocationCapture,scheduleCapture?:(observation:ScheduleObservation)=>void):Promise<AcquisitionResult>{
  if (!validRequest(request, allowedUrls, now)) return empty(safeId(request.id), 'invalid_request');
  if (signal?.aborted) return empty(request.id, 'cancelled');
  if (run.transportStalled) return empty(request.id,'transport_stalled');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, limits.timeoutMs);
  let r: TransportResponse;
  let settled=false;
  const pending=Promise.resolve().then(() => {
    controller.signal.throwIfAborted();
    return transport(request.url, { signal: controller.signal, maxBytes: limits.maxBytes, redirect: 'error',
      scope: {target, provenanceId:request.provenanceId, reuse:request.reuse} });
  });
  // Observe both outcomes, even after a timeout, so a late rejection is consumed.
  const drained=pending.then(()=>{settled=true;},()=>{settled=true;});
  try {
    const interrupted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    r = await Promise.race([interrupted,pending]);
  } catch (error) {
    if(controller.signal.aborted&&!settled){
      let grace:ReturnType<typeof setTimeout>|undefined;
      try{
        await Promise.race([drained,new Promise<void>(resolve=>{grace=setTimeout(resolve,limits.abortDrainMs);})]);
      }finally{clearTimeout(grace);}
      // Stop this entire run rather than issue another request beside a
      // nonconforming transport. A late settlement never reopens this run.
      if(!settled){run.transportStalled=true;return empty(request.id,signal?.aborted?'cancelled':'transport_stalled');}
    }
    const code = signal?.aborted ? 'cancelled' : error instanceof AcquisitionFailure ? error.code : 'temporary_failure';
    return empty(request.id, code);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
  if (signal?.aborted) return empty(request.id, 'cancelled');
  if(r.finalUrl!==request.url||(r.status>=300&&r.status<400))return empty(request.id,'redirect');
  if(r.status===429)return empty(request.id,'rate_limited',retryAt(r.retryAfter,completionClock()));
  if(r.status===408||r.status===425||(r.status>=500&&r.status<=599))return empty(request.id,'temporary_failure',retryAt(r.retryAfter,completionClock()));
  if(r.status!==200)return empty(request.id,'inaccessible');
  if(!(r.body instanceof Uint8Array)||r.body.byteLength>limits.maxBytes)return empty(request.id,'oversized');
  const mime=r.contentType.split(';')[0].trim().toLowerCase();
  if(!['application/ld+json','application/json','text/html'].includes(mime))return empty(request.id,'unsupported_content');
  let found:Entity[];
  try{
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(r.body);
    if (mime === 'text/html') {
      const { documents, contactBlock } = extractHtml(decoded);
      found = entities(documents,Boolean(additionalCapture),Boolean(scheduleCapture));
      const anchor = catalog.find(branch => branch.slug === target && branch.branchUrls.includes(request.url));
      if (!documents.length && contactBlock && anchor && contactBlock.addresses.length === 1 && contactBlock.addresses[0] === anchor.address) {
        const phones = [...new Set(contactBlock.links.filter(link => /^tel:/i.test(link))
          .map(link => canonicalFieldValue('telefono1', link.slice(4))).filter((phone): phone is string => phone !== null))];
        found = [{
          observed: { address: anchor.address, branchUrl: request.url, phones },
          contacts: phones.length === 1 ? [{ field: 'telefono1', value: phones[0] }] : [],
          socials: socialCandidates(contactBlock.links),
        }];
      }
    } else {
      found = entities([parseStructuredJson(decoded)],Boolean(additionalCapture),Boolean(scheduleCapture));
    }

  }
  catch{return empty(request.id,'invalid_document');}
  if(!found.length)return empty(request.id,'no_entity');
  const retrievedIdentity = resolveBranchIdentity(target, catalog, { branchUrl: request.url });
  if (retrievedIdentity.status === 'mismatch') return empty(request.id, 'identity_unresolved');

  const evaluated=found.map(e=>({e,identity:resolveBranchIdentity(target,catalog,e.observed)}));
  const matched = evaluated.filter(({ e, identity }) => identity.status === 'matched' &&
    (e.observed.branchUrl === request.url ||
      resolveBranchIdentity(target, catalog, { ...e.observed, branchUrl: undefined }).status === 'matched'));
  // A rejected node may still contain a plausible claim about this branch.
  // Assess association without using its phone or a self-asserted off-page URL.
  // This is a veto signal, not an identity match or a usable observation.
  // Never export phones/identity from rejected nodes.
  const plausible=found.filter(e=>{
    const association=resolveBranchIdentity(target,catalog,{...e.observed,phones:undefined,
      branchUrl:e.observed.branchUrl===request.url?request.url:undefined});
    return association.status==='matched'||(association.conflictingSlugs.length===0&&
      (association.signals.includes('address')||association.signals.includes('branch_url')||association.signals.length>=2));
  });
  const acceptedEntity=matched.length===1?matched[0].e:null;
  // H34 (H33-06): a node may resolve to the target by name/address/URL while carrying another
  // sede's secondary signals. The catalog has no sameAs or geo per sede, so they cannot be checked
  // against it; what CAN be seen is the same document attributing the same phone, profile, extra
  // contact or point to a node that resolves to ANOTHER catalog sede. Then the source abstains:
  // nothing secondary (or the branch URL) from it is offered for the target.
  if(acceptedEntity&&hybridWithOtherSede(acceptedEntity,found,target,catalog))
    return {...empty(request.id,'identity_unresolved'),...(request.reuse==='public_fact'?{targetPhoneConcern:'unresolved' as const}:{})};
  const acceptedPhones=new Set(acceptedEntity?.contacts.map(c=>c.value)??[]);
  const plausiblePhones=new Set(plausible.flatMap(e=>e.observed.phones??[]));
  const rejectedClaims=plausible.some(e=>e!==acceptedEntity&&(e.observed.phones??[]).some(phone=>!acceptedPhones.has(phone)));
  const acceptedAmbiguity=acceptedEntity!==null&&(acceptedEntity.observed.phones??[]).some(phone=>!acceptedPhones.has(phone));
  const competing=new Set([...acceptedPhones,...plausiblePhones]);
  const concern:TargetPhoneConcern|undefined=request.reuse!=='public_fact'?undefined:
    competing.size>1&&(rejectedClaims||acceptedAmbiguity)?'conflict':
    rejectedClaims||acceptedAmbiguity?'unresolved':undefined;
  const concernOnly=concern?{targetPhoneConcern:concern}:{};
  // Multiple matching entities may carry contradictory contacts. Do not merge them.
  if(matched.length!==1)return {...empty(request.id,'identity_unresolved'),...concernOnly};
  const {e,identity}=matched[0];
  if(request.reuse==='candidate_only')return {...empty(request.id,'candidate_only'),identity};
  const anchor = catalog.find(branch => branch.slug === target)!;
  const observed: SourceIdentity = {
    name: identity.signals.includes('name') ? anchor.name : undefined,
    zone: identity.signals.includes('zone') ? anchor.zone : undefined,
    address: identity.signals.includes('address') ? anchor.address : undefined,
    branchUrl: e.observed.branchUrl === request.url && identity.signals.includes('branch_url') ? request.url : undefined,
    phones: e.contacts.map(contact => contact.value),
  };
  // Capture bounded texts only on explicit opt-in, after unique entity match
  // and public_fact permission. Never attach them to acquisition diagnostics.
  if(capture)for(const field of identityCandidateFields){
    if(!capture.fields.includes(field))continue;
    const value=canonicalFieldValue(field,e.observed[identityAnchorKey[field]]);
    if(value!==null)capture.accept({sourceId:request.id,field,value});
  }
  if(additionalCapture)for(const c of e.additionalContacts??[]){
    if(additionalCapture.fields.includes(c.field))additionalCapture.accept({...c,sourceId:request.id});
  }
  // Explicit GeoCoordinates of the uniquely matched entity only; never from a Google property.
  if(geoCapture&&e.geo&&!isGoogleSourceHost(new URL(request.url).hostname))geoCapture.accept({...e.geo,sourceId:request.id});
  if(scheduleCapture&&e.scheduleEntity){
    const independent=resolveBranchIdentity(target,catalog,{...e.observed,phones:undefined,
      branchUrl:e.observed.branchUrl===request.url?request.url:undefined});
    if(independent.status==='matched'){
      for(const observation of extractStructuredSchedule(e.scheduleEntity,request.id,now.toISOString()))scheduleCapture(observation);
    }
  }
  return {id:request.id,code:'available',retryAt:null,identity,observed,contacts:e.contacts,socials:e.socials,...concernOnly};
}
/** Serial bounded requests. No immediate retry, redirects or crawling. A rate
 * limit or server retry hint defers later requests to the same host this run. */
export async function acquireBatch(requests:readonly SourceRequest[],target:string,catalog:readonly BranchAnchor[],
  allowedUrls:ReadonlySet<string>,transport:SourceTransport,now:Date,signal?:AbortSignal,cooldowns:HostCooldowns=new HostCooldowns(),clock:()=>Date=()=>now,capture?:IdentityCandidateCapture,additionalCapture?:AdditionalContactCapture,
  run:AcquisitionRun={transportStalled:false},geoCapture?:LocationCapture,scheduleCapture?:(observation:ScheduleObservation)=>void):Promise<AcquisitionResult[]>{
  if(requests.length>limits.maxRequests||new Set(requests.map(r=>r.id)).size!==requests.length)throw new Error('request_budget_or_duplicate');
  const results:AcquisitionResult[]=[];
  for(const request of requests){
    if (!validRequest(request, allowedUrls, now)) {
      results.push(empty(safeId(request.id), 'invalid_request'));
      continue;
    }
    if (signal?.aborted) {
      results.push(empty(request.id, 'cancelled'));
      continue;
    }
    if(run.transportStalled){results.push(empty(request.id,'transport_stalled'));continue;}
    const startedAt=clock();
    const pause = cooldowns.get(request.url,startedAt);
    if (pause) {
      results.push(empty(request.id, pause.code, pause.retryAt));
      continue;
    }
    const r=await acquireSource(request,target,catalog,allowedUrls,transport,startedAt,signal,clock,capture,additionalCapture,run,geoCapture,scheduleCapture);
    if(r.code==='rate_limited'||r.code==='temporary_failure') {
      const pause=cooldowns.defer(request.url,r.code,r.retryAt,clock());
      results.push({...r,retryAt:pause.retryAt});
    } else results.push(r);
  }
  return results;
}
