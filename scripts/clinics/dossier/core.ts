import {createHash} from 'node:crypto';
import type {SourceSnapshot} from '../project-reviewed-link-patch.ts';
import {parsedClinicReviewHref} from '../../../src/lib/clinic-link-review.ts';
import {isKnownShortenerHref} from '../../../src/lib/known-shortener.ts';
import type {ClinicLinkField} from '../../../src/lib/clinic-links.ts';
import {fieldRetirementKey} from '../field-values.ts';
import {linkSemanticIssue} from '../link-semantic-gate.ts';
import {baselineMismatches,deriveSnapshotValues,type RunBaseline} from '../editorial-baseline.ts';

/** H36 (F4.0) — PURE core of the private dossier.
 *
 * Every business rule of the dossier lives here and only here: roles and
 * permissions, strict entry validation, the link gate, the baseline check
 * against the snapshot bytes, protections and retirements (from the dossier's
 * own decisions AND from the protection registry), finding deduplication,
 * candidate states and invalidation, the clock rule and retention.
 *
 * "Pure" means: no I/O, no clock, no randomness, no global mutable state and no
 * dependency on any storage adapter. Inputs are plain values (a dossier, the
 * store head, a clock reading already obtained from the trusted clock port, a
 * registry record already obtained from the registry port) and the output is a
 * `Plan`: the value to return plus the exact writes an adapter must commit
 * atomically under the stated preconditions. A rejected operation throws a
 * `DossierError` BEFORE any plan exists, so it can never produce a persistible
 * effect (H35-02). Deterministic digests (sha256 of a canonical tuple) are pure
 * functions and allowed; keyed integrity goes through the integrity port in the
 * service, never here. */

export const DOSSIER_SCHEMA=1;
const maxStoredBytes=1024*1024;
// Keep space for a sealed capacity flag and growth of the revision counter.
const maxActiveBytes=maxStoredBytes-128;
const storedBytes=(d:Dossier)=>Buffer.byteLength(JSON.stringify(d),'utf8');
export const publishableFields=['web','facebook','instagram'] as const satisfies readonly ClinicLinkField[];
export const candidateFields=['telefono1','telefono2','whatsapp','web','facebook','instagram','nombre','zona','direccion','provincia','ubicacion'] as const;
export type CandidateField=typeof candidateFields[number];
export type DossierRole='engine'|'editor'|'viewer';
export type DossierActor={role:DossierRole;id:string};
export type CandidateSource={id:string;provenanceId:string};
/** Typed negative evidence from a run (H33-02a/b). It never decides; it only makes
 * earlier approvals of an equivalent value stale until a LATER human decision.
 * H36 (H35-03): `complete:false` means the run found more retired values than a
 * finding can represent; such a finding invalidates EVERY approval of its field
 * (fail closed), so no representation limit can let a contradicted approval survive. */
export const findingReasons=['retired_link','retired_value','shortener_review_required'] as const;
export type FindingReason=typeof findingReasons[number];
export type CandidateState='pending'|'approve'|'reject'|'invalidated';
export type DossierEntry=
 |{kind:'candidate';id:string;field:CandidateField;value:string;sourceRef:string;sources?:CandidateSource[]}
 |{kind:'observation';id:string;text:string}
 |{kind:'finding';id:string;field:CandidateField;reason:FindingReason;values:string[];complete:boolean}
 |{kind:'raw_evidence';id:string;sourceRef:string;content:string}
 |{kind:'informant';id:string;contact:{name?:string;phone?:string;email?:string}}
 |{kind:'decision';id:string;candidateId:string;outcome:'approve'|'reject';reviewRef:string;binding?:string;
  /** H40 (H39-01): approvals of the same field this approval irreversibly replaces. Derived by the
   * core when they were masked by a registry retirement; never accepted from a caller. */
  supersedes?:string[]};
type DistributiveOmit<T,K extends keyof never>=T extends unknown?Omit<T,K>:never;
/** A new entry as a caller submits it. A finding's `complete` defaults to true. */
export type NewEntry=DistributiveOmit<Exclude<DossierEntry,{kind:'finding'}>,'id'|'binding'|'supersedes'>|
 {kind:'finding';field:CandidateField;reason:FindingReason;values:string[];complete?:boolean};
/** `revision` counts committed transitions of this dossier: it is the optimistic
 * concurrency token a caller passes back as `expectedRevision`. */
export type Dossier={schemaVersion:typeof DOSSIER_SCHEMA;dossierId:string;slug:string;openedAt:string;retentionUntil:string;revision:number;snapshot?:SourceSnapshot;entries:DossierEntry[];capacityBlocked?:true};
export type AuditRecord={seq:number;op:string;outcome:string;role:string};
export const dossierLimits={maxDossiers:64,maxEntries:256,
 /** H36 (H35-03): extra room reserved for findings only, so a full dossier still records negative evidence. */
 findingReserve:64,
 /** H36 (H35-03): values one finding can hold; more makes the finding `complete:false` (whole field). */
 maxFindingValues:64,
 maxValueChars:2048,maxTextChars:2000,maxRawChars:65536,defaultRetentionDays:90,maxRetentionDays:365} as const;

export type DossierErrorCode='invalid_actor'|'not_permitted'|'invalid_slug'|'invalid_clock'|'dossier_limit'|'unknown_dossier'|'dossier_expired'|'invalid_entry'|
 'entry_limit'|'value_not_allowed'|'unknown_candidate'|'conflicting_approval'|'invalid_retention'|'invalid_snapshot'|'duplicate_slug'|'branch_mismatch'|'snapshot_mismatch'|
 'baseline_mismatch'|'baseline_unverified'|
 // H36 (F4.0)
 'revision_conflict'|'precondition_required'|'protection_mismatch'|'retirement_mismatch'|'value_retired'|'integrity_failure'|'rollback_detected'|
 // H37 (F4.1): infrastructure outcomes, distinct from a CAS conflict and from a rule. Every one but
 // `commit_outcome_unknown` means NOTHING was applied; that one means the outcome could not be
 // established and the caller must re-read before retrying (see ADR-F4-002).
 'storage_unavailable'|'storage_constraint'|'commit_outcome_unknown'|'audit_unavailable'|
 // H40 (ADR-F4-004): continuity of the whole fixture store. None of them is a rule outcome and none
 // means "nothing happened" except where stated: `reconcile_required` means a transition may be pending.
 'continuity_required'|'continuity_mismatch'|'identity_mismatch'|'partial_restore'|'reconcile_required';
/** Only a fixed code; never a value, slug, identifier or marker. */
export class DossierError extends Error{readonly code:DossierErrorCode;constructor(code:DossierErrorCode){super(code);this.code=code;}}

// ---------------------------------------------------------------- store head and plans
/** The single global row of a store: its version (CAS token of every commit), the accepted
 * clock and the id counters. */
export type StoreHead={version:number;lastTime:number|null;counters:{dossier:number;entry:number}};
/** A reading of the trusted clock port. `attested`: the reading may advance the store clock
 * when the operation is ACCEPTED. A non-attested reading is only checked, never stored. */
export type ClockReading={t:number;attested:boolean};
export type DossierWrite=
 |{kind:'put';dossier:Dossier;expectedRevision:number|null}
 |{kind:'delete';dossierId:string;expectedRevision:number};
/** What an accepted operation commits: all of it atomically, or nothing. `head` is the next head;
 * the commit precondition is always `head.version === current.version` (plus each write's revision). */
export type Plan<T>={value:T;head:StoreHead;writes:DossierWrite[]};
export const needsCommit=(current:StoreHead,plan:Plan<unknown>)=>plan.writes.length>0||plan.head.lastTime!==current.lastTime||
 plan.head.counters.dossier!==current.counters.dossier||plan.head.counters.entry!==current.counters.entry;

// ---------------------------------------------------------------- protection registry records
/** Editorial protections and retirements per field, as the protection registry records them.
 * Never the engine's word (H35 O-1).
 *
 * H37 (ADR-F4-002): a registry keeps no retired VALUE, only retirement MARKS (sha256 digests), so
 * a persistent registry never stores a raw URL or phone. Three kinds of mark exist:
 * - `equiv:` the digest of the field's equivalence key (`fieldRetirementKey`), or of the exact
 *   value when the field has no key. Two values share it exactly when `equivalentValue` holds, so
 *   comparing marks is the same rule as comparing values (H36);
 * - `href0003:` and `host0003:` the keys migration 0003 (`admin_link_retirements`) already stores
 *   for link fields: the parsed review href and its host. A host mark retires every link on that host.
 * A value is retired when ANY of its marks is in the record. */
export type RetirementMark=string;
/** `protected:null`: the registry knows retirements of the field but not whether it is protected
 * (migration 0003 records retirements only). The run's declaration is then not compared, and the
 * field is still closed to a run without a baseline when it has a retirement (H37, ADR-F4-002). */
export type FieldProtection={protected:boolean|null;retired:readonly RetirementMark[]};
/** `revision` is an opaque concurrency token of the registry for that sede: the service commits
 * under it, so an approval never lands on a registry that changed after it was read (H37). The
 * rules never read it. */
export type RegistryRecord={source:'registry'|'simulated_empty';fields:Partial<Record<CandidateField,FieldProtection>>;revision?:string};
export const emptyRegistryRecord=():RegistryRecord=>({source:'simulated_empty',fields:{}});
const sha256=(text:string)=>createHash('sha256').update(text).digest('hex');
/** The equivalence mark of one value of one field (what a registry stores instead of the value). */
export function retirementMark(field:CandidateField,value:string):RetirementMark{
 const key=fieldRetirementKey(field,value);
 return 'equiv:'+sha256('vet24:dossier:retired:v1\0'+field+'\0'+(key===null?'r:'+value:'k:'+key));
}
/** Every mark a value matches: its equivalence mark and, for a link field, the 0003 href and host keys. */
export function retirementMarks(field:CandidateField,value:string):RetirementMark[]{
 const marks=[retirementMark(field,value)];
 const url=isLinkField(field)?parsedClinicReviewHref(field,value):null;
 if(url){
  marks.push('href0003:'+sha256('vet24:retired:href:v1\0'+url.href));
  marks.push('host0003:'+sha256('vet24:retired:host:v1\0'+url.hostname.replace(/^www\./,'').replace(/\.$/,'')));
 }
 return marks;
}

// ---------------------------------------------------------------- validation helpers
const DAY=86_400_000;
const SLUG=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTOR=/^[a-z0-9][a-z0-9-]{3,39}$/;
const SOURCE_REF=/^[a-z0-9][a-z0-9_-]{0,31}$/;
const REVIEW_REF=/^review-[a-z0-9-]{1,48}$/;
const ENTRY_ID=/^e-(?:[0-9a-f]{4}|[1-9a-f][0-9a-f]{4,7})$/;
const entryNumber=(id:string)=>parseInt(id.slice(2),16);
export const MAX_ID=0xffffffff;
const SHA1=/^[a-f0-9]{40}$/;
const SOURCE_ID=/^[a-zA-Z0-9_-]{1,32}$/;
const DOSSIER_ID=/^dos-(?:[0-9a-f]{4}|[1-9a-f][0-9a-f]{4,7})$/;
const CONTROL=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const text=(v:unknown,max:number,min=0):v is string=>typeof v==='string'&&v.length>=min&&v.length<=max&&!CONTROL.test(v);
export const plain=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
export const exactKeys=(v:Record<string,unknown>,keys:readonly string[])=>{const k=Object.keys(v);return k.length===keys.length&&keys.every(x=>Object.hasOwn(v,x));};
const iso=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
const isLinkField=(f:string):f is ClinicLinkField=>(publishableFields as readonly string[]).includes(f);
const isCandidateField=(f:unknown):f is CandidateField=>typeof f==='string'&&(candidateFields as readonly string[]).includes(f);
export const clone=<T>(v:T):T=>structuredClone(v);

export function validSnapshot(raw:unknown,slug:string):raw is SourceSnapshot{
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
/** Strict validation of one entry (new or stored). Returns a clean copy or null. */
export function validateEntry(raw:unknown,withId:boolean):DossierEntry|null{
 if(!plain(raw)||typeof raw.kind!=='string')return null;
 const base=withId?['kind','id']:['kind'];
 if(withId&&!(typeof raw.id==='string'&&ENTRY_ID.test(raw.id)))return null;
 const id=(withId?raw.id:'e-0000') as string;
 switch(raw.kind){
  case 'candidate':{
   const hasSources=Object.hasOwn(raw,'sources');
   const sources=hasSources?cleanSources(raw.sources):null;
   if((hasSources&&!sources)||!exactKeys(raw,[...base,'field','value','sourceRef',...(hasSources?['sources']:[])])||!isCandidateField(raw.field)||
    !text(raw.value,dossierLimits.maxValueChars,1)||!text(raw.sourceRef,32,1)||!SOURCE_REF.test(raw.sourceRef))return null;
   return {kind:'candidate',id,field:raw.field,value:raw.value,sourceRef:raw.sourceRef,...(sources?{sources}:{})};
  }
  case 'observation':
   if(!exactKeys(raw,[...base,'text'])||!text(raw.text,dossierLimits.maxTextChars,1))return null;
   return {kind:'observation',id,text:raw.text};
  case 'finding':{
   // Stored findings always carry `complete`; a new one may omit it (true).
   const hasComplete=Object.hasOwn(raw,'complete');
   if((withId&&!hasComplete)||(hasComplete&&typeof raw.complete!=='boolean'))return null;
   if(!exactKeys(raw,[...base,'field','reason','values',...(hasComplete?['complete']:[])])||!isCandidateField(raw.field)||
    typeof raw.reason!=='string'||!(findingReasons as readonly string[]).includes(raw.reason)||!Array.isArray(raw.values)||
    raw.values.length>dossierLimits.maxFindingValues||raw.values.some(v=>!text(v,dossierLimits.maxValueChars,1))||new Set(raw.values).size!==raw.values.length)return null;
   const complete=hasComplete?raw.complete as boolean:true;
   // A complete finding with no value says nothing; an incomplete one covers the whole field.
   if(complete&&raw.values.length===0&&raw.reason==='retired_value')return null;
   return {kind:'finding',id,field:raw.field,reason:raw.reason as FindingReason,values:[...raw.values as string[]].sort(),complete};
  }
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
   // H40: only a STORED approval may carry a substitution, as a sorted, non-empty set of entry ids.
   const sup=withId&&Object.hasOwn(raw,'supersedes');
   if(sup&&(!Array.isArray(raw.supersedes)||raw.supersedes.length<1||raw.supersedes.length>dossierLimits.maxEntries||raw.outcome!=='approve'||
    raw.supersedes.some((x,n,a)=>typeof x!=='string'||!ENTRY_ID.test(x)||x===raw.candidateId||(n>0&&!(entryNumber(a[n-1] as string)<entryNumber(x))))))return null;
   if((bound&&(typeof raw.binding!=='string'||!/^[a-f0-9]{64}$/.test(raw.binding)))||
    !exactKeys(raw,[...base,'candidateId','outcome','reviewRef',...(bound?['binding']:[]),...(sup?['supersedes']:[])])||typeof raw.candidateId!=='string'||!ENTRY_ID.test(raw.candidateId)||
    (raw.outcome!=='approve'&&raw.outcome!=='reject')||typeof raw.reviewRef!=='string'||!REVIEW_REF.test(raw.reviewRef))return null;
   return {kind:'decision',id,candidateId:raw.candidateId,outcome:raw.outcome,reviewRef:raw.reviewRef,...(bound?{binding:raw.binding as string}:{}),
    ...(sup?{supersedes:[...raw.supersedes as string[]]}:{})};
  }
  default:return null;
 }
}
/** A link candidate must already be a public, parameter-free, non-shortened reviewed href,
 * and must pass the field-aware semantic deny-list. Passing is NOT a semantic proof: the
 * editor's review stays the mandatory gate (H33-05, H35-05). */
export function linkValueAllowed(field:string,value:string):boolean{
 if(!isLinkField(field))return true;
 if(!parsedClinicReviewHref(field,value)||isKnownShortenerHref(value))return false;
 if(/private[-_]?marker/i.test(value.replace(/%([a-f0-9]{2})/gi,(_,hex:string)=>String.fromCharCode(parseInt(hex,16)))))return false;
 return linkSemanticIssue(field,value)===null;
}

// ---------------------------------------------------------------- roles
const may:Record<DossierRole,readonly DossierEntry['kind'][]>={
 engine:['candidate','finding','observation','raw_evidence'],
 editor:['decision','observation','informant'],
 viewer:[]
};
export type DossierOp='open'|'append'|'ingest'|'read'|'approved_patch'|'editorial_view'|'purge'|'serialize';
const opRoles:Record<Exclude<DossierOp,'append'>,readonly DossierRole[]>={
 open:['editor'],ingest:['engine'],read:['editor','viewer'],approved_patch:['editor'],editorial_view:['editor'],purge:['editor'],serialize:['editor']
};
export const actorOk=(actor:unknown):actor is DossierActor=>plain(actor)&&typeof actor.role==='string'&&['engine','editor','viewer'].includes(actor.role)&&
 typeof actor.id==='string'&&ACTOR.test(actor.id);
export function requireActor(actor:unknown):DossierActor{
 if(!actorOk(actor))throw new DossierError('invalid_actor');
 return actor;
}
export function requireRole(actor:DossierActor,op:Exclude<DossierOp,'append'>){
 if(!opRoles[op].includes(actor.role))throw new DossierError('not_permitted');
}

// ---------------------------------------------------------------- clock and retention
/** Checks a reading against the last ACCEPTED clock. Never advances it. */
export function admitClock(reading:ClockReading,head:StoreHead):number{
 if(!plain(reading)||typeof reading.t!=='number'||!Number.isFinite(reading.t)||(head.lastTime!==null&&reading.t<head.lastTime))
  throw new DossierError('invalid_clock');
 return reading.t;
}
/** The head after an ACCEPTED operation: an attested reading advances the clock, monotonically. */
export function advance(head:StoreHead,reading:ClockReading):StoreHead{
 const lastTime=reading.attested?Math.max(head.lastTime??reading.t,reading.t):head.lastTime;
 return {version:head.version,lastTime,counters:{...head.counters}};
}
/** Expired for good: the retention ended at or before the ACCEPTED clock. Irreversible because
 * the accepted clock is monotonic and persisted; never derived from a rejected operation (H35-02). */
export const expiredAtAcceptedClock=(d:Dossier,head:StoreHead)=>head.lastTime!==null&&Date.parse(d.retentionUntil)<=head.lastTime;
/** Call only after permissions and arguments were checked. Throws without effects. */
export function assertLive(d:Dossier|null|undefined,t:number,head:StoreHead):Dossier{
 if(!d)throw new DossierError('unknown_dossier');
 if(expiredAtAcceptedClock(d,head))throw new DossierError('dossier_expired');
 if(t<Date.parse(d.openedAt))throw new DossierError('invalid_clock');
 // Expired at the request time: refused, and nothing is remembered from this refusal.
 if(Date.parse(d.retentionUntil)<=t)throw new DossierError('dossier_expired');
 return d;
}
const hex=(n:number)=>n.toString(16).padStart(4,'0');
function nextId(head:StoreHead,kind:'dossier'|'entry',offset=1){
 const n=head.counters[kind]+offset;
 if(n>MAX_ID)throw new DossierError('invalid_snapshot');
 return (kind==='entry'?'e-':'dos-')+hex(n);
}

// ---------------------------------------------------------------- candidate states
export const equivalentValue=(field:string,a:string,b:string)=>{
 if(a===b)return true;
 const x=fieldRetirementKey(field,a),y=fieldRetirementKey(field,b);
 return x!==null&&x===y;
};
const findingCovers=(f:{field:string;values:readonly string[];complete?:boolean},c:{field:string;value:string})=>
 c.field===f.field&&(f.complete===false||f.values.some(v=>equivalentValue(c.field,v,c.value)));
/** Append-only replay of the history, in order. The latest decision on a candidate wins, so a
 * later rejection revokes an approval. A negative finding about an equivalent value (or an
 * incomplete finding about the field), appended AFTER an approval, makes it `invalidated`;
 * only a later human decision can approve it again. With a registry record, an approval of a
 * value the registry retires is `invalidated` whatever its position: the registry is the
 * authority on retirements, not the engine (H35 O-1). Rejections are never changed.
 *
 * H40 (H39-01): an approval that `supersedes` earlier approvals makes them `invalidated` at that
 * point of the history, for good: removing the registry retirement that masked them (a `clear`),
 * or rejecting the replacement later, never revives them. Only a new explicit decision does. This
 * single reducer serves writes, replay, restore and projection. */
export function candidateStates(entries:readonly DossierEntry[],registry?:RegistryRecord):Map<string,Exclude<CandidateState,'pending'>>{
 const state=new Map<string,Exclude<CandidateState,'pending'>>();
 const candidates=new Map<string,Extract<DossierEntry,{kind:'candidate'}>>();
 for(const e of entries){
  if(e.kind==='candidate')candidates.set(e.id,e);
  else if(e.kind==='decision'){
   state.set(e.candidateId,e.outcome);
   for(const replaced of e.supersedes??[])if(state.get(replaced)==='approve')state.set(replaced,'invalidated');
  }
  else if(e.kind==='finding')for(const [candidateId,current] of state){
   const c=candidates.get(candidateId);
   if(current==='approve'&&c&&findingCovers(e,c))state.set(candidateId,'invalidated');
  }
 }
 if(registry)for(const [candidateId,current] of state){
  const c=candidates.get(candidateId);
  if(current==='approve'&&c&&registryRetires(registry,c.field,c.value))state.set(candidateId,'invalidated');
 }
 return state;
}
export function registryRetires(registry:RegistryRecord,field:CandidateField,value:string){
 const retired=new Set(registry.fields[field]?.retired??[]);
 if(retired.size===0)return false;
 if(retirementMarks(field,value).some(m=>retired.has(m)))return true;
 // An exact 0003 href hash cannot disprove equivalence to another spelling.
 return [...retired].some(mark=>mark.startsWith('href0003:'));
}
function approvedFieldOf(entries:readonly DossierEntry[],registry?:RegistryRecord):Map<string,CandidateField>{
 const approved=new Map<string,CandidateField>();
 for(const [candidateId,outcome] of candidateStates(entries,registry)){
  if(outcome!=='approve')continue;
  const c=entries.find(e=>e.kind==='candidate'&&e.id===candidateId);
  if(c&&c.kind==='candidate')approved.set(candidateId,c.field);
 }
 return approved;
}
/** A dossier that could not record more negative evidence: nothing in it may leave (H35-03). */
export const saturated=(d:Dossier)=>d.entries.length>=dossierLimits.maxEntries+dossierLimits.findingReserve||
 d.capacityBlocked===true||storedBytes(d)>maxActiveBytes;
/** H40 (H39-01): two effective approvals of one field are an incoherent history, never a choice
 * by traversal order: every projection fails closed. */
function assertSingleApproval(approved:Map<string,CandidateField>){
 const seen=new Set<CandidateField>();
 for(const field of approved.values()){
  if(seen.has(field))throw new DossierError('integrity_failure');
  seen.add(field);
 }
}
/** Approved web/facebook/instagram values, one per field at most. Not an authorization. */
export function approvedLinkPatchOf(d:Dossier,registry?:RegistryRecord):Partial<Record<ClinicLinkField,string>>{
 const patch=Object.create(Object.prototype) as Partial<Record<ClinicLinkField,string>>;
 const approved=approvedFieldOf(d.entries,registry);
 assertSingleApproval(approved);
 if(saturated(d))return patch;
 for(const [candidateId,field] of approved){
  if(!isLinkField(field))continue;
  const c=d.entries.find(e=>e.kind==='candidate'&&e.id===candidateId);
  if(c&&c.kind==='candidate'&&linkValueAllowed(c.field,c.value))patch[field]=c.value;
 }
 return patch;
}
export function decisionBinding(dossierId:string,snapshot:SourceSnapshot,target:Extract<DossierEntry,{kind:'candidate'}>,decision:Extract<DossierEntry,{kind:'decision'}>){
 const tuple=[dossierId,snapshot.slug,snapshot.baseCommit,snapshot.blobSha,target.id,target.field,
  target.value,target.sourceRef,target.sources,decision.id,decision.outcome,decision.reviewRef];
 // H40: a substitution is bound too (versioned domain); a decision without one keeps the v1 binding.
 if(decision.supersedes)return createHash('sha256').update('vet24:simulated-dossier-decision:v2\0').update(JSON.stringify([...tuple,decision.supersedes])).digest('hex');
 return createHash('sha256').update('vet24:simulated-dossier-decision:v1\0').update(JSON.stringify(tuple)).digest('hex');
}
/** H40 (H39-01): the approvals of `field` that are effective in the dossier's own history but
 * masked by a registry retirement. Approving another value of the field replaces them for good. */
function maskedApprovals(entries:readonly DossierEntry[],registry:RegistryRecord,field:CandidateField,except:string):string[]{
 const effective=approvedFieldOf(entries,registry);
 return [...approvedFieldOf(entries)].filter(([id,f])=>f===field&&id!==except&&!effective.has(id)).map(([id])=>id)
  .sort((a,b)=>entryNumber(a)-entryNumber(b));
}

// ---------------------------------------------------------------- registry vs run
/** H36 (H35 O-1): a run's declared protections and retirements must agree with the registry.
 * A protection differing in either direction means the run decided on another baseline; a
 * registry retirement the run omits would let it propose a retired value. Extra retirements
 * in the run are conservative and allowed. */
export function checkRunAgainstRegistry(baseline:RunBaseline,registry:RegistryRecord,runFields:ReadonlySet<string>){
 for(const field of candidateFields){
  const known=registry.fields[field];
  if(!known)continue;
  const declared=baseline[field];
  if(!declared){
   if(runFields.has(field)&&(known.protected||known.retired.length))throw new DossierError('baseline_unverified');
   continue;
  }
  if(!plain(declared)||typeof declared.protected!=='boolean'||!Array.isArray(declared.retired))throw new DossierError('baseline_unverified');
  if(known.protected!==null&&declared.protected!==known.protected)throw new DossierError('protection_mismatch');
  // Every registry mark must be matched by a value the run declares retired (an equivalent form counts).
  const declaredMarks=new Set(declared.retired.flatMap(r=>typeof r==='string'?retirementMarks(field,r):[]));
  if(known.retired.some(m=>!declaredMarks.has(m)))throw new DossierError('retirement_mismatch');
 }
}

// ---------------------------------------------------------------- plans
export type Precondition={expectedRevision:number};
const touched=(d:Dossier,entries:DossierEntry[]):Dossier=>({...d,revision:d.revision+1,entries:[...d.entries,...entries]});
function checkPrecondition(d:Dossier,precondition:Precondition|undefined){
 if(precondition===undefined)return;
 if(!plain(precondition)||!exactKeys(precondition,['expectedRevision'])||!Number.isSafeInteger(precondition.expectedRevision))throw new DossierError('invalid_entry');
 if(precondition.expectedRevision!==d.revision)throw new DossierError('revision_conflict');
}

export function planOpen(i:{actor:DossierActor;slug:unknown;retentionDays:unknown;snapshot:unknown;reading:ClockReading;head:StoreHead;existing:readonly Dossier[]}):Plan<string>{
 requireRole(i.actor,'open');
 const {slug,retentionDays,snapshot}=i;
 if(typeof slug!=='string'||!SLUG.test(slug)||slug.length>160)throw new DossierError('invalid_slug');
 if(typeof retentionDays!=='number'||!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>dossierLimits.maxRetentionDays)throw new DossierError('invalid_retention');
 if(snapshot!==undefined&&!validSnapshot(snapshot,slug))throw new DossierError('invalid_snapshot');
 const t=admitClock(i.reading,i.head);
 if(i.existing.length>=dossierLimits.maxDossiers)throw new DossierError('dossier_limit');
 // One dossier per sede at a time; an expired one must be purged before reopening.
 if(i.existing.some(d=>d.slug===slug))throw new DossierError('duplicate_slug');
 const dossierId=nextId(i.head,'dossier');
 const head=advance(i.head,i.reading);
 head.counters.dossier++;
 const dossier:Dossier={schemaVersion:DOSSIER_SCHEMA,dossierId,slug,openedAt:new Date(t).toISOString(),
  retentionUntil:new Date(t+retentionDays*DAY).toISOString(),revision:1,...(snapshot?{snapshot:clone(snapshot as SourceSnapshot)}:{}),entries:[]};
 return {value:dossierId,head,writes:[{kind:'put',dossier,expectedRevision:null}]};
}

export function planAppend(i:{actor:DossierActor;dossier:Dossier|null;entry:unknown;reading:ClockReading;head:StoreHead;registry:RegistryRecord;precondition?:Precondition}):Plan<string>{
 const clean=validateEntry(i.entry,false);
 if(!clean)throw new DossierError('invalid_entry');
 if(!may[i.actor.role].includes(clean.kind))throw new DossierError('not_permitted');
 const t=admitClock(i.reading,i.head),d=assertLive(i.dossier,t,i.head);
 if((clean.kind==='candidate'||clean.kind==='finding')&&(d.snapshot||(clean.kind==='candidate'&&clean.sources)))throw new DossierError('not_permitted');
 const negative=clean.kind==='finding'||(clean.kind==='decision'&&clean.outcome==='reject');
 const capacity=dossierLimits.maxEntries+(negative?dossierLimits.findingReserve:0);
 if(d.entries.length>=capacity)throw new DossierError('entry_limit');
 if(clean.kind==='candidate'&&!linkValueAllowed(clean.field,clean.value))throw new DossierError('value_not_allowed');
 checkPrecondition(d,i.precondition);
 const id=nextId(i.head,'entry');
 if(clean.kind==='decision'){
  const target=d.entries.find(e=>e.kind==='candidate'&&e.id===clean.candidateId);
  if(!target||target.kind!=='candidate')throw new DossierError('unknown_candidate');
  if(clean.outcome==='approve'){
   // H36: an approval that can reach a proposal must name the revision it was decided on, so a
   // finding committed meanwhile can never be overtaken by a stale approval.
   if(d.snapshot&&i.precondition===undefined)throw new DossierError('precondition_required');
   if(registryRetires(i.registry,target.field,target.value))throw new DossierError('value_retired');
   // One effective approved value per field: never two competing links.
   const effective=approvedFieldOf(d.entries,i.registry);
   assertSingleApproval(effective);
   for(const [otherId,field] of effective)if(otherId!==target.id&&field===target.field)throw new DossierError('conflicting_approval');
   // H40 (H39-01): an approval masked only by a registry retirement is replaced here, explicitly and
   // irreversibly, so neither a later `clear` nor a restore can leave two approvals of one field.
   const supersedes=maskedApprovals(d.entries,i.registry,target.field,target.id);
   if(supersedes.length)clean.supersedes=supersedes;
  }
  if(d.snapshot)clean.binding=decisionBinding(d.dossierId,d.snapshot,target,{...clean,id});
 }
 const head=advance(i.head,i.reading);
 head.counters.entry++;
 const next=touched(d,[{...clean,id}]);
 if(storedBytes(next)>maxActiveBytes){
  if(!negative||saturated(d))throw new DossierError('storage_constraint');
  head.counters.entry--;
  return {value:'capacity_blocked',head,writes:[{kind:'put',dossier:{...touched(d,[]),capacityBlocked:true},expectedRevision:d.revision}]};
 }
 return {value:id,head,writes:[{kind:'put',dossier:next,expectedRevision:d.revision}]};
}

export type IngestVerification={source:Uint8Array;baseline:RunBaseline};
/** `skippedCapacity`: candidates left out because the dossier had no regular room; findings are
 * never left out (they use the reserve), and a saturated dossier releases nothing. */
export type IngestResult={appended:number;skippedNotAllowed:number;skippedCapacity:number};
export function planIngest(i:{actor:DossierActor;dossier:Dossier|null;slug:unknown;snapshot:unknown;entries:readonly unknown[];interrupted:boolean;
 verification?:IngestVerification;reading:ClockReading;head:StoreHead;registry:RegistryRecord}):Plan<IngestResult>{
 requireRole(i.actor,'ingest');
 const d=assertLive(i.dossier,admitClock(i.reading,i.head),i.head);
 if(d.slug!==i.slug)throw new DossierError('branch_mismatch');
 if(d.snapshot?!sameSourceSnapshot(d.snapshot,i.snapshot):i.snapshot!==undefined)throw new DossierError('snapshot_mismatch');
 // An interrupted run writes nothing at all, whatever the caller passes.
 if(i.interrupted)return {value:{appended:0,skippedNotAllowed:0,skippedCapacity:0},head:advance(i.head,i.reading),writes:[]};
 if(!Array.isArray(i.entries))throw new DossierError('invalid_entry');
 const verification=i.verification;
 const runFields=new Set(i.entries.flatMap(e=>plain(e)&&(e.kind==='candidate'||e.kind==='finding')&&typeof e.field==='string'?[e.field]:[]));
 if(d.snapshot){
  // The baseline is checked against the authentic bytes, never taken on the caller's word.
  if(!verification||!plain(verification)||!plain(verification.baseline))throw new DossierError('baseline_unverified');
  const derived=deriveSnapshotValues(d.snapshot,verification.source);
  if(derived.status!=='derived')throw new DossierError('baseline_unverified');
  if(baselineMismatches(verification.baseline,derived.values).length)throw new DossierError('baseline_mismatch');
  // Every candidate or finding needs the verified baseline of its own field.
  for(const field of runFields)if(!Object.hasOwn(verification.baseline,field))throw new DossierError('baseline_unverified');
 }
 if(verification!==undefined&&(!plain(verification)||!plain(verification.baseline)))throw new DossierError('baseline_unverified');
 // Protections and retirements come from the registry, not from the run (H35 O-1). A run without a
 // baseline cannot touch a field the registry protects or retires: fail closed.
 checkRunAgainstRegistry(verification?.baseline??{},i.registry,runFields);
 if(verification?.baseline){
  // And from the dossier's own decisions: an approved current value is a protected human decision.
  for(const [candidateId,state] of candidateStates(d.entries)){
   const c=d.entries.find(e=>e.kind==='candidate'&&e.id===candidateId);
   const declared=c?.kind==='candidate'?verification.baseline[c.field]:undefined;
   if(state==='approve'&&c?.kind==='candidate'&&declared&&declared.current&&equivalentValue(c.field,declared.current,c.value)&&!declared.protected)
    throw new DossierError('baseline_mismatch');
  }
 }
 const pending:DossierEntry[]=[];
 let skippedNotAllowed=0,skippedCapacity=0,capacityBlocked=false;
 const lastDecision=d.entries.findLastIndex(e=>e.kind==='decision');
 const sameFinding=(a:DossierEntry,b:Extract<DossierEntry,{kind:'finding'}>)=>a.kind==='finding'&&a.field===b.field&&a.reason===b.reason&&
  a.complete===b.complete&&JSON.stringify(a.values)===JSON.stringify(b.values);
 // Findings first: negative evidence is never crowded out by candidates of the same run.
 const ordered=[...i.entries].sort((a,b)=>Number(plain(b)&&b.kind==='finding')-Number(plain(a)&&a.kind==='finding'));
 for(const entry of ordered){
  const clean=validateEntry(entry,false);
  if(clean?.kind==='finding'){
   // The same finding is recorded again only once a human decision followed the previous one.
   if(d.entries.some((e,n)=>n>lastDecision&&sameFinding(e,clean))||pending.some(e=>sameFinding(e,clean)))continue;
   if(saturated(d)||capacityBlocked)continue;
   const finding={...clean,id:nextId(i.head,'entry',pending.length+1)};
   if(d.entries.length+pending.length>=dossierLimits.maxEntries+dossierLimits.findingReserve||
    storedBytes(touched(d,[...pending,finding]))>maxActiveBytes){
    capacityBlocked=true;
    continue;
   }
   pending.push(finding);
   continue;
  }
  if(clean?.kind!=='candidate'||!clean.sources)throw new DossierError('invalid_entry');
  if(!linkValueAllowed(clean.field,clean.value)){skippedNotAllowed++;continue;}
  if(!clean.sources.length)throw new DossierError('invalid_entry');
  const exists=[...d.entries,...pending].some(e=>e.kind==='candidate'&&e.field===clean.field&&e.value===clean.value&&
   e.sourceRef===clean.sourceRef&&JSON.stringify(e.sources)===JSON.stringify(clean.sources));
  if(exists)continue;
  // H36: a candidate that does not fit is skipped and counted, never the run: rejecting the run
  // would also drop its negative evidence and let a contradicted approval survive (H35-03).
  if(d.entries.length+pending.length>=dossierLimits.maxEntries){skippedCapacity++;continue;}
  const candidate={...clean,id:nextId(i.head,'entry',pending.length+1)};
  if(capacityBlocked||storedBytes(touched(d,[...pending,candidate]))>maxActiveBytes){skippedCapacity++;continue;}
  pending.push(candidate);
 }
 // Entries keep ascending ids in the stored order.
 const head=advance(i.head,i.reading);
 head.counters.entry+=pending.length;
 return {value:{appended:pending.length,skippedNotAllowed,skippedCapacity},head,writes:pending.length||capacityBlocked?[{kind:'put',dossier:{...touched(d,pending),...(capacityBlocked?{capacityBlocked:true as const}:{})},expectedRevision:d.revision}]:[]};
}

export function planRead(i:{actor:DossierActor;dossier:Dossier|null;reading:ClockReading;head:StoreHead}):Plan<Dossier>{
 requireRole(i.actor,'read');
 const d=assertLive(i.dossier,admitClock(i.reading,i.head),i.head);
 return {value:clone(d),head:advance(i.head,i.reading),writes:[]};
}

export type EditorialView={dossier:Dossier;states:Map<string,Exclude<CandidateState,'pending'>>;approvedPatch:Partial<Record<ClinicLinkField,string>>;saturated:boolean;registryRevision?:string};
/** One consistent view (a single load) for the editorial bridge: states and patch already
 * account for the registry and for saturation. */
export function planEditorialView(i:{actor:DossierActor;dossier:Dossier|null;reading:ClockReading;head:StoreHead;registry:RegistryRecord}):Plan<EditorialView>{
 requireRole(i.actor,'editorial_view');
 const d=clone(assertLive(i.dossier,admitClock(i.reading,i.head),i.head));
 return {value:{dossier:d,states:candidateStates(d.entries,i.registry),approvedPatch:approvedLinkPatchOf(d,i.registry),saturated:saturated(d),registryRevision:i.registry.revision},
  head:advance(i.head,i.reading),writes:[]};
}

export function planApprovedPatch(i:{actor:DossierActor;dossier:Dossier|null;reading:ClockReading;head:StoreHead;registry:RegistryRecord}):Plan<Partial<Record<ClinicLinkField,string>>>{
 requireRole(i.actor,'approved_patch');
 const d=assertLive(i.dossier,admitClock(i.reading,i.head),i.head);
 return {value:approvedLinkPatchOf(d,i.registry),head:advance(i.head,i.reading),writes:[]};
}

/** Purges what is expired at the clock of THIS accepted operation (editor only). */
export function planPurge(i:{actor:DossierActor;reading:ClockReading;head:StoreHead;dossiers:readonly Dossier[]}):Plan<number>{
 requireRole(i.actor,'purge');
 admitClock(i.reading,i.head);
 const head=advance(i.head,i.reading);
 const at=head.lastTime??i.reading.t;
 const gone=i.dossiers.filter(d=>Date.parse(d.retentionUntil)<=at);
 return {value:gone.length,head,writes:gone.map(d=>({kind:'delete',dossierId:d.dossierId,expectedRevision:d.revision}))};
}

export const STORE_EXPORT_SCHEMA=3;
export type StoreExportBody={schemaVersion:typeof STORE_EXPORT_SCHEMA;version:number;lastTime:number|null;counters:{dossier:number;entry:number};dossiers:Dossier[]};
/** The body of an export (editor only). Expired dossiers are never exported. */
export function planExport(i:{actor:DossierActor;reading:ClockReading;head:StoreHead;dossiers:readonly Dossier[]}):Plan<StoreExportBody>{
 requireRole(i.actor,'serialize');
 admitClock(i.reading,i.head);
 const head=advance(i.head,i.reading);
 const at=head.lastTime??i.reading.t;
 const dossiers=[...i.dossiers].filter(d=>Date.parse(d.retentionUntil)>at).sort((a,b)=>a.dossierId<b.dossierId?-1:1).map(clone);
 // The export records the clock this operation commits, so a restore never goes back past it.
 return {value:{schemaVersion:STORE_EXPORT_SCHEMA,version:head.version+(needsCommit(i.head,{value:null,head,writes:[]})?1:0),lastTime:head.lastTime,counters:{...head.counters},dossiers},head,writes:[]};
}

// ---------------------------------------------------------------- restore validation
/** Strict semantic validation of an export body (after its MAC was verified by the service).
 * A tampered body (unknown kind or key, a decision about a missing candidate, two effective
 * approvals for one field, a value no longer allowed, counters behind the ids) is refused whole. */
export function validateExportBody(raw:unknown):{head:StoreHead;dossiers:Dossier[]}{
 const bad=()=>new DossierError('invalid_snapshot');
 if(!plain(raw)||!exactKeys(raw,['schemaVersion','version','lastTime','counters','dossiers'])||raw.schemaVersion!==STORE_EXPORT_SCHEMA||
  !Number.isSafeInteger(raw.version)||(raw.version as number)<0||
  !(raw.lastTime===null||(Number.isSafeInteger(raw.lastTime)&&Math.abs(raw.lastTime as number)<=8.64e15))||!Array.isArray(raw.dossiers)||
  !plain(raw.counters)||!exactKeys(raw.counters,['dossier','entry'])||!Number.isSafeInteger(raw.counters.dossier)||!Number.isSafeInteger(raw.counters.entry)||
  raw.dossiers.length>dossierLimits.maxDossiers||(raw.counters.dossier as number)<0||(raw.counters.entry as number)<0||
  (raw.counters.dossier as number)>MAX_ID||(raw.counters.entry as number)>MAX_ID)throw bad();
 const out:Dossier[]=[],ids=new Set<string>(),slugs=new Set<string>(),entryIds=new Set<string>();
 for(const item of raw.dossiers){
  if(!plain(item)||!exactKeys(item,['schemaVersion','dossierId','slug','openedAt','retentionUntil','revision','entries',...(Object.hasOwn(item,'snapshot')?['snapshot']:[]),...(Object.hasOwn(item,'capacityBlocked')?['capacityBlocked']:[])])||
   (Object.hasOwn(item,'capacityBlocked')&&item.capacityBlocked!==true)||item.schemaVersion!==DOSSIER_SCHEMA||
   typeof item.dossierId!=='string'||!DOSSIER_ID.test(item.dossierId)||item.dossierId==='dos-0000'||ids.has(item.dossierId)||
   typeof item.slug!=='string'||!SLUG.test(item.slug)||item.slug.length>160||slugs.has(item.slug)||
   !Number.isSafeInteger(item.revision)||(item.revision as number)<1||
   !iso(item.openedAt)||!iso(item.retentionUntil)||Date.parse(item.retentionUntil)<=Date.parse(item.openedAt)||
   Date.parse(item.retentionUntil)-Date.parse(item.openedAt)>dossierLimits.maxRetentionDays*DAY||
   (Object.hasOwn(item,'snapshot')&&!validSnapshot(item.snapshot,item.slug))||
   !Array.isArray(item.entries)||item.entries.length>dossierLimits.maxEntries+dossierLimits.findingReserve)throw bad();
  ids.add(item.dossierId);slugs.add(item.slug);
  const entries:DossierEntry[]=[];
  let regular=0;
  for(const e of item.entries){
   const clean=validateEntry(e,true);
   if(!clean||entryIds.has(clean.id)||parseInt(clean.id.slice(2),16)<=parseInt(entries.at(-1)?.id.slice(2)??'0',16)||
    (clean.kind==='candidate'&&(!linkValueAllowed(clean.field,clean.value)||(item.snapshot&&!clean.sources?.length)||(clean.sources&&!clean.sources.length))))throw bad();
   if(clean.kind!=='finding'&&!(clean.kind==='decision'&&clean.outcome==='reject')&&++regular>dossierLimits.maxEntries)throw bad();
   if(clean.kind==='decision'){
    const target=entries.find(x=>x.kind==='candidate'&&x.id===clean.candidateId);
    // H40 (H39-01): replay with the same reducer. A competing approval is allowed only when this
    // decision names it as replaced, and it may only name effective approvals of the same field.
    const own=approvedFieldOf(entries);
    const competing=[...own].filter(([id,field])=>id!==clean.candidateId&&field===(target?.kind==='candidate'?target.field:undefined)).map(([id])=>id);
    const replaced=clean.supersedes??[];
    if(!target||target.kind!=='candidate'||clean.binding!==
     (validSnapshot(item.snapshot,item.slug)?decisionBinding(item.dossierId,item.snapshot,target,clean):undefined)||(clean.outcome==='approve'&&
     (competing.some(id=>!replaced.includes(id))||replaced.some(id=>own.get(id)!==target.field)))||(clean.outcome!=='approve'&&replaced.length))throw bad();
   }
   entryIds.add(clean.id);entries.push(clean);
  }
  out.push({schemaVersion:DOSSIER_SCHEMA,dossierId:item.dossierId,slug:item.slug,openedAt:item.openedAt,retentionUntil:item.retentionUntil,revision:item.revision as number,
   ...(validSnapshot(item.snapshot,item.slug)?{snapshot:item.snapshot}:{}),entries,...(item.capacityBlocked===true?{capacityBlocked:true as const}:{})});
 }
 // Counters must be at or past every id already issued, or the next id would collide.
 const maxOf=(list:Iterable<string>)=>Math.max(0,...[...list].map(id=>parseInt(id.slice(id.indexOf('-')+1),16)));
 if((raw.counters.dossier as number)<maxOf(ids)||(raw.counters.entry as number)<maxOf(entryIds))throw bad();
 const opened=Math.max(-Infinity,...out.map(d=>Date.parse(d.openedAt)));
 // H36 (H35-04): the clock is mandatory and can never be behind a dossier it opened.
 if(out.length&&(raw.lastTime===null||(raw.lastTime as number)<opened))throw bad();
 return {head:{version:raw.version as number,lastTime:raw.lastTime as number|null,counters:{dossier:raw.counters.dossier as number,entry:raw.counters.entry as number}},dossiers:out};
}

/** Canonical JSON (sorted keys, finite numbers only): the exact text every integrity tag covers,
 * whatever order an adapter rebuilds an object's keys in. */
export function canonicalJson(value:unknown):string{
 if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'){if(!Number.isFinite(value))throw new DossierError('invalid_snapshot');return JSON.stringify(value);}
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 if(typeof value==='object')return '{'+Object.keys(value as object).filter(k=>(value as Record<string,unknown>)[k]!==undefined).sort()
  .map(k=>JSON.stringify(k)+':'+canonicalJson((value as Record<string,unknown>)[k])).join(',')+'}';
 throw new DossierError('invalid_snapshot');
}
/** Integrity domains. Each tag is bound to what it covers and cannot be replayed elsewhere. */
// H37: the head tag covers the head AND its row manifest (ADR-F4-002), hence v2.
// H40: the integral continuity envelope has its own domain; a documental export never verifies as one.
export const INTEGRITY_DOMAINS={head:'vet24:dossier:head:v2',row:'vet24:dossier:row:v1',export:'vet24:dossier:export:v1',continuity:'vet24:fixture-continuity:v1'} as const;
