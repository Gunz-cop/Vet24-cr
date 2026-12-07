# Contrato asíncrono del expediente privado (`DossierStore`) — F4.0

Estado: **normativo para H37**, implementado solo en simulación (H36). Código: [`scripts/clinics/dossier/`](../../../scripts/clinics/dossier/). Decisión de arquitectura: [ADR-F4-001](adr-f4-001-nucleo-puro-y-puertos.md).

Este documento fija lo que cualquier implementación de almacenamiento (la simulada de hoy, D1 en H37) debe cumplir. Las reglas de negocio **no** se reimplementan en un adaptador: viven solo en `core.ts` y las orquesta solo `service.ts`.

## 1. Capas

| Capa | Archivo | Puede | No puede |
| --- | --- | --- | --- |
| Núcleo puro | `dossier/core.ts` | validar, decidir, producir un `Plan` | E/S, reloj, aleatoriedad, estado global mutable, importar adaptadores |
| Puertos | `dossier/ports.ts` | declarar interfaces | contener lógica |
| Servicio | `dossier/service.ts` | cargar, verificar sellos, pedir reloj y registro, pedir el plan, sellar y confirmar con CAS, reintentar | decidir reglas de negocio |
| Adaptador simulado | `dossier/simulated.ts` | implementar los puertos en memoria | reglas de negocio |
| Adaptador D1 | (H37, no existe) | implementar `DossierStorage` sobre D1 | reglas de negocio |
| Puente editorial | `editorial-bridge.ts` | traducir resultados del motor y armar la propuesta | escribir Git, conceder autorización |

`private-dossier.ts` es solo una fachada de reexportación para los consumidores existentes.

## 2. Operaciones (`DossierStore`)

Todas devuelven `Promise`. Todas reciben un `actor {role, id}` y un `now` **solicitado**; el reloj real lo da el puerto `TrustedClock` (§4).

| Operación | Roles | Efecto si se acepta | Precondición de confirmación |
| --- | --- | --- | --- |
| `open(actor, slug, now, retentionDays?, snapshot?)` | editor | crea un expediente con `revision: 1` | versión de cabecera; el expediente no existe y el `slug` está libre |
| `append(actor, id, entry, now, precondition?)` | engine (`observation`), editor (todo), viewer (nada) | añade una entrada; `revision + 1` | versión de cabecera y `revision` del expediente; `expectedRevision` del llamador si lo da |
| `ingest(actor, id, slug, snapshot, entries, interrupted, now, verification?)` | engine | añade los hallazgos (siempre, primero) y los candidatos que caben, en **una** transición; devuelve `{appended, skippedNotAllowed, skippedCapacity}` | versión de cabecera y `revision` |
| `read(actor, id, now)` | editor, viewer | ninguno salvo avanzar el reloj si el rol atestigua | versión de cabecera |
| `editorialView(actor, id, now)` | editor | ninguno salvo reloj | versión de cabecera |
| `approvedLinkPatch(actor, id, now)` | editor | ninguno salvo reloj | versión de cabecera |
| `purgeExpired(actor, now)` | editor | borra expedientes vencidos | versión de cabecera y `revision` de cada borrado |
| `serialize(actor, now)` | editor | exportación con `keyId` y `mac` | versión de cabecera |
| `audit()` | — | ninguno | — |

### Reglas que el contrato garantiza

1. **Rechazo sin efectos (H35-02).** Una operación rechazada lanza `DossierError` antes de que exista un plan. Su único rastro es un registro de auditoría de código fijo (`{op, outcome, role}`), que no forma parte del estado, no se exporta y el núcleo nunca lo lee. No mueve el reloj, no marca vencimientos, no purga y no cambia revisiones. Una excepción que no sea `DossierError` se audita como `internal_error` y se devuelve como `invalid_entry`.
2. **Atomicidad.** Un plan aceptado se confirma entero con `DossierStorage.commit` o no se confirma. Si `commit` devuelve `false` porque otra confirmación ganó, el servicio vuelve a cargar y a planificar, hasta `MAX_COMMIT_ATTEMPTS = 16` veces, y después responde `revision_conflict`. Un `expectedRevision` explícito se vuelve a comprobar en cada intento, así que una aprobación obsoleta nunca se aplica sobre un estado nuevo.
3. **Revisión obligatoria para aprobar.** En un expediente ligado a snapshot, una decisión `approve` sin `precondition` responde `precondition_required`. Con una revisión distinta de la actual responde `revision_conflict`. La propuesta (`proposeLinkChange`) devuelve la `dossierRevision` sobre la que se construyó.
4. **Registro de protecciones y retiros (H35 O-1).** `ingest` contrasta la base declarada por la corrida con `ProtectionRegistry.lookup(slug)`:
   - una protección distinta en cualquier sentido responde `protection_mismatch`;
   - omitir un retiro del registro responde `retirement_mismatch`;
   - omitir un campo que el registro protege o retira responde `baseline_unverified`, también cuando la corrida no aporta ninguna base.

   Los retiros del registro invalidan aprobaciones en cualquier posición del historial, y aprobar un valor retirado responde `value_retired`. Que la corrida declare retiros de más está permitido: es conservador.
5. **Sin truncado (H35-03).** Un hallazgo conserva todos sus valores válidos, hasta `maxFindingValues = 64`. Si no puede representarlos todos, se registra con `complete: false` y cubre **todo el campo**, de modo que invalida cualquier aprobación de ese campo. La ingesta procesa los hallazgos antes que los candidatos. Además hay una reserva de `findingReserve = 64` entradas solo para hallazgos. Un expediente que agotó la reserva está **saturado**:
   - `approvedLinkPatch` devuelve vacío;
   - `proposeLinkChange` devuelve `blocked: dossier_saturated`.

   Una corrida que no cabe **no** se rechaza entera, porque eso descartaría también su evidencia negativa. Los candidatos que no caben se omiten y se cuentan en `skippedCapacity`.
6. **Integridad en reposo.** La cabecera y cada fila se guardan selladas (`Sealed<T>`) y se verifican al cargar; un fallo responde `integrity_failure`. Una fila guardada bajo otro id (un intercambio de filas) también responde `integrity_failure`.
7. **Exportación y restauración (H35-04).** `serialize` produce el cuerpo `STORE_EXPORT_SCHEMA = 3` con `keyId` y `mac` (dominio `vet24:dossier:export:v1`). La restauración simulada:
   - rechaza cualquier formato antiguo, sin `mac`, con otro `keyId` o con un `mac` inválido (`invalid_snapshot`);
   - sin ruta legacy.
8. **Retroceso.** Una exportación auténtica **antigua** pasa la integridad: la integridad prueba quién escribió, no que sea lo último. Solo se detecta con una referencia externa de confianza `{minVersion, minLastTime}`, que da `rollback_detected`. **Sin esa referencia, un retroceso completo del almacenamiento es indetectable**, y este contrato no afirma lo contrario.

## 3. Cabecera, versión y revisiones

```text
StoreHead = { version, lastTime: number|null, counters: { dossier, entry } }
Dossier   = { schemaVersion, dossierId, slug, openedAt, retentionUntil, revision, snapshot?, entries[] }
Commit    = { expectedVersion, head: Sealed<StoreHead>, writes: { write: put|delete, seal? }[] }
```

- `version` cuenta las transiciones confirmadas del almacén entero. Toda confirmación exige `head.version === expectedVersion` y deja `version + 1`.
- Cada `put` lleva `expectedRevision`:
  - `null` significa que el expediente no debe existir y que su `slug` tiene que estar libre;
  - un número n significa que la fila actual debe tener `revision === n`.
- Cada `delete` lleva su `expectedRevision`.
- Si una sola precondición falla, `commit` devuelve `false` y **no aplica nada**.
- Las lecturas que solo avanzan el reloj también confirman, con cero escrituras.

## 4. Puertos

| Puerto | Simulación (H36) | Autoridad real (H37 o posterior) |
| --- | --- | --- |
| `TrustedClock` | `callerAttestedClock`: la lectura es el `now` del llamador y **solo el editor** atestigua y avanza el reloj; engine y viewer solo se comprueban | reloj del servidor o de la base (`kind: 'server'`); el `now` del llamador es como mucho una pista |
| `IntegrityPort` | HMAC-SHA-256 con clave de fixture derivada de una etiqueta pública (`fixture:vet24-h36-fixture`) | clave real en un secreto del Worker o en un KMS, con rotación por `keyId`; **no existe todavía** |
| `ProtectionRegistry` | `simulatedRegistry` en memoria; un `slug` sin registro da `simulated_empty` | registro persistente (0003 o equivalente) con autenticación de escritores |
| `AuditSink` | `memoryAudit` | tabla de auditoría con retención definida |
| `DossierStorage` | `memoryStorage` con CAS síncrono y unicidad de `slug` | D1 con `db.batch` y restricciones (ver [especificación H37](especificacion-adaptador-d1-h37.md)) |

### Reloj y vencimiento

- `admitClock`: una lectura anterior al último reloj **aceptado** responde `invalid_clock` y no se guarda.
- `advance`: solo una lectura atestiguada de una operación aceptada mueve `lastTime`, y solo hacia delante.
- `expiredAtAcceptedClock(d, head)`: un expediente con `retentionUntil <= head.lastTime` está vencido para siempre. Es irreversible porque el reloj aceptado es monótono y persiste en la cabecera sellada. Nunca se deriva de una operación rechazada.
- Una lectura posterior a la retención en una operación concreta la rechaza con `dossier_expired` y **no recuerda nada**. Por eso un viewer o el motor con el reloj mal no pueden vencer un expediente (H35-02).

## 5. Puente editorial (asíncrono)

| Función | Contrato |
| --- | --- |
| `ingestEngineCandidates(store, actor, dossierId, result, now, verification?)` | traduce un `SimulationResult`; un resultado que no sea un objeto responde `invalid_entry` |
| `editorQueue(store, editor, dossierId, now)` | una sola `editorialView` |
| `editorFindings(store, editor, dossierId, now)` | incluye `complete` |
| `proposeLinkChange(store, editor, dossierId, sourceBytes, now)` | una sola `editorialView` consistente. Devuelve `ready_for_authorization` con `dossierRevision` y `authorization: 'not_granted'`, o `blocked` con un motivo fijo: `approval_invalidated`, `dossier_saturated`, etc. |
| `findingValues(result, field, reason)` | `{values, complete}` sin truncar antes de comparar |

`authorization` es siempre `'not_granted'`. Ninguna función del puente escribe en Git ni en D1.

## 6. Garantías simuladas frente a garantías reales

| Garantía | Hoy (H36, simulada) | Qué requiere autoridad real |
| --- | --- | --- |
| Rechazo sin efectos | probada en memoria (almacenamiento idéntico byte a byte tras rechazos) | repetirlo sobre D1 con la misma batería (paridad, H37) |
| Reloj monótono e irreversibilidad del vencimiento | atestiguada por el rol editor del fixture | reloj de servidor; el rol de llamador no es una autoridad |
| Integridad en reposo y en la exportación | HMAC con clave de **fixture pública**: protege contra edición accidental en pruebas, **no** contra un atacante | clave secreta real, custodia y rotación |
| Detección de retroceso | solo con una referencia externa aportada por el llamador | referencia de confianza fuera del almacén (contador monótono externo, sello temporal o registro de solo anexión) |
| Protecciones y retiros | registro en memoria | registro persistente autenticado (0003 o equivalente) |
| Concurrencia y atomicidad | CAS en memoria sin `await` dentro de la confirmación | transacción D1 (`db.batch`) con restricciones; la atomicidad de D1 está documentada pero **no observada** en este repositorio |
| Roles | `actor.role` aportado por el llamador del fixture | identidad autenticada (Access o JWT) y registro de roles del servidor |
