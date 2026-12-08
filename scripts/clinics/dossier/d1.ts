import {randomUUID} from 'node:crypto';
import {candidateFields,DossierError,emptyRegistryRecord,type CandidateField,type Dossier,type FieldProtection,type RegistryRecord,type StoreHead} from './core.ts';
import {createDossierService,sealStore,verifiedExport} from './service.ts';
import {StorageFault,type AuditSink,type Commit,type DossierStorage,type DossierStore,type IntegrityPort,type ProtectionRegistry,type RollbackReference,
 type RollbackWitness,type Sealed,type SealedHead,type TrustedClock} from './ports.ts';
import {fixtureIntegrity,registryMarks,strictestReference,type RegistryFieldsInput} from './simulated.ts';

/** H37 (F4.1) — D1 adapters of the private dossier. LOCAL D1 / MINIFLARE ONLY.
 *
 * They implement the ports and nothing else: every rule stays in core.ts and every orchestration
 * step in service.ts, which both stores share. The schema is the PRIVATE migration
 * `dossier/migrations/0009_private_dossier.sql` (after 0003), which is outside `migrations/` and is
 * never applied remotely. No binding of the public Worker reaches this module (engine boundary).
 *
 * What is observed here is Miniflare's behaviour (a local SQLite), NOT D1's: `db.batch` atomicity,
 * constraint messages and isolation are assumed to match D1 and are NOT verified against it. */

// ------------------------------------------------------------------ storage
/** Statements that fail a commit precondition (and only those) are a CAS conflict, not a fault. */
const CAS_GUARD=/NOT NULL constraint failed: dossier_cas_guard\.ok/;
const NEW_ROW_TAKEN=/UNIQUE constraint failed: dossier_rows\.(?:slug|dossier_id)/;
const CONSTRAINT=/constraint failed|SQLITE_CONSTRAINT/i;
/** Opaque registry revision of one sede: the 0003 retirements (append-only by design) and the last
 * event of this registry. Used identically by the registry lookup and by the commit guard. */
export const REGISTRY_REVISION="(SELECT count(*)||'.'||coalesce(max(rowid),0)||'.'||coalesce(sum(recorded_at),0) FROM admin_link_retirements WHERE slug=?)||':'||"+
 "(SELECT coalesce(max(seq),0) FROM dossier_registry_events WHERE slug=?)";
export const NOW_MS="CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4) AS INTEGER)";
export const D1_COMMIT_LOG_WINDOW=1024;
const REGISTRY_SET_ATTEMPTS=16;

type HeadRow={version:number;last_time:number|null;counter_dossier:number;counter_entry:number;manifest:string;seal:string;key_id:string};
type DossierRow={dossier_id:string;slug:string;revision:number;body:string;seal:string;key_id:string};

async function reading<T>(fn:()=>Promise<T>):Promise<T>{
 // H40: a continuity refusal (DossierError) keeps its own code; it is not an unavailable storage.
 try{return await fn();}catch(error){throw error instanceof StorageFault||error instanceof DossierError?error:new StorageFault('unavailable');}
}
function headOf(row:HeadRow|null):SealedHead{
 if(!row)throw new StorageFault('integrity');
 let manifest:unknown;
 try{manifest=JSON.parse(row.manifest);}catch{throw new StorageFault('integrity');}
 return {value:{version:row.version,lastTime:row.last_time,counters:{dossier:row.counter_dossier,entry:row.counter_entry}},
  manifest:manifest as SealedHead['manifest'],seal:row.seal,keyId:row.key_id};
}
function rowOf(row:DossierRow):Sealed<Dossier>{
 let body:Dossier;
 try{body=JSON.parse(row.body);}catch{throw new StorageFault('integrity');}
 // The conditioned columns must say what the sealed body says (the seal covers the body only).
 if(body===null||typeof body!=='object'||body.revision!==row.revision||body.slug!==row.slug)throw new StorageFault('integrity');
 return {value:body,seal:row.seal,keyId:row.key_id};
}

export type D1StorageOptions={
 /** Guard commits with the revision of the D1 registry (same database, same batch). */
 registryGuard?:boolean;
 /** Write the audit record of an applied commit inside its batch (the D1 audit table). */
 auditInCommit?:boolean;
 /** H40 (C07): keep EVERY commit confirmation, so `committed` never mistakes an evicted version for
  * an unknown one. The continuity store uses it; the 1024-row window stays the default elsewhere. */
 fullCommitLog?:boolean;
};
export type D1Storage=DossierStorage&{db:D1Database};
export function d1Storage(db:D1Database,options:D1StorageOptions={}):D1Storage{
 const headSql='SELECT version,last_time,counter_dossier,counter_entry,manifest,seal,key_id FROM dossier_head WHERE id=1';
 const rowSql='SELECT dossier_id,slug,revision,body,seal,key_id FROM dossier_rows';
 const guard=(condition:string,...bind:unknown[])=>db.prepare(`INSERT INTO dossier_cas_guard (ok) SELECT CASE WHEN ${condition} THEN 1 ELSE NULL END`).bind(...bind);
 return {
  db,
  head:()=>reading(async()=>headOf(await db.prepare(headSql).first<HeadRow>())),
  get:id=>reading(async()=>{const r=await db.prepare(rowSql+' WHERE dossier_id=?').bind(id).first<DossierRow>();return r?rowOf(r):null;}),
  list:()=>reading(async()=>(await db.prepare(rowSql+' ORDER BY dossier_id').all<DossierRow>()).results.map(rowOf)),
  async commit(c:Commit){
   const h=c.head.value,stmts:D1PreparedStatement[]=[];
   // 1. The head version: the CAS token of every transition.
   stmts.push(guard('(SELECT version FROM dossier_head WHERE id=1)=?',c.expectedVersion));
   // 2. The registry revision the plan read, when it read one.
   if(options.registryGuard&&c.registryGuard)stmts.push(guard(REGISTRY_REVISION+'=?',c.registryGuard.slug,c.registryGuard.slug,c.registryGuard.revision));
   // 3. Each write under its row revision; a new row under PRIMARY KEY and UNIQUE(slug).
   for(const {write,seal} of c.writes){
    if(write.kind==='put'&&write.expectedRevision===null){
     const d=write.dossier;
     stmts.push(db.prepare('INSERT INTO dossier_rows (dossier_id,slug,revision,body,seal,key_id) VALUES (?,?,?,?,?,?)')
      .bind(d.dossierId,d.slug,d.revision,JSON.stringify(d),seal,c.keyId));
    }else if(write.kind==='put'){
     const d=write.dossier;
     stmts.push(guard('(SELECT revision FROM dossier_rows WHERE dossier_id=?)=?',d.dossierId,write.expectedRevision));
     stmts.push(db.prepare('UPDATE dossier_rows SET body=?,revision=?,seal=?,key_id=? WHERE dossier_id=? AND revision=?')
      .bind(JSON.stringify(d),d.revision,seal,c.keyId,d.dossierId,write.expectedRevision));
    }else{
     stmts.push(guard('(SELECT revision FROM dossier_rows WHERE dossier_id=?)=?',write.dossierId,write.expectedRevision));
     stmts.push(db.prepare('DELETE FROM dossier_rows WHERE dossier_id=? AND revision=?').bind(write.dossierId,write.expectedRevision));
    }
   }
   // 4. The head, its manifest and seal, under the same version.
   const headIndex=stmts.length;
   stmts.push(db.prepare('UPDATE dossier_head SET version=?,last_time=?,counter_dossier=?,counter_entry=?,manifest=?,seal=?,key_id=? WHERE id=1 AND version=?')
    .bind(h.version,h.lastTime,h.counters.dossier,h.counters.entry,JSON.stringify(c.head.manifest),c.head.seal,c.head.keyId,c.expectedVersion));
   // 5. The commit log (to settle a lost answer) and its window.
   stmts.push(db.prepare('INSERT INTO dossier_commit_log (version,seal) VALUES (?,?)').bind(h.version,c.head.seal));
   if(!options.fullCommitLog)stmts.push(db.prepare('DELETE FROM dossier_commit_log WHERE version<=?').bind(h.version-D1_COMMIT_LOG_WINDOW));
   // 6. The audit record of the accepted operation, in the same transaction.
   if(options.auditInCommit)stmts.push(db.prepare(`INSERT INTO dossier_audit (op,outcome,role,recorded_at) VALUES (?,?,?,${NOW_MS})`).bind(c.audit.op,c.audit.outcome,c.audit.role));
   // 7. The guard table is emptied inside the same batch.
   stmts.push(db.prepare('DELETE FROM dossier_cas_guard'));
   let results:D1Result[];
   try{results=await db.batch(stmts);}
   catch(error){
    if(error instanceof DossierError)throw error;
    const message=String((error as {message?:unknown})?.message??error);
    if(CAS_GUARD.test(message))return false;
    if(NEW_ROW_TAKEN.test(message)&&c.writes.some(w=>w.write.kind==='put'&&w.write.expectedRevision===null))return false;
    if(CONSTRAINT.test(message))throw new StorageFault('constraint');
    throw new StorageFault('outcome_unknown');
   }
   // Never report success without having seen the whole batch confirmed and the head moved.
   // D15: the head UPDATE, located by its own index, must report exactly one changed row.
   const headUpdate=results[headIndex];
   if(results.length!==stmts.length||results.some(r=>!r.success)||Number(headUpdate?.meta?.changes)!==1)throw new StorageFault('outcome_unknown');
   return true;
  },
  committed:(version,seal)=>reading(async()=>{
   const [log,head]=await db.batch([db.prepare('SELECT seal FROM dossier_commit_log WHERE version=?').bind(version),db.prepare('SELECT version FROM dossier_head WHERE id=1')]);
   const entry=(log.results as {seal:string}[])[0];
   if(entry)return entry.seal===seal;
   const current=(head.results as {version:number}[])[0]?.version;
   if(typeof current==='number'&&current<version)return false;
   throw new StorageFault('outcome_unknown');
  })
 };
}

// ------------------------------------------------------------------ clock
/** Server clock: the reading never comes from the caller (`requested` is ignored) and every role
 * attests it. The core still only lets an ACCEPTED operation move the store clock, monotonically. */
export function serverClock(source:()=>number=()=>Date.now()):TrustedClock{
 return {kind:'server',read:()=>({t:source(),attested:true})};
}
/** The database's own clock (SQLite `now`, milliseconds). */
export function d1DatabaseClock(db:D1Database):TrustedClock{
 return {kind:'server',read:async()=>({t:Number((await db.prepare(`SELECT ${NOW_MS} AS t`).first<{t:number}>())?.t),attested:true})};
}

// ------------------------------------------------------------------ audit
export function d1Audit(db:D1Database):AuditSink{
 return {
  record:async e=>{await db.prepare(`INSERT INTO dossier_audit (op,outcome,role,recorded_at) VALUES (?,?,?,${NOW_MS})`).bind(e.op,e.outcome,e.role).run();},
  list:async()=>(await db.prepare('SELECT seq,op,outcome,role FROM dossier_audit ORDER BY seq').all<{seq:number;op:string;outcome:string;role:string}>()).results
   .map(r=>({seq:r.seq,op:r.op,outcome:r.outcome,role:r.role}))
 };
}

// ------------------------------------------------------------------ protection registry
type EventRow={field:string;kind:'protect'|'unprotect'|'retire'|'clear';mark:string|null};
type Legacy0003Row={field:string;scope:'href'|'host';value_sha256:string};
const FIXTURE_ACTOR='actor-fixtureregistry';
export type D1Registry=ProtectionRegistry&{db:D1Database;
 /** Makes this registry's state for the sede equal to `fields` (retired VALUES are stored as marks
  * only), in one batch of append-only events. 0003 retirements are untouched. */
 set(slug:string,fields:RegistryFieldsInput,actorRef?:string):Promise<void>};
/** Protections and retirements from the persistent registry: this registry's events plus the
 * retirements migration 0003 already records (as `href0003:`/`host0003:` marks). A field known only
 * through 0003 has `protected:null` (0003 does not record protections). */
export function d1Registry(db:D1Database):D1Registry{
 const state=(events:EventRow[],legacy:Legacy0003Row[])=>{
  const fields:Partial<Record<CandidateField,{protected:boolean|null;retired:Set<string>}>>={};
  const at=(f:string)=>fields[f as CandidateField]??=({protected:null,retired:new Set()});
  for(const e of events){
   if(e.kind==='clear'){delete fields[e.field as CandidateField];continue;}
   const s=at(e.field);
   if(e.kind==='retire')s.retired.add(e.mark!);else s.protected=e.kind==='protect';
  }
  for(const r of legacy)at(r.field).retired.add((r.scope==='href'?'href0003:':'host0003:')+r.value_sha256);
  return Object.fromEntries(Object.entries(fields).map(([f,s])=>[f,{protected:s!.protected,retired:[...s!.retired].sort()}])) as
   Partial<Record<CandidateField,FieldProtection>>;
 };
 // A field this registry knows (any event since its last clear) has a definite protection.
 const ownKnown=(events:EventRow[])=>{const k:Record<string,true>={};for(const e of events){if(e.kind==='clear')delete k[e.field];else k[e.field]=true;}return k;};
 const lookupAll=async(slug:string)=>{
  const [events,legacy,revision]=await db.batch([
   db.prepare('SELECT field,kind,mark FROM dossier_registry_events WHERE slug=? ORDER BY seq').bind(slug),
   db.prepare('SELECT field,scope,value_sha256 FROM admin_link_retirements WHERE slug=? ORDER BY field,scope,value_sha256').bind(slug),
   db.prepare(`SELECT ${REGISTRY_REVISION} AS revision`).bind(slug,slug)]);
  return {events:events.results as EventRow[],legacy:legacy.results as Legacy0003Row[],revision:String((revision.results as {revision:string}[])[0].revision)};
 };
 return {
  db,
  async lookup(slug){
   const {events,legacy,revision}=await lookupAll(slug);
   if(!events.length&&!legacy.length)return {...emptyRegistryRecord(),revision};
   const fields=state(events,legacy);
   return Object.keys(fields).length?{source:'registry',fields,revision}:{...emptyRegistryRecord(),revision};
  },
  /** H40 (H39-06): a serializable REPLACEMENT, never a union. The clear+events plan is computed from
   * one reading of the registry revision and committed under that same revision (CAS, same batch);
   * a lost race re-plans on a fresh reading. An unanswered batch is resolved by its transition id,
   * never by a blind retry. The revision moves with every event, so it distinguishes two states
   * whose projection happens to be equal. 0003 retirements are part of the revision, untouched. */
  async set(slug,fields,actorRef=FIXTURE_ACTOR){
   const target=registryMarks(fields);
   const insert=(field:string,kind:EventRow['kind'],mark:string|null=null)=>db.prepare(
    `INSERT INTO dossier_registry_events (slug,field,kind,mark,actor_ref,recorded_at) VALUES (?,?,?,?,?,${NOW_MS})`).bind(slug,field,kind,mark,actorRef);
   for(let attempt=0;attempt<REGISTRY_SET_ATTEMPTS;attempt++){
    const {events,revision}=await lookupAll(slug);
    const stmts:D1PreparedStatement[]=[];
    for(const field of candidateFields){
     if(field in ownKnown(events))stmts.push(insert(field,'clear'));
     const t=target[field];
     if(!t)continue;
     if(t.protected!==null)stmts.push(insert(field,t.protected?'protect':'unprotect'));
     for(const mark of t.retired)stmts.push(insert(field,'retire',mark));
    }
    if(!stmts.length)return;
    const transition=randomUUID();
    try{
     await db.batch([
      db.prepare(`INSERT INTO dossier_cas_guard (ok) SELECT CASE WHEN ${REGISTRY_REVISION}=? THEN 1 ELSE NULL END`).bind(slug,slug,revision),
      ...stmts,
      db.prepare('INSERT INTO dossier_registry_transitions (transition_id,slug,revision_before) VALUES (?,?,?)').bind(transition,slug,revision),
      db.prepare('DELETE FROM dossier_cas_guard')]);
     return;
    }catch(error){
     if(error instanceof DossierError)throw error;
     const message=String((error as {message?:unknown})?.message??error);
     if(CAS_GUARD.test(message))continue;
     if(CONSTRAINT.test(message))throw new DossierError('storage_constraint');
     // No answer: only the transition id tells whether THIS replacement was applied.
     let applied:unknown;
     try{applied=await db.prepare('SELECT 1 AS ok FROM dossier_registry_transitions WHERE transition_id=?').bind(transition).first('ok');}
     catch{throw new DossierError('commit_outcome_unknown');}
     if(applied===1)return;
     // Not applied (a D1 batch is atomic). A retry re-plans under the CAS: never a duplicate.
    }
   }
   throw new DossierError('revision_conflict');
  }
 };
}

// ------------------------------------------------------------------ store
export type D1StoreOptions={clock?:TrustedClock;integrity?:IntegrityPort;witness?:RollbackWitness;
 /** Test hook: receives the storage (e.g. to interleave or count commits). */
 onStorage?:(storage:D1Storage)=>void};
/** Applies the private schema: 0003 (retirements), 0009 (dossier) and, when given, 0011 (H40
 * continuity, registry transitions and the documental mark). Tests and local use only. */
export async function applyPrivateDossierSchema(db:D1Database,migrations:{m0003:string;m0009:string;m0010?:string;m0011?:string}){
 const texts=[migrations.m0003,migrations.m0009,migrations.m0010,migrations.m0011].filter((t):t is string=>typeof t==='string');
 for(const sql of texts.flatMap(text=>text.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean)))
  await db.prepare(sql).run();
}
/** The one D1 service builder: every D1 store (plain, documental or continuity-bound) runs through it. */
export function d1DossierService(db:D1Database,options:D1StoreOptions&{documental?:boolean;fullCommitLog?:boolean},integrity:IntegrityPort):DossierStore{
 const storage=d1Storage(db,{registryGuard:true,auditInCommit:true,fullCommitLog:options.fullCommitLog});
 options.onStorage?.(storage);
 return createDossierService({storage,integrity,clock:options.clock??serverClock(),registry:d1Registry(db),audit:d1Audit(db),witness:options.witness,
  documental:options.documental});
}
/** H40 (H39-02): was this database filled from a documental export? Without migration 0011 no
 * documental restore can have happened (it writes the mark in its own batch). */
async function documentalMark(db:D1Database):Promise<boolean>{
 const table=await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='dossier_documental_restore'").first('ok');
 if(table!==1)return false;
 return (await db.prepare('SELECT 1 AS ok FROM dossier_documental_restore WHERE id=1').first('ok'))===1;
}
/** Opens the D1 store. A database with no head and no rows is initialised with an empty sealed
 * head; a database with rows (or a commit log) but no head is NOT re-initialised: that is an
 * integrity failure the service will report. A database marked documental stays documental. */
export async function createD1DossierStore(db:D1Database,options:D1StoreOptions={}):Promise<DossierStore>{
 const integrity=options.integrity??fixtureIntegrity();
 const empty:StoreHead={version:0,lastTime:null,counters:{dossier:0,entry:0}};
 const {head}=await sealStore(integrity,empty,[]);
 await db.prepare(`INSERT INTO dossier_head (id,version,last_time,counter_dossier,counter_entry,manifest,seal,key_id) SELECT 1,0,NULL,0,0,?,?,?
  WHERE NOT EXISTS (SELECT 1 FROM dossier_head) AND NOT EXISTS (SELECT 1 FROM dossier_rows) AND NOT EXISTS (SELECT 1 FROM dossier_commit_log)`)
  .bind(JSON.stringify(head.manifest),head.seal,head.keyId).run();
 return d1DossierService(db,{...options,documental:await documentalMark(db)},integrity);
}
/** Restores a keyed DOCUMENTAL export (format 3) into an EMPTY database (a new D1), through the
 * shared verification. The rollback reference is the stricter of the given one and the witness's;
 * without either, restoring an authentic older export is undetectable. Restoring over a live store
 * is refused.
 *
 * H40 (H39-02, ADR-F4-004 §5): format 3 authenticates the dossiers only, not the registry, the 0003
 * retirements or the Git journal they were decided against. The restored database is therefore
 * marked documental, persistently: it can be read, appended to and exported again, but no
 * projection (editorial view, approved patch, proposal) and no Git coordination is ever opened on
 * it. Restoring OPERATION needs the integral envelope (continuity.ts). Requires migration 0011. */
export async function restoreD1DossierStore(db:D1Database,serialized:string,options:D1StoreOptions&{rollbackReference?:RollbackReference}={}):Promise<DossierStore>{
 const integrity=options.integrity??fixtureIntegrity();
 const reference=strictestReference(options.rollbackReference,options.witness?await options.witness.read():null);
 const {head,dossiers}=await verifiedExport(serialized,integrity,reference);
 const sealed=await sealStore(integrity,head,dossiers);
 const h=sealed.head;
 try{
  await db.batch([
   db.prepare('INSERT INTO dossier_cas_guard (ok) SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM dossier_head) AND NOT EXISTS (SELECT 1 FROM dossier_rows) THEN 1 ELSE NULL END'),
   db.prepare('INSERT INTO dossier_head (id,version,last_time,counter_dossier,counter_entry,manifest,seal,key_id) VALUES (1,?,?,?,?,?,?,?)')
    .bind(h.value.version,h.value.lastTime,h.value.counters.dossier,h.value.counters.entry,JSON.stringify(h.manifest),h.seal,h.keyId),
   ...sealed.rows.map(r=>db.prepare('INSERT INTO dossier_rows (dossier_id,slug,revision,body,seal,key_id) VALUES (?,?,?,?,?,?)')
    .bind(r.value.dossierId,r.value.slug,r.value.revision,JSON.stringify(r.value),r.seal,r.keyId)),
   db.prepare(`INSERT INTO dossier_documental_restore (id,restored_at) VALUES (1,${NOW_MS})`),
   db.prepare(`INSERT INTO dossier_audit (op,outcome,role,recorded_at) VALUES ('restore','ok','system',${NOW_MS})`),
   db.prepare('DELETE FROM dossier_cas_guard')]);
 }catch(error){
  throw new DossierError(CAS_GUARD.test(String((error as {message?:unknown})?.message))?'invalid_snapshot':'storage_unavailable');
 }
 if(options.witness)await options.witness.observe(head);
 return d1DossierService(db,{...options,documental:true},integrity);
}
