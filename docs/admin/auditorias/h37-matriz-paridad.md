# H37 · Matriz de paridad entre almacenes del expediente

**A** es el almacén simulado en memoria (`dossier/simulated.ts`). **B** es el almacén D1 sobre **Miniflare local** (`dossier/d1.ts` + `0009_private_dossier.sql`). Los dos ejecutan **el mismo** `service.ts` y **el mismo** `core.ts`.

- El arnés `tests/helpers/dossier-backend.ts` elige el almacén con `VET24_DOSSIER_BACKEND=d1`. Si no se indica, usa A.
- `npm test` ejecuta A. `npm run test:dossier:d1` ejecuta B, tanto en local como en CI.

**Nada de lo que pasa en B es una garantía verificada de D1 remota.** B es SQLite local detrás de Miniflare.

## 1. Batería compartida (mismas aserciones en A y B)

| Archivo | Cubre | Pruebas | A | B |
| --- | --- | ---: | :---: | :---: |
| `h31-expediente-privado` | H31.1: validación estricta, enlaces, decisiones, parche, retención, límites, persistencia, auditoría | 9 | 9/9 | 9/9 |
| `h31-flujo-editorial` | H31.3: ingesta del motor, proyección, planificadores Git simulados, salida hostil | 6 | 6/6 | 6/6 |
| `h31-frontera-marcadores` | H31.2: marcadores privados fuera de bytes, objetos, PR, auditoría y salidas | 6 | 6/6 | 6/6 |
| `h32-identidad` | H32: sede, commit, revocación, ingesta atómica, restauración, purga, canarios | 7 | 7/7 | 7/7 |
| `h34-correcciones` | H33-01…H33-09 (regresiones H34) | 23 | 23/23 | 23/23 |
| `h36-f4-0` | H35-01…H35-05 **invertidas al contrato asíncrono**, registro O-1, concurrencia, atomicidad, integridad, propuesta, pureza | 27 | 27/27 | 27/27 |
| `auditoria-regresiones` | AUD-01…05 (contadores, interrupción, exportación) | 5 | 5/5 | 5/5 |
| `h37-f4-1-paridad` | H37 Bloque 2: integridad estructural, retroceso con y sin testigo, operaciones sin efecto, carreras con el registro, auditoría, CAS, respuesta perdida, infraestructura, respaldo, confidencialidad | 17 | 17/17 | 17/17 |
| **Total** | | **100** | **100/100** | **100/100** |

Cómo se adaptó la batería H31–H36, sin perder ninguna aserción:

- `createSimulatedDossierStore` / `restoreSimulatedDossierStore` pasaron a `createStore` / `restoreStore` del arnés, y `simulatedRegistry` a `testRegistry`.
- `registry.set(...)` pasó a esperarse con `await`.
- El acceso directo a `MemoryStorage` (manipulación de filas y cabecera, `beforeCommit`, contador de conflictos) pasó a `StorageHandle`, que hace lo mismo con SQL en B.
- La prueba «Atomicidad» de H36 llamaba a `memoryStorage` con sellos ficticios (`'x'`). Ahora llama al puerto del almacén elegido con la forma H37 (`manifest`, `keyId`, `audit`) y sellos hexadecimales válidos para las restricciones `CHECK` de D1. Conserva las tres aserciones y añade que la cabecera no se movió tras el rechazo por `slug`.

## 2. Pruebas solo de D1 (`h37-f4-1-d1`, siempre B)

| Prueba | Invariante |
| --- | --- |
| Migración privada | 0009 fuera de `migrations/`; `wrangler.toml` sin binding nuevo, sin `migrations_dir` ni cron |
| Reloj de servidor | el `now` del llamador se ignora; todos los roles atestiguan; un reloj que retrocede no confirma nada; vencimiento por el reloj del servidor; reloj de la base |
| Atomicidad a mitad de lote | fallo inyectado en **cada** sentencia del lote de una aprobación (≥ 9), como restricción y como error de infraestructura: volcado idéntico, ninguna auditoría `ok` |
| CAS en el puerto | dos confirmaciones con la misma versión: una gana; revisión obsoleta en `put` y `delete`: nada, ni la cabecera; tabla de guarda vacía; `committed` |
| Restricciones e integridad de columnas | cuerpo de más de 1 MiB → `storage_constraint` sin efectos; `revision` o `slug` de columna manipulados y cabecera borrada → `integrity_failure`; sin reinicialización silenciosa |
| Lote real con respuesta perdida | `fail_after` y `fail_before` reales sobre `db.batch`: una aplicación y una auditoría por transición |
| Reinicio | persistencia local (`resourcePersistencePath`): versión, filas, reloj y testigo sobreviven; reloj retrasado tras el reinicio → `invalid_clock` |
| Registro persistente y 0003 | retiros `href`/`host` de 0003 por hash; `www`; `protected: null`; marcas propias por equivalencia; ningún valor en claro |
| 0003 en el flujo | escritura concurrente de 0003 entre lectura y confirmación → `value_retired`; corrida sin base → `baseline_unverified`; declaración obligatoria del retiro |
| Respaldo D1 | restaurar en base vacía; nunca sobre un almacén vivo; marcadores solo dentro del cuerpo |

## 3. Diferencias deliberadas (justificadas, no relajaciones)

| Diferencia | A | B | Por qué |
| --- | --- | --- | --- |
| Autoridad temporal | `callerAttestedClock` (solo el editor atestigua) | **en la paridad, el mismo reloj que A**; en producción local, `serverClock` / `d1DatabaseClock` | La paridad compara **almacenes**, no relojes. Con un reloj de servidor, el `now` de las pruebas no se usaría y las aserciones de tiempo no serían comparables. El reloj de servidor tiene pruebas propias en §2. |
| Límite de tamaño | sin límite de cuerpo | `body` ≤ 1 MiB (restricción `CHECK`) → `storage_constraint` | Límite de infraestructura de D1. Se informa con un código propio y nunca con un estado parcial. El núcleo admite cuerpos mayores: es un riesgo residual, no una paridad forzada. |
| Manipulación de una fila bajo otro id | el servicio la detecta por el manifiesto | el adaptador la detecta antes, porque la columna `slug` no coincide con el cuerpo | Las dos responden `integrity_failure`. La vía difiere porque `UNIQUE(slug)` impide en B la copia literal de A. La permutación completa de dos filas se detecta en ambos por el manifiesto. |
| Clasificación de errores | `StorageFault` explícito | por el mensaje del error de D1 | Depende de los mensajes de **Miniflare**. Que D1 remota los produzca igual está «Sin verificar». |
| Guarda del registro | revisión del registro simulado | expresión SQL sobre eventos propios y 0003 en el mismo lote | Solo existe si registro y almacén comparten transacción. |
| Saturación en la campaña de mutación | ejecutada | omitida en la ejecución D1 de la campaña (no en `test:dossier:d1`) | Cientos de confirmaciones a unos 80 ms cada una en Miniflare. Son reglas del núcleo y se ejercen en A. `test:dossier:d1` las ejecuta completas en B. |

## 4. Escenarios añadidos en H37 (en ambos almacenes salvo indicación)

- **Concurrencia:** 12 escritores intercalados sobre dos expedientes (ids únicos, versión exacta) y dos aperturas simultáneas del mismo `slug` (una gana, `duplicate_slug`). Además, aprobación frente a retiro del registro y frente a escritura de 0003 (solo en B).
- **Saturación:** las pruebas H35-03 de reserva y saturación (A y B en `test:dossier:d1`). Además, el límite de 1 MiB (solo en B).
- **Integridad:** borrado, fila anterior auténtica, cabecera anterior, restauración parcial, fila ajena, borrado de fila más entrada de manifiesto, `keyId` ajeno y, como defensa en profundidad, una fila auténtica bajo otro id con la cabecera re-sellada por quien tiene la clave. En B también columnas incoherentes y cabecera borrada.
- **Reinicio:** pérdida de respuesta antes y después de aplicar, resultado incierto con confirmación inaccesible y recuperación por relectura. Reinicio real del proceso con persistencia (solo en B).
- **Respaldo:** exportación y restauración, testigo que impide revivir un respaldo antiguo y, sin testigo, retroceso posible (documentado). En B, restauración solo en base vacía.
