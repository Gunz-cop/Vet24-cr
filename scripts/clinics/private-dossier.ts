/** H31.1 → H36 (F4.0) — public entry point of the restricted ("private") dossier.
 *
 * Contract (docs/admin/frontera-publicacion-privada.md): the dossier receives candidates,
 * informant contact data, raw evidence, observations and editorial decisions and keeps them
 * with limited access and explicit retention. Nothing in it is ever copied to logs, public
 * responses, CI or Git. The only thing the dossier can hand to a public path is an approved
 * patch for web/facebook/instagram of an existing record, rebuilt from exact approved values,
 * and even that is not an authorization to publish.
 *
 * Roles: `engine` may only append candidates, typed negative findings, observations and raw
 * evidence and cannot read; `editor` appends decisions, notes and informant contacts and can
 * read; `viewer` can read. An audit trail keeps fixed codes only.
 *
 * Since H36 the rules live in the pure core (dossier/core.ts), the asynchronous contract and
 * its ports in dossier/ports.ts, the single orchestration in dossier/service.ts and the
 * in-memory adapters in dossier/simulated.ts. This module only re-exports them. */
export {DOSSIER_SCHEMA,publishableFields,candidateFields,findingReasons,dossierLimits,DossierError,candidateStates,sameSourceSnapshot,
 approvedLinkPatchOf,equivalentValue,registryRetires,emptyRegistryRecord,INTEGRITY_DOMAINS,STORE_EXPORT_SCHEMA,retirementMark,retirementMarks} from './dossier/core.ts';
export type {CandidateField,DossierRole,DossierActor,CandidateSource,FindingReason,CandidateState,DossierEntry,NewEntry,Dossier,AuditRecord,
 DossierErrorCode,StoreHead,ClockReading,Plan,DossierWrite,FieldProtection,RegistryRecord,RetirementMark,Precondition,EditorialView,IngestVerification,IngestResult} from './dossier/core.ts';
export type {DossierStore,DossierStorage,TrustedClock,IntegrityPort,ProtectionRegistry,AuditSink,AuditEntry,Commit,Sealed,SealedHead,RowManifest,RollbackWitness,
 StorageFaultKind} from './dossier/ports.ts';
export {StorageFault} from './dossier/ports.ts';
export {createDossierService,sealStore,verifiedExport,MAX_COMMIT_ATTEMPTS} from './dossier/service.ts';
export {createSimulatedDossierStore,restoreSimulatedDossierStore,resealSimulatedExport,callerAttestedClock,fixtureIntegrity,simulatedRegistry,
 memoryAudit,memoryStorage,simulatedWitness,strictestReference,registryMarks,COMMIT_LOG_WINDOW,type RollbackReference,type SimulatedStoreOptions,
 type MemoryStorage,type MemoryAudit,type SimulatedRegistry,type RegistryFieldsInput} from './dossier/simulated.ts';
