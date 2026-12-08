import {after} from 'node:test';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {canonicalJson,type Dossier} from '../../scripts/clinics/dossier/core.ts';
import type {AuditSink,DossierStorage,DossierStore,IntegrityPort,RollbackReference,RollbackWitness,Sealed,SealedHead,TrustedClock} from '../../scripts/clinics/dossier/ports.ts';
import {callerAttestedClock,createSimulatedDossierStore,memoryAudit,restoreSimulatedDossierStore,simulatedRegistry,type MemoryAudit,type MemoryStorage,type RegistryFieldsInput,
 type SimulatedRegistry} from '../../scripts/clinics/dossier/simulated.ts';
import {applyPrivateDossierSchema,createD1DossierStore,d1Registry,restoreD1DossierStore,type D1Registry,type D1Storage} from '../../scripts/clinics/dossier/d1.ts';

/** H37 (F4.1, Bloque 3) — the SAME dossier tests against two stores:
 *   A. `simulated`: the in-memory adapters (H36);
 *   B. `d1`: the D1 adapters over Miniflare's local D1 (never a remote database).
 * Select with VET24_DOSSIER_BACKEND=d1 (default: simulated). Both run the one service and core.
 *
 * Deliberate, documented differences (docs/admin/auditorias/h37-matriz-paridad.md):
 * - temporal authority: in parity runs BOTH stores use the caller-attested simulated clock, so the
 *   same `now` gives the same result; the D1 server clock is exercised by its own tests (h37-*);
 * - the registry: B stores retirement marks in D1 tables (plus 0003); the harness applies each
 *   `set` to every database the registry was given to, as one shared registry would be;
 * - tampering: B tampers with SQL rows; a D1 row whose columns disagree with its sealed body is
 *   refused by the adapter before the service sees it (same `integrity_failure`). */
export const BACKEND:'simulated'|'d1'=process.env.VET24_DOSSIER_BACKEND==='d1'?'d1':'simulated';

const migrations={
 m0003:readFileSync(new URL('../../migrations/0003_private_link_reviews.sql',import.meta.url),'utf8'),
 m0009:readFileSync(new URL('../../scripts/clinics/dossier/migrations/0009_private_dossier.sql',import.meta.url),'utf8'),
 // H40: registry transitions, continuity identity and the documental mark (still local and private).
 m0011:readFileSync(new URL('../../scripts/clinics/dossier/migrations/0011_fixture_continuity.sql',import.meta.url),'utf8')
};
const PER_INSTANCE=256;
const instances:Miniflare[]=[];
let issued=0,disposing=false;
// Registered at load (root level), so the instances live until the whole file has run.
after(async()=>{disposing=true;await Promise.all(instances.map(m=>m.dispose()));});
/** A fresh, migrated local D1 database (Miniflare), never a remote one. */
export async function freshD1():Promise<D1Database>{
 if(issued%PER_INSTANCE===0){
  instances.push(new Miniflare(convertV4MiniflareOptions({name:'h37-dossier-'+instances.length,script:"export default { fetch() { return new Response('ok') } }",
   modules:true,d1Databases:Array.from({length:PER_INSTANCE},(_,i)=>'DB'+i)})));
 }
 const db=await instances.at(-1)!.getD1Database('DB'+(issued++%PER_INSTANCE)) as unknown as D1Database;
 await applyPrivateDossierSchema(db,migrations);
 return db;
}
export const isDisposing=()=>disposing;

/** A protection registry for either backend. `set` is awaitable on both. */
export type TestRegistry={set(slug:string,fields:RegistryFieldsInput):Promise<void>;readonly kind:'simulated'|'d1';
 /** internal */ bind?(db:D1Database):Promise<D1Registry>;simulated?:SimulatedRegistry};
export function testRegistry(records:Record<string,RegistryFieldsInput>={}):TestRegistry{
 if(BACKEND==='simulated'){
  const r=simulatedRegistry(records);
  return {kind:'simulated',simulated:r,set:async(slug,fields)=>{r.set(slug,fields);}};
 }
 const state=new Map(Object.entries(records));
 const bound:D1Registry[]=[];
 return {kind:'d1',
  async bind(db){const r=d1Registry(db);for(const [slug,fields] of state)await r.set(slug,fields);bound.push(r);return r;},
  async set(slug,fields){state.set(slug,fields);for(const r of bound)await r.set(slug,fields);}};
}

/** Backend-neutral access to what a store persists, for tamper and byte-identity tests. */
export type StorageHandle={
 readonly backend:'simulated'|'d1';
 /** The storage object the service calls; tests may wrap `commit`. */
 storage:DossierStorage;
 /** Runs before each commit reaches the storage (to interleave concurrent operations). */
 beforeCommit?:()=>Promise<void>;
 /** Everything the store persists except the audit trail, as canonical text. */
 dump():Promise<string>;
 headRow():Promise<SealedHead>;
 setHeadRow(row:SealedHead):Promise<void>;
 row(id:string):Promise<Sealed<Dossier>|undefined>;
 /** Puts a row's sealed body under `id` (the D1 slug column keeps its own value). */
 setRow(id:string,row:Sealed<Dossier>):Promise<void>;
 deleteRow(id:string):Promise<void>;
 /** D1 only: the database. */
 db?:D1Database;
};
function withBeforeCommit(handle:StorageHandle){
 const commit=handle.storage.commit.bind(handle.storage);
 handle.storage.commit=async c=>{if(handle.beforeCommit)await handle.beforeCommit();return commit(c);};
 return handle;
}
function memoryHandle(storage:MemoryStorage):StorageHandle{
 return withBeforeCommit({backend:'simulated',storage,
  dump:async()=>canonicalJson([storage.headRow(),[...storage.rows].sort(([a],[b])=>a<b?-1:1)]),
  headRow:async()=>structuredClone(storage.headRow()),
  setHeadRow:async row=>storage.setHeadRow(structuredClone(row)),
  row:async id=>storage.rows.has(id)?structuredClone(storage.rows.get(id)!):undefined,
  setRow:async(id,row)=>{storage.rows.set(id,structuredClone(row));},
  deleteRow:async id=>{storage.rows.delete(id);}});
}
export async function dumpD1(db:D1Database){
 const all=async(sql:string)=>(await db.prepare(sql).all()).results;
 return canonicalJson([await all('SELECT * FROM dossier_head'),await all('SELECT * FROM dossier_rows ORDER BY dossier_id'),
  await all('SELECT * FROM dossier_commit_log ORDER BY version'),await all('SELECT * FROM dossier_cas_guard'),
  await all('SELECT seq,slug,field,kind,mark FROM dossier_registry_events ORDER BY seq')]);
}
function d1Handle(storage:D1Storage):StorageHandle{
 const db=storage.db;
 return withBeforeCommit({backend:'d1',storage,db,
  dump:()=>dumpD1(db),
  headRow:()=>storage.head(),
  setHeadRow:async h=>{await db.prepare('UPDATE dossier_head SET version=?,last_time=?,counter_dossier=?,counter_entry=?,manifest=?,seal=?,key_id=? WHERE id=1')
   .bind(h.value.version,h.value.lastTime,h.value.counters.dossier,h.value.counters.entry,JSON.stringify(h.manifest),h.seal,h.keyId).run();},
  row:async id=>(await storage.get(id))??undefined,
  setRow:async(id,row)=>{
   const r=await db.prepare('UPDATE dossier_rows SET revision=?,body=?,seal=?,key_id=? WHERE dossier_id=?').bind(row.value.revision,JSON.stringify(row.value),row.seal,row.keyId,id).run();
   if(!r.meta.changes)await db.prepare('INSERT INTO dossier_rows (dossier_id,slug,revision,body,seal,key_id) VALUES (?,?,?,?,?,?)')
    .bind(id,row.value.slug,row.value.revision,JSON.stringify(row.value),row.seal,row.keyId).run();
  },
  deleteRow:async id=>{await db.prepare('DELETE FROM dossier_rows WHERE dossier_id=?').bind(id).run();}});
}

export type StoreOptions={clock?:TrustedClock;integrity?:IntegrityPort;registry?:TestRegistry;witness?:RollbackWitness;
 /** Simulated backend only (the D1 store always audits into D1). */
 audit?:AuditSink;
 onStorage?:(handle:StorageHandle)=>void;
 /** D1 only: use this database instead of a fresh one (restart and multi-store tests). */
 db?:D1Database;
 /** While it returns true, every audit write fails: inside a commit (A: the memory commit; B: the
  * audit statement of the D1 batch) and outside it (effect-free outcomes). */
 auditFault?:()=>boolean};
const AUDIT_INSERT=/^INSERT INTO dossier_audit/;
function faultyAudit(fault:()=>boolean):MemoryAudit{
 const base=memoryAudit();
 return {append:e=>{if(fault())throw new Error('injected: audit');base.append(e);},record:async e=>{if(fault())throw new Error('injected: audit');base.append(e);},list:base.list};
}
async function d1For(options:StoreOptions){
 const db=options.db??await freshD1();
 const fault=options.auditFault;
 return fault?faultyD1(db,{batch:sql=>{const i=sql.findIndex(x=>AUDIT_INSERT.test(x));return fault()&&i>=0?{replace:i,sql:'SELECT * FROM injected_missing_audit_table'}:'pass';},
  statement:sql=>fault()&&AUDIT_INSERT.test(sql)}):db;
}

export async function createStore(options:StoreOptions={}):Promise<DossierStore>{
 if(BACKEND==='simulated')
  return createSimulatedDossierStore({clock:options.clock,integrity:options.integrity,registry:options.registry?.simulated,
   audit:options.auditFault?faultyAudit(options.auditFault):options.audit,witness:options.witness,
   onStorage:s=>options.onStorage?.(memoryHandle(s))});
 const db=await d1For(options);
 await (options.registry??testRegistry()).bind!(db);
 return createD1DossierStore(db,{clock:options.clock??callerAttestedClock(),integrity:options.integrity,witness:options.witness,
  onStorage:s=>options.onStorage?.(d1Handle(s))});
}
export async function restoreStore(serialized:string,options:StoreOptions&{rollbackReference?:RollbackReference}={}):Promise<DossierStore>{
 if(BACKEND==='simulated')
  return restoreSimulatedDossierStore(serialized,{clock:options.clock,integrity:options.integrity,registry:options.registry?.simulated,
   audit:options.auditFault?faultyAudit(options.auditFault):options.audit,
   witness:options.witness,rollbackReference:options.rollbackReference,onStorage:s=>options.onStorage?.(memoryHandle(s))});
 const db=await d1For(options);
 await (options.registry??testRegistry()).bind!(db);
 return restoreD1DossierStore(db,serialized,{clock:options.clock??callerAttestedClock(),integrity:options.integrity,witness:options.witness,
  rollbackReference:options.rollbackReference,onStorage:s=>options.onStorage?.(d1Handle(s))});
}

// ------------------------------------------------------------------ fault injection (D1)
/** What to do with one `db.batch` call, given the SQL of its statements (in order). */
export type BatchFault='pass'|'fail_before'|'fail_after'|{replace:number;sql:string};
export type D1Faults={batch?:(sql:readonly string[])=>BatchFault;
 /** Make a statement outside a batch fail (reads, audit of effect-free outcomes). */
 statement?:(sql:string)=>boolean};
type Wrapped={real:D1PreparedStatement;sql:string};
/** Wraps a local D1 so tests can lose an answer, fail before sending, fail one statement in the
 * middle of a batch or fail reads. The SQL itself always runs on Miniflare's local D1. */
export function faultyD1(db:D1Database,faults:D1Faults):D1Database{
 const wrap=(real:D1PreparedStatement,sql:string):D1PreparedStatement&Wrapped=>{
  const guard=()=>{if(faults.statement?.(sql))throw new Error('injected: statement failed');};
  return {real,sql,
   bind:(...args:unknown[])=>wrap(real.bind(...args),sql),
   first:async(col?:string)=>{guard();return col===undefined?real.first():real.first(col);},
   all:async()=>{guard();return real.all();},
   run:async()=>{guard();return real.run();},
   raw:async(o?:{columnNames?:boolean})=>{guard();return real.raw(o as never);}
  } as unknown as D1PreparedStatement&Wrapped;
 };
 return {
  prepare:(sql:string)=>wrap(db.prepare(sql),sql),
  async batch(list:D1PreparedStatement[]){
   const stmts=list as unknown as Wrapped[];
   const fault=faults.batch?.(stmts.map(s=>s.sql))??'pass';
   if(fault==='fail_before')throw new Error('injected: connection reset before the batch was sent');
   if(fault==='fail_after'){await db.batch(stmts.map(s=>s.real));throw new Error('injected: response lost after the batch was applied');}
   if(fault!=='pass')return db.batch(stmts.map((s,i)=>i===fault.replace?db.prepare(fault.sql):s.real)) as never;
   return db.batch(stmts.map(s=>s.real)) as never;
  },
  exec:(sql:string)=>db.exec(sql),
  withSession:()=>{throw new Error('not used');},
  dump:()=>{throw new Error('not used');}
 } as unknown as D1Database;
}
