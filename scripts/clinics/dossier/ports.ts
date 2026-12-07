import type {ClinicLinkField} from '../../../src/lib/clinic-links.ts';
import type {SourceSnapshot} from '../project-reviewed-link-patch.ts';
import type {AuditRecord,ClockReading,Dossier,DossierActor,DossierRole,DossierWrite,EditorialView,IngestResult,IngestVerification,NewEntry,
 Precondition,RegistryRecord,StoreHead} from './core.ts';

/** H36 (F4.0) — ports of the private dossier and its ASYNCHRONOUS contract.
 *
 * The service (service.ts) is the only implementation of `DossierStore`; adapters only
 * implement these ports. The simulated adapter (simulated.ts) implements all of them in
 * memory; the D1 adapter (d1.ts, H37/F4.1) implements `DossierStorage`, the registry, the
 * audit sink and a server clock over a LOCAL D1 database (Miniflare only; no binding in the
 * public Worker). See docs/admin/f4/contrato-dossier-store.md (normative contract) and
 * docs/admin/f4/adr-f4-002-persistencia-d1.md. */

/** Trusted clock. The store never trusts a caller's `now` by itself: it asks this port. */
export interface TrustedClock{
 /** `caller_attested_simulation`: the requested time IS the reading, and only the attesting
  * roles may advance the store clock (a simulated guarantee). `server`: the reading comes from
  * the server/database and the requested time is at most a hint (H37). */
 readonly kind:'caller_attested_simulation'|'server';
 read(input:{role:DossierRole;requested:unknown}):ClockReading|Promise<ClockReading>;
}

/** Keyed integrity (HMAC or equivalent) with domain separation. The key never leaves the port. */
export interface IntegrityPort{
 readonly algorithm:'hmac-sha256';
 /** Identifies the key (never the key itself): fixture keys are `fixture:<label>`. */
 readonly keyId:string;
 seal(domain:string,data:string):Promise<string>;
 verify(domain:string,data:string,tag:string):Promise<boolean>;
}

/** Authoritative editorial protections and retirements per sede (migration 0003 or equivalent). */
export interface ProtectionRegistry{
 /** The record carries an opaque `revision`; a storage that shares a transaction with the registry
  * checks it in `Commit.registryGuard`. */
 lookup(slug:string):Promise<RegistryRecord>;
}

/** Fixed-code audit trail. The ONLY effect a rejected operation may have, and it is not part of
 * the dossier state (never exported, never read back by the core). */
export interface AuditSink{
 /** Records an outcome that committed nothing (a rejection or an effect-free success). The
  * audit record of a committed operation travels inside its `Commit`. */
 record(entry:AuditEntry):Promise<void>;
 list():Promise<readonly AuditRecord[]>;
}

/** A stored row with its integrity tag and the id of the key that sealed it, as the storage keeps it. */
export type Sealed<T>={value:T;seal:string;keyId:string};
/** H37 (ADR-F4-002): the set of rows the head vouches for, `dossierId → {revision, seal}`. The head
 * seal covers it, so a row that was deleted, swapped, rolled back to an older authentic version or
 * restored from another store no longer matches its head (integrity, not just content). */
export type RowManifest=Record<string,{revision:number;seal:string}>;
export type SealedHead=Sealed<StoreHead>&{manifest:RowManifest};
export type AuditEntry={op:string;outcome:string;role:string};
/** One atomic transition. Preconditions: the head version, per write the dossier revision (`null` =
 * the dossier must not exist, and its slug must be free) and, when the plan consulted the protection
 * registry, the registry revision it read. All or nothing, the audit record of the ACCEPTED operation
 * included: a committed operation can never lack its audit record (H37, Bloque 2.3). */
export type Commit={expectedVersion:number;head:SealedHead;keyId:string;writes:{write:DossierWrite;seal?:string}[];
 registryGuard?:{slug:string;revision:string};audit:AuditEntry};

/** H37: what a storage reports instead of a boolean when it could not complete an operation.
 * - `unavailable`: the storage could not be reached; nothing was applied.
 * - `constraint`: a constraint OTHER than a commit precondition failed; nothing was applied.
 * - `integrity`: what is stored is not a well-formed row or head (e.g. the head is missing, a
 *   column disagrees with the sealed body).
 * - `outcome_unknown`: a commit was sent and no answer came back: it may or may not be applied.
 * A CAS conflict is never a fault: `commit` returns `false`. */
export type StorageFaultKind='unavailable'|'constraint'|'integrity'|'outcome_unknown';
export class StorageFault extends Error{
 readonly kind:StorageFaultKind;
 constructor(kind:StorageFaultKind){super('storage_'+kind);this.kind=kind;}
}

/** Storage. No business rule may live here: it stores, loads and commits atomically. */
export interface DossierStorage{
 head():Promise<SealedHead>;
 get(dossierId:string):Promise<Sealed<Dossier>|null>;
 list():Promise<Sealed<Dossier>[]>;
 /** `false` when a precondition failed: then NOTHING was applied. Throws `StorageFault` otherwise. */
 commit(commit:Commit):Promise<boolean>;
 /** After `outcome_unknown`: is the commit that produced head `version` with this head seal the one
  * applied? `true`/`false` when the storage can tell; throws `StorageFault` when it cannot. */
 committed(version:number,headSeal:string):Promise<boolean>;
}

/** H37: a trusted reference OUTSIDE the storage of how far the store has gone (last version and
 * accepted clock). The service checks every head it loads against it and moves it forward after
 * each commit, so a rollback of the whole storage to an older authentic state is detected
 * (`rollback_detected`). Without it such a rollback is undetectable (ADR-F4-001). */
export type RollbackReference={minVersion?:number;minLastTime?:number};
export interface RollbackWitness{
 read():Promise<RollbackReference|null>;
 /** Monotonic: never moves back. A failure here never turns a committed operation into a failure. */
 observe(head:{version:number;lastTime:number|null}):Promise<void>;
}

/** The asynchronous contract of the private dossier (replaces the synchronous H31–H34 one). */
export interface DossierStore{
 open(actor:DossierActor,slug:string,now:Date,retentionDays?:number,snapshot?:SourceSnapshot):Promise<string>;
 /** `precondition.expectedRevision` is REQUIRED for an approval in a dossier bound to a snapshot. */
 append(actor:DossierActor,dossierId:string,entry:NewEntry,now:Date,precondition?:Precondition):Promise<string>;
 /** A dossier bound to a snapshot only accepts a run whose baseline equals the snapshot bytes and
  * agrees with the registry and with the dossier's own decisions. Atomic: all entries or none. */
 ingest(actor:DossierActor,dossierId:string,slug:string,snapshot:SourceSnapshot|undefined,entries:readonly NewEntry[],interrupted:boolean,now:Date,
  verification?:IngestVerification):Promise<IngestResult>;
 read(actor:DossierActor,dossierId:string,now:Date):Promise<Dossier>;
 /** One consistent editor view: dossier (with its revision), candidate states and approved patch. */
 editorialView(actor:DossierActor,dossierId:string,now:Date):Promise<EditorialView>;
 approvedLinkPatch(actor:DossierActor,dossierId:string,now:Date):Promise<Partial<Record<ClinicLinkField,string>>>;
 purgeExpired(actor:DossierActor,now:Date):Promise<number>;
 audit():Promise<readonly AuditRecord[]>;
 /** Keyed export (backup). Restoring it is adapter-specific; see simulated.ts. */
 serialize(actor:DossierActor,now:Date):Promise<string>;
}
