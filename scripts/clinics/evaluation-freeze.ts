import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {pilotSlugs} from './prepare-p1.ts';

/** Synthetic selection only. A caller may inject a key for holdout
 * commitments and manifest authentication. Selection remains reproducible.
 *
 * H34 (H33-04), schema 3:
 * - the pool is committed (`poolCommitment`: slugs and strata, the only inputs of the
 *   ranking) and the manifest carries that digest;
 * - `verifyFreeze` RE-DERIVES the selection from the committed pool and the revealed
 *   seed, so a hand-picked sample with a borrowed seed fingerprint no longer verifies;
 * - every digest has its own domain label (seed, pool, rank, reference, manifest);
 * - a key must be exactly 32 bytes and not degenerate (constant or low-diversity bytes).
 * What this does NOT prove: that the pool was committed before the seed was known, that
 * the seed was not chosen among many (grinding) or that it has any entropy. Those need an
 * external timestamp/beacon and key custody (H-11, operation). Integrity of the manifest
 * is not honesty of the selection.
 *
 * H36 (H35-01), schema 4: the committed pool is BOUND to the catalog. A schema-3 verifier only
 * checked that the evidence pool matched the manifest's commitment, so a hand-picked subset,
 * committed as "the pool", verified as `derived` against the full catalog. Now:
 * - the manifest commits to the eligible catalog at freeze time (`catalogCommitment`) and to
 *   the AUTHORIZED exclusions (slug, stratum and a fixed reason, at most 10 % of the catalog),
 *   all under the manifest MAC; pool = catalog − exclusions;
 * - `verifyFreeze` requires pool = eligible(current) − exclusions (`poolBinding`):
 *   `catalog` / `catalog_with_authorized_exclusions` verify; a difference the caller declares
 *   exactly (`evidence.drift`) is `explicit_drift` (reported and counted, never ok); any other
 *   difference is `unbound` → `pool_not_catalog` (manipulation or undeclared drift).
 * Authorization of an exclusion is the key holder's signature, not a proof that it was decided
 * before the seed was known. */
export const FREEZE_SCHEMA=4;
export const FREEZE_DOMAINS={seed:'vet24:freeze:seed:v3',pool:'vet24:freeze:pool:v3',rank:'vet24:freeze:rank:v3',
 reference:'vet24:freeze:reference:v3',publicReference:'vet24:freeze:public-reference:v3',manifest:'vet24:freeze:manifest:v3'} as const;
export const FREEZE_KEY_BYTES=32;
export type FreezeKey=Uint8Array;
export const SAMPLE_SIZE=42,PER_STRATUM=21,MIN_HOLDOUT=14;
export type Stratum='historical_flag'|'control';
export type Candidate={slug:string;stratum:Stratum;reference:Readonly<Record<string,string|number|boolean|null>>};
/** Fixed reasons only: an exclusion never carries free text. */
export const exclusionReasons=['closed','duplicate','out_of_scope','consent_withdrawn'] as const;
export type FreezeExclusion={slug:string;stratum:Stratum;reason:typeof exclusionReasons[number]};
/** At most this fraction of the eligible catalog may be excluded (floor). */
export const MAX_EXCLUDED_FRACTION=0.1;
export const maxExclusions=(eligible:number)=>Math.floor(eligible*MAX_EXCLUDED_FRACTION);
export type FrozenEntry={slug:string;stratum:Stratum;holdout:boolean;fingerprint:string;
 /** Present only for non-holdout entries. Holdout references are omitted. */
 reference?:Readonly<Record<string,string|number|boolean|null>>};
export type FreezeManifest={
 schemaVersion:typeof FREEZE_SCHEMA;commitment:'sha256'|'hmac-sha256';scope:'synthetic-freeze-mechanism';
 selection:{seedFingerprint:string;poolCommitment:string;catalogCommitment:string;exclusions:FreezeExclusion[];perStratum:number;holdoutCount:number;excluded:'tuning_sedes';
  /** The seed is supplied by the caller: its entropy and the absence of grinding are not demonstrated. */
  seedSource:'caller_supplied_unverified'};
 entries:FrozenEntry[];manifestFingerprint:string;
 metrics:{syntheticReference:'computed_on_synthetic_fixtures_only';realPrecision:'not_evaluated';realRecall:'not_evaluated'};
};
const domainSha=(domain:string,text:string)=>createHash('sha256').update(domain+'\0').update(text).digest('hex');
// Canonical JSON: sorted keys, only finite numbers, no undefined.
export function canonical(value:unknown):string{
 if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'){if(!Number.isFinite(value))throw Error('invalid_reference');return JSON.stringify(value);}
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical((value as Record<string,unknown>)[k])).join(',')+'}';
 throw Error('invalid_reference');
}
export const fingerprintReference=(slug:string,reference:Candidate['reference'])=>domainSha(FREEZE_DOMAINS.publicReference,canonical({slug,reference}));
const rank=(slug:string,seed:string)=>domainSha(FREEZE_DOMAINS.rank,seed+'\0'+slug);
export const seedFingerprint=(seed:string)=>domainSha(FREEZE_DOMAINS.seed,seed);
const tuning=new Set<string>(pilotSlugs);
const SLUG=/^[a-z0-9][a-z0-9-]{0,99}$/;

const strata=['historical_flag','control'] as const;
const hex=/^[a-f0-9]{64}$/;
/** Exactly 32 bytes and not degenerate. A heuristic floor (at least 16 distinct byte values,
 * which random keys exceed with overwhelming probability), never a proof of entropy. */
export const validKey=(key:unknown):key is FreezeKey=>key instanceof Uint8Array&&key.byteLength===FREEZE_KEY_BYTES&&new Set(key).size>=16;
const mac=(key:FreezeKey,domain:string,value:unknown)=>createHmac('sha256',key).update(domain+'\0').update(canonical(value)).digest('hex');
const equalDigest=(a:string,b:string)=>hex.test(a)&&hex.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const validReference=(ref:unknown):ref is Candidate['reference']=>ref!==null&&typeof ref==='object'&&
 [Object.prototype,null].includes(Object.getPrototypeOf(ref))&&Object.values(ref).every(v=>v===null||
 typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)));
const validCandidate=(c:Candidate)=>c&&typeof c.slug==='string'&&SLUG.test(c.slug)&&strata.includes(c.stratum)&&validReference(c.reference);
function entryFingerprint(e:Pick<FrozenEntry,'slug'|'stratum'|'holdout'>,reference:Candidate['reference'],seedFp:string,key?:FreezeKey){
 return key&&e.holdout?mac(key,FREEZE_DOMAINS.reference,{slug:e.slug,stratum:e.stratum,seedFingerprint:seedFp,reference}):fingerprintReference(e.slug,reference);
}
function manifestFingerprint(m:Omit<FreezeManifest,'manifestFingerprint'>,key?:FreezeKey){
 return key?mac(key,FREEZE_DOMAINS.manifest,m):domainSha(FREEZE_DOMAINS.manifest,canonical(m));
}
/** Commitment to the pool: every eligible candidate's slug and stratum (the ranking inputs), order-free.
 * References are not part of it, so the commitment reveals nothing about holdout values. */
export function poolCommitment(candidates:readonly Candidate[]):string{
 const seen=new Set<string>();
 for(const c of candidates){if(!validCandidate(c)||seen.has(c.slug))throw Error('invalid_candidate');seen.add(c.slug);}
 // Tuning sedes never count as candidates, so they are outside the commitment too.
 return domainSha(FREEZE_DOMAINS.pool,canonical(candidates.filter(c=>!tuning.has(c.slug)).map(c=>[c.slug,c.stratum]).sort((a,b)=>a[0]<b[0]?-1:1)));
}
function validExclusions(raw:unknown,eligible:readonly Candidate[]):raw is FreezeExclusion[]{
 if(!Array.isArray(raw)||raw.length>maxExclusions(eligible.length))return false;
 const bySlug=new Map(eligible.map(c=>[c.slug,c])),seen=new Set<string>();
 return raw.every(x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===3&&typeof x.slug==='string'&&
  !seen.has(x.slug)&&(seen.add(x.slug),true)&&bySlug.get(x.slug)?.stratum===x.stratum&&(exclusionReasons as readonly string[]).includes(x.reason));
}
const sortedExclusions=(list:readonly FreezeExclusion[])=>list.map(x=>({slug:x.slug,stratum:x.stratum,reason:x.reason})).sort((a,b)=>a.slug<b.slug?-1:1);
/** Ranks a pool by SHA-256(seed + slug) inside each stratum and marks the last
 * `holdoutPerStratum` of each stratum's selection as holdout (stratified). */
function select(pool:readonly Candidate[],seed:string,holdoutPerStratum:number){
 const pick=(stratum:Stratum)=>{
  const ranked=pool.filter(c=>c.stratum===stratum).sort((a,b)=>rank(a.slug,seed)<rank(b.slug,seed)?-1:1);
  if(ranked.length<PER_STRATUM)throw Error('insufficient_candidates:'+stratum);
  return ranked.slice(0,PER_STRATUM);
 };
 return strata.flatMap(stratum=>pick(stratum).map((c,i)=>({c,stratum,holdout:i>=PER_STRATUM-holdoutPerStratum})));
}
/** Deterministic: the same catalog, exclusions and seed always give the same manifest.
 * `candidates` is the WHOLE catalog; `exclusions` are the authorized removals (H35-01). */
export function freezeEvaluationSet(candidates:readonly Candidate[],seed:string,holdoutPerStratum:number=PER_STRATUM/3,key?:FreezeKey,committedPool?:string,
 exclusions:readonly FreezeExclusion[]=[]):FreezeManifest{
 if(key!==undefined&&!validKey(key))throw Error('invalid_key');
 if(typeof seed!=='string'||seed.length<8||seed.length>64)throw Error('invalid_seed');
 if(!Number.isInteger(holdoutPerStratum)||holdoutPerStratum*2<MIN_HOLDOUT||holdoutPerStratum>PER_STRATUM)throw Error('holdout_too_small');
 const seen=new Set<string>();
 for(const c of candidates){
  if(!validCandidate(c)||seen.has(c.slug))throw Error('invalid_candidate');
  seen.add(c.slug);
 }
 // Tuning sedes are removed before ranking: they can never be sampled, never shift the ranking, and never count as a candidate.
 const eligible=candidates.filter(c=>!tuning.has(c.slug));
 if(!validExclusions(exclusions,eligible))throw Error('invalid_exclusions');
 const excluded=new Set(exclusions.map(x=>x.slug));
 const poolCandidates=eligible.filter(c=>!excluded.has(c.slug));
 const pool=poolCommitment(poolCandidates);
 if(committedPool!==undefined&&committedPool!==pool)throw Error('pool_commitment_mismatch');
 const seedFp=seedFingerprint(seed);
 const entries:FrozenEntry[]=select(poolCandidates,seed,holdoutPerStratum).map(({c,stratum,holdout})=>
  ({slug:c.slug,stratum,holdout,fingerprint:entryFingerprint({...c,holdout},c.reference,seedFp,key),
   ...(holdout?{}:{reference:Object.fromEntries(Object.entries(c.reference).sort(([a],[b])=>a<b?-1:1))})})).sort((a,b)=>a.slug<b.slug?-1:1);
 const manifest:Omit<FreezeManifest,'manifestFingerprint'>={schemaVersion:FREEZE_SCHEMA,commitment:key?'hmac-sha256':'sha256',
  scope:'synthetic-freeze-mechanism',
  selection:{seedFingerprint:seedFp,poolCommitment:pool,catalogCommitment:poolCommitment(eligible),exclusions:sortedExclusions(exclusions),
   perStratum:PER_STRATUM,holdoutCount:2*holdoutPerStratum,excluded:'tuning_sedes',seedSource:'caller_supplied_unverified'},
  entries,metrics:{syntheticReference:'computed_on_synthetic_fixtures_only',realPrecision:'not_evaluated',realRecall:'not_evaluated'}};
 return {...manifest,manifestFingerprint:manifestFingerprint(manifest,key)};
}

export type PoolBinding='catalog'|'catalog_with_authorized_exclusions'|'explicit_drift'|'unbound'|'unverified';
export type FreezeVerification={ok:boolean;issues:string[];drifted:number;unsealedHoldout:boolean;
 /** `derived`: the entries are exactly the selection of the committed pool and the revealed seed. */
 selection:'derived'|'unverified';
 /** H36 (H35-01): how the committed pool relates to the eligible catalog in `current`. Only
  * `catalog` and `catalog_with_authorized_exclusions` can verify. */
 poolBinding:PoolBinding;
 /** Counts only (never which sedes): authorized exclusions and declared catalog drift. */
 exclusions:number;poolDrift:{added:number;removed:number};
 /** Never claimed: the seed's entropy and the commit-before-reveal order need external evidence. */
 entropy:'not_demonstrated'};
/** `drift`: a catalog change the caller DECLARES between the freeze and `current` (slugs added to
 * or removed from the eligible catalog; a stratum change is a removal plus an addition). */
export type SelectionEvidence={seed:string;pool:readonly Candidate[];drift?:{added:readonly string[];removed:readonly string[]}};
/** Verify a manifest against a later view of the references. Reports only
 * counts and fixed codes (never which values changed). Detects drift of any
 * entry, an altered manifest fingerprint, a tuning sede, wrong stratum counts,
 * a too-small holdout, and any holdout entry that carries a reference. */
export function verifyFreeze(manifest:FreezeManifest,current:readonly Candidate[],key?:FreezeKey,evidence?:SelectionEvidence):FreezeVerification{
 const issues=new Set<string>();
 let drifted=0,selectionDerived=false,poolBinding:PoolBinding='unverified',exclusions=0;
 const poolDrift={added:0,removed:0};
 const finish=(unsealedHoldout=false):FreezeVerification=>({ok:issues.size===0,issues:[...issues].sort(),drifted,unsealedHoldout,
  selection:selectionDerived?'derived':'unverified',poolBinding,exclusions,poolDrift,entropy:'not_demonstrated'});
 if(!manifest||!manifest.selection||!manifest.metrics||!Array.isArray(manifest.entries)||
  manifest.entries.some(e=>!e||typeof e!=='object')){issues.add('schema');return finish();}
 const {manifestFingerprint:claimed,...body}=manifest;
 const keyed=manifest.commitment==='hmac-sha256';
 if(manifest.schemaVersion!==FREEZE_SCHEMA||(!keyed&&manifest.commitment!=='sha256')||
  manifest.scope!=='synthetic-freeze-mechanism'||manifest.metrics.syntheticReference!=='computed_on_synthetic_fixtures_only'||
  manifest.metrics.realPrecision!=='not_evaluated'||manifest.metrics.realRecall!=='not_evaluated')issues.add('schema');
 // A verifier configured with a key requires a keyed manifest, preventing downgrade.
 if(keyed?!validKey(key):key!==undefined)issues.add('commitment_mode');
 const bySlug=new Map<string,Candidate>();
 for(const c of current){
  if(!validCandidate(c)||bySlug.has(c.slug))issues.add('invalid_current');
  else bySlug.set(c.slug,c);
 }
 if(manifest.entries.length!==SAMPLE_SIZE)issues.add('sample_size');
 const holdout=manifest.entries.filter(e=>e.holdout===true).length;
 const {selection}=manifest;
 if(holdout<MIN_HOLDOUT)issues.add('holdout_too_small');
 if(selection.perStratum!==PER_STRATUM||selection.holdoutCount!==holdout||selection.excluded!=='tuning_sedes'||selection.seedSource!=='caller_supplied_unverified'||
  typeof selection.seedFingerprint!=='string'||!hex.test(selection.seedFingerprint)||typeof selection.poolCommitment!=='string'||!hex.test(selection.poolCommitment)||
  typeof selection.catalogCommitment!=='string'||!hex.test(selection.catalogCommitment)||!Array.isArray(selection.exclusions))issues.add('selection');
 for(const stratum of strata){
  if(manifest.entries.filter(e=>e.stratum===stratum).length!==PER_STRATUM)issues.add('stratum_size');
  if(manifest.entries.filter(e=>e.stratum===stratum&&e.holdout===true).length*2!==holdout)issues.add('holdout_stratum_size');
 }
 if(new Set(manifest.entries.map(e=>e.slug)).size!==manifest.entries.length)issues.add('duplicate_entry');
 const unsealedHoldout=manifest.entries.some(e=>e.holdout===true&&Object.hasOwn(e,'reference'));
 if(unsealedHoldout)issues.add('holdout_unsealed');
 for(const e of manifest.entries){
  if(tuning.has(e.slug))issues.add('tuning_sede_in_sample');
  if(typeof e.slug!=='string'||!SLUG.test(e.slug)||!strata.includes(e.stratum)||typeof e.holdout!=='boolean'||
   typeof e.fingerprint!=='string'||!hex.test(e.fingerprint)||(!e.holdout&&!validReference(e.reference))){
   issues.add('invalid_entry');continue;
  }
  const now=bySlug.get(e.slug);
  if(!now||now.stratum!==e.stratum){drifted++;continue;}
  if((!issues.has('commitment_mode')&&!equalDigest(entryFingerprint(e,now.reference,selection.seedFingerprint,key),e.fingerprint))||
   (!e.holdout&&canonical(e.reference)!==canonical(now.reference)))drifted++;
 }
 if(drifted)issues.add('reference_drift');
 // H34 (H33-04): integrity is not enough; the selection itself must be re-derived.
 if(!evidence||typeof evidence.seed!=='string'||!Array.isArray(evidence.pool))issues.add('selection_unverified');
 else{
  try{
   if(seedFingerprint(evidence.seed)!==selection.seedFingerprint)issues.add('seed_mismatch');
   else if(poolCommitment(evidence.pool)!==selection.poolCommitment)issues.add('pool_mismatch');
   else{
    const pool=evidence.pool.filter(c=>!tuning.has(c.slug));
    const excluded=Array.isArray(selection.exclusions)?selection.exclusions:[];
    // The exclusions are part of the catalog the manifest committed to, and within the cap.
    const frozenCatalog=[...pool,...excluded.map(x=>({slug:x.slug,stratum:x.stratum,reference:{}}))];
    if(!validExclusions(excluded,frozenCatalog)||JSON.stringify(sortedExclusions(excluded))!==JSON.stringify(excluded)||
     poolCommitment(frozenCatalog)!==selection.catalogCommitment)issues.add('selection');
    exclusions=excluded.length;
    const expected=select(pool,evidence.seed,holdout/2);
    const shape=(list:readonly {slug:string;stratum:string;holdout:boolean}[])=>list.map(e=>e.slug+'|'+e.stratum+'|'+e.holdout).sort().join(',');
    if(shape(expected.map(x=>({slug:x.c.slug,stratum:x.stratum,holdout:x.holdout})))!==shape(manifest.entries))issues.add('selection_mismatch');else selectionDerived=true;
    // H36 (H35-01): the committed pool must be the eligible catalog of `current` minus the
    // authorized exclusions. Anything else is declared drift or an unbound (hand-picked) pool.
    const key=(c:{slug:string;stratum:string})=>c.slug+'|'+c.stratum;
    const out=new Set(excluded.map(x=>x.slug));
    const now=new Set([...bySlug.values()].filter(c=>!tuning.has(c.slug)&&!out.has(c.slug)).map(key));
    const then=new Set(pool.map(key));
    const added=[...now].filter(k=>!then.has(k)),removed=[...then].filter(k=>!now.has(k));
    if(!added.length&&!removed.length)poolBinding=excluded.length?'catalog_with_authorized_exclusions':'catalog';
    else{
     const slugs=(list:string[])=>list.map(k=>k.slice(0,k.indexOf('|'))).sort().join(',');
     const declared=evidence.drift;
     const exact=declared!==undefined&&Array.isArray(declared.added)&&Array.isArray(declared.removed)&&
      [...declared.added].sort().join(',')===slugs(added)&&[...declared.removed].sort().join(',')===slugs(removed);
     poolBinding=exact?'explicit_drift':'unbound';
     poolDrift.added=added.length;poolDrift.removed=removed.length;
     issues.add(exact?'pool_drift':'pool_not_catalog');
    }
   }
  }catch{issues.add('selection_mismatch');}
 }
 try{
  if(!issues.has('commitment_mode')&&(typeof claimed!=='string'||!equalDigest(manifestFingerprint(body,key),claimed)))issues.add('manifest_altered');
 }catch{issues.add('manifest_altered');}
 return finish(unsealedHoldout);
}

/** Synthetic candidates for tests and the rehearsal doc. Never real slugs. */
export function syntheticCandidates(count=112):Candidate[]{
 return Array.from({length:count},(_,i)=>({slug:'freeze-'+String(i).padStart(3,'0'),stratum:(i%2===0?'historical_flag':'control') as Stratum,
  reference:{telefono1:'2'+String(i).padStart(7,'0'),zona:'Zona '+(i%14),web:'https://f'+i+'.example.org/sede'}}));
}
