import type {ClinicLinkField} from '../../../src/lib/clinic-links.ts';
import type {SourceSnapshot} from '../project-reviewed-link-patch.ts';
import type {AuditRecord,ClockReading,Dossier,DossierActor,DossierRole,DossierWrite,EditorialView,IngestVerification,NewEntry,
 Precondition,RegistryRecord,StoreHead} from './core.ts';

/** H36 (F4.0) — ports of the private dossier and its ASYNCHRONOUS contract.
 *
 * The service (service.ts) is the only implementation of `DossierStore`; adapters only
 * implement these ports. The simulated adapter (simulated.ts) implements all of them in
 * memory; the D1 adapter (H37, not implemented here) implements `DossierStorage` over D1
 * and takes the clock, integrity key and registry from real authorities. See
 * docs/admin/f4/contrato-dossier-store.md for the normative contract. */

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
 lookup(slug:string):Promise<RegistryRecord>;
}

/** Fixed-code audit trail. The ONLY effect a rejected operation may have, and it is not part of
 * the dossier state (never exported, never read back by the core). */
export interface AuditSink{
 record(entry:{op:string;outcome:string;role:string}):Promise<void>;
 list():Promise<readonly AuditRecord[]>;
}

/** A stored row with its integrity tag, as the storage keeps it. */
export type Sealed<T>={value:T;seal:string};
/** One atomic transition. Preconditions: the head version, and per write the dossier revision
 * (`null` = the dossier must not exist, and its slug must be free). All or nothing. */
export type Commit={expectedVersion:number;head:Sealed<StoreHead>;writes:{write:DossierWrite;seal?:string}[]};

/** Storage. No business rule may live here: it stores, loads and commits atomically. */
export interface DossierStorage{
 head():Promise<Sealed<StoreHead>>;
 get(dossierId:string):Promise<Sealed<Dossier>|null>;
 list():Promise<Sealed<Dossier>[]>;
 /** `false` when a precondition failed: then NOTHING was applied. */
 commit(commit:Commit):Promise<boolean>;
}

/** The asynchronous contract of the private dossier (replaces the synchronous H31–H34 one). */
export interface DossierStore{
 open(actor:DossierActor,slug:string,now:Date,retentionDays?:number,snapshot?:SourceSnapshot):Promise<string>;
 /** `precondition.expectedRevision` is REQUIRED for an approval in a dossier bound to a snapshot. */
 append(actor:DossierActor,dossierId:string,entry:NewEntry,now:Date,precondition?:Precondition):Promise<string>;
 /** A dossier bound to a snapshot only accepts a run whose baseline equals the snapshot bytes and
  * agrees with the registry and with the dossier's own decisions. Atomic: all entries or none. */
 ingest(actor:DossierActor,dossierId:string,slug:string,snapshot:SourceSnapshot|undefined,entries:readonly NewEntry[],interrupted:boolean,now:Date,
  verification?:IngestVerification):Promise<{appended:number;skippedNotAllowed:number}>;
 read(actor:DossierActor,dossierId:string,now:Date):Promise<Dossier>;
 /** One consistent editor view: dossier (with its revision), candidate states and approved patch. */
 editorialView(actor:DossierActor,dossierId:string,now:Date):Promise<EditorialView>;
 approvedLinkPatch(actor:DossierActor,dossierId:string,now:Date):Promise<Partial<Record<ClinicLinkField,string>>>;
 purgeExpired(actor:DossierActor,now:Date):Promise<number>;
 audit():Promise<readonly AuditRecord[]>;
 /** Keyed export (backup). Restoring it is adapter-specific; see simulated.ts. */
 serialize(actor:DossierActor,now:Date):Promise<string>;
}
