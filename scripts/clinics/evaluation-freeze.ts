import {createHash} from 'node:crypto';
import {pilotSlugs} from './prepare-p1.ts';

/** H30.3 — freezing of references, samples and fingerprints before any P2
 * evaluation, so a later tuning pass cannot move the target.
 *
 * Mechanism only. It is applied here to SYNTHETIC candidates; choosing the real
 * sample needs the owner's definition of the historical flag and a reviewed
 * catalog snapshot, and is not done in this increment. The six tuning sedes
 * (the P1 pilot slugs) can never enter the sample. A holdout sede's reference
 * values are never stored: the manifest keeps only an UNSALTED SHA-256
 * fingerprint. That makes it tamper-evident, not secret: low-entropy references
 * (phones, closed lists) can be recovered by brute force and the fingerprint
 * works as an oracle for anyone who can hash candidate outputs. A real holdout
 * needs a keyed commitment (HMAC) with a key kept outside the repository. Real precision
 * indicators stay `not_evaluated`; no metric computed here is a precision. */
export const FREEZE_SCHEMA=1;
export const SAMPLE_SIZE=42,PER_STRATUM=21,MIN_HOLDOUT=14;
export type Stratum='historical_flag'|'control';
export type Candidate={slug:string;stratum:Stratum;reference:Readonly<Record<string,string|number|boolean|null>>};
export type FrozenEntry={slug:string;stratum:Stratum;holdout:boolean;fingerprint:string;
 /** Present only for non-holdout entries. A holdout reference is sealed. */
 reference?:Readonly<Record<string,string|number|boolean|null>>};
export type FreezeManifest={
 schemaVersion:typeof FREEZE_SCHEMA;scope:'synthetic-freeze-mechanism';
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

/** Deterministic: the same candidates and seed always give the same manifest.
 * Selection ranks by SHA-256(seed + slug) inside each stratum, then marks the
 * first `holdoutPerStratum` of each stratum as holdout (stratified). */
export function freezeEvaluationSet(candidates:readonly Candidate[],seed:string,holdoutPerStratum:number=PER_STRATUM/3):FreezeManifest{
 if(typeof seed!=='string'||seed.length<8||seed.length>64)throw Error('invalid_seed');
 if(!Number.isInteger(holdoutPerStratum)||holdoutPerStratum*2<MIN_HOLDOUT||holdoutPerStratum>PER_STRATUM)throw Error('holdout_too_small');
 const seen=new Set<string>();
 for(const c of candidates){
  if(!SLUG.test(c.slug)||seen.has(c.slug))throw Error('invalid_candidate');
  if(c.stratum!=='historical_flag'&&c.stratum!=='control')throw Error('invalid_candidate');
  seen.add(c.slug);
 }
 // Tuning sedes are removed before ranking: they can never be sampled, never shift the ranking, and never count as a candidate.
 const eligible=candidates.filter(c=>!tuning.has(c.slug));
 const pick=(stratum:Stratum)=>{
  const pool=eligible.filter(c=>c.stratum===stratum).sort((a,b)=>rank(a.slug,seed)<rank(b.slug,seed)?-1:1);
  if(pool.length<PER_STRATUM)throw Error('insufficient_candidates:'+stratum);
  return pool.slice(0,PER_STRATUM);
 };
 const chosen=[...pick('historical_flag'),...pick('control')];
 const entries:FrozenEntry[]=chosen.map(c=>({slug:c.slug,stratum:c.stratum,holdout:false,fingerprint:fingerprintReference(c.slug,c.reference)}));
 for(const stratum of ['historical_flag','control'] as const){
  const inStratum=entries.filter(e=>e.stratum===stratum);
  // The last ranked entries are sealed; the first ones keep their reference for development.
  for(const e of inStratum.slice(-holdoutPerStratum))e.holdout=true;
 }
 for(const e of entries)if(!e.holdout)e.reference={...chosen.find(c=>c.slug===e.slug)!.reference};
 entries.sort((a,b)=>a.slug<b.slug?-1:1);
 const holdoutCount=entries.filter(e=>e.holdout).length;
 const manifest={schemaVersion:FREEZE_SCHEMA as typeof FREEZE_SCHEMA,scope:'synthetic-freeze-mechanism' as const,
  selection:{seedFingerprint:sha(seed),perStratum:PER_STRATUM,holdoutCount,excluded:'tuning_sedes' as const},entries,
  metrics:{syntheticReference:'computed_on_synthetic_fixtures_only' as const,realPrecision:'not_evaluated' as const,realRecall:'not_evaluated' as const}};
 if(entries.length!==SAMPLE_SIZE||holdoutCount<MIN_HOLDOUT)throw Error('invalid_freeze');
 return {...manifest,manifestFingerprint:sha(canonical({selection:manifest.selection,fingerprints:entries.map(e=>[e.slug,e.stratum,e.holdout,e.fingerprint])}))};
}

export type FreezeVerification={ok:boolean;issues:string[];drifted:number;unsealedHoldout:boolean};
/** Verify a manifest against a later view of the references. Reports only
 * counts and fixed codes (never which values changed). Detects drift of any
 * entry, an altered manifest fingerprint, a tuning sede, wrong stratum counts,
 * a too-small holdout, and any holdout entry that carries a reference. */
export function verifyFreeze(manifest:FreezeManifest,current:readonly Candidate[]):FreezeVerification{
 const issues=new Set<string>();
 const bySlug=new Map(current.map(c=>[c.slug,c]));
 let drifted=0;
 if(manifest.schemaVersion!==FREEZE_SCHEMA)issues.add('schema');
 if(manifest.entries.length!==SAMPLE_SIZE)issues.add('sample_size');
 for(const stratum of ['historical_flag','control'] as const)
  if(manifest.entries.filter(e=>e.stratum===stratum).length!==PER_STRATUM)issues.add('stratum_size');
 if(manifest.entries.filter(e=>e.holdout).length<MIN_HOLDOUT)issues.add('holdout_too_small');
 if(new Set(manifest.entries.map(e=>e.slug)).size!==manifest.entries.length)issues.add('duplicate_entry');
 const unsealedHoldout=manifest.entries.some(e=>e.holdout&&e.reference!==undefined);
 if(unsealedHoldout)issues.add('holdout_unsealed');
 for(const e of manifest.entries){
  if(tuning.has(e.slug))issues.add('tuning_sede_in_sample');
  const now=bySlug.get(e.slug);
  if(!now||now.stratum!==e.stratum){drifted++;continue;}
  // One drift per entry, whichever check detects it.
  if(fingerprintReference(e.slug,now.reference)!==e.fingerprint||(e.reference&&canonical(e.reference)!==canonical(now.reference)))drifted++;
 }
 if(drifted)issues.add('reference_drift');
 const recomputed=sha(canonical({selection:manifest.selection,fingerprints:manifest.entries.map(e=>[e.slug,e.stratum,e.holdout,e.fingerprint])}));
 if(recomputed!==manifest.manifestFingerprint)issues.add('manifest_altered');
 return {ok:issues.size===0,issues:[...issues].sort(),drifted,unsealedHoldout};
}

/** Synthetic candidates for tests and the rehearsal doc. Never real slugs. */
export function syntheticCandidates(count=112):Candidate[]{
 return Array.from({length:count},(_,i)=>({slug:'freeze-'+String(i).padStart(3,'0'),stratum:(i%2===0?'historical_flag':'control') as Stratum,
  reference:{telefono1:'2'+String(i).padStart(7,'0'),zona:'Zona '+(i%14),web:'https://f'+i+'.example.org/sede'}}));
}
