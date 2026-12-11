# Contrato asíncrono del expediente privado (`DossierStore`) — F4.0 / F4.1

Estado: **normativo**. Implementado por dos almacenes:
- el simulado (H36);
- el D1 **local** sobre Miniflare (H37), que nunca se aplicó en remoto.

Código: [`scripts/clinics/dossier/`](../../../scripts/clinics/dossier/). Decisiones: [ADR-F4-001](adr-f4-001-nucleo-puro-y-puertos.md) y [ADR-F4-002](adr-f4-002-persistencia-d1.md) (cambios de H37: manifiesto de filas, retiros por marcas, guarda de registro, auditoría atómica, taxonomía de fallos, resultado incierto, testigo de retroceso).

Este documento fija lo que cualquier implementación de almacenamiento (la simulada de hoy, D1 en H37) debe cumplir. Las reglas de negocio **no** se reimplementan en un adaptador: viven solo en `core.ts` y las orquesta solo `service.ts`.

## 1. Capas

| Capa | Archivo | Puede | No puede |
| --- | --- | --- | --- |
| Núcleo puro | `dossier/core.ts` | validar, decidir, producir un `Plan` | E/S, reloj, aleatoriedad, estado global mutable, importar adaptadores |
| Puertos | `dossier/ports.ts` | declarar interfaces | contener lógica |
| Servicio | `dossier/service.ts` | cargar, verificar sellos, pedir reloj y registro, pedir el plan, sellar y confirmar con CAS, reintentar | decidir reglas de negocio |
| Adaptador simulado | `dossier/simulated.ts` | implementar los puertos en memoria | reglas de negocio |
| Adaptador D1 | `dossier/d1.ts` (H37, **solo D1 local/Miniflare**) | implementar `DossierStorage`, reloj de servidor, auditoría y registro sobre D1 | reglas de negocio; binding del Worker público |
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

1. **Rechazo sin efectos (H35-02).** Una operación rechazada lanza `DossierError` antes de que exista un plan. Su único rastro es un registro de auditoría de código fijo (`{op, outcome, role}`), que no forma parte del estado, no se exporta y el núcleo nunca lo lee. No mueve el reloj, no marca vencimientos, no purga y no cambia revisiones. Una excepción del núcleo que no sea `DossierError` se audita como `internal_error` y se devuelve como `invalid_entry`.
1. bis. **Fallos de infraestructura (H37, ADR-F4-002 D5).** Un fallo de un puerto nunca se presenta como un dato inválido ni como un conflicto:
   - `storage_unavailable`: almacén o registro inaccesible, o confirmaciones que fallaron y se confirmaron no aplicadas hasta agotar los intentos;
   - `storage_constraint`: restricción distinta de una precondición, por ejemplo el límite de 1 MiB del cuerpo en D1;
   - `integrity_failure`: forma almacenada incoherente;
   - `audit_unavailable`: no se pudo auditar un resultado sin efectos.

   Todos significan **que no se aplicó nada**. La única respuesta que no lo garantiza es `commit_outcome_unknown`: la confirmación se envió, no hubo respuesta y `committed(version, sello)` tampoco pudo establecer el resultado. El llamador debe releer antes de reintentar. Un reintento con la misma `expectedRevision` nunca aplica dos veces.
1. ter. **Auditoría atómica (H37, D4).** El registro de auditoría de una operación aceptada que confirma viaja dentro de la confirmación. Una operación confirmada siempre está auditada y nunca se informa como fallo por la auditoría.
2. **Atomicidad.** Un plan aceptado se confirma entero con `DossierStorage.commit` o no se confirma. Si `commit` devuelve `false` porque otra confirmación ganó, el servicio vuelve a cargar y a planificar, hasta `MAX_COMMIT_ATTEMPTS = 16` veces, y después responde `revision_conflict`. Un `expectedRevision` explícito se vuelve a comprobar en cada intento, así que una aprobación obsoleta nunca se aplica sobre un estado nuevo. La precondición incluye la revisión del registro que el plan consultó (`registryGuard`, H37 D3): un retiro registrado entre esa lectura y la confirmación obliga a replanificar.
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
6. **Integridad en reposo.** La cabecera y cada fila se guardan selladas (`Sealed<T>`, con `keyId`) y se verifican al cargar; un fallo responde `integrity_failure`. Una fila guardada bajo otro id (un intercambio de filas) también responde `integrity_failure`.
   - **H37 (D1):** el sello de la cabecera cubre el **manifiesto de filas** (`dossierId → {revision, seal}`). Una fila borrada, una versión anterior auténtica, una restauración parcial o una fila auténtica de otro almacén no coinciden con su cabecera y responden `integrity_failure`.
   - Si la discrepancia se debe a una carrera (la cabecera cambió mientras se leía), el servicio reintenta.
   - Una operación sin efectos que consultó el registro solo responde si la cabecera no se movió durante la consulta.
7. **Exportación y restauración (H35-04).** `serialize` produce el cuerpo `STORE_EXPORT_SCHEMA = 3` con `keyId` y `mac` (dominio `vet24:dossier:export:v1`). La verificación es una sola, la del servicio (`verifiedExport`), y la usan ambos almacenes:
   - rechaza cualquier formato antiguo, sin `mac`, con otro `keyId` o con un `mac` inválido (`invalid_snapshot`);
   - sin ruta legacy;
   - la restauración D1 solo apunta a una base vacía; sobre un almacén vivo responde `invalid_snapshot`.
8. **Retroceso.** Una exportación auténtica **antigua** pasa la integridad: la integridad prueba quién escribió, no que sea lo último. Solo se detecta con una referencia externa de confianza `{minVersion, minLastTime}`, que da `rollback_detected`. **Sin esa referencia, un retroceso completo del almacenamiento es indetectable**, y este contrato no afirma lo contrario.
   - H37 añade el puerto `RollbackWitness`. El servicio lo consulta al cargar **cada** cabecera, de modo que detecta también un retroceso del almacén en funcionamiento, y lo avanza tras cada confirmación.
   - El testigo de H37 es simulado.

## 3. Cabecera, versión y revisiones

```text
StoreHead  = { version, lastTime: number|null, counters: { dossier, entry } }
Dossier    = { schemaVersion, dossierId, slug, openedAt, retentionUntil, revision, snapshot?, entries[] }
Sealed<T>  = { value: T, seal, keyId }
SealedHead = Sealed<StoreHead> & { manifest: { [dossierId]: { revision, seal } } }   // H37
Commit     = { expectedVersion, head: SealedHead, keyId, writes: { write: put|delete, seal? }[],
               registryGuard?: { slug, revision }, audit: { op, outcome, role } }      // H37
```

- `version` cuenta las transiciones confirmadas del almacén entero. Toda confirmación exige `head.version === expectedVersion` y deja `version + 1`.
- Cada `put` lleva `expectedRevision`:
  - `null` significa que el expediente no debe existir y que su `slug` tiene que estar libre;
  - un número n significa que la fila actual debe tener `revision === n`.
- Cada `delete` lleva su `expectedRevision`.
- Si una sola precondición falla (versión, revisión, `slug` libre o revisión del registro), `commit` devuelve `false` y **no aplica nada**. Cualquier otro problema lanza `StorageFault` (`unavailable`, `constraint`, `integrity` u `outcome_unknown`), nunca `false`.
- `committed(version, headSeal)` dice si la confirmación que produjo esa versión con ese sello fue la aplicada. Lanza `StorageFault` si no se puede saber, por ejemplo cuando la versión ya salió de la ventana de 1024.
- Las lecturas que solo avanzan el reloj también confirman, con cero escrituras.

## 4. Puertos

| Puerto | Simulación (H36) | Autoridad real (H37 o posterior) |
| --- | --- | --- |
| `TrustedClock` | `callerAttestedClock`: la lectura es el `now` del llamador y **solo el editor** atestigua y avanza el reloj; engine y viewer solo se comprueban | **H37 (local):** `serverClock` / `d1DatabaseClock` (`kind: 'server'`); ignoran el `now` del llamador y atestiguan todos los roles |
| `IntegrityPort` | HMAC-SHA-256 con clave de fixture derivada de una etiqueta pública (`fixture:vet24-h36-fixture`) | igual en H37. Pendiente: clave real en un secreto del Worker o en un KMS, con rotación por `keyId`, que **no existe todavía** |
| `ProtectionRegistry` | `simulatedRegistry` en memoria, con **marcas** y una revisión por sede; un `slug` sin registro da `simulated_empty` | **H37 (local):** `d1Registry` lee los eventos propios (`dossier_registry_events`) y los retiros de 0003 por hash, y su revisión guarda la confirmación. Pendiente: autenticación de escritores |
| `AuditSink` | `memoryAudit` (con `append` síncrono dentro de la confirmación) | **H37 (local):** `d1Audit` (`dossier_audit`, auditoría de confirmaciones en el mismo lote). Pendiente: retención definida |
| `DossierStorage` | `memoryStorage` con CAS síncrono, unicidad de `slug`, guarda de registro y registro de confirmaciones | **H37 (local):** `d1Storage` con `db.batch`, guardas CAS, restricciones y `dossier_commit_log` (ver [especificación H37](especificacion-adaptador-d1-h37.md)) |
| `RollbackWitness` (H37, opcional) | `simulatedWitness`, en memoria y monótono | referencia externa de confianza real (contador en otro almacén con otro control de acceso, o sello temporal externo); **no existe todavía** |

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
| Concurrencia y atomicidad | CAS en memoria sin `await` dentro de la confirmación | **H37:** observada sobre **Miniflare** (fallo inyectado en cada sentencia del lote, sin estado parcial; carreras CAS). **No verificada en D1 remota** |
| Integridad estructural (filas borradas, antiguas, ajenas) | H37: manifiesto sellado en la cabecera, en ambos almacenes | igual; la clave sigue siendo de fixture |
| Resultado incierto | H37: `committed(version, sello)` y `commit_outcome_unknown` | igual; que D1 remoto conserve el registro de confirmaciones y sus mensajes de error **no se verificó** |
| Confidencialidad | **No la da el HMAC.** El cuerpo está en claro en el almacén (probado) | control de acceso a la base y, si hace falta, cifrado en reposo con clave custodiada; **no existe** |
| Roles | `actor.role` aportado por el llamador del fixture | identidad autenticada (Access o JWT) y registro de roles del servidor |

## 7. Enmienda H38

La vista editorial incluye la revisión opaca del registro consultado. Sigue siendo una vista privada. El registro histórico 0003 puede aportar una marca exacta sin información suficiente para descartar equivalencias. En ese caso, se bloquea el campo para las aprobaciones de la sede.

El presupuesto compartido reserva espacio antes de 1 MiB para guardar una marca sellada de saturación. Una ingesta válida con evidencia negativa que desborda el presupuesto confirma esa marca, aunque el hallazgo completo no quepa. Una anexión negativa que confirma esa marca sin crear una entrada devuelve `capacity_blocked`. Los candidatos omitidos por tamaño incrementan `skippedCapacity`. Una fila histórica que ya excede el presupuesto activo libera un parche vacío, incluso antes de registrar nuevos hallazgos. El bloqueo sellado persiste en exportaciones verificadas. Los rechazos editoriales explícitos pueden usar la reserva de entradas negativas. Los demás cambios y sus precondiciones siguen el contrato anterior. [ADR-F4-003](adr-f4-003-reconciliacion-git-d1.md)

## 8. Enmiendas H40 y H42.1 (fixture local, pendientes de revisión)

- **H42.1.** La base de continuidad rechaza `.raw()` con `continuity_required`, igual que `exec`, `dump` y `withSession`: leía fuera del lote que prueba el estado. Las operaciones de `DossierStore` no cambian.

- Códigos nuevos y cerrados: `continuity_required`, `continuity_mismatch`, `identity_mismatch`, `partial_restore`, `reconcile_required`. Un rechazo de continuidad conserva su código; nunca se convierte en `commit_outcome_unknown`, `storage_unavailable` ni `invalid_entry`.
- Un almacén restaurado desde el formato documental 3 puede leerse, anexarse y serializarse, pero `editorialView`, `approvedLinkPatch` y las propuestas responden `continuity_required`. La restauración operativa es solo la integral de [ADR-F4-004 §11](adr-f4-004-continuidad-integral.md).
- Una aprobación que sustituye a otra del mismo campo (retirada por el registro) registra `supersedes`, generado por el núcleo; el llamador no puede aportarlo. La sustituida queda `invalidated` aunque el retiro se limpie después; solo una decisión explícita nueva la vuelve a aprobar.
- **H40.1 (sin cambios de comportamiento).**
  - La decisión que sustituye a otra se valida en el respaldo con el mismo reductor. `supersedes` debe estar ordenado, no estar vacío, no nombrar la propia decisión y nombrar solo aprobaciones propias efectivas del mismo campo, todas las que compiten.
  - El binding v2 cubre la sustitución: la misma decisión sin `supersedes` tiene otro binding.
  - Las garantías y los límites del replay sin la revisión histórica del registro están en [riesgos residuales §4](../auditorias/h40/riesgos-residuales.md).
