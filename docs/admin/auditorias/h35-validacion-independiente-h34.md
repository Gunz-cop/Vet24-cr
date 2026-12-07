# H35 · Validación independiente focalizada de H34 (PR #65)

**Objeto:** PR #65 (borrador, abierto, sin fusionar) hacia `feat/motor-fichas-integracion-p1`.

| Referencia | SHA | Comprobado |
| --- | --- | --- |
| Cabeza de #65 | `3408fe210a4142b01d6cdd84b053eebcc68f34ee` | `refs/pull/65/head` coincide |
| Base de integración | `972fc95c01e577108c6211aa1906fa07fa15cff6` | `base.sha` de #65 y la punta de la rama coinciden |
| `main` | `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4` | |
| CI | #214, «Stack verification», `success` sobre `3408fe2` (run 47614092224) | API de GitHub |

**Modo:** solo lectura. Se trabajó en dos worktrees desacoplados en `3408fe2`. No se tocaron `main`, #63, #65, fichas, producción, Cloudflare, D1 remota ni Linkzip. No hubo adquisiciones reales y no se implementó ninguna corrección. **H-11 sigue abierta.**

**Alcance:** es una validación focalizada de lo que H34 declara cerrado, **no** una auditoría integral. Se leyeron `AGENTS.md`, `docs/seguridad-aplicada.md`, H33, H34, `h33-contraejemplos.test.ts`, `tests/unit/h34-correcciones.test.ts` y `h34-mutacion.mjs`.

## 1. Resumen y dictamen

| Pregunta | Dictamen |
| --- | --- |
| Fusionar #65 **solo** hacia `feat/motor-fichas-integracion-p1` | **GO**, con las condiciones de §6.1 |
| Comenzar F4 | **GO condicionado**: la primera entrega de F4 (F4.0) debe cerrar H35-02 y H35-03 antes de escribir código de almacén D1 (§6.2) |
| Piloto real, muestra de evaluación real, F5 y cierre de H-11 | **NO-GO** (sin cambios respecto de H34) |

H34 cierra de verdad H33-01, H33-02a, H33-03 (en su forma original), H33-07, H33-08 y H33-09. También delimita correctamente H33-05 y H33-06.

Con argumentos válidos se reproducen tres defectos materiales que la suite y la campaña de mutación no pueden ver, porque son **guardas ausentes**, no guardas mal escritas:

| ID | Prioridad | Resumen |
| --- | --- | --- |
| **H35-01** | **P1** | H33-04 no está cerrado con argumentos válidos. Una muestra escogida a mano verifica `ok:true, selection:'derived'` contra el catálogo completo, con clave válida de 32 bytes y evidencia `{seed, pool}`. Basta con aportar como `pool` el subconjunto escogido: `verifyFreeze` nunca relaciona el pool comprometido con el catálogo `current` que recibe. |
| **H35-02** | P2 | Un vencimiento «observado» en una operación **rechazada** queda fijado de forma irreversible. Basta un viewer, o el motor, con un reloj erróneo. El expediente vigente queda vencido para el editor, desaparece de `serialize` y `purgeExpired` lo borra. H33-03 se cerró para `invalid_clock`, pero el mismo patrón reaparece por `expiredSeen`. |
| **H35-03** | P2 | Un hallazgo `retired_value` guarda como mucho 8 valores retirados, en el orden del llamador (`slice(0,8)`). Si el valor aprobado es el 9.º, el motor detecta el retiro pero la aprobación **sobrevive** y `proposeLinkChange` devuelve `ready_for_authorization`. Es un residuo de H33-02b. |

Hay además dos hallazgos P3 (H35-04 y H35-05) y cinco observaciones (§4).

## 2. Entorno y reproducción

- **Node:** v24.23.0, la LTS oficial; se verificó el SHA-256 del tarball. Las sondas H35 también pasan en Node 22.23.5.
- **Dependencias:** `npm ci` sobre `3408fe2`.

| Comprobación (Node 24.23.0) | Resultado |
| --- | --- |
| `node --test tests/unit/*.test.ts` | **645/645** |
| `test:admin:worker` (tras `build:no-shorten`) | 5/5 |
| `check:runtime-boundary` / `check:runtime-bundle` | PASS (286 archivos) / PASS (40 archivos del bundle) |
| `deploy:dry-run` | correcto |
| Contraejemplos H33 sin cambios (`PR63=<3408fe2>`) | 0/8 pasan (fallan como describe H34) |
| `h34-mutacion.mjs --full-on-survivor` | 59 aplicados, **58 muertos, 1 equivalente (B08), 0 supervivientes**; el worktree quedó restaurado |
| Sondas H35 (`docs/admin/auditorias/h35-sondas.test.ts`) | 15/15 en Node 24 y en Node 22 |

No se ejecutaron E2E ni `npm run check`: CI #214 los cubre y no forman parte de lo que esta validación debía contrastar.

```bash
git worktree add --detach /ruta/pr65 3408fe210a4142b01d6cdd84b053eebcc68f34ee && (cd /ruta/pr65 && npm ci)
PR65=/ruta/pr65 node --test docs/admin/auditorias/h35-sondas.test.ts      # esperado: 15/15
```

Las pruebas marcadas «hallazgo» afirman el defecto: pasan mientras existe y deben invertirse cuando se corrija.

## 3. Matriz independiente de aceptación H33/H34

Columnas: lo que H34 declara, lo que H35 comprobó **con argumentos válidos** y el veredicto.

| Hallazgo | H34 declara | Comprobación H35 (positivo / negativo) | Veredicto H35 |
| --- | --- | --- | --- |
| **H33-01** P1 · base ligada a bytes | Cerrado | **Negativo:** con bytes auténticos, la base obsoleta (`current=url`) y la base vacía con `protectedDecision:false` dan `baseline_mismatch`, sin escrituras. **Positivo:** la base auténtica se ingiere y se proyecta con `authorization:'not_granted'`. Bytes de otra sede bajo el mismo slug → `invalid_source`; blob distinto → `baseline_unverified`. Un campo con candidato que falte en la base → `baseline_unverified`. | **Aceptado** para `current`. Límites en O-1 (protecciones y retiros no vienen de los bytes) y O-2 (el eco de la base es palabra del rol `engine`). |
| **H33-02a** P2 · hallazgo negativo visible | Cerrado | El hallazgo tipado llega al expediente, solo el editor lo ve (`editorFindings`), la cobertura lo cuenta como `negativeFindings` y no como `other`, y no se duplica al reingerir. | **Aceptado** |
| **H33-02b** P1 · invalidación por evidencia negativa | Cerrado | **Positivo:** un retiro posterior invalida (`approval_invalidated`), también en formas equivalentes (`http`, `www`, mayúsculas, sin barra). La invalidación sobrevive a `serialize`/`restore`. Reaprobar la habilita; reingerir el mismo retiro después vuelve a invalidar; reingerir el candidato original no la resucita. **Negativo:** otro campo u otro valor no invalidan. | **Aceptado con defecto residual H35-03** (más de 8 valores retirados). |
| **H33-03** P2 · reloj | Cerrado | Las operaciones rechazadas (rol sin permiso, slug, entrada, candidato desconocido) no mueven el reloj, y una aceptada sí lo mueve. | **Cerrado para `invalid_clock`; regresión equivalente en H35-02** (vencimiento irreversible por operación rechazada). |
| **H33-04** P1 · selección de la muestra | Cerrado «en lo verificable» | **Negativo de H34:** `pool:all` frente a un manifiesto manipulado → `pool_mismatch`. **Contraejemplo H35:** `freeze(picked, seed, 7, key, poolCommitment(picked))` y `verifyFreeze(manip, all, key, {seed, pool:picked})` → `{ok:true, selection:'derived', issues:[]}`. Los dominios son distintos entre sí y no contienen `\0`. Una clave de 32 bytes con al menos 16 valores distintos se acepta; las degeneradas se rechazan. | **No cerrado: H35-01 (P1).** El *grinding* y el compromiso previo dependen de procesos externos; eso es un límite declarado y no se cuenta como hallazgo. |
| **H33-05** P2 · puerta semántica | Cerrado como filtro | Los 6 originales y `api.whatsapp.com` se rechazan, igual que un teléfono `8888.1111` en la ruta. | **Aceptado dentro de su límite.** Los huecos de la lista de denegación van en H35-05 (P3). |
| **H33-06** P3 · nodo híbrido | Delimitado | Regresiones y control multisede en ambos órdenes, en la suite. | **Aceptado como delimitado** |
| **H33-07** P3 · retiro de horario sin normalizar | Cerrado | El contraejemplo original falla (`retired_value`), y existe regresión. | **Aceptado** |
| **H33-08** P2 · vista previa sobre otra base | Cerrado | `baselineDigest` y `current` por día y por excepción → `baseline_mismatch`. SC04 está muerto. | **Aceptado** |
| **H33-09** P3 · huecos de prueba | Cerrado | M07, M11, M15 y M15b están muertos en la campaña reproducida. M08 es no aplicable, porque su definición no se conservó. | **Aceptado** |
| **Campaña H34** (59 mutantes) | 58 + B08 equivalente | Reproducida: 58 muertos y 0 supervivientes. **B08:** prueba exhaustiva sobre los 11 campos con vacíos, blancos y comas: sin la guarda, `sameValue` nunca devuelve `true` cuando uno de los lados está vacío. | **Aceptada.** B08 es equivalente. La campaña no puede detectar guardas **ausentes** (H35-01/02/03); ver O-4. |
| **Garantías de #64** | Conservadas | `reservation.ts`, `auth.ts`, `report-incorrect` y `report-guard` son idénticos a `main`. `turnstile.ts` cambia de forma, pero conserva `redirect:"manual"`, el tiempo máximo (que ahora incluye la lectura del cuerpo) y un `hostname` obligatorio. | **Aceptado** |
| **Escritor legacy y cron** | Cerrados | `proposal()` y `retryOperation()` → 410 `LEGACY_PROPOSALS_RETIRED`; `runProposalRunner` es un stub. `wrangler.toml` no tiene `[triggers]`, `src/worker.ts` no tiene `scheduled` y ningún workflow define un cron. El bundle no contiene `runProposalRunner`, `api.github.com`, `INSERT`/`UPDATE clinic_proposals` ni marcadores del motor. | **Aceptado** (efecto en Cloudflare: sin verificar, como dice H34) |
| **Fronteras runtime/bundle** | PASS | PASS reproducido. **Control negativo:** añadir `import '…/scripts/clinics/private-dossier.ts'` en `src/lib/schedule.ts` **no** hace fallar `check:runtime-boundary`. Ese control no vigila la frontera motor→runtime; hoy solo la garantiza la ausencia de importaciones (el `grep` del bundle sale limpio). | **Aceptado para lo que comprueba**; la frontera motor/runtime no tiene control automático (O-3) |
| **Preparación de F4** | «Empezar con alcance cerrado» | `DossierStore` es **síncrono** y su lógica (permisos, verificación de base, protecciones, deduplicación, reloj y vencimiento) vive dentro del cierre `buildStore`. Solo `candidateStates` es una función pura exportada. | **No preparado tal cual** (O-5); ver las condiciones de §6.2 |

## 4. Hallazgos nuevos

### H35-01 · P1 · D (R) — `verifyFreeze` no liga el pool comprometido al catálogo que verifica

- **Reproducción:** `h35-sondas.test.ts`, «H35 P1-3 hallazgo». Se toman `picked`, 21 sedes «fáciles» por estrato del catálogo de 112, y una clave válida.
  - `freezeEvaluationSet(picked, seed, 7, key, poolCommitment(picked))` produce el manifiesto.
  - `verifyFreeze(manifest, all, key, {seed, pool:picked})` devuelve `ok:true`, `selection:'derived'` y ninguna incidencia.
  - **Control:** con `pool:all` sale `pool_mismatch`.
- **Por qué es material:** es exactamente el fallo de H33-04, una muestra escogida a mano que verifica contra el catálogo completo, ahora con clave válida y evidencia bien formada. No depende de la entropía de la semilla ni del orden de compromiso, que son los límites que H34 declara. El verificador ya tiene `current` y podría exigir `poolCommitment(evidence.pool) === poolCommitment(elegibles de current)`, o una deriva explícita y contada.
- **Las pruebas de H34 no lo ven:** siempre pasan `pool:all`, y `research-rehearse` también usa `pool:candidates`.
- **Alcance:** solo la congelación sintética; no la alcanza el runtime ni F4. Bloquea cualquier muestra de evaluación real y obliga a reclasificar H33-04 como **parcialmente cerrado** en el registro.

### H35-02 · P2 · D — Una operación rechazada fija un vencimiento irreversible

- **Reproducción:** «H35 hallazgo: una lectura de viewer…».
  1. Se abre un expediente con 90 días de retención.
  2. `read(viewer, id, now+3650d)` → `dossier_expired`. La operación se rechaza y el reloj no se mueve.
  3. `read(editor, id, now+1d)` → `dossier_expired`.
  4. `serialize(editor, now+1d)` lo omite.
  5. `purgeExpired(editor, now+1d)` → 1: lo borra 89 días antes de su retención.
- El motor consigue lo mismo con un `append` en forma correcta.
- **Causa:** `live()` añade el expediente a `expiredSeen` con el reloj de una operación que no se confirma.
- **Por qué es material:** es el mismo vector que H33-03 (un actor de menor privilegio, o un error de reloj, degrada operaciones legítimas), pero ahora con **pérdida de datos**. H34 propone persistir `expiredSeen` en F4, con lo que el envenenamiento sería duradero.
- La prueba «no resurrection» de H34 afirma este comportamiento como deseado. La irreversibilidad debe ligarse a un reloj **aceptado** (o al reloj del servidor), no al de una operación rechazada.

### H35-03 · P2 · D — Un hallazgo trunca los valores retirados y la aprobación sobrevive

- **Reproducción:** «H35 P1-2 hallazgo».
  1. El editor aprueba `url`.
  2. Una corrida posterior declara `retiredHrefs: [8 valores ajenos, url]`. El motor responde `retired_value`, es decir, sí detecta el retiro del valor aprobado.
  3. `findingValues` aplica `slice(0,8)` en el orden del llamador, y el hallazgo no contiene `url`.
  4. `proposeLinkChange` devuelve `ready_for_authorization`.
- **Corrección esperada:** que el hallazgo registre el valor o valores que **coinciden** con el candidato, o que no se trunque antes de comparar.

### H35-04 · P3 · D (S) — Restaurar en formato legacy elimina integridad y reloj

`restoreSimulatedDossierStore` acepta `schemaVersion: 1` sin `integrity` ni `lastTime`.

- Con eso se puede retroceder el reloj (se lee con `now` después de haber aceptado `now+10d`).
- También se puede editar `retentionUntil` sin recalcular ningún hash.

Queda dentro del límite declarado (hash v2 sin clave), pero la degradación de formato evita incluso ese control. Prueba: «H35 restauración…». F4 no debe aceptar formatos legacy.

### H35-05 · P3 · R — Huecos de la lista de denegación de enlaces

Para `web` se aceptan `https://www.google.co.cr/maps/place/…`, `https://maps.google.co.cr/maps/…` y `https://g.page/…`. El filtro solo reconoce mapas en `google.com`, y `.co.cr` es el dominio local más probable. Queda dentro del límite declarado («lista de denegación, la revisión humana es la puerta»), así que no bloquea.

### Observaciones (sin hallazgo reproducible material)

- **O-1 · Protecciones y retiros.** Los bytes de la ficha no contienen protecciones ni retiros, que viven en el registro de revisiones (migración 0003, inactivo). En un expediente **nuevo** (por ejemplo, tras una purga), `protectedDecision` y `retiredHrefs` son palabra del llamador. Con `protectedDecision:false` la corrida se ingiere y el motor propone un candidato que con `true` no propondría (sonda «P1-1 límite»). La revisión humana sigue siendo obligatoria. Es condición de F4.
- **O-2 · Eco de la base.** `result.baseline` se verifica contra los bytes, pero no contra la base con la que el motor **decidió**. Un `SimulationResult` con decisión calculada sobre `current=url` («agrees») y eco reescrito a la base auténtica se ingiere sin rastro. No hay candidato que publicar, así que solo oculta una discrepancia. Asumible mientras el rol `engine` sea de confianza.
- **O-3 · Frontera motor→runtime.** `check-runtime-boundary.mjs` comprueba inventario de API, secretos y Pages, no importaciones. El control negativo lo demuestra. Hoy el bundle está limpio, pero F4 añadirá código de almacén cerca del runtime.
- **O-4 · Límite de la campaña de mutación.** Solo muta guardas existentes. H35-01, 02 y 03 son guardas ausentes; ninguna campaña sobre el código actual las habría matado. «0 supervivientes» no equivale a «propiedad garantizada».
- **O-5 · Interfaz para F4.** D1 es asíncrono y `DossierStore`, `ingestEngineCandidates`, `editorQueue` y `proposeLinkChange` son síncronos. Además, la lógica de negocio del almacén no está separada del almacenamiento. Implementar «la misma interfaz» sobre D1 obligaría a cambiar el contrato o a **duplicar** la lógica de `buildStore`.

## 5. Límites reales de la garantía criptográfica (congelación v3)

Lo que sí demuestra la congelación v3:

- la integridad del manifiesto con HMAC-SHA-256 (clave de 32 bytes no degenerada);
- la separación de dominios entre semilla, pool, ranking, referencia, referencia pública y manifiesto;
- que, para un `(seed, pool)` dado, la selección y el holdout se re-derivan exactamente;
- el sellado del holdout.

Lo que **no** demuestra:

- que el pool sea el catálogo (H35-01, corregible localmente);
- que el pool se comprometiera antes de conocer la semilla;
- que la semilla no se eligiera entre muchas (*grinding*);
- la entropía de la semilla;
- la custodia de la clave.

Los cuatro últimos necesitan sello temporal o baliza externa y custodia fuera del repositorio. Están bien declarados por H34 (`seedSource: 'caller_supplied_unverified'`, `entropy: 'not_demonstrated'`).

## 6. Dictámenes y condiciones

### 6.1 Fusión de #65 hacia `feat/motor-fichas-integracion-p1`: **GO**

Por qué:

- #65 mejora estrictamente 972fc95 en cada eje.
- Los tres hallazgos nuevos están en código sintético, inactivo y fuera del bundle.
- `authorization` sigue `not_granted`.
- Las garantías de #64 se conservan, el escritor legacy y el cron siguen cerrados, y CI #214 y la validación local están en verde.

Condiciones:

1. Fusionar solo hacia `feat/motor-fichas-integracion-p1`. Nada hacia `main` ni despliegue con este dictamen.
2. Al fusionar, o en el primer commit posterior, registrar en `docs/seguridad-aplicada.md` («Sin verificar» y la entrada H34) que **H33-04 está parcialmente cerrado (H35-01)** y que existen H35-02 y H35-03.
3. Conservar este informe y `h35-sondas.test.ts` como evidencia, sin invertir hasta que se corrijan.

### 6.2 Comenzar F4: **GO condicionado**

F4 puede empezar, en una rama nueva desde la cabeza fusionada, con este orden obligatorio.

**F4.0 — Antes de cualquier código D1** (cada corrección con su sonda H35 invertida a regresión y un mutante que la mate):

1. Corregir **H35-02**. Ningún efecto de estado, incluido `expiredSeen`, puede nacer de una operación rechazada. El vencimiento irreversible se liga al reloj confirmado o al del servidor, nunca al `now` del llamador en una operación fallida.
2. Corregir **H35-03**. El hallazgo conserva los valores que coinciden con candidatos del mismo campo, sin truncamiento previo a la comparación.
3. **Extraer el núcleo puro** del almacén (permisos, `validateEntry`, verificación de base y protecciones, deduplicación de hallazgos, `candidateStates`, reloj y vencimiento) a funciones sin E/S. Así el almacén simulado y el D1 comparten una sola implementación (O-5).
4. Definir el contrato **asíncrono** (`Promise`) de `DossierStore` y del puente. El almacén simulado debe implementarlo sin cambiar el comportamiento: las 645 pruebas y la campaña siguen en verde.

**Criterios de aceptación de F4:**

1. Almacén D1 en Miniflare o D1 local con una migración nueva **no aplicada en remoto**, ninguna escritura en D1 remota y ningún binding nuevo en `wrangler.toml` de producción.
2. **Paridad:** las pruebas H31–H34, las sondas H35 invertidas y `h34-mutacion.mjs` se ejecutan contra los dos almacenes con el mismo resultado. 0 supervivientes no equivalentes en ambos. La campaña se amplía con mutantes de las guardas añadidas en F4.0 y en el almacén D1.
3. **Reloj de servidor:** el `now` deja de ser un argumento de confianza del llamador en el almacén D1, que usa el reloj de la base o del servidor. Se prueban la monotonía y el vencimiento con operaciones rechazadas, reinicio, restauración y respaldo.
4. **Integridad con clave:** HMAC con clave de fixture (nunca real) y dominio propio. Se rechaza cualquier formato legacy o sin integridad (H35-04). La prueba de restauración demuestra que un respaldo antiguo no revive un expediente vencido ni retrocede el reloj.
5. **Fuente de protecciones y retiros:** el almacén D1 toma `protected` y los retiros del registro persistente (0003 o equivalente) y no de la corrida. Una corrida que los contradiga se rechaza (O-1).
6. **Adaptador Git** solo contra un repositorio de fixtures desechable, con CAS/lease, revocación e invalidación por hallazgo integradas (H33-02b y H35-03), y prueba de carrera D1↔Git.
7. **Frontera:** un control automático (prueba o `check-runtime-boundary`) que falle si `src/**` o el bundle importan `scripts/clinics/**` o el almacén F4 fuera de una lista explícita, con su control negativo (O-3).
8. `authorization: 'not_granted'` invariable, sin `publish_links`, sin `scheduled` ni cron, sin claves reales, sin adquisiciones reales y sin datos reales.
9. **Antes de cerrar F4:** corregir **H35-01** (el pool comprometido debe ser el de los elegibles de `current`, o una deriva explícita) y reclasificar H33-04 en el registro. Opcionalmente, H35-05.
10. Auditoría independiente de F4 antes de F5. H-11 sigue abierta y ninguna puerta se cierra con F4.

Fuera de F4 (sin cambios): F5 (gate y ejecutor), la muestra real, el piloto y la publicación.

## 7. Estado de H-11

**Abierta.** H35 no cierra ninguna puerta.

- La #3 (revocación integrada) añade H35-03.
- La #4 (almacenamiento, retención y roles) añade H35-02 y H35-04.
- La #11 (auditoría independiente del camino completo) sigue pendiente: H35 es focalizada y solo cubre el camino simulado.

## 8. Sin verificar

- E2E y `npm run check` en local: se confía en CI #214.
- El efecto en Cloudflare de retirar el cron. No se tocaron Cloudflare, D1 remota ni Linkzip.
- La fusión real de #65 (no se hizo) y sus conflictos con cualquier cambio posterior de la rama de integración.
- La exhaustividad de la lista de denegación más allá de las sondas de §4 (H35-05).
