import {createHash,randomUUID} from 'node:crypto';
import {canonicalJson,DossierError,exactKeys,INTEGRITY_DOMAINS,plain,type StoreHead} from './core.ts';
import {d1DossierService,type D1StoreOptions} from './d1.ts';
import type {DossierStore,IntegrityPort,TrustedClock} from './ports.ts';
import {sealStore} from './service.ts';
import {fixtureIntegrity} from './simulated.ts';

/** H40 (ADR-F4-004) — continuity of a whole LOCAL fixture store. MINIFLARE / LOCAL D1 ONLY.
 *
 * Format 3 authenticates the dossiers, not the system: H39 restored a dossier without its registry,
 * its 0003 retirements or its Git journal and got back retired values and a second dispatch. Here:
 * - a store has a random identity (`storeId`) and a continuity SEQUENCE kept in D1;
 * - a WITNESS outside the database (held by the fixture owner, shared by every executor) keeps the
 *   last confirmed point (sequence + digest of every component), at most one pending transition,
 *   the fixture→store→intent associations and the irreversible fixture marks (dispatch consumed,
 *   ever verified, negative evidence). It is never derived from D1 and never exported with it;
 * - every write to a covered table goes through ONE protocol (`transition`): verify D1 against the
 *   witness, prepare the witness (CAS, one pending at most), commit ONE batch guarded by the
 *   continuity sequence, read the new state back and finalize the witness. An unanswered step
 *   leaves the transition pending and everything blocked: never a silent "it did not happen";
 * - every read of a covered table first verifies D1 against the witness, so a projection is only
 *   usable over a proven-continuous state;
 * - the integral envelope (`exportContinuity`/`restoreContinuityStore`) carries every component
 *   and is only accepted for the CURRENT point of the SAME identity.
 *
 * Honest limits (ADR-F4-004 §3): the in-memory witness is a fixture reference, not an authority. A
 * public HMAC fixture key authenticates nothing against an attacker. If witness and database are
 * lost together, genesis and total loss are indistinguishable here: a new genesis is accepted, and
 * only the mark inside the Git fixture (H42) keeps it from sending again. There is no
 * distributed transaction between D1, the witness and Git; uncertainty blocks. The audit trail
 * (dossier_audit) and 0003 review events (admin_link_review_events) are NOT continuity components. */

// ------------------------------------------------------------------ witness
export type ContinuityPoint={sequence:number;digest:string};
export type TransitionPurpose='genesis'|'mutation'|'restore'|'fence';
export type NegativeReason='base_diverged'|'ref_diverged'|'receipt_lost'|'objects_lost'|'dossier_or_registry_changed';
export type FixtureBinding={storeId:string;operationId:string;intentDigest:string};
export type FixtureFlags=FixtureBinding&{dispatchConsumed:boolean;everVerified:boolean;
 /** H42: an observation phase is open, and the execution that owns it. */
 observing:boolean;observer:string|null;negative:NegativeReason|null};
export type WitnessView={point:ContinuityPoint|null;pending:{expected:ContinuityPoint|null;purpose:TransitionPurpose}|null};
export interface FixtureContinuityWitness{
 /** Explicit genesis of a NEW identity; refused for an identity this witness ever saw. */
 registerGenesis(storeId:string):Promise<string>;
 read(storeId:string):Promise<WitnessView|null>;
 /** CAS on the confirmed point; `null` when it moved or a transition is pending. The token is single-use. */
 prepare(storeId:string,expected:ContinuityPoint,purpose:TransitionPurpose):Promise<string|null>;
 /** Confirms a pending transition at a LATER point. */
 finalize(token:string,next:ContinuityPoint):Promise<void>;
 /** Drops a pending transition proven not applied (definitive refusal and unchanged state). */
 abort(token:string):Promise<void>;
 /** For an explicit reconciliation by the fixture owner's executor: the pending transition, if any. */
 claimPending(storeId:string):Promise<{token:string;expected:ContinuityPoint|null;purpose:TransitionPurpose}|null>;
 fixture(fixtureId:string):Promise<FixtureFlags|null>;
 /** Global association of a fixture (whatever the store): `conflict` when bound to anything else. */
 bindFixture(fixtureId:string,binding:FixtureBinding):Promise<'bound'|'same'|'conflict'>;
 /** The one-time right to send the ref of this fixture. `true` exactly once, ever. */
 consumeDispatch(fixtureId:string,operationId:string):Promise<boolean>;
 /** H42: opens the observation phase for ONE execution (`observer`, unique per attempt). False when
  * a phase is already open or the fixture is quarantined: nothing may then be observed or confirmed. */
 beginObservation(fixtureId:string,observer:string):Promise<boolean>;
 /** H42: its owner closes an uncertain result that showed no adverse evidence. Anyone else is refused. */
 endObservation(fixtureId:string,observer:string):Promise<void>;
 /** A full verification by the owner of the open phase: confirms and closes it. */
 markVerified(fixtureId:string,operationId:string,observer:string):Promise<void>;
 /** Monotonic: never cleared, not by a restore, an ABA or a later match. */
 markNegative(fixtureId:string,reason:NegativeReason):Promise<void>;
}
type StoreState={point:ContinuityPoint|null;pending:{token:string;expected:ContinuityPoint|null;purpose:TransitionPurpose}|null};
export type MemoryContinuityWitness=FixtureContinuityWitness&{
 /** Test inspection (never a capability). */
 inspect():{stores:Record<string,StoreState>;fixtures:Record<string,FixtureFlags>};
};
/** The fixture owner's witness, in memory, OUTSIDE the database it vouches for. `fault` makes any
 * call fail (an unreachable witness) while it returns true. */
export function memoryContinuityWitness(options:{fault?:(op:string)=>boolean}={}):MemoryContinuityWitness{
 const stores=new Map<string,StoreState>();
 const tokens=new Map<string,string>();
 const fixtures=new Map<string,FixtureFlags>();
 const check=(op:string)=>{if(options.fault?.(op))throw new Error('injected: witness unavailable');};
 const same=(a:ContinuityPoint|null,b:ContinuityPoint|null)=>a===b||(a!==null&&b!==null&&a.sequence===b.sequence&&a.digest===b.digest);
 const pendingOf=(token:string)=>{
  const storeId=tokens.get(token);
  const state=storeId===undefined?undefined:stores.get(storeId);
  if(!state?.pending||state.pending.token!==token)throw new DossierError('reconcile_required');
  return state;
 };
 const flag=(fixtureId:string)=>{const f=fixtures.get(fixtureId);if(!f)throw new DossierError('continuity_required');return f;};
 return {
  async registerGenesis(storeId){
   check('registerGenesis');
   if(stores.has(storeId))throw new DossierError('identity_mismatch');
   const token=randomUUID();
   stores.set(storeId,{point:null,pending:{token,expected:null,purpose:'genesis'}});
   tokens.set(token,storeId);
   return token;
  },
  async read(storeId){
   check('read');
   const s=stores.get(storeId);
   return s?structuredClone({point:s.point,pending:s.pending&&{expected:s.pending.expected,purpose:s.pending.purpose}}):null;
  },
  async prepare(storeId,expected,purpose){
   check('prepare');
   const s=stores.get(storeId);
   if(!s||s.pending||!same(s.point,expected))return null;
   const token=randomUUID();
   s.pending={token,expected:structuredClone(expected),purpose};
   tokens.set(token,storeId);
   return token;
  },
  async finalize(token,next){
   check('finalize');
   const s=pendingOf(token);
   if(!Number.isSafeInteger(next.sequence)||next.sequence<=(s.pending!.expected?.sequence??0)||!/^[a-f0-9]{64}$/.test(next.digest))
    throw new DossierError('continuity_mismatch');
   s.point={sequence:next.sequence,digest:next.digest};
   s.pending=null;
   tokens.delete(token);
  },
  async abort(token){
   check('abort');
   const s=pendingOf(token);
   if(s.pending!.purpose==='genesis')throw new DossierError('reconcile_required');
   s.pending=null;
   tokens.delete(token);
  },
  async claimPending(storeId){check('claimPending');const p=stores.get(storeId)?.pending;return p?structuredClone(p):null;},
  async fixture(fixtureId){check('fixture');const f=fixtures.get(fixtureId);return f?{...f}:null;},
  async bindFixture(fixtureId,b){
   check('bindFixture');
   const f=fixtures.get(fixtureId);
   if(f)return f.storeId===b.storeId&&f.operationId===b.operationId&&f.intentDigest===b.intentDigest?'same':'conflict';
   fixtures.set(fixtureId,{...b,dispatchConsumed:false,everVerified:false,observing:false,observer:null,negative:null});
   return 'bound';
  },
  async consumeDispatch(fixtureId,operationId){
   check('consumeDispatch');
   const f=flag(fixtureId);
   if(f.operationId!==operationId||f.dispatchConsumed||f.negative)return false;
   f.dispatchConsumed=true;
   return true;
  },
  async beginObservation(fixtureId,observer){
   check('beginObservation');
   const f=flag(fixtureId);
   if(f.observing||f.negative)return false;
   f.observing=true;f.observer=observer;
   return true;
  },
  async endObservation(fixtureId,observer){
   check('endObservation');
   const f=flag(fixtureId);
   if(f.observer!==observer||f.negative)throw new DossierError('reconcile_required');
   f.observing=false;f.observer=null;
  },
  async markVerified(fixtureId,operationId,observer){
   check('markVerified');
   const f=flag(fixtureId);
   if(f.operationId!==operationId||f.observer!==observer||f.negative)throw new DossierError('reconcile_required');
   f.everVerified=true;f.observing=false;f.observer=null;
  },
  async markNegative(fixtureId,reason){check('markNegative');const f=flag(fixtureId);f.negative??=reason;},
  inspect:()=>structuredClone({stores:Object.fromEntries(stores),fixtures:Object.fromEntries(fixtures)})
 };
}

// ------------------------------------------------------------------ components and digest
/** Every component of the continuity state, with the key it is ordered by (no rowid order). */
export const CONTINUITY_COMPONENTS={
 dossier_continuity:'id',
 dossier_head:'id',
 dossier_rows:'dossier_id',
 dossier_commit_log:'version',
 dossier_registry_events:'seq',
 dossier_registry_transitions:'transition_id',
 admin_link_retirements:'slug,field,scope,value_sha256',
 dossier_git_fixture_operations:'fixture_id',
 dossier_git_fixture_events:'fixture_id,version',
 dossier_cas_guard:'ok',
 dossier_continuity_guard:'ok',
 dossier_documental_restore:'id'
} as const;
export type ComponentName=keyof typeof CONTINUITY_COMPONENTS;
const COMPONENT_NAMES=Object.keys(CONTINUITY_COMPONENTS) as ComponentName[];
type Row=Record<string,string|number|null>;
export type Components=Record<ComponentName,Row[]>;
export type ContinuitySnapshot={storeId:string|null;sequence:number|null;components:Components;digest:string;manifest:Record<ComponentName,{count:number;digest:string}>};
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
export function continuityDigest(storeId:string|null,sequence:number|null,components:Components){
 return sha(INTEGRITY_DOMAINS.continuity+'\0state\0'+canonicalJson({storeId,sequence,components}));
}
const manifestOf=(c:Components)=>Object.fromEntries(COMPONENT_NAMES.map(n=>[n,{count:c[n].length,digest:sha(INTEGRITY_DOMAINS.continuity+'\0component\0'+n+'\0'+canonicalJson(c[n]))}])) as ContinuitySnapshot['manifest'];
/** The ONE statement that reads every component as a single JSON value (one round trip; inside a
 * batch, from the same transaction as the statements next to it). Built once per handle from the
 * destination's own columns. */
const stateSqlCache=new WeakMap<object,Promise<string>>();
function stateSql(raw:D1Database):Promise<string>{
 let cached=stateSqlCache.get(raw);
 if(!cached){
  cached=(async()=>{
   const info=await raw.batch(COMPONENT_NAMES.map(n=>raw.prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid').bind(n)));
   return 'SELECT json_object('+COMPONENT_NAMES.map((n,i)=>{
    const cols=(info[i].results as {name:string}[]).map(c=>c.name);
    if(!cols.length||cols.some(c=>!/^[a-z_0-9]+$/.test(c)))throw new DossierError('continuity_required');
    return `'${n}',(SELECT json_group_array(json_object(${cols.map(c=>`'${c}',${c}`).join(',')})) FROM (SELECT * FROM ${n} ORDER BY ${CONTINUITY_COMPONENTS[n]}))`;
   }).join(',')+') AS state';
  })();
  cached.catch(()=>stateSqlCache.delete(raw));
  stateSqlCache.set(raw,cached);
 }
 return cached;
}
async function stateStatement(raw:D1Database){
 try{return raw.prepare(await stateSql(raw));}catch{throw new DossierError('continuity_required');}
}
/** Decodes the state statement's result. Anything malformed means no proven continuity. */
function snapshotOf(result:D1Result|undefined):ContinuitySnapshot{
 let parsed:unknown;
 try{parsed=JSON.parse(String((result?.results as {state?:unknown}[]|undefined)?.[0]?.state));}catch{throw new DossierError('continuity_required');}
 if(!plain(parsed))throw new DossierError('continuity_required');
 const components={} as Components;
 for(const n of COMPONENT_NAMES){
  let rows=parsed[n];
  if(typeof rows==='string')try{rows=JSON.parse(rows);}catch{throw new DossierError('continuity_required');}
  if(!Array.isArray(rows))throw new DossierError('continuity_required');
  components[n]=rows as Row[];
 }
 return snapshotFromComponents(components);
}
function snapshotFromComponents(components:Components):ContinuitySnapshot{
 const row=components.dossier_continuity[0];
 const storeId=typeof row?.store_id==='string'?row.store_id:null;
 const sequence=typeof row?.sequence==='number'?row.sequence:null;
 return {storeId,sequence,components,digest:continuityDigest(storeId,sequence,components),manifest:manifestOf(components)};
}
/** One consistent reading of every component. Missing schema = no continuity. */
export async function readContinuity(raw:D1Database):Promise<ContinuitySnapshot>{
 const statement=await stateStatement(raw);
 let results:D1Result[];
 try{results=await raw.batch([statement]);}catch{throw new DossierError('continuity_required');}
 return snapshotOf(results[0]);
}

// ------------------------------------------------------------------ gate
const CONTINUITY_GUARD=/dossier_continuity_guard\.ok/;
const DEFINITIVE=/constraint failed|SQLITE_CONSTRAINT/i;
export type ContinuityGate={
 readonly storeId:string;readonly witness:FixtureContinuityWitness;readonly raw:D1Database;
 /** Proves D1 is at the witness's point (waiting for a concurrent transition, within the budget). */
 verify():Promise<ContinuityPoint>;
 /** Runs read-only `statements` in ONE batch together with the proof, from the same transaction. */
 read(statements:D1PreparedStatement[]):Promise<D1Result[]>;
 /** Runs `statements` as ONE guarded batch under the protocol; returns their own results. */
 transition(statements:D1PreparedStatement[],purpose?:TransitionPurpose):Promise<D1Result[]>;
 /** Explicit reconciliation of a pending transition: adopts the proven next point or fences. */
 reconcile():Promise<'settled'|'blocked'|'nothing_pending'>;
};
export type GateOptions={/** How long a covered operation waits for another executor's transition. */waitMs?:number};
const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
export function continuityGate(raw:D1Database,witness:FixtureContinuityWitness,storeId:string,options:GateOptions={}):ContinuityGate{
 const waitMs=options.waitMs??3000;
 const view=async()=>{try{return await witness.read(storeId);}catch{throw new DossierError('continuity_required');}};
 /** Compares one D1 reading with one witness point. */
 function compare(s:ContinuitySnapshot,point:ContinuityPoint){
  if(s.storeId===null||s.sequence===null)throw new DossierError('continuity_required');
  if(s.storeId!==storeId)throw new DossierError('identity_mismatch');
  if(s.sequence<point.sequence)throw new DossierError('rollback_detected');
  if(s.sequence!==point.sequence||s.digest!==point.digest)throw new DossierError('continuity_mismatch');
  if(s.components.dossier_documental_restore.length||s.components.dossier_cas_guard.length||s.components.dossier_continuity_guard.length)
   throw new DossierError('continuity_mismatch');
 }
 /** Waits (bounded) until no transition is pending; returns the confirmed point. */
 async function settledPoint():Promise<ContinuityPoint>{
  const start=Date.now();
  for(;;){
   const w=await view();
   if(!w||(!w.point&&!w.pending))throw new DossierError('continuity_required');
   if(!w.pending)return w.point!;
   if(Date.now()-start>waitMs)throw new DossierError('reconcile_required');
   await pause(2);
  }
 }
 /** Reads under a confirmed point. A reading AHEAD of that point is only accepted as a race with
  * another instance when the witness itself has moved meanwhile (a pending or newer point): then
  * the reading is retried, bounded. A witness that did not move makes it a real mismatch. */
 async function stable<T>(fn:()=>Promise<[ContinuitySnapshot,T]>):Promise<[ContinuityPoint,T]>{
  const start=Date.now();
  for(;;){
   const point=await settledPoint();
   const [s,value]=await fn();
   try{compare(s,point);return [point,value];}
   catch(error){
    const raced=s.storeId===storeId&&s.sequence!==null&&s.sequence>point.sequence;
    const w=raced?await view():null;
    const moved=!!w&&(!!w.pending||w.point?.sequence!==point.sequence||w.point?.digest!==point.digest);
    if(!moved||Date.now()-start>waitMs)throw error;
   }
  }
 }
 async function verify(){
  return (await stable(async()=>[await readContinuity(raw),null]))[0];
 }
 async function read(statements:D1PreparedStatement[]){
  const state=await stateStatement(raw);
  return (await stable(async()=>{const r=await raw.batch([state,...statements]);return [snapshotOf(r[0]),r.slice(1)];}))[1];
 }
 const bump=(sequence:number)=>[
  raw.prepare('INSERT INTO dossier_continuity_guard (ok) SELECT CASE WHEN (SELECT sequence FROM dossier_continuity WHERE id=1 AND store_id=?)=? THEN 1 ELSE NULL END').bind(storeId,sequence),
  raw.prepare('UPDATE dossier_continuity SET sequence=sequence+1 WHERE id=1 AND sequence=?').bind(sequence),
  raw.prepare('DELETE FROM dossier_continuity_guard')];
 /** After an unanswered batch: the state is either unchanged (then FENCED by moving the sequence, so
  * the lost batch can never apply later) or exactly one step ahead (adopted). Anything else stays pending. */
 async function settle(token:string,expected:ContinuityPoint):Promise<boolean>{
  try{
   const s=await readContinuity(raw);
   if(s.storeId!==storeId)return false;
   if(s.sequence===expected.sequence&&s.digest===expected.digest){
    const [guard,update,clear]=bump(expected.sequence);
    await raw.batch([guard,update,clear]);
    const fenced=await readContinuity(raw);
    if(fenced.sequence!==expected.sequence+1)return false;
    await witness.finalize(token,{sequence:fenced.sequence,digest:fenced.digest});
    return true;
   }
   if(s.sequence===expected.sequence+1){
    await witness.finalize(token,{sequence:s.sequence,digest:s.digest});
    return true;
   }
  }catch{}
  return false;
 }
 async function transition(statements:D1PreparedStatement[],purpose:TransitionPurpose='mutation'):Promise<D1Result[]>{
  const start=Date.now();
  let token:string|null=null,point!:ContinuityPoint;
  while(!token){
   point=await verify();
   try{token=await witness.prepare(storeId,point,purpose);}catch{throw new DossierError('continuity_required');}
   if(!token&&Date.now()-start>waitMs)throw new DossierError('reconcile_required');
  }
  const [guard,update,clear]=bump(point.sequence);
  const state=await stateStatement(raw);
  let results:D1Result[];
  // The state after the transition is read inside the same batch (same transaction).
  try{results=await raw.batch([guard,...statements,update,clear,state]);}
  catch(error){
   const message=String((error as {message?:unknown})?.message??error);
   // The witness and D1 disagree on the sequence: never resolved here.
   if(CONTINUITY_GUARD.test(message))throw new DossierError('continuity_mismatch');
   if(DEFINITIVE.test(message)){
    // A refused statement rolls the whole batch back: proven not applied when the state is unchanged.
    try{
     const s=await readContinuity(raw);
     if(s.sequence===point.sequence&&s.digest===point.digest)await witness.abort(token);
    }catch{}
   }else await settle(token,point);
   throw error;
  }
  let after:ContinuitySnapshot;
  try{after=snapshotOf(results.at(-1));}catch{throw new DossierError('reconcile_required');}
  if(after.storeId!==storeId||after.sequence!==point.sequence+1)throw new DossierError('reconcile_required');
  try{await witness.finalize(token,{sequence:after.sequence,digest:after.digest});}
  catch{throw new DossierError('reconcile_required');}
  return results.slice(1,1+statements.length);
 }
 async function reconcile(){
  let p:Awaited<ReturnType<FixtureContinuityWitness['claimPending']>>;
  try{p=await witness.claimPending(storeId);}catch{throw new DossierError('continuity_required');}
  if(!p)return 'nothing_pending';
  // A genesis or a restore is never resolved by fencing: its prior state is not a usable store.
  if(!p.expected||p.purpose!=='mutation'&&p.purpose!=='fence')return 'blocked';
  return await settle(p.token,p.expected)?'settled':'blocked';
 }
 return {storeId,witness,raw,verify,read,transition,reconcile};
}

// ------------------------------------------------------------------ continuity-bound database
const WRITE=/\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i;
const AUDIT_ONLY=/^\s*INSERT INTO dossier_audit\b/i;
type Tracked={real:D1PreparedStatement;sql:string};
/** A D1Database whose every covered write runs through the gate's protocol and every covered read
 * first verifies continuity. Fixed-code audit records of rejected operations are not a continuity
 * component and pass through. Unsupported entry points throw. */
export function continuityDatabase(gate:ContinuityGate):D1Database{
 const raw=gate.raw;
 const wrap=(real:D1PreparedStatement,sql:string):D1PreparedStatement&Tracked=>{
  const write=WRITE.test(sql),audit=AUDIT_ONLY.test(sql);
  const one=async()=>(await gate.transition([real]))[0];
  return {real,sql,
   bind:(...args:unknown[])=>wrap(real.bind(...args),sql),
   first:async(col?:string)=>{
    if(audit)return col===undefined?real.first():real.first(col);
    const row=((write?await one():(await gate.read([real]))[0]).results as Record<string,unknown>[])[0]??null;
    return col===undefined?row:row?.[col]??null;
   },
   all:async()=>{if(audit)return real.all();return write?one():(await gate.read([real]))[0];},
   run:async()=>{if(audit)return real.run();return write?one():(await gate.read([real]))[0];},
   // H42: it verified and then read in a second round trip. No consumer: unsupported, like exec.
   raw:async()=>{throw new DossierError('continuity_required');}
  } as unknown as D1PreparedStatement&Tracked;
 };
 return {
  prepare:(sql:string)=>wrap(raw.prepare(sql),sql),
  async batch(list:D1PreparedStatement[]){
   const stmts=list as unknown as Tracked[];
   if(stmts.some(s=>typeof s?.sql!=='string'))throw new DossierError('continuity_required');
   if(stmts.some(s=>WRITE.test(s.sql)))return gate.transition(stmts.map(s=>s.real)) as never;
   return gate.read(stmts.map(s=>s.real)) as never;
  },
  exec:()=>{throw new DossierError('continuity_required');},
  withSession:()=>{throw new DossierError('continuity_required');},
  dump:()=>{throw new DossierError('continuity_required');}
 } as unknown as D1Database;
}

// ------------------------------------------------------------------ genesis, open, export, restore
export type ContinuityOptions={witness:FixtureContinuityWitness;storeId:string;integrity?:IntegrityPort;clock?:TrustedClock;
 onStorage?:D1StoreOptions['onStorage'];gate?:GateOptions};
export type ContinuityStore={storeId:string;witness:FixtureContinuityWitness;gate:ContinuityGate;
 /** The continuity-bound database: every covered write goes through the protocol. */
 db:D1Database;store:DossierStore;
 /** The same identity over another raw handle of the SAME database (e.g. a fault-injecting one). */
 over(raw:D1Database):{gate:ContinuityGate;db:D1Database}};
const STORE_ID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const emptyGuard=(raw:D1Database)=>raw.prepare('INSERT INTO dossier_continuity_guard (ok) SELECT CASE WHEN '+
 COMPONENT_NAMES.map(n=>`NOT EXISTS (SELECT 1 FROM ${n})`).join(' AND ')+' THEN 1 ELSE NULL END');

/** Explicit GENESIS of a new identity: the witness must never have seen it and every component must
 * be empty. Opening never turns into genesis; a crash during genesis leaves it pending for good. */
export async function initializeContinuity(raw:D1Database,options:ContinuityOptions):Promise<void>{
 if(!STORE_ID.test(options.storeId))throw new DossierError('identity_mismatch');
 const integrity=options.integrity??fixtureIntegrity();
 const token=await options.witness.registerGenesis(options.storeId);
 const empty:StoreHead={version:0,lastTime:null,counters:{dossier:0,entry:0}};
 const {head}=await sealStore(integrity,empty,[]);
 try{
  await raw.batch([emptyGuard(raw),
   raw.prepare('INSERT INTO dossier_continuity (id,store_id,sequence) VALUES (1,?,1)').bind(options.storeId),
   raw.prepare('INSERT INTO dossier_head (id,version,last_time,counter_dossier,counter_entry,manifest,seal,key_id) VALUES (1,0,NULL,0,0,?,?,?)')
    .bind(JSON.stringify(head.manifest),head.seal,head.keyId),
   raw.prepare('DELETE FROM dossier_continuity_guard')]);
 }catch(error){
  throw new DossierError(CONTINUITY_GUARD.test(String((error as {message?:unknown})?.message))?'continuity_mismatch':'reconcile_required');
 }
 const s=await readContinuity(raw);
 if(s.storeId!==options.storeId||s.sequence!==1)throw new DossierError('reconcile_required');
 await options.witness.finalize(token,{sequence:1,digest:s.digest});
}
/** Opens a REGISTERED identity whose D1 state is exactly the witness's point. */
export async function openContinuityStore(raw:D1Database,options:ContinuityOptions):Promise<ContinuityStore>{
 const integrity=options.integrity??fixtureIntegrity();
 const over=(handle:D1Database)=>{const gate=continuityGate(handle,options.witness,options.storeId,options.gate);return {gate,db:continuityDatabase(gate)};};
 const {gate,db}=over(raw);
 await gate.verify();
 const store=d1DossierService(db,{clock:options.clock,integrity,fullCommitLog:true,onStorage:options.onStorage},integrity);
 return {storeId:options.storeId,witness:options.witness,gate,db,store,over};
}
export async function createContinuityStore(raw:D1Database,options:ContinuityOptions):Promise<ContinuityStore>{
 await initializeContinuity(raw,options);
 return openContinuityStore(raw,options);
}

export const CONTINUITY_ENVELOPE_SCHEMA=1;
const ENVELOPE_KEYS=['schemaVersion','storeId','sequence','digest','manifest','components','keyId','mac'];
/** The integral envelope of the CURRENT point: every component, read in one consistent batch, with
 * the witness checked before and after. Private: it carries the whole store. */
export async function exportContinuity(cs:ContinuityStore,integrity:IntegrityPort=fixtureIntegrity()):Promise<string>{
 const point=await cs.gate.verify();
 const s=await readContinuity(cs.gate.raw);
 if(s.sequence!==point.sequence||s.digest!==point.digest||s.storeId!==cs.storeId)throw new DossierError('continuity_mismatch');
 const after=await cs.witness.read(cs.storeId);
 if(!after?.point||after.pending||after.point.sequence!==point.sequence||after.point.digest!==point.digest)throw new DossierError('reconcile_required');
 const body={schemaVersion:CONTINUITY_ENVELOPE_SCHEMA,storeId:s.storeId,sequence:s.sequence,digest:s.digest,manifest:s.manifest,components:s.components,keyId:integrity.keyId};
 return JSON.stringify({...body,mac:await integrity.seal(INTEGRITY_DOMAINS.continuity,canonicalJson(body))});
}
/** Restores an integral envelope into an EMPTY database, for the SAME identity, at the CURRENT point
 * of the witness, in ONE batch that also invalidates every lease and generation of the journal. An
 * older authentic envelope is a rollback; another identity is refused even with the same key; a
 * documental export (format 3) is not an envelope; a missing component is a partial restore. */
export async function restoreContinuityStore(raw:D1Database,serialized:string,options:ContinuityOptions):Promise<ContinuityStore>{
 const integrity=options.integrity??fixtureIntegrity();
 let env:unknown;
 try{env=JSON.parse(serialized);}catch{throw new DossierError('invalid_snapshot');}
 if(!plain(env)||!exactKeys(env,ENVELOPE_KEYS)||env.schemaVersion!==CONTINUITY_ENVELOPE_SCHEMA||env.keyId!==integrity.keyId||typeof env.mac!=='string')
  throw new DossierError('invalid_snapshot');
 const {mac,...body}=env;
 let text:string;
 try{text=canonicalJson(body);}catch{throw new DossierError('invalid_snapshot');}
 if(!(await integrity.verify(INTEGRITY_DOMAINS.continuity,text,mac)))throw new DossierError('invalid_snapshot');
 if(env.storeId!==options.storeId)throw new DossierError('identity_mismatch');
 if(!plain(env.components)||!COMPONENT_NAMES.every(n=>Object.hasOwn(env.components as object,n)))throw new DossierError('partial_restore');
 const components=env.components as Record<string,unknown>;
 if(!exactKeys(components,COMPONENT_NAMES))throw new DossierError('invalid_snapshot');
 // Closed schema: every row has exactly the columns of the destination table, with SQL scalar values.
 const columns=await raw.batch(COMPONENT_NAMES.map(n=>raw.prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid').bind(n)));
 for(const [i,n] of COMPONENT_NAMES.entries()){
  const cols=(columns[i].results as {name:string}[]).map(c=>c.name);
  const rows=components[n];
  if(!cols.length||!Array.isArray(rows)||rows.some(r=>!plain(r)||!exactKeys(r,cols)||Object.values(r).some(v=>!(v===null||typeof v==='string'||(typeof v==='number'&&Number.isFinite(v))))))
   throw new DossierError('invalid_snapshot');
 }
 if(typeof env.sequence!=='number'||!Number.isSafeInteger(env.sequence)||typeof env.digest!=='string'||
  continuityDigest(options.storeId,env.sequence,components as Components)!==env.digest||canonicalJson(manifestOf(components as Components))!==canonicalJson(env.manifest))
  throw new DossierError('invalid_snapshot');
 const cont=(components.dossier_continuity as Row[])[0];
 if((components.dossier_continuity as Row[]).length!==1||cont.store_id!==options.storeId||cont.sequence!==env.sequence)throw new DossierError('invalid_snapshot');
 // Currency: only the witness's confirmed point of this identity, with nothing pending.
 let w:WitnessView|null;
 try{w=await options.witness.read(options.storeId);}catch{throw new DossierError('continuity_required');}
 if(!w?.point)throw new DossierError('continuity_required');
 if(w.pending)throw new DossierError('reconcile_required');
 if(env.sequence<w.point.sequence)throw new DossierError('rollback_detected');
 if(env.sequence!==w.point.sequence||env.digest!==w.point.digest)throw new DossierError('continuity_mismatch');
 const token=await options.witness.prepare(options.storeId,w.point,'restore');
 if(!token)throw new DossierError('reconcile_required');
 const inserts=COMPONENT_NAMES.flatMap(n=>(components[n] as Row[]).map(r=>{
  const cols=Object.keys(r);
  return raw.prepare(`INSERT INTO ${n} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).bind(...cols.map(c=>r[c]));
 }));
 try{
  await raw.batch([emptyGuard(raw),...inserts,
   // A restored journal never hands back a lease or a generation: every executor of the old
   // instance is fenced, through a recorded transition of each operation.
   raw.prepare('UPDATE dossier_git_fixture_operations SET generation=generation+1,version=version+1,lease_until=0'),
   raw.prepare(`INSERT INTO dossier_git_fixture_events SELECT fixture_id,version,generation,state,reason,observation,objects_verified,ref_attempted,
    CAST(strftime('%s','now') AS INTEGER)*1000 FROM dossier_git_fixture_operations`),
   raw.prepare('UPDATE dossier_continuity SET sequence=sequence+1 WHERE id=1 AND sequence=?').bind(env.sequence),
   raw.prepare('DELETE FROM dossier_continuity_guard')]);
 }catch(error){
  const message=String((error as {message?:unknown})?.message??error);
  if(DEFINITIVE.test(message)){try{await options.witness.abort(token);}catch{}throw new DossierError('invalid_snapshot');}
  throw new DossierError('reconcile_required');
 }
 const s=await readContinuity(raw);
 if(s.storeId!==options.storeId||s.sequence!==env.sequence+1)throw new DossierError('reconcile_required');
 await options.witness.finalize(token,{sequence:s.sequence,digest:s.digest});
 return openContinuityStore(raw,options);
}
