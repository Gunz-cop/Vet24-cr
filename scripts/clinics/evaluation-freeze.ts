import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {pilotSlugs} from './prepare-p1.ts';

/** Synthetic selection only. A caller may inject a key for holdout
 * commitments and manifest authentication. Selection remains reproducible. */
export const FREEZE_SCHEMA=2;
export type FreezeKey=Uint8Array;
export const SAMPLE_SIZE=42,PER_STRATUM=21,MIN_HOLDOUT=14;
export type Stratum='historical_flag'|'control';
export type Candidate={slug:string;stratum:Stratum;reference:Readonly<Record<string,string|number|boolean|null>>};
export type FrozenEntry={slug:string;stratum:Stratum;holdout:boolean;fingerprint:string;
 /** Present only for non-holdout entries. Holdout references are omitted. */
 reference?:Readonly<Record<string,string|number|boolean|null>>};
export type FreezeManifest={
 schemaVersion:1|typeof FREEZE_SCHEMA;commitment?:'sha256'|'hmac-sha256';scope:'synthetic-freeze-mechanism';
 selection:{seedFingerprint:string;perStratum:number;holdoutCount:number;excluded:'tuning_sedes'};
 entries:FrozenEntry[];manifestFingerprint:string;
 metrics:{syntheticReference:'computed_on_synthetic_fixtures_only';realPrecision:'not_evaluated';realRecall:'not_evaluated'};
};
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
// Canonical JSON: sorted keys, only finite numbers, no undefined.
function canonical(value:unknown):string{
 if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'){if(!Number.isFinite(value))throw Error('invalid_reference');return JSON.stringify(value);}
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical((value as Record<string,unknown>)[k])).join(',')+'}';
 throw Error('invalid_reference');
}
export const fingerprintReference=(slug:string,reference:Candidate['reference'])=>sha(canonical({slug,reference}));
const rank=(slug:string,seed:string)=>sha(seed+'\0'+slug);
const tuning=new Set<string>(pilotSlugs);
const SLUG=/^[a-z0-9][a-z0-9-]{0,99}$/;

const strata=['historical_flag','control'] as const;
const hex=/^[a-f0-9]{64}$/;
const validKey=(key:unknown):key is FreezeKey=>key instanceof Uint8Array&&key.byteLength>=32;
const mac=(key:FreezeKey,domain:string,value:unknown)=>createHmac('sha256',key).update(domain+'\0').update(canonical(value)).digest('hex');
const equalDigest=(a:string,b:string)=>hex.test(a)&&hex.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const validReference=(ref:unknown):ref is Candidate['reference']=>ref!==null&&typeof ref==='object'&&
 [Object.prototype,null].includes(Object.getPrototypeOf(ref))&&Object.values(ref).every(v=>v===null||
 typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)));
const validCandidate=(c:Candidate)=>c&&typeof c.slug==='string'&&SLUG.test(c.slug)&&strata.includes(c.stratum)&&validReference(c.reference);
function entryFingerprint(e:Pick<FrozenEntry,'slug'|'stratum'|'holdout'>,reference:Candidate['reference'],seedFingerprint:string,key?:FreezeKey){
 return key&&e.holdout?mac(key,'vet24:freeze:reference:v2',{slug:e.slug,stratum:e.stratum,seedFingerprint,reference}):fingerprintReference(e.slug,reference);
}
function manifestFingerprint(m:Omit<FreezeManifest,'manifestFingerprint'>,key?:FreezeKey){
 if(m.schemaVersion===1)return sha(canonical({selection:m.selection,fingerprints:m.entries.map(e=>[e.slug,e.stratum,e.holdout,e.fingerprint])}));
 return key?mac(key,'vet24:freeze:manifest:v2',m):sha(canonical(m));
}
/** Deterministic: the same candidates and seed always give the same manifest.
 * Selection ranks by SHA-256(seed + slug) inside each stratum, then marks the
 * first `holdoutPerStratum` of each stratum as holdout (stratified). */
export function freezeEvaluationSet(candidates:readonly Candidate[],seed:string,holdoutPerStratum:number=PER_STRATUM/3,key?:FreezeKey):FreezeManifest{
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
 const pick=(stratum:Stratum)=>{
  const pool=eligible.filter(c=>c.stratum===stratum).sort((a,b)=>rank(a.slug,seed)<rank(b.slug,seed)?-1:1);
  if(pool.length<PER_STRATUM)throw Error('insufficient_candidates:'+stratum);
  return pool.slice(0,PER_STRATUM);
 };
 const seedFingerprint=sha(seed);
 const entries:FrozenEntry[]=strata.flatMap(stratum=>pick(stratum).map((c,i)=>{
  const holdout=i>=PER_STRATUM-holdoutPerStratum;
  return {slug:c.slug,stratum,holdout,fingerprint:entryFingerprint({...c,holdout},c.reference,seedFingerprint,key),
   ...(holdout?{}:{reference:Object.fromEntries(Object.entries(c.reference).sort(([a],[b])=>a<b?-1:1))})};
 })).sort((a,b)=>a.slug<b.slug?-1:1);
 const manifest:Omit<FreezeManifest,'manifestFingerprint'>={schemaVersion:FREEZE_SCHEMA,commitment:key?'hmac-sha256':'sha256',
  scope:'synthetic-freeze-mechanism',
  selection:{seedFingerprint,perStratum:PER_STRATUM,holdoutCount:2*holdoutPerStratum,excluded:'tuning_sedes'},
  entries,metrics:{syntheticReference:'computed_on_synthetic_fixtures_only',realPrecision:'not_evaluated',realRecall:'not_evaluated'}};
 return {...manifest,manifestFingerprint:manifestFingerprint(manifest,key)};
}

export type FreezeVerification={ok:boolean;issues:string[];drifted:number;unsealedHoldout:boolean};
/** Verify a manifest against a later view of the references. Reports only
 * counts and fixed codes (never which values changed). Detects drift of any
 * entry, an altered manifest fingerprint, a tuning sede, wrong stratum counts,
 * a too-small holdout, and any holdout entry that carries a reference. */
export function verifyFreeze(manifest:FreezeManifest,current:readonly Candidate[],key?:FreezeKey):FreezeVerification{
 const issues=new Set<string>();
 let drifted=0;
 const finish=(unsealedHoldout=false)=>({ok:issues.size===0,issues:[...issues].sort(),drifted,unsealedHoldout});
 if(!manifest||!manifest.selection||!manifest.metrics||!Array.isArray(manifest.entries)||
  manifest.entries.some(e=>!e||typeof e!=='object')){issues.add('schema');return finish();}
 const {manifestFingerprint:claimed,...body}=manifest;
 const keyed=manifest.commitment==='hmac-sha256';
 if((manifest.schemaVersion===1?manifest.commitment!==undefined:manifest.schemaVersion!==FREEZE_SCHEMA||(!keyed&&manifest.commitment!=='sha256'))||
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
 if(selection.perStratum!==PER_STRATUM||selection.holdoutCount!==holdout||selection.excluded!=='tuning_sedes'||
  typeof selection.seedFingerprint!=='string'||!hex.test(selection.seedFingerprint))issues.add('selection');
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
