import {createHash} from 'node:crypto';
import {inspectClinicDocument} from './clinic-frontmatter.ts';
import {canonicalFieldValue} from './field-values.ts';
import type {SourceSnapshot} from './project-reviewed-link-patch.ts';

/** H34 (H33-01) — the engine's baseline must be the record in the snapshot bytes.
 *
 * `simulateClinic` receives the current values from its caller. Nothing used to
 * check that those values were the ones in the blob the editorial flow later
 * projects, so a stale or empty baseline could hide a discrepancy ("agrees") or
 * let an approval replace a real value nobody compared. This module derives the
 * current value of every reviewable field from the authentic snapshot bytes
 * (blob SHA checked) and reports which fields of a run's baseline differ.
 * Pure and local: no network, Git, D1 or disk. */
export const baselineFields=['telefono1','telefono2','whatsapp','web','facebook','instagram','nombre','zona','direccion','provincia','ubicacion'] as const;
export type BaselineField=typeof baselineFields[number];
export type RunBaselineEntry={current:string;protected:boolean;retired:string[]};
/** Echo of the baseline a run compared against, field by field (absent = not planned). */
export type RunBaseline=Partial<Record<BaselineField,RunBaselineEntry>>;
export type SnapshotValues={status:'derived';values:Record<BaselineField,string>}|{status:'unverified';reason:'source_mismatch'|'invalid_source'};

const gitBlobSha=(bytes:Uint8Array)=>createHash('sha1').update('blob '+bytes.byteLength+'\0').update(bytes).digest('hex');
export const locationValue=(lat:unknown,lng:unknown)=>typeof lat==='number'&&typeof lng==='number'&&Number.isFinite(lat)&&Number.isFinite(lng)&&
 !(lat===0&&lng===0)?lat+','+lng:'';

/** Current values from the exact snapshot bytes, or `unverified`. Never guesses. */
export function deriveSnapshotValues(snapshot:SourceSnapshot,source:Uint8Array):SnapshotValues{
 if(!(source instanceof Uint8Array)||source.byteLength>256*1024)return {status:'unverified',reason:'invalid_source'};
 if(gitBlobSha(source)!==snapshot.blobSha)return {status:'unverified',reason:'source_mismatch'};
 const inspected=inspectClinicDocument('src/content/clinicas/'+snapshot.slug+'.md',source);
 const c=inspected.clinic;
 if(!c||c.slug!==snapshot.slug)return {status:'unverified',reason:'invalid_source'};
 const text=(v:unknown)=>typeof v==='string'?v:'';
 return {status:'derived',values:{telefono1:text(c.telefono1),telefono2:text(c.telefono2),whatsapp:text(c.whatsapp),web:text(c.web),
  facebook:text(c.facebook),instagram:text(c.instagram),nombre:text(c.nombre),zona:text(c.zona),direccion:text(c.direccion),
  provincia:text(c.provincia),ubicacion:locationValue(c.latitude,c.longitude)}};
}

function sameValue(field:BaselineField,declared:string,actual:string):boolean{
 if(declared===actual)return true;
 if(!declared||!actual)return false;
 if(field==='ubicacion'){
  const [a,b]=[declared,actual].map(v=>v.split(',').map(Number));
  return a.length===2&&b.length===2&&a[0]===b[0]&&a[1]===b[1];
 }
 const x=canonicalFieldValue(field,declared),y=canonicalFieldValue(field,actual);
 return x!==null&&x===y;
}

/** Fields whose declared current value differs from the snapshot bytes. Only exact
 * or canonical equality counts (an empty declared value never matches a real one). */
export function baselineMismatches(baseline:RunBaseline,values:Record<BaselineField,string>):BaselineField[]{
 return baselineFields.filter(f=>baseline[f]!==undefined&&!sameValue(f,baseline[f]!.current,values[f]));
}
