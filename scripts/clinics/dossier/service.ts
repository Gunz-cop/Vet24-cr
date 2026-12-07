import {actorOk,canonicalJson,DossierError,INTEGRITY_DOMAINS,needsCommit,planAppend,planApprovedPatch,planEditorialView,planExport,planIngest,
 planOpen,planPurge,planRead,requireActor,dossierLimits,type ClockReading,type Dossier,type DossierActor,type DossierOp,type Plan,type StoreHead} from './core.ts';
import type {AuditSink,DossierStorage,DossierStore,IntegrityPort,ProtectionRegistry,TrustedClock} from './ports.ts';

/** H36 (F4.0) — the application service: the ONLY implementation of the asynchronous
 * `DossierStore` contract. It orchestrates, it does not decide:
 *   1. checks the actor shape;
 *   2. loads the head and the rows the operation needs, verifying every integrity tag;
 *   3. reads the trusted clock and, when needed, the protection registry;
 *   4. asks the pure core for a plan (a rejection throws here, before any write exists);
 *   5. seals and commits the plan atomically under the head version and row revisions,
 *      retrying from step 2 when another commit won the race.
 * A rejected operation leaves exactly one trace: a fixed-code audit record. The simulated
 * adapter and the D1 adapter (H37) both run through this code, so no rule is duplicated. */
export type DossierPorts={storage:DossierStorage;clock:TrustedClock;integrity:IntegrityPort;registry:ProtectionRegistry;audit:AuditSink};
export const MAX_COMMIT_ATTEMPTS=16;

export function createDossierService(ports:DossierPorts):DossierStore{
 const {storage,clock,integrity,registry,audit}=ports;
 const sealHead=(h:StoreHead)=>integrity.seal(INTEGRITY_DOMAINS.head,canonicalJson(h));
 const sealRow=(d:Dossier)=>integrity.seal(INTEGRITY_DOMAINS.row,canonicalJson(d));
 async function loadHead():Promise<StoreHead>{
  const h=await storage.head();
  if(!h||!(await integrity.verify(INTEGRITY_DOMAINS.head,canonicalJson(h.value),h.seal)))throw new DossierError('integrity_failure');
  return structuredClone(h.value);
 }
 async function verifiedRow(row:{value:Dossier;seal:string}):Promise<Dossier>{
  if(!(await integrity.verify(INTEGRITY_DOMAINS.row,canonicalJson(row.value),row.seal)))throw new DossierError('integrity_failure');
  return structuredClone(row.value);
 }
 async function loadDossier(dossierId:unknown):Promise<Dossier|null>{
  if(typeof dossierId!=='string'||dossierId.length>16)return null;
  const row=await storage.get(dossierId);
  if(!row)return null;
  const d=await verifiedRow(row);
  // A row stored under another id is a swap, not a dossier.
  if(d.dossierId!==dossierId)throw new DossierError('integrity_failure');
  return d;
 }
 const loadAll=async()=>Promise.all((await storage.list()).map(verifiedRow));
 const registryFor=async(d:Dossier|null)=>d?registry.lookup(d.slug):{source:'simulated_empty' as const,fields:{}};

 async function execute<T>(op:DossierOp,actor:DossierActor,requested:unknown,plan:(ctx:{head:StoreHead;reading:ClockReading;actor:DossierActor})=>Promise<Plan<T>>):Promise<T>{
  const role=actorOk(actor)?actor.role:'invalid';
  try{
   const a=requireActor(actor);
   for(let attempt=0;attempt<MAX_COMMIT_ATTEMPTS;attempt++){
    const head=await loadHead();
    const reading=await clock.read({role:a.role,requested});
    const p=await plan({head,reading,actor:a});
    if(!needsCommit(head,p)){await audit.record({op,outcome:'ok',role});return p.value;}
    const next:StoreHead={...p.head,version:head.version+1};
    const writes=await Promise.all(p.writes.map(async write=>write.kind==='put'?{write,seal:await sealRow(write.dossier)}:{write}));
    if(await storage.commit({expectedVersion:head.version,head:{value:next,seal:await sealHead(next)},writes})){
     await audit.record({op,outcome:'ok',role});
     return p.value;
    }
    // Another commit won: re-plan on fresh state. An explicit expectedRevision is re-checked there.
   }
   throw new DossierError('revision_conflict');
  }catch(error){
   const code=error instanceof DossierError?error.code:'internal_error';
   await audit.record({op,outcome:code,role});
   throw error instanceof DossierError?error:new DossierError('invalid_entry');
  }
 }

 return {
  open:(actor,slug,now,retentionDays=dossierLimits.defaultRetentionDays,snapshot)=>execute('open',actor,now,async({head,reading,actor:a})=>
   planOpen({actor:a,slug,retentionDays,snapshot,reading,head,existing:await loadAll()})),
  append:(actor,dossierId,entry,now,precondition)=>execute('append',actor,now,async({head,reading,actor:a})=>{
   const dossier=await loadDossier(dossierId);
   return planAppend({actor:a,dossier,entry,reading,head,registry:await registryFor(dossier),precondition});
  }),
  ingest:(actor,dossierId,slug,snapshot,entries,interrupted,now,verification)=>execute('ingest',actor,now,async({head,reading,actor:a})=>{
   if(a.role!=='engine')return planIngest({actor:a,dossier:null,slug,snapshot,entries,interrupted,verification,reading,head,registry:await registryFor(null)});
   const dossier=await loadDossier(dossierId);
   return planIngest({actor:a,dossier,slug,snapshot,entries,interrupted:Boolean(interrupted),verification,reading,head,registry:await registryFor(dossier)});
  }),
  read:(actor,dossierId,now)=>execute('read',actor,now,async({head,reading,actor:a})=>
   planRead({actor:a,dossier:a.role==='engine'?null:await loadDossier(dossierId),reading,head})),
  editorialView:(actor,dossierId,now)=>execute('editorial_view',actor,now,async({head,reading,actor:a})=>{
   const dossier=a.role==='editor'?await loadDossier(dossierId):null;
   return planEditorialView({actor:a,dossier,reading,head,registry:await registryFor(dossier)});
  }),
  approvedLinkPatch:(actor,dossierId,now)=>execute('approved_patch',actor,now,async({head,reading,actor:a})=>{
   const dossier=a.role==='editor'?await loadDossier(dossierId):null;
   return planApprovedPatch({actor:a,dossier,reading,head,registry:await registryFor(dossier)});
  }),
  purgeExpired:(actor,now)=>execute('purge',actor,now,async({head,reading,actor:a})=>
   planPurge({actor:a,reading,head,dossiers:a.role==='editor'?await loadAll():[]})),
  audit:()=>audit.list(),
  serialize:(actor,now)=>execute('serialize',actor,now,async({head,reading,actor:a})=>{
   const p=planExport({actor:a,reading,head,dossiers:a.role==='editor'?await loadAll():[]});
   const mac=await integrity.seal(INTEGRITY_DOMAINS.export,canonicalJson({keyId:integrity.keyId,body:p.value}));
   return {...p,value:JSON.stringify({...p.value,keyId:integrity.keyId,mac})};
  })
 };
}
