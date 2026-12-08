import {actorOk,canonicalJson,clone,DossierError,exactKeys,INTEGRITY_DOMAINS,needsCommit,plain,planAppend,planApprovedPatch,planEditorialView,planExport,planIngest,
 planOpen,planPurge,planRead,requireActor,requireRole,dossierLimits,validateExportBody,type ClockReading,type Dossier,type DossierActor,type DossierOp,type Plan,
 type RegistryRecord,type StoreHead} from './core.ts';
import {StorageFault,type AuditEntry,type AuditSink,type Commit,type DossierStorage,type DossierStore,type IntegrityPort,type ProtectionRegistry,
 type RollbackReference,type RollbackWitness,type RowManifest,type Sealed,type SealedHead,type TrustedClock} from './ports.ts';

/** H36 (F4.0), H37 (F4.1) — the application service: the ONLY implementation of the asynchronous
 * `DossierStore` contract. It orchestrates, it does not decide:
 *   1. checks the actor shape;
 *   2. loads the head (checked against the rollback witness, when there is one) and the rows the
 *      operation needs, verifying every integrity tag AND that each row is the one the head vouches
 *      for (row manifest, H37);
 *   3. reads the trusted clock and, when needed, the protection registry;
 *   4. asks the pure core for a plan (a rejection throws here, before any write exists);
 *   5. seals and commits the plan atomically under the head version, the row revisions and the
 *      registry revision it read, with the audit record of the accepted operation inside the
 *      commit; retries from step 2 when another commit won the race;
 *   6. after an unanswered commit, asks the storage whether that exact commit was applied.
 * A rejected operation leaves exactly one trace: a fixed-code audit record. The simulated
 * adapter and the D1 adapter both run through this code, so no rule is duplicated. */
export type DossierPorts={storage:DossierStorage;clock:TrustedClock;integrity:IntegrityPort;registry:ProtectionRegistry;audit:AuditSink;
 /** H37: external rollback reference (optional; without it a full rollback is undetectable). */
 witness?:RollbackWitness;
 /** H40 (H39-02): a store filled from a DOCUMENTAL export (format 3). It holds the dossiers but not the
  * registry, 0003 retirements or Git journal they were decided against, so no projection of it is
  * usable: `editorialView` and `approvedLinkPatch` fail closed with `continuity_required`. */
 documental?:boolean};
export const MAX_COMMIT_ATTEMPTS=16;

/** A row the head does not vouch for: either the head we read is already stale (a race, resolved by
 * re-reading) or the storage was tampered with (integrity failure). Internal to the service. */
class StaleRead extends Error{}
/** A commit whose outcome could not be established. Internal to the service. */
class UncertainCommit extends Error{}

const headText=(head:StoreHead,manifest:RowManifest)=>canonicalJson({head,manifest});
const validManifest=(m:unknown):m is RowManifest=>plain(m)&&Object.keys(m).length<=dossierLimits.maxDossiers&&Object.values(m).every(e=>
 plain(e)&&exactKeys(e,['revision','seal'])&&Number.isSafeInteger(e.revision)&&typeof e.seal==='string'&&/^[a-f0-9]{64}$/.test(e.seal));
const behind=(head:{version:number;lastTime:number|null},ref:RollbackReference|null|undefined)=>Boolean(ref)&&
 ((ref!.minVersion!==undefined&&head.version<ref!.minVersion)||(ref!.minLastTime!==undefined&&(head.lastTime??-Infinity)<ref!.minLastTime));

/** Any failure of a port call that is not a rule becomes a fixed infrastructure code. */
async function io<T>(fn:()=>T|Promise<T>):Promise<T>{
 try{return await fn();}
 catch(error){
  if(error instanceof DossierError||error instanceof StaleRead)throw error;
  if(error instanceof StorageFault&&error.kind==='integrity')throw new DossierError('integrity_failure');
  if(error instanceof StorageFault&&error.kind==='constraint')throw new DossierError('storage_constraint');
  throw new DossierError('storage_unavailable');
 }
}

/** Seals a head and its rows from scratch (a new store or a verified restore). */
export async function sealStore(integrity:IntegrityPort,head:StoreHead,dossiers:readonly Dossier[]):Promise<{head:SealedHead;rows:Sealed<Dossier>[]}>{
 const rows=await Promise.all(dossiers.map(async d=>({value:clone(d),seal:await integrity.seal(INTEGRITY_DOMAINS.row,canonicalJson(d)),keyId:integrity.keyId})));
 const manifest:RowManifest=Object.fromEntries(rows.map(r=>[r.value.dossierId,{revision:r.value.revision,seal:r.seal}]));
 return {head:{value:clone(head),manifest,seal:await integrity.seal(INTEGRITY_DOMAINS.head,headText(head,manifest)),keyId:integrity.keyId},rows};
}

/** Verifies a keyed export (MAC, key id, strict body) and the rollback reference. H36 (H35-04):
 * only the current keyed format is accepted; there is no legacy path. Shared by every adapter. */
export async function verifiedExport(serialized:string,integrity:IntegrityPort,reference?:RollbackReference|null):Promise<{head:StoreHead;dossiers:Dossier[]}>{
 let raw:unknown;
 try{raw=JSON.parse(serialized);}catch{throw new DossierError('invalid_snapshot');}
 if(!plain(raw)||!exactKeys(raw,['schemaVersion','version','lastTime','counters','dossiers','keyId','mac'])||raw.keyId!==integrity.keyId||typeof raw.mac!=='string')
  throw new DossierError('invalid_snapshot');
 const {keyId,mac,...body}=raw;
 let text:string;
 try{text=canonicalJson({keyId,body});}catch{throw new DossierError('invalid_snapshot');}
 if(!(await integrity.verify(INTEGRITY_DOMAINS.export,text,mac)))throw new DossierError('invalid_snapshot');
 const {head,dossiers}=validateExportBody(body);
 if(behind(head,reference))throw new DossierError('rollback_detected');
 return {head,dossiers};
}

export function createDossierService(ports:DossierPorts):DossierStore{
 const {storage,clock,integrity,registry,audit,witness,documental}=ports;
 const notDocumental=(a:DossierActor,op:'editorial_view'|'approved_patch')=>{requireRole(a,op);if(documental)throw new DossierError('continuity_required');};
 const sealHead=(h:StoreHead,m:RowManifest)=>integrity.seal(INTEGRITY_DOMAINS.head,headText(h,m));
 const sealRow=(d:Dossier)=>integrity.seal(INTEGRITY_DOMAINS.row,canonicalJson(d));
 type Loaded={head:StoreHead;manifest:RowManifest};
 async function loadHead():Promise<Loaded>{
  const h=await io(()=>storage.head());
  if(!h||h.keyId!==integrity.keyId||!validManifest(h.manifest)||!(await integrity.verify(INTEGRITY_DOMAINS.head,headText(h.value,h.manifest),h.seal)))
   throw new DossierError('integrity_failure');
  // A head older than the external reference is a rollback, however authentic it is.
  if(witness&&behind(h.value,await io(()=>witness.read())))throw new DossierError('rollback_detected');
  return {head:structuredClone(h.value),manifest:structuredClone(h.manifest)};
 }
 async function verifiedRow(row:Sealed<Dossier>,expected:{revision:number;seal:string}|undefined,dossierId:string):Promise<Dossier>{
  // The head must vouch for exactly this row: a deleted, older, swapped or foreign row does not match.
  if(!expected||row.seal!==expected.seal||row.value?.revision!==expected.revision)throw new StaleRead();
  if(row.keyId!==integrity.keyId||!(await integrity.verify(INTEGRITY_DOMAINS.row,canonicalJson(row.value),row.seal)))throw new DossierError('integrity_failure');
  const d=structuredClone(row.value);
  // A row stored under another id is a swap, not a dossier.
  if(d.dossierId!==dossierId)throw new DossierError('integrity_failure');
  return d;
 }
 const vouched=(ctx:Loaded,id:string)=>Object.hasOwn(ctx.manifest,id)?ctx.manifest[id]:undefined;
 async function loadDossier(ctx:Loaded,dossierId:unknown):Promise<Dossier|null>{
  if(typeof dossierId!=='string'||dossierId.length>16)return null;
  const row=await io(()=>storage.get(dossierId));
  if(!row){if(vouched(ctx,dossierId))throw new StaleRead();return null;}
  return verifiedRow(row,vouched(ctx,dossierId),dossierId);
 }
 async function loadAll(ctx:Loaded):Promise<Dossier[]>{
  const rows=await io(()=>storage.list());
  const ids=new Set(rows.map(r=>r.value?.dossierId));
  if(ids.size!==rows.length||Object.keys(ctx.manifest).some(id=>!ids.has(id)))throw new StaleRead();
  return Promise.all(rows.map(r=>verifiedRow(r,typeof r.value?.dossierId==='string'?vouched(ctx,r.value.dossierId):undefined,r.value?.dossierId)));
 }

 type Ctx={head:StoreHead;reading:ClockReading;actor:DossierActor;load:(id:unknown)=>Promise<Dossier|null>;all:()=>Promise<Dossier[]>;
  registryFor:(d:Dossier|null)=>Promise<RegistryRecord>};
 async function execute<T>(op:DossierOp,actor:DossierActor,requested:unknown,plan:(ctx:Ctx)=>Promise<Plan<T>>):Promise<T>{
  const role=actorOk(actor)?actor.role:'invalid';
  const ok:AuditEntry={op,outcome:'ok',role};
  try{
   const a=requireActor(actor);
   // Why the last attempt did not commit: a lost race, or a commit that failed and was confirmed
   // NOT applied. Exhausting the attempts reports the cause, never a conflict that did not happen.
   let lastMiss:'conflict'|'failed'='conflict';
   for(let attempt=0;attempt<MAX_COMMIT_ATTEMPTS;attempt++){
    const loaded=await loadHead();
    let consulted:{slug:string;revision:string}|null=null;
    let p:Plan<T>;
    try{
     const reading=await io(()=>clock.read({role:a.role,requested}));
     p=await plan({head:loaded.head,reading,actor:a,load:id=>loadDossier(loaded,id),all:()=>loadAll(loaded),registryFor:async d=>{
      if(!d)return {source:'simulated_empty',fields:{}};
      const record=await io(()=>registry.lookup(d.slug));
      if(typeof record?.revision==='string')consulted={slug:d.slug,revision:record.revision};
      return record;
     }});
    }catch(error){
     if(!(error instanceof StaleRead))throw error;
     // Re-read the head: if it moved, we raced a commit; if it did not, the storage disagrees with it.
     if((await loadHead()).head.version!==loaded.head.version)continue;
     throw new DossierError('integrity_failure');
    }
    const {head}=loaded;
    if(!needsCommit(head,p)){
     // An effect-free answer that consulted the registry must come from rows that were still the
     // current ones when the registry was read (Bloque 2.4): the head must not have moved meanwhile.
     if(consulted&&(await loadHead()).head.version!==head.version)continue;
     try{await audit.record(ok);}catch{throw new DossierError('audit_unavailable');}
     return p.value;
    }
    const next:StoreHead={...p.head,version:head.version+1};
    const writes=await Promise.all(p.writes.map(async write=>write.kind==='put'?{write,seal:await sealRow(write.dossier)}:{write}));
    const manifest:RowManifest={...loaded.manifest};
    for(const {write,seal} of writes){
     if(write.kind==='put')manifest[write.dossier.dossierId]={revision:write.dossier.revision,seal:seal!};
     else delete manifest[write.dossierId];
    }
    const headSeal=await sealHead(next,manifest);
    const commit:Commit={expectedVersion:head.version,head:{value:next,manifest,seal:headSeal,keyId:integrity.keyId},keyId:integrity.keyId,writes,
     ...(consulted?{registryGuard:consulted}:{}),audit:ok};
    let applied:boolean;
    try{applied=await storage.commit(commit);}
    catch(error){
     // H40: a continuity refusal (continuity_*, rollback_detected, reconcile_required…) is the
     // protocol's own answer about this transition; it is never re-asked as an unknown commit.
     if(error instanceof DossierError)throw error;
     const kind=error instanceof StorageFault?error.kind:'outcome_unknown';
     if(kind==='constraint')throw new DossierError('storage_constraint');
     if(kind==='unavailable')throw new DossierError('storage_unavailable');
     if(kind==='integrity')throw new DossierError('integrity_failure');
     // No answer: ask which commit produced the next version. Only an answer settles it.
     try{applied=await storage.committed(next.version,headSeal);}catch{throw new UncertainCommit();}
     if(!applied){lastMiss='failed';continue;}
    }
    if(applied){
     // The audit record travelled inside the commit. The witness may lag; it never undoes a success.
     if(witness)try{await witness.observe({version:next.version,lastTime:next.lastTime});}catch{}
     return p.value;
    }
    // Another commit won: re-plan on fresh state. An explicit expectedRevision is re-checked there.
    lastMiss='conflict';
   }
   throw new DossierError(lastMiss==='failed'?'storage_unavailable':'revision_conflict');
  }catch(error){
   if(error instanceof UncertainCommit){
    // Never reported as a failure that applied nothing, nor as a success: the caller must re-read.
    try{await audit.record({op,outcome:'commit_outcome_unknown',role});}catch{}
    throw new DossierError('commit_outcome_unknown');
   }
   const code=error instanceof DossierError?error.code:'internal_error';
   try{await audit.record({op,outcome:code,role});}catch{throw new DossierError('audit_unavailable');}
   throw error instanceof DossierError?error:new DossierError('invalid_entry');
  }
 }

 return {
  open:(actor,slug,now,retentionDays=dossierLimits.defaultRetentionDays,snapshot)=>execute('open',actor,now,async({head,reading,actor:a,all})=>
   planOpen({actor:a,slug,retentionDays,snapshot,reading,head,existing:await all()})),
  append:(actor,dossierId,entry,now,precondition)=>execute('append',actor,now,async({head,reading,actor:a,load,registryFor})=>{
   const dossier=await load(dossierId);
   return planAppend({actor:a,dossier,entry,reading,head,registry:await registryFor(dossier),precondition});
  }),
  ingest:(actor,dossierId,slug,snapshot,entries,interrupted,now,verification)=>execute('ingest',actor,now,async({head,reading,actor:a,load,registryFor})=>{
   if(a.role!=='engine')return planIngest({actor:a,dossier:null,slug,snapshot,entries,interrupted,verification,reading,head,registry:await registryFor(null)});
   const dossier=await load(dossierId);
   return planIngest({actor:a,dossier,slug,snapshot,entries,interrupted:Boolean(interrupted),verification,reading,head,registry:await registryFor(dossier)});
  }),
  read:(actor,dossierId,now)=>execute('read',actor,now,async({head,reading,actor:a,load})=>
   planRead({actor:a,dossier:a.role==='engine'?null:await load(dossierId),reading,head})),
  editorialView:(actor,dossierId,now)=>execute('editorial_view',actor,now,async({head,reading,actor:a,load,registryFor})=>{
   notDocumental(a,'editorial_view');
   const dossier=a.role==='editor'?await load(dossierId):null;
   return planEditorialView({actor:a,dossier,reading,head,registry:await registryFor(dossier)});
  }),
  approvedLinkPatch:(actor,dossierId,now)=>execute('approved_patch',actor,now,async({head,reading,actor:a,load,registryFor})=>{
   notDocumental(a,'approved_patch');
   const dossier=a.role==='editor'?await load(dossierId):null;
   return planApprovedPatch({actor:a,dossier,reading,head,registry:await registryFor(dossier)});
  }),
  purgeExpired:(actor,now)=>execute('purge',actor,now,async({head,reading,actor:a,all})=>
   planPurge({actor:a,reading,head,dossiers:a.role==='editor'?await all():[]})),
  audit:()=>audit.list(),
  serialize:(actor,now)=>execute('serialize',actor,now,async({head,reading,actor:a,all})=>{
   const p=planExport({actor:a,reading,head,dossiers:a.role==='editor'?await all():[]});
   const mac=await integrity.seal(INTEGRITY_DOMAINS.export,canonicalJson({keyId:integrity.keyId,body:p.value}));
   return {...p,value:JSON.stringify({...p.value,keyId:integrity.keyId,mac})};
  })
 };
}
