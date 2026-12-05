import {parsedClinicReviewHref} from '../../src/lib/clinic-link-review.ts';
import {isKnownShortenerHref} from '../../src/lib/known-shortener.ts';
import type {ClinicLinkField} from '../../src/lib/clinic-links.ts';

/** H31.1 — contracts of the restricted ("private") dossier, local, pure and
 * with SIMULATED persistence only (an in-memory map that serializes to a string
 * and restores through the same strict validation). No D1, Git, network or disk.
 *
 * Contract (docs/admin/frontera-publicacion-privada.md): the dossier receives
 * candidates, informant contact data, raw evidence, observations and editorial
 * decisions and keeps them with limited access and explicit retention. Nothing
 * in it is ever copied to logs, public responses, CI or Git. The only thing the
 * dossier can hand to a public path is an approved patch for web/facebook/
 * instagram of an existing record, rebuilt from exact approved values, and even
 * that is not an authorization to publish.
 *
 * Roles: `engine` may only append candidates, observations and raw evidence and
 * cannot read; `editor` appends decisions, notes and informant contacts and can
 * read; `viewer` can read. An audit trail keeps fixed codes only. */
export const DOSSIER_SCHEMA=1;
export const publishableFields=['web','facebook','instagram'] as const satisfies readonly ClinicLinkField[];
export const candidateFields=['telefono1','telefono2','whatsapp','web','facebook','instagram','nombre','zona','direccion','provincia','ubicacion'] as const;
export type CandidateField=typeof candidateFields[number];
export type DossierRole='engine'|'editor'|'viewer';
export type DossierActor={role:DossierRole;id:string};
export type DossierEntry=
 |{kind:'candidate';id:string;field:CandidateField;value:string;sourceRef:string}
 |{kind:'observation';id:string;text:string}
 |{kind:'raw_evidence';id:string;sourceRef:string;content:string}
 |{kind:'informant';id:string;contact:{name?:string;phone?:string;email?:string}}
 |{kind:'decision';id:string;candidateId:string;outcome:'approve'|'reject';reviewRef:string};
export type NewEntry=DistributiveOmit<DossierEntry,'id'>;
type DistributiveOmit<T,K extends keyof never>=T extends unknown?Omit<T,K>:never;
export type Dossier={schemaVersion:typeof DOSSIER_SCHEMA;dossierId:string;slug:string;openedAt:string;retentionUntil:string;entries:DossierEntry[]};
export type AuditRecord={seq:number;op:string;outcome:string;role:string};
export const dossierLimits={maxDossiers:64,maxEntries:256,maxValueChars:2048,maxTextChars:2000,maxRawChars:65536,defaultRetentionDays:90,maxRetentionDays:365} as const;

export type DossierErrorCode='invalid_actor'|'not_permitted'|'invalid_slug'|'invalid_clock'|'dossier_limit'|'unknown_dossier'|'dossier_expired'|'invalid_entry'|
 'entry_limit'|'value_not_allowed'|'unknown_candidate'|'conflicting_approval'|'invalid_retention'|'invalid_snapshot'|'duplicate_slug';
/** Only a fixed code; never a value, slug, identifier or marker. */
export class DossierError extends Error{readonly code:DossierErrorCode;constructor(code:DossierErrorCode){super(code);this.code=code;}}

const DAY=86_400_000;
const SLUG=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTOR=/^[a-z0-9][a-z0-9-]{3,39}$/;
const SOURCE_REF=/^[a-z0-9][a-z0-9_-]{0,31}$/;
const REVIEW_REF=/^review-[a-z0-9-]{1,48}$/;
const ENTRY_ID=/^e-[0-9a-f]{4,8}$/;
const DOSSIER_ID=/^dos-[0-9a-f]{4,8}$/;
const CONTROL=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const text=(v:unknown,max:number,min=0):v is string=>typeof v==='string'&&v.length>=min&&v.length<=max&&!CONTROL.test(v);
const plain=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const exactKeys=(v:Record<string,unknown>,keys:readonly string[])=>{const k=Object.keys(v);return k.length===keys.length&&keys.every(x=>Object.hasOwn(v,x));};
const iso=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
const isLinkField=(f:string):f is ClinicLinkField=>(publishableFields as readonly string[]).includes(f);

/** Strict validation of one entry (new or restored). Returns a clean copy. */
function validateEntry(raw:unknown,withId:boolean):DossierEntry|null{
 if(!plain(raw)||typeof raw.kind!=='string')return null;
 const base=withId?['kind','id']:['kind'];
 if(withId&&!(typeof raw.id==='string'&&ENTRY_ID.test(raw.id)))return null;
 const id=(withId?raw.id:'e-0000') as string;
 switch(raw.kind){
  case 'candidate':{
   if(!exactKeys(raw,[...base,'field','value','sourceRef'])||typeof raw.field!=='string'||!(candidateFields as readonly string[]).includes(raw.field)||
    !text(raw.value,dossierLimits.maxValueChars,1)||!text(raw.sourceRef,32,1)||!SOURCE_REF.test(raw.sourceRef))return null;
   return {kind:'candidate',id,field:raw.field as CandidateField,value:raw.value,sourceRef:raw.sourceRef};
  }
  case 'observation':
   if(!exactKeys(raw,[...base,'text'])||!text(raw.text,dossierLimits.maxTextChars,1))return null;
   return {kind:'observation',id,text:raw.text};
  case 'raw_evidence':
   if(!exactKeys(raw,[...base,'sourceRef','content'])||!text(raw.sourceRef,32,1)||!SOURCE_REF.test(raw.sourceRef)||
    typeof raw.content!=='string'||raw.content.length>dossierLimits.maxRawChars)return null;
   return {kind:'raw_evidence',id,sourceRef:raw.sourceRef,content:raw.content};
  case 'informant':{
   if(!exactKeys(raw,[...base,'contact'])||!plain(raw.contact))return null;
   const c=raw.contact,keys=Object.keys(c);
   if(!keys.length||keys.length>3||keys.some(k=>!['name','phone','email'].includes(k)||!text(c[k],200,1)))return null;
   return {kind:'informant',id,contact:{...(c as {name?:string;phone?:string;email?:string})}};
  }
  case 'decision':
   if(!exactKeys(raw,[...base,'candidateId','outcome','reviewRef'])||typeof raw.candidateId!=='string'||!ENTRY_ID.test(raw.candidateId)||
    (raw.outcome!=='approve'&&raw.outcome!=='reject')||typeof raw.reviewRef!=='string'||!REVIEW_REF.test(raw.reviewRef))return null;
   return {kind:'decision',id,candidateId:raw.candidateId,outcome:raw.outcome,reviewRef:raw.reviewRef};
  default:return null;
 }
}
/** A link candidate must already be a public, parameter-free, non-shortened reviewed href. */
function linkValueAllowed(field:string,value:string):boolean{
 return !isLinkField(field)||(parsedClinicReviewHref(field,value)!==null&&!isKnownShortenerHref(value));
}
const may:Record<DossierRole,readonly DossierEntry['kind'][]>={
 engine:['candidate','observation','raw_evidence'],
 editor:['decision','observation','informant'],
 viewer:[]
};
const clone=<T>(v:T):T=>structuredClone(v);

export type DossierStore={
 open(actor:DossierActor,slug:string,now:Date,retentionDays?:number):string;
 append(actor:DossierActor,dossierId:string,entry:NewEntry,now:Date):string;
 read(actor:DossierActor,dossierId:string,now:Date):Dossier;
 /** Approved web/facebook/instagram values, one per field at most. Not a publication authorization. */
 approvedLinkPatch(actor:DossierActor,dossierId:string,now:Date):Partial<Record<ClinicLinkField,string>>;
 purgeExpired(now:Date):number;
 audit():readonly AuditRecord[];
 serialize():string;
};

function effectiveDecisions(entries:readonly DossierEntry[]):Map<string,'approve'|'reject'>{
 // Append-only: the latest decision on a candidate wins, so a later rejection revokes an approval.
 const latest=new Map<string,'approve'|'reject'>();
 for(const e of entries)if(e.kind==='decision')latest.set(e.candidateId,e.outcome);
 return latest;
}
function approvedFieldOf(entries:readonly DossierEntry[]):Map<string,string>{
 const approved=new Map<string,string>();
 for(const [candidateId,outcome] of effectiveDecisions(entries)){
  if(outcome!=='approve')continue;
  const c=entries.find(e=>e.kind==='candidate'&&e.id===candidateId);
  if(c&&c.kind==='candidate')approved.set(candidateId,c.field);
 }
 return approved;
}

export function createSimulatedDossierStore(initial:readonly Dossier[]=[],idCounters:{dossier:number;entry:number}={dossier:initial.length,entry:initial.reduce((n,d)=>n+d.entries.length,0)}):DossierStore{
 const dossiers=new Map<string,Dossier>(initial.map(d=>[d.dossierId,clone(d)]));
 const trail:AuditRecord[]=[];
 let seq=0;
 const hex=(n:number)=>n.toString(16).padStart(4,'0');
 const log=(op:string,outcome:string,role:string)=>{trail.push({seq:++seq,op,outcome,role});};
 const actorOk=(actor:DossierActor)=>plain(actor)&&['engine','editor','viewer'].includes(actor.role)&&typeof actor.id==='string'&&ACTOR.test(actor.id);
 const stamp=(now:Date)=>{if(!(now instanceof Date)||!Number.isFinite(now.getTime()))throw new DossierError('invalid_clock');return now.getTime();};
 const guarded=<T>(op:string,actor:DossierActor,fn:()=>T):T=>{
  const role=actorOk(actor)?actor.role:'invalid';
  try{
   if(!actorOk(actor))throw new DossierError('invalid_actor');
   const result=fn();log(op,'ok',role);return result;
  }catch(error){
   log(op,error instanceof DossierError?error.code:'internal_error',role);
   throw error instanceof DossierError?error:new DossierError('invalid_entry');
  }
 };
 const live=(dossierId:string,now:number):Dossier=>{
  const d=typeof dossierId==='string'?dossiers.get(dossierId):undefined;
  if(!d)throw new DossierError('unknown_dossier');
  if(Date.parse(d.retentionUntil)<=now)throw new DossierError('dossier_expired');
  return d;
 };
 return {
  open(actor,slug,now,retentionDays=dossierLimits.defaultRetentionDays){
   return guarded('open',actor,()=>{
    if(actor.role!=='editor')throw new DossierError('not_permitted');
    const t=stamp(now);
    if(typeof slug!=='string'||!SLUG.test(slug)||slug.length>160)throw new DossierError('invalid_slug');
    if(!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>dossierLimits.maxRetentionDays)throw new DossierError('invalid_retention');
    if(dossiers.size>=dossierLimits.maxDossiers)throw new DossierError('dossier_limit');
    // One dossier per sede at a time; an expired one must be purged before reopening.
    if([...dossiers.values()].some(d=>d.slug===slug))throw new DossierError('duplicate_slug');
    const dossierId='dos-'+hex(++idCounters.dossier);
    // A counter behind existing ids must never overwrite a dossier.
    if(dossiers.has(dossierId))throw new DossierError('invalid_snapshot');
    dossiers.set(dossierId,{schemaVersion:DOSSIER_SCHEMA,dossierId,slug,openedAt:new Date(t).toISOString(),retentionUntil:new Date(t+retentionDays*DAY).toISOString(),entries:[]});
    return dossierId;
   });
  },
  append(actor,dossierId,entry,now){
   return guarded('append',actor,()=>{
    const t=stamp(now),d=live(dossierId,t);
    const clean=validateEntry(entry,false);
    if(!clean)throw new DossierError('invalid_entry');
    if(!may[actor.role].includes(clean.kind))throw new DossierError('not_permitted');
    if(d.entries.length>=dossierLimits.maxEntries)throw new DossierError('entry_limit');
    if(clean.kind==='candidate'&&!linkValueAllowed(clean.field,clean.value))throw new DossierError('value_not_allowed');
    const id='e-'+hex(++idCounters.entry);
    if([...dossiers.values()].some(x=>x.entries.some(e=>e.id===id)))throw new DossierError('invalid_snapshot');
    if(clean.kind==='decision'){
     const target=d.entries.find(e=>e.kind==='candidate'&&e.id===clean.candidateId);
     if(!target||target.kind!=='candidate')throw new DossierError('unknown_candidate');
     if(clean.outcome==='approve'){
      // One effective approved value per field: never two competing links.
      const approved=approvedFieldOf(d.entries);
      for(const [otherId,field] of approved)if(otherId!==target.id&&field===target.field)throw new DossierError('conflicting_approval');
     }
    }
    d.entries.push({...clean,id} as DossierEntry);
    return id;
   });
  },
  read(actor,dossierId,now){
   return guarded('read',actor,()=>{
    if(actor.role==='engine')throw new DossierError('not_permitted');
    return clone(live(dossierId,stamp(now)));
   });
  },
  approvedLinkPatch(actor,dossierId,now){
   return guarded('approved_patch',actor,()=>{
    if(actor.role!=='editor')throw new DossierError('not_permitted');
    const d=live(dossierId,stamp(now));
    const patch:Partial<Record<ClinicLinkField,string>>={};
    for(const [candidateId,field] of approvedFieldOf(d.entries)){
     if(!isLinkField(field))continue;
     const c=d.entries.find(e=>e.kind==='candidate'&&e.id===candidateId);
     // Re-validate at the boundary even though append already did.
     if(c&&c.kind==='candidate'&&linkValueAllowed(c.field,c.value))patch[field]=c.value;
    }
    return Object.assign(Object.create(Object.prototype) as Partial<Record<ClinicLinkField,string>>,patch);
   });
  },
  purgeExpired(now){
   const t=stamp(now);
   let n=0;
   for(const [id,d] of [...dossiers])if(Date.parse(d.retentionUntil)<=t){dossiers.delete(id);n++;}
   log('purge',String(n),'system');
   return n;
  },
  audit:()=>trail.map(r=>({...r})),
  serialize:()=>JSON.stringify({schemaVersion:DOSSIER_SCHEMA,counters:{...idCounters},dossiers:[...dossiers.values()]})
 };
}

/** Restore a serialized store through the same strict validation. A tampered
 * snapshot (unknown kind or key, a decision about a missing candidate, two
 * effective approvals for one field, a value no longer allowed) is refused whole. */
export function restoreSimulatedDossierStore(serialized:string):DossierStore{
 let raw:unknown;
 try{raw=JSON.parse(serialized);}catch{throw new DossierError('invalid_snapshot');}
 if(!plain(raw)||!exactKeys(raw,['schemaVersion','counters','dossiers'])||raw.schemaVersion!==DOSSIER_SCHEMA||!Array.isArray(raw.dossiers)||
  !plain(raw.counters)||!exactKeys(raw.counters,['dossier','entry'])||!Number.isSafeInteger(raw.counters.dossier)||!Number.isSafeInteger(raw.counters.entry)||
  raw.dossiers.length>dossierLimits.maxDossiers||(raw.counters.dossier as number)<0||(raw.counters.entry as number)<0)throw new DossierError('invalid_snapshot');
 const out:Dossier[]=[],ids=new Set<string>(),slugs=new Set<string>(),entryIds=new Set<string>();
 for(const item of raw.dossiers){
  if(!plain(item)||!exactKeys(item,['schemaVersion','dossierId','slug','openedAt','retentionUntil','entries'])||item.schemaVersion!==DOSSIER_SCHEMA||
   typeof item.dossierId!=='string'||!DOSSIER_ID.test(item.dossierId)||ids.has(item.dossierId)||
   typeof item.slug!=='string'||!SLUG.test(item.slug)||item.slug.length>160||slugs.has(item.slug)||
   !iso(item.openedAt)||!iso(item.retentionUntil)||Date.parse(item.retentionUntil)<=Date.parse(item.openedAt)||
   Date.parse(item.retentionUntil)-Date.parse(item.openedAt)>dossierLimits.maxRetentionDays*DAY||
   !Array.isArray(item.entries)||item.entries.length>dossierLimits.maxEntries)throw new DossierError('invalid_snapshot');
  ids.add(item.dossierId);slugs.add(item.slug);
  const entries:DossierEntry[]=[];
  for(const e of item.entries){
   const clean=validateEntry(e,true);
   if(!clean||entryIds.has(clean.id)||(clean.kind==='candidate'&&!linkValueAllowed(clean.field,clean.value)))throw new DossierError('invalid_snapshot');
   if(clean.kind==='decision'&&!entries.some(x=>x.kind==='candidate'&&x.id===clean.candidateId))throw new DossierError('invalid_snapshot');
   entryIds.add(clean.id);entries.push(clean);
  }
  // Replaying decisions must never reach two effective approvals for one field.
  const seenField=new Map<string,string>();
  for(const [candidateId,field] of approvedFieldOf(entries)){
   if(seenField.has(field))throw new DossierError('invalid_snapshot');
   seenField.set(field,candidateId);
  }
  out.push({schemaVersion:DOSSIER_SCHEMA,dossierId:item.dossierId,slug:item.slug,openedAt:item.openedAt,retentionUntil:item.retentionUntil,entries});
 }
 // Counters must be at or past every id already issued, or the next id would collide.
 const maxOf=(ids:Iterable<string>)=>Math.max(0,...[...ids].map(id=>parseInt(id.slice(id.indexOf('-')+1),16)));
 if((raw.counters.dossier as number)<maxOf(ids)||(raw.counters.entry as number)<maxOf(entryIds))throw new DossierError('invalid_snapshot');
 return createSimulatedDossierStore(out,{dossier:raw.counters.dossier as number,entry:raw.counters.entry as number});
}
