import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {canonicalJson,clone,DossierError,emptyRegistryRecord,exactKeys,INTEGRITY_DOMAINS,plain,validateExportBody,type AuditRecord,type CandidateField,
 type Dossier,type DossierRole,type FieldProtection,type RegistryRecord,type StoreHead} from './core.ts';
import {createDossierService} from './service.ts';
import type {AuditSink,Commit,DossierStorage,DossierStore,IntegrityPort,ProtectionRegistry,Sealed,TrustedClock} from './ports.ts';

/** H36 (F4.0) — SIMULATED adapters for every port of the private dossier. In memory only:
 * no D1, Git, network or disk. What each one guarantees is a SIMULATED guarantee:
 * - the clock is the caller's `now`, trusted only for the attesting roles (default: editor);
 *   a real store needs the server/database clock (H37);
 * - integrity uses a FIXTURE key derived from a public label: it proves the mechanism, never
 *   secrecy; a real store needs a custodied key;
 * - the registry is an in-memory map, empty unless a test fills it; a real store reads the
 *   editorial revision registry;
 * - storage commits are atomic because they run synchronously between awaits; concurrency is
 *   simulated by interleaving operations at their awaits. */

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

/** An in-memory protection registry. Unknown sedes answer an explicit `simulated_empty` record. */
export function simulatedRegistry(records:Record<string,Partial<Record<CandidateField,FieldProtection>>>={}):ProtectionRegistry&{set(slug:string,fields:Partial<Record<CandidateField,FieldProtection>>):void}{
 const map=new Map(Object.entries(records).map(([slug,fields])=>[slug,clone(fields)]));
 return {
  lookup:async slug=>map.has(slug)?{source:'registry',fields:clone(map.get(slug)!)}:emptyRegistryRecord(),
  set(slug,fields){map.set(slug,clone(fields));}
 };
}

export function memoryAudit():AuditSink{
 const trail:AuditRecord[]=[];
 return {record:async e=>{trail.push({seq:trail.length+1,op:e.op,outcome:e.outcome,role:e.role});},list:async()=>trail.map(r=>({...r}))};
}

export type MemoryStorage=DossierStorage&{
 /** Test hook: runs before each commit is evaluated (to interleave concurrent operations). */
 beforeCommit?:()=>Promise<void>;
 /** Test hook: direct access to the stored rows, to simulate at-rest tampering. */
 rows:Map<string,Sealed<Dossier>>;
 headRow:()=>Sealed<StoreHead>;
 setHeadRow:(row:Sealed<StoreHead>)=>void;
};
/** In-memory storage: compare-and-set on the head version and on each row revision, then all
 * writes applied together. No business rule lives here. */
export function memoryStorage(head:Sealed<StoreHead>,rows:Sealed<Dossier>[]=[]):MemoryStorage{
 let headRow=clone(head);
 const map=new Map(rows.map(r=>[r.value.dossierId,clone(r)]));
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
   for(const {write} of c.writes){
    const current=map.get(write.kind==='put'?write.dossier.dossierId:write.dossierId);
    if(write.kind==='put'&&write.expectedRevision===null){
     if(current||[...map.values()].some(r=>r.value.slug===write.dossier.slug))return false;
    }else if(!current||current.value.revision!==write.expectedRevision)return false;
   }
   for(const {write,seal} of c.writes){
    if(write.kind==='put')map.set(write.dossier.dossierId,{value:clone(write.dossier),seal:seal!});
    else map.delete(write.dossierId);
   }
   headRow=clone(c.head);
   return true;
  }
 };
 return storage;
}

export type SimulatedStoreOptions={clock?:TrustedClock;integrity?:IntegrityPort;registry?:ProtectionRegistry;audit?:AuditSink;
 /** Test hook: receives the storage, e.g. to interleave commits or tamper with rows. */
 onStorage?:(storage:MemoryStorage)=>void};
const emptyHead=():StoreHead=>({version:0,lastTime:null,counters:{dossier:0,entry:0}});

async function build(head:StoreHead,dossiers:Dossier[],options:SimulatedStoreOptions):Promise<DossierStore>{
 const integrity=options.integrity??fixtureIntegrity();
 const storage=memoryStorage({value:head,seal:await integrity.seal(INTEGRITY_DOMAINS.head,canonicalJson(head))},
  await Promise.all(dossiers.map(async d=>({value:d,seal:await integrity.seal(INTEGRITY_DOMAINS.row,canonicalJson(d))}))));
 options.onStorage?.(storage);
 return createDossierService({storage,integrity,clock:options.clock??callerAttestedClock(),registry:options.registry??simulatedRegistry(),audit:options.audit??memoryAudit()});
}

export function createSimulatedDossierStore(options:SimulatedStoreOptions={}):Promise<DossierStore>{
 return build(emptyHead(),[],options);
}

/** An external, trusted reference of how far the store had gone (e.g. the last version and clock
 * a separate authority recorded). WITHOUT it, restoring a complete, authentic but older export
 * (a rollback) is undetectable: integrity proves who wrote an export, not that it is the latest. */
export type RollbackReference={minVersion?:number;minLastTime?:number};

/** Restores a keyed export through the same strict validation. H36 (H35-04): only the current
 * keyed format is accepted; there is no legacy path (no historical data needs one). */
export async function restoreSimulatedDossierStore(serialized:string,options:SimulatedStoreOptions&{rollbackReference?:RollbackReference}={}):Promise<DossierStore>{
 const integrity=options.integrity??fixtureIntegrity();
 let raw:unknown;
 try{raw=JSON.parse(serialized);}catch{throw new DossierError('invalid_snapshot');}
 if(!plain(raw)||!exactKeys(raw,['schemaVersion','version','lastTime','counters','dossiers','keyId','mac'])||raw.keyId!==integrity.keyId||typeof raw.mac!=='string')
  throw new DossierError('invalid_snapshot');
 const {keyId,mac,...body}=raw;
 let text:string;
 try{text=canonicalJson({keyId,body});}catch{throw new DossierError('invalid_snapshot');}
 if(!(await integrity.verify(INTEGRITY_DOMAINS.export,text,mac)))throw new DossierError('invalid_snapshot');
 const {head,dossiers}=validateExportBody(body);
 const ref=options.rollbackReference;
 if(ref&&((ref.minVersion!==undefined&&head.version<ref.minVersion)||(ref.minLastTime!==undefined&&(head.lastTime??-Infinity)<ref.minLastTime)))
  throw new DossierError('rollback_detected');
 return build(head,dossiers,options);
}

/** Test helper: re-signs an edited export with the FIXTURE key, so tests can exercise the
 * semantic validation behind the MAC. Useless against a custodied key. */
export async function resealSimulatedExport(edited:Record<string,unknown>,integrity:IntegrityPort=fixtureIntegrity()):Promise<string>{
 const {mac:_,keyId:__,...body}=edited;
 const mac=await integrity.seal(INTEGRITY_DOMAINS.export,canonicalJson({keyId:integrity.keyId,body}));
 return JSON.stringify({...body,keyId:integrity.keyId,mac});
}
