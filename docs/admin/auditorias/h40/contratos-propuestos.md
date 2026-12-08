# H40 · Contratos propuestos y tabla de transiciones

Estado: especificación de diseño, no código implementado. Ver [ADR-F4-004](../../f4/adr-f4-004-continuidad-integral.md) y [relevo](relevo-tecnico.md). H-11 abierta; authorization: not_granted.

## Tipos orientativos (TypeScript descriptivo)

~~~ts
type StoreId = string; // identidad de fixture registrada por el propietario
type Component =
  | 'dossier' | 'registry' | 'retirements0003'
  | 'journal' | 'confirmations' | 'uncertainAndNegative'
  | 'acceptedAudit';
type Digest = string;
type ComponentDigest = { count: number; digest: Digest };
type ContinuityPoint = {
  schemaVersion: number;
  storeId: StoreId;
  sequence: number; // entero seguro, monótono; no reutilizar
  previousDigest: Digest | null;
  manifest: Record<Component, ComponentDigest>;
  counters: Record<string, number>; // máximos emitidos, no solo filas presentes
  digest: Digest;
};
type FixtureIntent = {
  fixtureId: string;
  operationId: string;
  intentDigest: Digest;
  storeId: StoreId;
};
type EvidenceFlags = {
  dispatchConsumed: boolean;
  everVerified: boolean;
  negativeObserved: boolean;
};
type PendingTransition = {
  token: string; // opaco, no expuesto al llamador público
  expected: ContinuityPoint;
  proposed: ContinuityPoint | null;
  purpose: 'mutation' | 'restore' | 'reserve' | 'dispatch' | 'observe';
  intent?: FixtureIntent;
};
type WitnessState = {
  point: ContinuityPoint;
  pending: PendingTransition | null;
  fixtureBindings: ReadonlyMap<string, FixtureIntent>;
  flags: ReadonlyMap<string, EvidenceFlags>;
};
type ContinuityError =
  | 'continuity_required' | 'continuity_mismatch'
  | 'identity_mismatch' | 'rollback_detected'
  | 'partial_restore' | 'reconcile_required';
interface FixtureContinuityWitness {
  // Propietario explícito de fixture; no inicialización a partir de D1.
  registerGenesis(point: ContinuityPoint): Promise<void>;
  read(storeId: StoreId): Promise<WitnessState | null>;
  // CAS; liga identidad y digests y registra marcas precautorias.
  prepare(expected: ContinuityPoint, proposed: ContinuityPoint | null,
          purpose: PendingTransition['purpose'],
          intent?: FixtureIntent): Promise<PendingTransition>;
  // Monótono, idempotente por token; no permite otro dispatch.
  finalize(token: string, observed: ContinuityPoint): Promise<void>;
  markNegative(token: string, reason: NegativeReason): Promise<void>;
  reconcile(token: string, evidence: RecoveryEvidence): Promise<RecoveryResult>;
}
type NegativeReason =
  | 'base_diverged' | 'ref_diverged' | 'receipt_lost'
  | 'receipt_diverged' | 'objects_lost' | 'dossier_or_registry_changed';
type RecoveryEvidence = {
  observedPoint: ContinuityPoint;
  // Datos verificados por servicio, no una afirmación del llamador.
  token: string;
  journalEvidenceDigest?: Digest;
};
type RecoveryResult = 'settled' | 'blocked';
type ContinuityEnvelope = {
  schemaVersion: number;
  point: ContinuityPoint;
  components: Record<Component, unknown>; // cada componente con esquema cerrado
  keyId: string;
  mac: string; // dominio distinto de export documental
};
interface FixtureContinuityStore {
  // La modalidad es explícita. Abrir jamás se convierte en alta.
  initializeNew(expectedId: StoreId): Promise<void>;
  openExisting(expectedId: StoreId): Promise<void>;
  verify(expectedId: StoreId): Promise<ContinuityPoint>;
  exportContinuity(expectedId: StoreId): Promise<ContinuityEnvelope>;
  restoreContinuity(expectedId: StoreId, envelope: ContinuityEnvelope): Promise<void>;
}
~~~

Estos tipos no son definitivos. No aceptar Record<string, unknown> sin validar esquemas de tablas y tipos reales. El estado de fixture debe ser compartido por todos los ejecutores y custodiar las asociaciones globalmente incluso si cambia storeId. El token de prepare liga el estado anterior y propuesta determinista; una propuesta inicialmente desconocida (observación Git) permite solo una resolución derivada de evidencia validada, no una mutación arbitraria. No tratar finalize incierto como permiso. No exponer a respuestas, PR ni Git la identidad privada, token, digest de registros ni evidencia.

## Reglas normativas para concretar interfaces

- La génesis registra identidad antes de habilitar cualquier operación y comprueba vaciedad de todos los componentes. La caída durante génesis deja pendiente; no se reinicia automáticamente.
- Cada lote comprueba versión/epoch global y guardas del negocio. Debe demostrar que la vista sobre la que se calculó el manifiesto coincide con la de commit; los escritores del fixture participan en el mismo protocolo. Escritura 0003 no coordinada detectada bloquea; ensayar la carrera entre lectura y commit.
- En un sobre completo, las relaciones journal/eventos, contador de confirmaciones, historial de registro y versiones del expediente se validan antes de operar. El MAC no reemplaza la verificación de identidad ni la prueba de actualidad.
- En restore, confirmar destino vacío completo, verificar identidad y punto vigente, restaurar atómicamente o mantener staging no operativo, invalidar leases y generaciones mediante transición nueva; conservar máximos emitidos. No reactivar un ejecutor que conservaba token de la instancia anterior.
- Confirmación por versión+sello: mantener registro completo o índice con prueba de ausencia y monotonicidad; falta de prueba devuelve outcome_unknown. Si se propone compacción, requiere prueba de equivalencia y cobertura sobre recorte de 1024. No usar purga del expediente para purgar consumo de despacho.
- Una respuesta incierta no equivale a no aplicada. Para cerrar una fase pendiente por no aplicación debe probarse ausencia de efecto del lote y que no existe ejecutor autorizado que pueda producirlo después; sin fencing suficiente, queda bloqueada. Nunca liberar consumo de dispatch.
- Un permiso para ejecutar stageRef es efímero, de uso único en el ejecutor que confirmó ref_pending y consume su derecho ante el testigo. No devolverlo tras relectura, restore, reinicio ni finalize reintentado. Un sucesor observa, no despacha.
- Un estado negativo de fixture es monotónico; no se borra con restore ni ABA. Un resultado verified requiere evidencia positiva actual, epoch/lease vigente y ausencia de pendiente/negativo. Un fallo de infraestructura no se convierte en éxito ni se presenta como compensación aplicada sin prueba.
- Para decisiones editoriales, introducir metadata generada por el núcleo como antecedente de sustitución (ID de decisión/candidato sustituido, revisión y secuencia de registro). El binding versionado liga ese antecedente al snapshot y decisión. No confiar en atributos enviados por caller. Replay usa la vista histórica del registro y el mismo reductor; proyectar ante duplicidad falla cerrado. Rechazar competidor efectivo; no elegir por orden de mapa.
- El registro propio expone reemplazo serializable, no merge. La guarda usa revisión de eventos, no solo digest de proyección. 0003 es permanente y su revisión participa en las guardas.
- Los códigos concretos nuevos deben ser cerrados, auditables y compatibles con DossierError/StorageFault; no convertir indisponibilidad o resultado incierto en invalid_entry. Toda respuesta del coordinador conserva authorization: not_granted.

## Tabla de continuidad

| Estado observado | Acción permitida | Acción prohibida |
|---|---|---|
| Identidad nueva + alta explícita + vacío probado | Génesis | Inferir génesis de tabla vacía |
| Punto íntegro coincide con testigo sin pendiente | Operación guardada con CAS | Saltar guarda |
| Punto anterior auténtico o ajeno | Rechazar | Resellar, reactivar |
| Componente omitido o manipulado | Bloquear | Tratar como vacío |
| Pendiente, lote confirmado sin respuesta | Reconciliación con prueba de punto | Reintento ciego |
| Testigo no disponible / perdido | Bloquear | Fabricar testigo desde D1 |
| Restauración íntegra vigente | Activar tras verificación e invalidación de leases | Reusar generación previa |

## Tabla de diario: eje histórico además del estado actual

| Situación | Resultado mínimo |
|---|---|
| Fixture nunca asociado, continuidad íntegra | Reserva única con intención ligada |
| Fila ausente, asociación previa | Bloqueo/reconciliación; jamás reserva nueva |
| ref_pending confirmado y permiso único recibido | Un envío por ese ejecutor; consumo persistente |
| ref_pending sin respuesta, o sucesor | Observación exclusivamente |
| Ausencia inicial de ref/testigo Git | reconcile_required, sin concluir no enviado |
| verified anterior, observación pendiente | No confirmar de nuevo hasta cerrar fase con evidencia válida |
| Base divergente o evidencia antes confirmada perdida | Negativo sticky, reconcile_required |
| Falla escritura de compensación | Pendiente o negativo en testigo; no confiar en verified antiguo |
| ABA posterior a negativo | Sigue bloqueado; preservar Git |
| ABA totalmente no observado | Límite físico, no afirmar detección |

La implementación debe concretar las transiciones permitidas en D1, el protocolo de sincronización con testigo y los oráculos de pruebas antes de exponer ningún camino de coordinación. No implementar F5.
