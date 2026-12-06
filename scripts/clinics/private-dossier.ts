import {createHash} from 'node:crypto';
import type {SourceSnapshot} from './project-reviewed-link-patch.ts';
import {parsedClinicReviewHref} from '../../src/lib/clinic-link-review.ts';
import {isKnownShortenerHref} from '../../src/lib/known-shortener.ts';
import type {ClinicLinkField} from '../../src/lib/clinic-links.ts';
import {fieldRetirementKey} from './field-values.ts';
import {linkSemanticIssue} from './link-semantic-gate.ts';
import {baselineMismatches,deriveSnapshotValues,type RunBaseline} from './editorial-baseline.ts';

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
 * Roles: `engine` may only append candidates, typed negative findings,
 * observations and raw evidence and cannot read; `editor` appends decisions, notes and informant contacts and can
 * read; `viewer` can read. An audit trail keeps fixed codes only. */
export const DOSSIER_SCHEMA=1;
const STORE_SCHEMA=2;
export const publishableFields=['web','facebook','instagram'] as const satisfies readonly ClinicLinkField[];
export const candidateFields=['telefono1','telefono2','whatsapp','web','facebook','instagram','nombre','zona','direccion','provincia','ubicacion'] as const;
export type CandidateField=typeof candidateFields[number];
export type DossierRole='engine'|'editor'|'viewer';
export type DossierActor={role:DossierRole;id:string};
export type CandidateSource={id:string;provenanceId:string};
/** H34 (H33-02a/b) — typed negative evidence from a run. It never decides; it
 * only makes earlier approvals of an equivalent value stale until a LATER human
 * decision. `values` are the retired values the run found (private, never echoed). */
export const findingReasons=['retired_link','retired_value','shortener_review_required'] as const;
export type FindingReason=typeof findingReasons[number];
export type CandidateState='pending'|'approve'|'reject'|'invalidated';
export type DossierEntry=
 |{kind:'candidate';id:string;field:CandidateField;value:string;sourceRef:string;sources?:CandidateSource[]}
 |{kind:'observation';id:string;text:string}
 |{kind:'finding';id:string;field:CandidateField;reason:FindingReason;values:string[]}
 |{kind:'raw_evidence';id:string;sourceRef:string;content:string}
 |{kind:'informant';id:string;contact:{name?:string;phone?:string;email?:string}}
 |{kind:'decision';id:string;candidateId:string;outcome:'approve'|'reject';reviewRef:string;binding?:string};
export type NewEntry=DistributiveOmit<DossierEntry,'id'|'binding'>;
type DistributiveOmit<T,K extends keyof never>=T extends unknown?Omit<T,K>:never;
export type Dossier={schemaVersion:typeof DOSSIER_SCHEMA;dossierId:string;slug:string;openedAt:string;retentionUntil:string;snapshot?:SourceSnapshot;entries:DossierEntry[]};
export type AuditRecord={seq:number;op:string;outcome:string;role:string};
export const dossierLimits={maxDossiers:64,maxEntries:256,maxValueChars:2048,maxTextChars:2000,maxRawChars:65536,defaultRetentionDays:90,maxRetentionDays:365} as const;

export type DossierErrorCode='invalid_actor'|'not_permitted'|'invalid_slug'|'invalid_clock'|'dossier_limit'|'unknown_dossier'|'dossier_expired'|'invalid_entry'|
 'entry_limit'|'value_not_allowed'|'unknown_candidate'|'conflicting_approval'|'invalid_retention'|'invalid_snapshot'|'duplicate_slug'|'branch_mismatch'|'snapshot_mismatch'|
 'baseline_mismatch'|'baseline_unverified';
/** Only a fixed code; never a value, slug, identifier or marker. */
export class DossierError extends Error{readonly code:DossierErrorCode;constructor(code:DossierErrorCode){super(code);this.code=code;}}

const DAY=86_400_000;
const SLUG=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTOR=/^[a-z0-9][a-z0-9-]{3,39}$/;
const SOURCE_REF=/^[a-z0-9][a-z0-9_-]{0,31}$/;
const REVIEW_REF=/^review-[a-z0-9-]{1,48}$/;
const ENTRY_ID=/^e-(?:[0-9a-f]{4}|[1-9a-f][0-9a-f]{4,7})$/;
const MAX_ID=0xffffffff;
const SHA1=/^[a-f0-9]{40}$/;
const SOURCE_ID=/^[a-zA-Z0-9_-]{1,32}$/;
const DOSSIER_ID=/^dos-(?:[0-9a-f]{4}|[1-9a-f][0-9a-f]{4,7})$/;
const CONTROL=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const text=(v:unknown,max:number,min=0):v is string=>typeof v==='string'&&v.length>=min&&v.length<=max&&!CONTROL.test(v);
const plain=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const exactKeys=(v:Record<string,unknown>,keys:readonly string[])=>{const k=Object.keys(v);return k.length===keys.length&&keys.every(x=>Object.hasOwn(v,x));};
const iso=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
const isLinkField=(f:string):f is ClinicLinkField=>(publishableFields as readonly string[]).includes(f);

function validSnapshot(raw:unknown,slug:string):raw is SourceSnapshot{
 return plain(raw)&&exactKeys(raw,['slug','baseCommit','blobSha'])&&raw.slug===slug&&
  typeof raw.baseCommit==='string'&&SHA1.test(raw.baseCommit)&&typeof raw.blobSha==='string'&&SHA1.test(raw.blobSha);
}
export function sameSourceSnapshot(a:SourceSnapshot,b:unknown):boolean{
 return validSnapshot(b,a.slug)&&b.baseCommit===a.baseCommit&&b.blobSha===a.blobSha;
}
function cleanSources(raw:unknown):CandidateSource[]|null{
 if(!Array.isArray(raw)||raw.length>8)return null;
 const ids=new Set<string>(),sources:CandidateSource[]=[];
 for(const source of raw){
  if(!plain(source)||!exactKeys(source,['id','provenanceId'])||typeof source.id!=='string'||!SOURCE_ID.test(source.id)||
   typeof source.provenanceId!=='string'||!SOURCE_ID.test(source.provenanceId)||ids.has(source.id))return null;
  ids.add(source.id);
  sources.push({id:source.id,provenanceId:source.provenanceId});
 }
 return sources.sort((a,b)=>a.id<b.id?-1:1);
}
/** Strict validation of one entry (new or restored). Returns a clean copy. */
function validateEntry(raw:unknown,withId:boolean):DossierEntry|null{
 if(!plain(raw)||typeof raw.kind!=='string')return null;
 const base=withId?['kind','id']:['kind'];
 if(withId&&!(typeof raw.id==='string'&&ENTRY_ID.test(raw.id)))return null;
 const id=(withId?raw.id:'e-0000') as string;
 switch(raw.kind){
  case 'candidate':{
   const hasSources=Object.hasOwn(raw,'sources');
   const sources=hasSources?cleanSources(raw.sources):null;
   if((hasSources&&!sources)||!exactKeys(raw,[...base,'field','value','sourceRef',...(hasSources?['sources']:[])])||typeof raw.field!=='string'||!(candidateFields as readonly string[]).includes(raw.field)||
    !text(raw.value,dossierLimits.maxValueChars,1)||!text(raw.sourceRef,32,1)||!SOURCE_REF.test(raw.sourceRef))return null;
   return {kind:'candidate',id,field:raw.field as CandidateField,value:raw.value,sourceRef:raw.sourceRef,...(sources?{sources}:{})};
  }
  case 'observation':
   if(!exactKeys(raw,[...base,'text'])||!text(raw.text,dossierLimits.maxTextChars,1))return null;
   return {kind:'observation',id,text:raw.text};
  case 'finding':
   if(!exactKeys(raw,[...base,'field','reason','values'])||typeof raw.field!=='string'||!(candidateFields as readonly string[]).includes(raw.field)||
    typeof raw.reason!=='string'||!(findingReasons as readonly string[]).includes(raw.reason)||!Array.isArray(raw.values)||raw.values.length>8||
    raw.values.some(v=>!text(v,dossierLimits.maxValueChars,1))||new Set(raw.values).size!==raw.values.length)return null;
   return {kind:'finding',id,field:raw.field as CandidateField,reason:raw.reason as FindingReason,values:[...raw.values as string[]].sort()};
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
  case 'decision':{
   const bound=withId&&Object.hasOwn(raw,'binding');
   if((bound&&(typeof raw.binding!=='string'||!/^[a-f0-9]{64}$/.test(raw.binding)))||
    !exactKeys(raw,[...base,'candidateId','outcome','reviewRef',...(bound?['binding']:[])])||typeof raw.candidateId!=='string'||!ENTRY_ID.test(raw.candidateId)||
    (raw.outcome!=='approve'&&raw.outcome!=='reject')||typeof raw.reviewRef!=='string'||!REVIEW_REF.test(raw.reviewRef))return null;
   return {kind:'decision',id,candidateId:raw.candidateId,outcome:raw.outcome,reviewRef:raw.reviewRef,...(bound?{binding:raw.binding as string}:{})};
  }
  default:return null;
 }
}
/** A link candidate must already be a public, parameter-free, non-shortened reviewed href. */
function linkValueAllowed(field:string,value:string):boolean{
 if(!isLinkField(field))return true;
 if(!parsedClinicReviewHref(field,value)||isKnownShortenerHref(value))return false;
 // Synthetic canaries in host or path can be syntactically valid links.
 if(/private[-_]?marker/i.test(value.replace(/%([a-f0-9]{2})/gi,(_,hex:string)=>String.fromCharCode(parseInt(hex,16)))))return false;
 // H34 (H33-05): field-aware semantic deny-list. A pass is NOT a semantic proof:
 // the editor's review stays the mandatory gate.
 return linkSemanticIssue(field,value)===null;
}
const may:Record<DossierRole,readonly DossierEntry['kind'][]>={
 engine:['candidate','finding','observation','raw_evidence'],
 editor:['decision','observation','informant'],
 viewer:[]
};
const clone=<T>(v:T):T=>structuredClone(v);

export type DossierStore={
 open(actor:DossierActor,slug:string,now:Date,retentionDays?:number,snapshot?:SourceSnapshot):string;
 append(actor:DossierActor,dossierId:string,entry:NewEntry,now:Date):string;
 /** H34 (H33-01): a dossier bound to a snapshot only accepts a run whose baseline equals the
  * snapshot bytes (`verification.source`) and honours the protections recorded in the dossier. */
 ingest(actor:DossierActor,dossierId:string,slug:string,snapshot:SourceSnapshot|undefined,entries:readonly NewEntry[],interrupted:boolean,now:Date,
  verification?:{source:Uint8Array;baseline:RunBaseline}):{appended:number;skippedNotAllowed:number};
 read(actor:DossierActor,dossierId:string,now:Date):Dossier;
 /** Approved web/facebook/instagram values, one per field at most. Not a publication authorization. */
 approvedLinkPatch(actor:DossierActor,dossierId:string,now:Date):Partial<Record<ClinicLinkField,string>>;
 purgeExpired(actor:DossierActor,now:Date):number;
 audit():readonly AuditRecord[];
 serialize(actor:DossierActor,now:Date):string;
};

const equivalentValue=(field:string,a:string,b:string)=>{
 if(a===b)return true;
 const x=fieldRetirementKey(field,a),y=fieldRetirementKey(field,b);
 return x!==null&&x===y;
};
/** Append-only replay of the history, in order. The latest decision on a
 * candidate wins, so a later rejection revokes an approval. H34 (H33-02b): a
 * negative finding about an equivalent value, appended AFTER an approval, makes
 * that approval `invalidated` (stale); only a later human decision can approve
 * it again. Rejections are never turned into anything else, and no entry is
 * rewritten: the history and the revocations stay intact. */
export function candidateStates(entries:readonly DossierEntry[]):Map<string,Exclude<CandidateState,'pending'>>{
 const state=new Map<string,Exclude<CandidateState,'pending'>>();
 const candidates=new Map<string,Extract<DossierEntry,{kind:'candidate'}>>();
 for(const e of entries){
  if(e.kind==='candidate')candidates.set(e.id,e);
  else if(e.kind==='decision')state.set(e.candidateId,e.outcome);
  else if(e.kind==='finding')for(const [candidateId,current] of state){
   const c=candidates.get(candidateId);
   if(current==='approve'&&c&&c.field===e.field&&e.values.some(v=>equivalentValue(c.field,v,c.value)))state.set(candidateId,'invalidated');
  }
 }
 return state;
}
function approvedFieldOf(entries:readonly DossierEntry[]):Map<string,string>{
 const approved=new Map<string,string>();
 for(const [candidateId,outcome] of candidateStates(entries)){
  if(outcome!=='approve')continue;
  const c=entries.find(e=>e.kind==='candidate'&&e.id===candidateId);
  if(c&&c.kind==='candidate')approved.set(candidateId,c.field);
 }
 return approved;
}

const storeIntegrity=(body:unknown)=>createHash('sha256').update('vet24:simulated-dossier-store:v2\0').update(JSON.stringify(body)).digest('hex');

function decisionBinding(dossierId:string,snapshot:SourceSnapshot,target:Extract<DossierEntry,{kind:'candidate'}>,decision:Extract<DossierEntry,{kind:'decision'}>){
 return createHash('sha256').update('vet24:simulated-dossier-decision:v1\0')
  .update(JSON.stringify([dossierId,snapshot.slug,snapshot.baseCommit,snapshot.blobSha,target.id,target.field,
   target.value,target.sourceRef,target.sources,decision.id,decision.outcome,decision.reviewRef])).digest('hex');
}

export function createSimulatedDossierStore():DossierStore{
 return buildStore([],{dossier:0,entry:0},null);
}
function buildStore(initial:readonly Dossier[],idCounters:{dossier:number;entry:number},lastTime:number|null):DossierStore{
 const dossiers=new Map<string,Dossier>(initial.map(d=>[d.dossierId,clone(d)]));
 const trail:AuditRecord[]=[];
 // H34 (H33-03): dossiers whose expiry an authorized operation has already observed.
 // They stay expired whatever clock a later call presents, without moving the store clock.
 const expiredSeen=new Set<string>();
 let seq=0;
 // Clock of the operation in flight: validated first, committed only when the operation succeeds.
 let pendingTime:number|null=null;
 const hex=(n:number)=>n.toString(16).padStart(4,'0');
 const log=(op:string,outcome:string,role:string)=>{trail.push({seq:++seq,op,outcome,role});};
 const actorOk=(actor:DossierActor)=>plain(actor)&&['engine','editor','viewer'].includes(actor.role)&&typeof actor.id==='string'&&ACTOR.test(actor.id);
 /** Checks the clock against the last ACCEPTED operation. It does not advance it:
  * a rejected operation (wrong role, invalid slug or entry, unknown dossier) can
  * never poison the clock of later legitimate operations. */
 const stamp=(now:Date)=>{
  if(!(now instanceof Date)||!Number.isFinite(now.getTime())||(lastTime!==null&&now.getTime()<lastTime))throw new DossierError('invalid_clock');
  return pendingTime=now.getTime();
 };
 const nextId=(kind:keyof typeof idCounters,offset=1)=>{
  const n=idCounters[kind]+offset;
  if(n>MAX_ID)throw new DossierError('invalid_snapshot');
  return (kind==='entry'?'e-':'dos-')+hex(n);
 };
 const guarded=<T>(op:string,actor:DossierActor,fn:()=>T):T=>{
  const role=actorOk(actor)?actor.role:'invalid';
  pendingTime=null;
  try{
   if(!actorOk(actor))throw new DossierError('invalid_actor');
   const result=fn();
   if(pendingTime!==null)lastTime=Math.max(lastTime??pendingTime,pendingTime);
   log(op,'ok',role);return result;
  }catch(error){
   log(op,error instanceof DossierError?error.code:'internal_error',role);
   throw error instanceof DossierError?error:new DossierError('invalid_entry');
  }finally{pendingTime=null;}
 };
 const expired=(d:Dossier,now:number)=>expiredSeen.has(d.dossierId)||Date.parse(d.retentionUntil)<=now;
 /** Call only after the actor's permission and the arguments were checked. */
 const live=(dossierId:string,now:number):Dossier=>{
  const d=typeof dossierId==='string'?dossiers.get(dossierId):undefined;
  if(!d)throw new DossierError('unknown_dossier');
  if(expiredSeen.has(d.dossierId))throw new DossierError('dossier_expired');
  if(now<Date.parse(d.openedAt))throw new DossierError('invalid_clock');
  // An observed expiry is irreversible: no later call with an earlier clock can read it again.
  if(Date.parse(d.retentionUntil)<=now){expiredSeen.add(d.dossierId);throw new DossierError('dossier_expired');}
  return d;
 };
 return {
  open(actor,slug,now,retentionDays=dossierLimits.defaultRetentionDays,snapshot){
   return guarded('open',actor,()=>{
    if(actor.role!=='editor')throw new DossierError('not_permitted');
    if(typeof slug!=='string'||!SLUG.test(slug)||slug.length>160)throw new DossierError('invalid_slug');
    if(!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>dossierLimits.maxRetentionDays)throw new DossierError('invalid_retention');
    if(snapshot!==undefined&&!validSnapshot(snapshot,slug))throw new DossierError('invalid_snapshot');
    const t=stamp(now);
    if(dossiers.size>=dossierLimits.maxDossiers)throw new DossierError('dossier_limit');
    // One dossier per sede at a time; an expired one must be purged before reopening.
    if([...dossiers.values()].some(d=>d.slug===slug))throw new DossierError('duplicate_slug');
    const dossierId=nextId('dossier');
    dossiers.set(dossierId,{schemaVersion:DOSSIER_SCHEMA,dossierId,slug,openedAt:new Date(t).toISOString(),
     retentionUntil:new Date(t+retentionDays*DAY).toISOString(),...(snapshot?{snapshot:clone(snapshot)}:{}),entries:[]});
    idCounters.dossier++;
    return dossierId;
   });
  },
  append(actor,dossierId,entry,now){
   return guarded('append',actor,()=>{
    const clean=validateEntry(entry,false);
    if(!clean)throw new DossierError('invalid_entry');
    if(!may[actor.role].includes(clean.kind))throw new DossierError('not_permitted');
    const t=stamp(now),d=live(dossierId,t);
    if((clean.kind==='candidate'||clean.kind==='finding')&&(d.snapshot||(clean.kind==='candidate'&&clean.sources)))throw new DossierError('not_permitted');
    if(d.entries.length>=dossierLimits.maxEntries)throw new DossierError('entry_limit');
    if(clean.kind==='candidate'&&!linkValueAllowed(clean.field,clean.value))throw new DossierError('value_not_allowed');
    const id=nextId('entry');
    if(clean.kind==='decision'){
     const target=d.entries.find(e=>e.kind==='candidate'&&e.id===clean.candidateId);
     if(!target||target.kind!=='candidate')throw new DossierError('unknown_candidate');
     if(clean.outcome==='approve'){
      // One effective approved value per field: never two competing links.
      const approved=approvedFieldOf(d.entries);
      for(const [otherId,field] of approved)if(otherId!==target.id&&field===target.field)throw new DossierError('conflicting_approval');
     }
     if(d.snapshot)clean.binding=decisionBinding(d.dossierId,d.snapshot,target,{...clean,id});
    }
    d.entries.push({...clean,id});
    idCounters.entry++;
    return id;
   });
  },
  ingest(actor,dossierId,slug,snapshot,entries,interrupted,now,verification){
   return guarded('ingest',actor,()=>{
    if(actor.role!=='engine')throw new DossierError('not_permitted');
    const d=live(dossierId,stamp(now));
    if(d.slug!==slug)throw new DossierError('branch_mismatch');
    if(d.snapshot?!sameSourceSnapshot(d.snapshot,snapshot):snapshot!==undefined)throw new DossierError('snapshot_mismatch');
    // An interrupted run writes nothing at all, whatever the caller passes.
    if(interrupted)return {appended:0,skippedNotAllowed:0};
    if(d.snapshot){
     // The baseline is checked against the authentic bytes, never taken on the caller's word.
     if(!verification||!plain(verification)||!plain(verification.baseline))throw new DossierError('baseline_unverified');
     const derived=deriveSnapshotValues(d.snapshot,verification.source);
     if(derived.status!=='derived')throw new DossierError('baseline_unverified');
     if(baselineMismatches(verification.baseline,derived.values).length)throw new DossierError('baseline_mismatch');
     // Every candidate or finding needs the verified baseline of its own field: a run cannot
     // skip the comparison for a field by leaving it out of its baseline.
     for(const e of entries)if(plain(e)&&(e.kind==='candidate'||e.kind==='finding')&&typeof e.field==='string'&&
      !Object.hasOwn(verification.baseline,e.field))throw new DossierError('baseline_unverified');
    }
    if(verification?.baseline){
     // Protections come from the dossier's own decisions: a current value an editor approved
     // is a protected human decision, whatever the caller declared.
     for(const [candidateId,state] of candidateStates(d.entries)){
      const c=d.entries.find(e=>e.kind==='candidate'&&e.id===candidateId);
      const declared=c?.kind==='candidate'?verification.baseline[c.field]:undefined;
      if(state==='approve'&&c?.kind==='candidate'&&declared&&declared.current&&equivalentValue(c.field,declared.current,c.value)&&!declared.protected)
       throw new DossierError('baseline_mismatch');
     }
    }
    const pending:DossierEntry[]=[];
    let skippedNotAllowed=0;
    const lastDecision=d.entries.findLastIndex(e=>e.kind==='decision');
    for(const entry of entries){
     const clean=validateEntry(entry,false);
     if(clean?.kind==='finding'){
      // The same finding is recorded again only once a human decision followed the previous one.
      const repeated=d.entries.some((e,i)=>i>lastDecision&&e.kind==='finding'&&e.field===clean.field&&e.reason===clean.reason&&
       JSON.stringify(e.values)===JSON.stringify(clean.values))||pending.some(e=>e.kind==='finding'&&e.field===clean.field&&e.reason===clean.reason&&
       JSON.stringify(e.values)===JSON.stringify(clean.values));
      if(repeated)continue;
      if(d.entries.length+pending.length>=dossierLimits.maxEntries)throw new DossierError('entry_limit');
      pending.push({...clean,id:nextId('entry',pending.length+1)});
      continue;
     }
     if(clean?.kind!=='candidate'||!clean.sources)throw new DossierError('invalid_entry');
     if(!linkValueAllowed(clean.field,clean.value)){skippedNotAllowed++;continue;}
     if(!clean.sources.length)throw new DossierError('invalid_entry');
     const exists=[...d.entries,...pending].some(e=>e.kind==='candidate'&&e.field===clean.field&&e.value===clean.value&&
      e.sourceRef===clean.sourceRef&&JSON.stringify(e.sources)===JSON.stringify(clean.sources));
     if(exists)continue;
     if(d.entries.length+pending.length>=dossierLimits.maxEntries)throw new DossierError('entry_limit');
     pending.push({...clean,id:nextId('entry',pending.length+1)});
    }
    d.entries.push(...pending);
    idCounters.entry+=pending.length;
    return {appended:pending.length,skippedNotAllowed};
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
  purgeExpired(actor,now){
   return guarded('purge',actor,()=>{
    if(actor.role!=='editor')throw new DossierError('not_permitted');
    const t=stamp(now);
    let n=0;
    for(const [id,d] of dossiers)if(expired(d,t)){dossiers.delete(id);expiredSeen.delete(id);n++;}
    return n;
   });
  },
  audit:()=>trail.map(r=>({...r})),
  serialize(actor,now){
   return guarded('serialize',actor,()=>{
    if(actor.role!=='editor')throw new DossierError('not_permitted');
    const t=stamp(now);
    const body={schemaVersion:STORE_SCHEMA,counters:{...idCounters},lastTime:Math.max(lastTime??t,t),
     dossiers:[...dossiers.values()].filter(d=>!expired(d,t))};
    return JSON.stringify({...body,integrity:storeIntegrity(body)});
   });
  }
 };
}

/** Restore a serialized store through the same strict validation. A tampered
 * snapshot (unknown kind or key, a decision about a missing candidate, two
 * effective approvals for one field, a value no longer allowed) is refused whole. */
export function restoreSimulatedDossierStore(serialized:string):DossierStore{
 let raw:unknown;
 try{raw=JSON.parse(serialized);}catch{throw new DossierError('invalid_snapshot');}
 if(!plain(raw))throw new DossierError('invalid_snapshot');
 const legacy=raw.schemaVersion===DOSSIER_SCHEMA;
 const keys=['schemaVersion','counters','dossiers',...(legacy?[]:['lastTime','integrity'])];
 if(!exactKeys(raw,keys)||(!legacy&&raw.schemaVersion!==STORE_SCHEMA)||!Array.isArray(raw.dossiers)||
  !plain(raw.counters)||!exactKeys(raw.counters,['dossier','entry'])||!Number.isSafeInteger(raw.counters.dossier)||!Number.isSafeInteger(raw.counters.entry)||
  raw.dossiers.length>dossierLimits.maxDossiers||(raw.counters.dossier as number)<0||(raw.counters.entry as number)<0||
  (raw.counters.dossier as number)>MAX_ID||(raw.counters.entry as number)>MAX_ID)throw new DossierError('invalid_snapshot');
 if(!legacy){
  const {integrity,...body}=raw;
  if(!Number.isSafeInteger(raw.lastTime)||Math.abs(raw.lastTime as number)>8.64e15||integrity!==storeIntegrity(body))
   throw new DossierError('invalid_snapshot');
 }
 const out:Dossier[]=[],ids=new Set<string>(),slugs=new Set<string>(),entryIds=new Set<string>();
 for(const item of raw.dossiers){
  if(!plain(item)||!exactKeys(item,['schemaVersion','dossierId','slug','openedAt','retentionUntil','entries',...(Object.hasOwn(item,'snapshot')?['snapshot']:[])])||item.schemaVersion!==DOSSIER_SCHEMA||
   typeof item.dossierId!=='string'||!DOSSIER_ID.test(item.dossierId)||item.dossierId==='dos-0000'||ids.has(item.dossierId)||
   typeof item.slug!=='string'||!SLUG.test(item.slug)||item.slug.length>160||slugs.has(item.slug)||
   !iso(item.openedAt)||!iso(item.retentionUntil)||Date.parse(item.retentionUntil)<=Date.parse(item.openedAt)||
   Date.parse(item.retentionUntil)-Date.parse(item.openedAt)>dossierLimits.maxRetentionDays*DAY||
   (Object.hasOwn(item,'snapshot')&&(legacy||!validSnapshot(item.snapshot,item.slug)))||
   !Array.isArray(item.entries)||item.entries.length>dossierLimits.maxEntries)throw new DossierError('invalid_snapshot');
  ids.add(item.dossierId);slugs.add(item.slug);
  const entries:DossierEntry[]=[];
  for(const e of item.entries){
   const clean=validateEntry(e,true);
   if(!clean||entryIds.has(clean.id)||parseInt(clean.id.slice(2),16)<=parseInt(entries.at(-1)?.id.slice(2)??'0',16)||
    (clean.kind==='candidate'&&(!linkValueAllowed(clean.field,clean.value)||(item.snapshot&&!clean.sources?.length)||(clean.sources&&(legacy||!clean.sources.length)))))throw new DossierError('invalid_snapshot');
   if(clean.kind==='decision'){
    const target=entries.find(x=>x.kind==='candidate'&&x.id===clean.candidateId);
    if(!target||target.kind!=='candidate'||clean.binding!==
     (validSnapshot(item.snapshot,item.slug)?decisionBinding(item.dossierId,item.snapshot,target,clean):undefined)||(clean.outcome==='approve'&&
     [...approvedFieldOf(entries)].some(([id,field])=>id!==target.id&&field===target.field)))throw new DossierError('invalid_snapshot');
   }
   entryIds.add(clean.id);entries.push(clean);
  }
  out.push({schemaVersion:DOSSIER_SCHEMA,dossierId:item.dossierId,slug:item.slug,openedAt:item.openedAt,retentionUntil:item.retentionUntil,
   ...(validSnapshot(item.snapshot,item.slug)?{snapshot:item.snapshot}:{}),entries});
 }
 // Counters must be at or past every id already issued, or the next id would collide.
 const maxOf=(ids:Iterable<string>)=>Math.max(0,...[...ids].map(id=>parseInt(id.slice(id.indexOf('-')+1),16)));
 if((raw.counters.dossier as number)<maxOf(ids)||(raw.counters.entry as number)<maxOf(entryIds))throw new DossierError('invalid_snapshot');
 const openedAt=Math.max(-Infinity,...out.map(d=>Date.parse(d.openedAt)));
 const lastTime=(raw.lastTime as number|undefined)??(Number.isFinite(openedAt)?openedAt:null);
 if(lastTime!==null&&lastTime<openedAt)throw new DossierError('invalid_snapshot');
 return buildStore(out,{dossier:raw.counters.dossier as number,entry:raw.counters.entry as number},lastTime);
}
