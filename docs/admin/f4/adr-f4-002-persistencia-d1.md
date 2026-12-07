# ADR-F4-002 · Persistencia privada del expediente sobre D1 local: decisiones de H37

- **Estado:** aceptada para F4.1 (H37). Implementada **solo sobre D1 local (Miniflare)**. Ninguna migración aplicada en remoto, ningún binding nuevo, ningún despliegue.
- **Fecha:** 2026-12-07
- **Depende de:** [ADR-F4-001](adr-f4-001-nucleo-puro-y-puertos.md), [contrato](contrato-dossier-store.md), [especificación D1](especificacion-adaptador-d1-h37.md).
- **Código:** `scripts/clinics/dossier/{core,ports,service,simulated,d1}.ts`, migración privada `scripts/clinics/dossier/migrations/0009_private_dossier.sql`.

## Contexto

ADR-F4-001 dejó a H37 «solo» `DossierStorage`, el reloj de servidor, la clave y el registro sobre D1. Al implementarlo, el encargo H37 (Bloque 2) exigió ocho invariantes que el contrato H36 **no** cumplía, cualquiera que fuera el almacén:

1. **Integridad estructural.** Cabecera y filas se sellaban por separado. Borrar una fila auténtica daba `unknown_dossier`; devolver una fila a una versión anterior auténtica, o restaurar parcialmente un respaldo, pasaba la verificación.
2. **Taxonomía de fallos.** Cualquier excepción del almacén se auditaba como `internal_error` y se devolvía como `invalid_entry`. Un fallo de red y una restricción inesperada eran indistinguibles de un dato inválido.
3. **Auditoría ambigua.** El servicio confirmaba y **después** auditaba. Si la auditoría fallaba, el `catch` respondía `invalid_entry` sobre una operación **ya confirmada**.
4. **Resultado incierto.** Una confirmación sin respuesta no se podía resolver.
5. **Carrera con el registro.** El registro se leía fuera de la precondición de confirmación. Un retiro registrado entre esa lectura y la confirmación dejaba entrar una aprobación de un valor ya retirado.
6. **0003 frente al contrato.** `admin_link_retirements` guarda hashes (`href`/`host`), y el contrato comparaba **valores** con `equivalentValue`.

Cada corrección toca puertos o servicio. Se hicieron **una sola vez**, en el código compartido, con regresiones en la batería de paridad, que corre contra los dos almacenes. Ningún adaptador decide reglas.

## Decisiones

### D1. La cabecera sella el manifiesto de filas (integridad estructural)

- `SealedHead = Sealed<StoreHead> & {manifest}`, con `manifest: dossierId → {revision, seal}`.
- El sello de la cabecera cubre `{head, manifest}`. El dominio pasa a `vet24:dossier:head:v2`.
- El servicio acepta una fila solo si coincide **exactamente** con la entrada del manifiesto (sello y revisión). Las operaciones de lista exigen además que el conjunto de filas sea el del manifiesto.
- Una discrepancia puede ser una carrera (la cabecera leída ya es antigua) o una manipulación. El servicio relee la cabecera:
  - si su versión cambió, reintenta;
  - si no cambió, responde `integrity_failure`.
- **Detecta:** eliminación de una fila, fila anterior auténtica, intercambio de filas, restauración parcial (cabecera antigua y algunas filas antiguas), fila auténtica de otro almacén con la misma clave y eliminación de una fila junto con su entrada del manifiesto (rompe el sello de la cabecera).
- **No detecta:** un retroceso **completo** y coherente (cabecera y todas las filas de un mismo instante anterior). Ver D7.
- `Sealed` incluye `keyId`. Una fila o una cabecera con otro `keyId` responde `integrity_failure`.

### D2. Retiros del registro como marcas hasheadas (resuelve 0003 frente al contrato)

- `FieldProtection.retired` deja de contener valores. Ahora contiene **marcas** (`RetirementMark`):
  - `equiv:` es el sha256 de la clave de equivalencia (`fieldRetirementKey`) o, si el campo no tiene clave, del valor exacto. Dos valores comparten la marca **exactamente** cuando `equivalentValue` es cierto. Por eso comparar marcas es la misma regla de H36, no una aproximación;
  - `href0003:` y `host0003:` son las claves que 0003 ya guarda: el sha256 del `href` analizado y el de su host sin `www`. Así, un retiro de 0003 se respeta sin conocer el valor. Un retiro de host retira todos los enlaces de ese host.
- `registryRetires` y `checkRunAgainstRegistry` comparan marcas en `core.ts`. La regla sigue en el núcleo y el adaptador solo traduce filas a marcas.
- Un registro persistente **nunca** guarda una URL ni un teléfono en claro (probado).
- **Protección desconocida.** 0003 no registra protecciones. Un campo que el registro solo conoce por 0003 tiene `protected: null`:
  - la declaración de la corrida no se compara;
  - el campo sigue cerrado a una corrida sin base, porque tiene retiros.
- **Límite:** un retiro `href` de 0003 es exacto (el `href` analizado), no por equivalencia. Una corrida que declare una forma equivalente pero distinta responde `retirement_mismatch`, es decir, falla cerrado.
- **Registro propio:** `dossier_registry_events` (solo anexión: `protect`, `unprotect`, `retire` y `clear`).
  - `clear` es la reinstauración editorial explícita que H36 ya permitía en simulación.
  - Los retiros de 0003 siguen siendo **permanentes**, como 0003 pretende.

### D3. Guarda de registro en la confirmación (carrera aprobación/registro)

- `RegistryRecord.revision` es un testigo opaco que las reglas no leen. `Commit.registryGuard` lleva `{slug, revision}` cuando el plan consultó el registro.
- En D1, el lote evalúa la misma expresión SQL que la consulta del registro (eventos propios + 0003) y aborta si cambió. El servicio replanifica y la aprobación responde `value_retired`.
- La memoria lo comprueba con el registro simulado (`revisionOf`).
- Una operación **sin efectos** que consultó el registro solo responde si la cabecera no se movió entre la carga de filas y la consulta del registro. Si se movió, reintenta. Así, la vista corresponde a un estado del expediente vigente en el instante de la lectura del registro.
- **Límite:** la guarda solo existe cuando registro y almacén comparten transacción (misma base D1). Un registro en otro sistema no tiene esta garantía.

### D4. La auditoría de una operación aceptada viaja dentro de la confirmación

- `Commit.audit` se escribe en el **mismo** lote D1, o en la misma sección síncrona en memoria. Si no se puede escribir, no se aplica nada.
- Una operación confirmada **siempre** tiene su registro de auditoría y **nunca** se informa como fallo por la auditoría.
- Si no se puede auditar un resultado sin efectos (rechazo, o éxito sin confirmación), la respuesta es `audit_unavailable`. Significa siempre «no se aplicó nada». Una lectura de datos privados que no se puede auditar no se entrega.

### D5. Taxonomía de fallos y resultado incierto

- `StorageFault{kind}` con `unavailable`, `constraint`, `integrity` y `outcome_unknown`. Un conflicto CAS **no** es un fallo: `commit` devuelve `false`.
- Códigos nuevos y cerrados de `DossierError`:
  - `storage_unavailable`: no se aplicó nada;
  - `storage_constraint`: una restricción distinta de una precondición; no se aplicó nada;
  - `audit_unavailable`: no se aplicó nada;
  - `commit_outcome_unknown`: no se pudo establecer el resultado.
- Tras una confirmación sin respuesta, el servicio pregunta `DossierStorage.committed(version, headSeal)`. El registro de confirmaciones guarda el sello de la cabecera de las últimas 1024 versiones.
  - Si la confirmación se aplicó, responde éxito sin repetirla.
  - Si no se aplicó, replanifica.
  - Si no se puede saber, responde `commit_outcome_unknown`. El llamador relee y, si reintenta con la misma `expectedRevision`, nunca aplica dos veces (`revision_conflict`).
- Si se agotan los intentos por fallos confirmados como no aplicados, la respuesta es `storage_unavailable`, no `revision_conflict`.
- Un fallo que el almacén **sabe** previo (`unavailable`) no se reintenta ni se consulta.
- En D1, la clasificación sale del mensaje del error:
  - la guarda CAS y la ocupación de `dossier_id`/`slug` en una fila nueva cuentan como conflicto;
  - cualquier otra restricción es `constraint`;
  - el resto es `outcome_unknown`.
  - **Sin verificar en D1 real:** que D1 remoto produzca los mismos mensajes que Miniflare.

### D6. Reloj de servidor

- `serverClock(source)` y `d1DatabaseClock(db)` tienen `kind: 'server'`. Ignoran el `now` del llamador y todos los roles atestiguan.
- La regla del núcleo no cambia: solo una operación aceptada mueve `last_time`, y siempre hacia delante.
- Las pruebas de paridad usan **el mismo** reloj simulado en ambos almacenes, para comparar almacenes y no autoridades temporales. El reloj de servidor tiene pruebas propias: retroceso, vencimiento y reinicio.

### D7. Testigo externo de retroceso (`RollbackWitness`)

- Puerto opcional: `read()` y `observe(head)`, monótono.
- El servicio comprueba **cada** cabecera cargada contra el testigo (`rollback_detected`) y lo avanza tras cada confirmación. Restaurar un respaldo usa el más estricto entre el testigo y la referencia explícita.
- El testigo de H37 es **simulado** (en memoria, con custodia del test). Con él se detecta un retroceso completo. Sin él, la prueba documenta que el retroceso **es** posible.
- Si `observe` falla, una operación confirmada no se convierte en fallo. El testigo queda rezagado y no se detecta un retroceso dentro de ese margen (límite declarado).

### D8. Migración privada y restauración

- `0009_private_dossier.sql` vive en `scripts/clinics/dossier/migrations/`, **fuera** de `migrations/`. `wrangler d1 migrations apply` no la ve. No hay binding nuevo y `wrangler.toml` no cambia. Asume 0003 aplicada antes, porque el registro la lee.
- La restauración D1 solo apunta a una base **vacía** (guarda en el mismo lote). Sobre un almacén vivo responde `invalid_snapshot`.
- `createD1DossierStore` solo crea la cabecera vacía si no hay cabecera, ni filas, ni registro de confirmaciones. Una base con filas y sin cabecera es un fallo de integridad y no se reinicializa.
- **Diferencia de infraestructura deliberada:** `dossier_rows.body` está limitado a 1 MiB. Un expediente que lo supere responde `storage_constraint` sin efectos. El almacén simulado no tiene ese límite. Las reglas del núcleo (`maxEntries`, `maxRawChars`) permiten cuerpos mayores, y esa discrepancia queda como requisito para el núcleo (ver riesgos del informe H37).

## Alternativas descartadas

- **Verificar 0003 en el adaptador con su propio SHA:** dejaría la regla de retiro fuera del núcleo. Se descartó en favor de marcas que compara el núcleo.
- **Guardar los valores retirados en claro en el registro propio:** contradice la minimización de 0003.
- **Auditar después de confirmar y tragar el error:** oculta la pérdida de auditoría de una escritura.
- **Auditar después y propagar el error:** convierte un éxito confirmado en un fallo ambiguo, el defecto que se corrige.
- **Releer el registro tras planificar una vista:** no prueba que el expediente siguiera vigente en ese instante. La relectura de la cabecera sí lo prueba.
- **Un `nonce` por confirmación para resolver el resultado incierto:** exige azar en el servicio. Dos planes idénticos sobre el mismo estado producen el mismo efecto, así que identificar por versión y sello basta.

## Consecuencias

- Cambia el contrato (ver [contrato](contrato-dossier-store.md) §2, §3, §4 y §6): códigos nuevos, campos nuevos en `Commit`, `committed` en `DossierStorage` y puerto `RollbackWitness`.
- `simulated.ts` implementa todo lo anterior en memoria. Las 83 pruebas H31–H36 existentes se ejecutan sin relajar ninguna aserción contra ambos almacenes. Solo cambian su acceso al almacenamiento (manipulación vía `StorageHandle`) y `await registry.set`.
- La campaña de mutación se amplía con estas guardas (ver informe H37).

## Verificación

- `tests/unit/h37-f4-1-paridad.test.ts`: los dos almacenes.
- `tests/unit/h37-f4-1-d1.test.ts`: solo D1 local.
- `npm run test:dossier:d1`: la batería H31–H37 sobre D1.
- `docs/admin/auditorias/h37-mutacion.mjs`.
