import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {canonicalJson,clone,emptyRegistryRecord,INTEGRITY_DOMAINS,retirementMark,type AuditRecord,type CandidateField,type Dossier,type DossierRole,
 type FieldProtection,type RegistryRecord,type StoreHead} from './core.ts';
import {createDossierService,sealStore,verifiedExport} from './service.ts';
import {StorageFault,type AuditEntry,type AuditSink,type Commit,type DossierStorage,type DossierStore,type IntegrityPort,type ProtectionRegistry,
 type RollbackReference,type RollbackWitness,type Sealed,type SealedHead,type TrustedClock} from './ports.ts';

/** H36 (F4.0), H37 (F4.1) — SIMULATED adapters for every port of the private dossier. In memory
 * only: no D1, Git, network or disk. What each one guarantees is a SIMULATED guarantee:
 * - the clock is the caller's `now`, trusted only for the attesting roles (default: editor);
 *   the D1 adapter (d1.ts) uses a server clock instead;
 * - integrity uses a FIXTURE key derived from a public label: it proves the mechanism, never
 *   secrecy; a real store needs a custodied key;
 * - the registry is an in-memory map of retirement MARKS (never values), empty unless a test
 *   fills it; it shares a "transaction" with the storage only because both live in one process;
 * - storage commits are atomic because they run synchronously between awaits; concurrency is
 *   simulated by interleaving operations at their awaits;
 * - the rollback witness is an in-memory monotonic reference standing in for an external one. */

export type CallerAttestedClockOptions={attestingRoles?:readonly DossierRole[]};
/** The requested time is the reading; only `attestingRoles` may advance the store clock. */
export function callerAttestedClock(options:CallerAttestedClockOptions={}):TrustedClock{
 const attesting=new Set(options.attestingRoles??['editor']);
 return {kind:'caller_attested_simulation',
  read:({role,requested})=>({t:requested instanceof Date?requested.getTime():Number.NaN,attested:attesting.has(role)})};
}

/** HMAC-SHA-256 with a FIXTURE key (never a real one): sha256 of a public label. */
export function fixtureIntegrity(label='vet24-h36-fixture'):IntegrityPort{
 const key=createHash('sha256').update('vet24:fixture-integrity-key:not-a-secret\0'+label).digest();
 const mac=(domain:string,data:string)=>createHmac('sha256',key).update(domain+'\0').update(data).digest('hex');
 return {algorithm:'hmac-sha256',keyId:'fixture:'+label,
  seal:async(domain,data)=>mac(domain,data),
  verify:async(domain,data,tag)=>typeof tag==='string'&&/^[a-f0-9]{64}$/.test(tag)&&timingSafeEqual(Buffer.from(mac(domain,data),'hex'),Buffer.from(tag,'hex'))};
}

/** Registry input as tests write it: retired VALUES, turned into marks on the way in. */
export type RegistryFieldsInput=Partial<Record<CandidateField,{protected:boolean;retired:readonly string[]}>>;
export const registryMarks=(fields:RegistryFieldsInput):Partial<Record<CandidateField,FieldProtection>>=>Object.fromEntries(Object.entries(fields)
 .map(([field,p])=>[field,{protected:p!.protected,retired:[...new Set(p!.retired.map(v=>retirementMark(field as CandidateField,v)))].sort()}]));
export type SimulatedRegistry=ProtectionRegistry&{set(slug:string,fields:RegistryFieldsInput):void;revisionOf(slug:string):string};
/** An in-memory protection registry. Unknown sedes answer an explicit `simulated_empty` record.
 * Each sede has a revision that every `set` moves, so a commit can be guarded by it. */
export function simulatedRegistry(records:Record<string,RegistryFieldsInput>={}):SimulatedRegistry{
 const map=new Map(Object.entries(records).map(([slug,fields])=>[slug,registryMarks(fields)]));
 const revisions=new Map<string,number>();
 const revisionOf=(slug:string)=>String(revisions.get(slug)??0);
 return {
  lookup:async slug=>map.has(slug)?{source:'registry',fields:clone(map.get(slug)!),revision:revisionOf(slug)}:{...emptyRegistryRecord(),revision:revisionOf(slug)},
  set(slug,fields){map.set(slug,registryMarks(fields));revisions.set(slug,(revisions.get(slug)??0)+1);},
  revisionOf
 };
}

export type MemoryAudit=AuditSink&{append(entry:AuditEntry):void};
export function memoryAudit():MemoryAudit{
 const trail:AuditRecord[]=[];
 const append=(e:AuditEntry)=>{trail.push({seq:trail.length+1,op:e.op,outcome:e.outcome,role:e.role});};
 return {append,record:async e=>append(e),list:async()=>trail.map(r=>({...r}))};
}

/** An in-memory, monotonic stand-in for an EXTERNAL trusted reference (a counter kept by another
 * authority). It is only as trustworthy as its custodian; here, the test. */
export function simulatedWitness(initial:RollbackReference|null=null):RollbackWitness&{current():RollbackReference|null}{
 let ref=initial?{...initial}:null;
 return {
  read:async()=>ref?{...ref}:null,
  observe:async h=>{ref={minVersion:Math.max(ref?.minVersion??0,h.version),
   ...(h.lastTime!==null||ref?.minLastTime!==undefined?{minLastTime:Math.max(ref?.minLastTime??-Infinity,h.lastTime??-Infinity)}:{})};},
  current:()=>ref?{...ref}:null
 };
}
/** The stricter of two references. */
export function strictestReference(...refs:(RollbackReference|null|undefined)[]):RollbackReference|null{
 const present=refs.filter((r):r is RollbackReference=>Boolean(r));
 if(!present.length)return null;
 const max=(k:keyof RollbackReference)=>{const v=present.map(r=>r[k]).filter((x):x is number=>x!==undefined);return v.length?{[k]:Math.max(...v)}:{};};
 return {...max('minVersion'),...max('minLastTime')};
}

export type MemoryStorage=DossierStorage&{
 /** Test hook: runs before each commit is evaluated (to interleave concurrent operations). */
 beforeCommit?:()=>Promise<void>;
 /** Test hook: direct access to the stored rows, to simulate at-rest tampering. */
 rows:Map<string,Sealed<Dossier>>;
 headRow:()=>SealedHead;
 setHeadRow:(row:SealedHead)=>void;
};
export type MemoryStorageOptions={
 /** The registry revision this storage can guard (same process = same "transaction"). */
 registryRevision?:(slug:string)=>string;
 /** Receives the audit record of each APPLIED commit, synchronously, inside the commit. */
 onCommittedAudit?:(entry:AuditEntry)=>void;
};
/** Versions whose head seal is remembered, to answer `committed` after a lost answer. */
export const COMMIT_LOG_WINDOW=1024;
/** In-memory storage: compare-and-set on the head version, on each row revision and on the registry
 * revision, then all writes, the head and the audit record applied together. No business rule. */
export function memoryStorage(head:SealedHead,rows:Sealed<Dossier>[]=[],options:MemoryStorageOptions={}):MemoryStorage{
 let headRow=clone(head);
 const map=new Map(rows.map(r=>[r.value.dossierId,clone(r)]));
 const log=new Map<number,string>();
 const storage:MemoryStorage={
  rows:map,
  headRow:()=>headRow,
  setHeadRow:row=>{headRow=row;},
  head:async()=>clone(headRow),
  get:async id=>map.has(id)?clone(map.get(id)!):null,
  list:async()=>[...map.values()].map(clone),
  commit:async(c:Commit)=>{
   if(storage.beforeCommit)await storage.beforeCommit();
   // Everything below runs without an await: the commit is atomic.
   if(headRow.value.version!==c.expectedVersion)return false;
   if(c.registryGuard&&options.registryRevision&&options.registryRevision(c.registryGuard.slug)!==c.registryGuard.revision)return false;
   for(const {write} of c.writes){
    const current=map.get(write.kind==='put'?write.dossier.dossierId:write.dossierId);
    if(write.kind==='put'&&write.expectedRevision===null){
     if(current||[...map.values()].some(r=>r.value.slug===write.dossier.slug))return false;
    }else if(!current||current.value.revision!==write.expectedRevision)return false;
   }
   // The audit record first: if it cannot be written, nothing is applied (as in one D1 batch).
   try{options.onCommittedAudit?.(c.audit);}catch{throw new StorageFault('unavailable');}
   for(const {write,seal} of c.writes){
    if(write.kind==='put')map.set(write.dossier.dossierId,{value:clone(write.dossier),seal:seal!,keyId:c.keyId});
    else map.delete(write.dossierId);
   }
   headRow=clone(c.head);
   log.set(c.head.value.version,c.head.seal);
   log.delete(c.head.value.version-COMMIT_LOG_WINDOW);
   return true;
  },
  committed:async(version,seal)=>{
   if(log.has(version))return log.get(version)===seal;
   if(version>headRow.value.version)return false;
   throw new StorageFault('outcome_unknown');
  }
 };
 return storage;
}

export type SimulatedStoreOptions={clock?:TrustedClock;integrity?:IntegrityPort;registry?:ProtectionRegistry;audit?:AuditSink;witness?:RollbackWitness;
 /** Test hook: receives the storage, e.g. to interleave commits or tamper with rows. */
 onStorage?:(storage:MemoryStorage)=>void};
const emptyHead=():StoreHead=>({version:0,lastTime:null,counters:{dossier:0,entry:0}});

async function build(head:StoreHead,dossiers:Dossier[],options:SimulatedStoreOptions,documental=false):Promise<DossierStore>{
 const integrity=options.integrity??fixtureIntegrity();
 const registry=options.registry??simulatedRegistry();
 const audit=options.audit??memoryAudit();
 const sealed=await sealStore(integrity,head,dossiers);
 const storage=memoryStorage(sealed.head,sealed.rows,{
  registryRevision:'revisionOf' in registry?(registry as SimulatedRegistry).revisionOf:undefined,
  // A custom sink without a synchronous append is called without awaiting (not atomic: test use only).
  onCommittedAudit:'append' in audit?(audit as MemoryAudit).append:e=>{void audit.record(e);}
 });
 options.onStorage?.(storage);
 return createDossierService({storage,integrity,clock:options.clock??callerAttestedClock(),registry,audit,witness:options.witness,documental});
}

export function createSimulatedDossierStore(options:SimulatedStoreOptions={}):Promise<DossierStore>{
 return build(emptyHead(),[],options);
}

export type {RollbackReference};

/** Restores a keyed export through the same strict validation (service.verifiedExport). The rollback
 * reference is the stricter of the one given and the witness's. WITHOUT any, restoring a complete,
 * authentic but older export (a rollback) is undetectable: integrity proves who wrote an export, not
 * that it is the latest. */
export async function restoreSimulatedDossierStore(serialized:string,options:SimulatedStoreOptions&{rollbackReference?:RollbackReference}={}):Promise<DossierStore>{
 const integrity=options.integrity??fixtureIntegrity();
 const reference=strictestReference(options.rollbackReference,options.witness?await options.witness.read():null);
 const {head,dossiers}=await verifiedExport(serialized,integrity,reference);
 // H40 (H39-02): a documental restore is readable and writable but never projected.
 const store=await build(head,dossiers,options,true);
 if(options.witness)await options.witness.observe(head);
 return store;
}

/** Test helper: re-signs an edited export with the FIXTURE key, so tests can exercise the
 * semantic validation behind the MAC. Useless against a custodied key. */
export async function resealSimulatedExport(edited:Record<string,unknown>,integrity:IntegrityPort=fixtureIntegrity()):Promise<string>{
 const {mac:_,keyId:__,...body}=edited;
 const mac=await integrity.seal(INTEGRITY_DOMAINS.export,canonicalJson({keyId:integrity.keyId,body}));
 return JSON.stringify({...body,keyId:integrity.keyId,mac});
}
