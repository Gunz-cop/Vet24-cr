# H36 · F4.0 — Preparación del dominio para persistencia privada

Implementador, 2026-12-07. **No es una auditoría independiente.** No se fusionó ni se desplegó nada. No se tocaron `main`, #63, fichas, producción, Cloudflare, D1 remota, Linkzip ni GitHub como destino de escritura (salvo el push de esta rama). No se usaron datos reales ni se implementó F5. **H-11 sigue abierta.**

## 1. Referencias y SHA

| Qué | SHA o rama |
| --- | --- |
| H34 (cabeza de #65) | `3408fe210a4142b01d6cdd84b053eebcc68f34ee` |
| Base de #65 | `feat/motor-fichas-integracion-p1` = `972fc95`, antecesor de `3408fe2` |
| **Integración autorizada de #65** | avance rápido: la rama parte de `3408fe2`. #65 sigue abierta y no se fusionó en GitHub. |
| H35 (evidencia) | `a2b92c9` (`claude/h35-validacion-independiente-h34-ub503u`) |
| Evidencia H35 copiada sin cambios | `c846b42` |
| Núcleo puro, contrato asíncrono, H35-02, H35-03 y H35-04 | `31f78a8` |
| H35-01, H35-05 y regresiones H35 | `39a9154` |
| Gate de frontera motor→runtime | `ea6991e` |
| Documentación, campaña y registro | `caff52d` |
| Supervivientes de la campaña: pruebas y correcciones (ingesta sin espacio, registro sin base) | `9a64241`, `240cc3c`, `f94c01f`, `4c5e2a7`, `228d782` (último SHA de código) |
| Informe y resultado de la campaña | `5de7cfd`: **CI [47760980532](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47760980532) en verde** (Node 24.22.3 de CI; 694/694 unitarias, 5/5 Worker, gates de motor PASS, E2E 114 pasan + 1 *flaky* que pasa al reintento, la conocida de proximidad, y 11 omitidas; dry-run correcto) |
| **SHA final** | el commit que registra esta CI (solo documentación sobre `5de7cfd`); su CI se informa al entregar |

Ramas: `feat/f4-0-dossier-domain`, la pedida, y `claude/f4-0-dossier-domain-6yvauv`, el espejo que exige el entorno. Ambas apuntan al mismo SHA. El `push` de `feat/f4-0-dossier-domain` dispara CI, porque se añadió a `on.push.branches`. **No hay PR.**

## 2. Bloque 1 — correcciones

Detalle por hallazgo en la [matriz de correcciones](h36-matriz-correcciones.md).

**Reproducción previa.** Sobre `3408fe2`, con Node 24.23.0, `docs/admin/auditorias/h35-sondas.test.ts` sin cambios da **15/15**: los cinco defectos existen. Los originales se conservan intactos. Las regresiones con argumentos válidos están en `tests/unit/h36-f4-0.test.ts`.

| Hallazgo | Corrección | Estado |
| --- | --- | --- |
| **H35-01** (P1) | Congelación esquema 4. `catalogCommitment`, exclusiones autorizadas con motivo cerrado y tope del 10 %. Clasificación `catalog`, `catalog_with_authorized_exclusions`, `explicit_drift` (`pool_drift`, nunca `ok`) o `unbound` (`pool_not_catalog`). | **Cerrado en simulación.** La muestra escogida a mano ya no verifica. |
| **H35-02** (P2) | Sin `expiredSeen`. Vencimiento irreversible ligado al reloj **aceptado** y persistido. Solo los roles que atestiguan avanzan el reloj. Un rechazo no deja más que auditoría: el almacenamiento queda idéntico byte a byte. | **Cerrado en simulación.** Se mantiene la irreversibilidad legítima. |
| **H35-03** (P2) | Sin truncado. `complete:false` cubre el campo entero. Los hallazgos van primero en la ingesta. Reserva de hallazgos. Un expediente saturado no deja salir nada. Una corrida sin espacio omite candidatos (`skippedCapacity`) y nunca hallazgos. | **Cerrado.** Ningún límite de representación deja viva una aprobación contradicha. |
| **H35-04** (P3) | Sin ruta legacy. HMAC en reposo (cabecera y filas) y en la exportación (`keyId` y `mac`). El retroceso solo se detecta con una referencia externa. | **Cerrado** para formato e integridad. **Límite declarado:** sin referencia externa, un retroceso completo del almacenamiento no se detecta. |
| **H35-05** (P3) | Familia Google estructural (dominios regionales `google.co.cr`, `maps.`, `local.`, `/maps`, `/local`), `search_or_redirect`, y enlaces de lugar (`g.page`, `maps.app.goo.gl`, `goo.gl/maps`, `g.co/kgs`, `share.google`, `business.google.com`, `business.site`). | **Cerrado como filtro.** `linkSemanticGuarantee = 'deny_list_only_not_a_semantic_proof'`: no es una prueba semántica completa. |

**Sondas originales contra el árbol final** (`PR65=<árbol H36>`): 3/15 pasan y 12 fallan.

- **Fallan por aserción, porque el defecto desapareció:** «P1-3 hallazgo» (H35-01) y «H33-05 control y límite» (H35-05).
- **Fallan antes de afirmar nada (`s.open is not a function`):** las diez sondas del expediente. Usan el contrato **síncrono** retirado, y `createSimulatedDossierStore` ahora devuelve una `Promise`. Sus equivalentes con el contrato nuevo están en `h36-f4-0.test.ts`, invertidas donde correspondía, y en las suites H31–H34 adaptadas a `async`.
- **Siguen pasando:** dos límites declarados que no son hallazgos (el *grinding* de la semilla y la separación de dominios) y la prueba de equivalencia B08.

## 3. Bloque 2 — arquitectura

Documentación: [ADR-F4-001](../f4/adr-f4-001-nucleo-puro-y-puertos.md), [contrato asíncrono](../f4/contrato-dossier-store.md) y [especificación del adaptador D1 para H37](../f4/especificacion-adaptador-d1-h37.md).

- **Núcleo puro** (`scripts/clinics/dossier/core.ts`): sin E/S, reloj, azar ni adaptadores. Produce `Plan {value, head, writes}`. La prueba «Núcleo puro» analiza sus importaciones y su código y comprueba que los planes no mutan la entrada.
- **Puertos** (`ports.ts`): `TrustedClock`, `IntegrityPort`, `ProtectionRegistry`, `AuditSink` y `DossierStorage`, con `commit` atómico bajo `expectedVersion` y `expectedRevision` por escritura.
- **Servicio único** (`service.ts`): implementa `DossierStore` (asíncrono) con CAS y hasta 16 reintentos. El adaptador simulado y el futuro adaptador D1 comparten las reglas; no hay duplicación.
- **Adaptador simulado** (`simulated.ts`): reloj atestiguado por el llamador (solo el editor), HMAC de fixture, registro en memoria y almacenamiento con CAS. Lleva ganchos de prueba para intercalar confirmaciones y manipular filas.
- **Precondiciones para D1:**
  - cada expediente tiene `revision`;
  - una aprobación en un expediente ligado a snapshot exige `expectedRevision` (`precondition_required` o `revision_conflict`);
  - la propuesta lleva `dossierRevision`.
- **Registro de protecciones y retiros (O-1):** la corrida debe coincidir con el registro (`protection_mismatch`, `retirement_mismatch`); los retiros del registro invalidan aprobaciones; aprobar un valor retirado da `value_retired`.
- **Puente editorial asíncrono** (`editorial-bridge.ts`): una sola `editorialView` consistente por propuesta.
- **No implementado, por encargo:** el adaptador D1 y el adaptador Git.

## 4. Bloque 3 — fronteras

- `scripts/admin/check-engine-boundary.mjs`, en CI como `check:engine-boundary` y `check:engine-bundle`:
  - **modo fuentes:** grafo transitivo desde `src/**` y `astro.config.*` (`import`, `export from`, efecto lateral, `import()`, `require`, `import.meta.glob` y rutas absolutas). Falla si alcanza `scripts/`, `tests/` o `docs/`, si una importación relativa no resuelve o si un dinámico o glob no es literal. Árbol real: **PASS** (87 entradas, 90 módulos alcanzables);
  - **modo bundle:** marcadores derivados automáticamente del motor (etiquetas `vet24:` y códigos fijos), menos los literales que el runtime contiene legítimamente. `dist/`: **PASS** (324 archivos, 177 marcadores).
- **Controles negativos** (`tests/unit/h36-frontera-motor.test.ts`, 19 pruebas): 15 fixtures que deben fallar, cada una por su motivo. Además, la reproducción de H35 O-3: una importación inyectada en `src/lib/schedule.ts` sobre una copia del árbol real **pasa** el control viejo (`check-runtime-boundary`) y **falla** el nuevo.
- **Invariantes:**
  - `authorization: 'not_granted'` en toda propuesta;
  - escritor legacy retirado (410, sin cambios);
  - sin `[triggers]` en `wrangler.toml` y sin `scheduled` en `src/worker.ts` (dry-run sin crons).
  - No hay cambios en `src/`, `public/`, `astro.config.mjs` ni `wrangler.toml` respecto de `3408fe2`.

## 5. Bloque 4 — campaña de mutación H36

`docs/admin/auditorias/h36-mutacion.mjs`: la campaña H34 (`h34-mutacion.mjs` se conserva) adaptada a `core.ts`, `service.ts` y `simulated.ts`, y ampliada con las guardas nuevas.

Mantiene las mismas reglas: cada mutante debe aplicar exactamente una vez, se restaura siempre y con `--full-on-survivor` un superviviente se reintenta contra toda la suite.

| Grupo | Guardas | Mutantes |
| --- | --- | --- |
| H34 heredados | H33-01…H33-09 y Bloque 1 | 53 (M, B, I, C, F, S, H, SC y P; K01–K05 y S12 de H34 se sustituyen; total 120) |
| H35-02 | reloj aceptado y atestiguado, rechazo sin efectos | K01–K07 (K06 reintroduce el defecto exacto) |
| H35-03 | `complete`, reserva, saturación, orden, omisión de candidatos sin espacio | X01–X09 |
| H35-04 | sellos, `keyId`, `mac`, retroceso | V01–V08 |
| F4.0 | revisión, precondición, CAS, unicidad de `slug`, reintentos, versión | R01–R08 |
| O-1 | registro de protecciones y retiros | O01–O06 |
| H35-01 | vínculo pool↔catálogo, exclusiones, deriva | PB01–PB08 |
| H35-05 | familia Google | G01–G06 |
| O-3 | gate de frontera | BD01–BD15 |

**Resultado final** (`h36-mutacion-resultado.json`; SHA de código `228d782`, Node 24.23.0, `--full-on-survivor`, en dos mitades paralelas con `--only` sobre worktrees aislados que quedaron limpios):

| Total | Muertos | Equivalentes | Supervivientes | Sin aplicar |
| --- | --- | --- | --- | --- |
| **120** | **118** | **2** (B08, K02) | **0** | **0** |

- **B08** (heredado de H34): `canonicalFieldValue` y `split` ya devuelven `false`.
- **K02**: `admitClock` exige `t ≥ lastTime` antes de `assertLive`. Por eso «vencido en el reloj aceptado» implica «vencido en `t`», y la comprobación siguiente lanza el mismo `dossier_expired`. La irreversibilidad la sostiene la monotonía, y la mata K04.

**Pasadas intermedias** (con `--full-on-survivor`, antes de las correcciones finales). Las primeras pasadas dejaron **13 supervivientes no equivalentes**: F09, K07, X02, X05, X06, X08, V05, R04, O06, PB06, BD10, BD13 y BD15. K02 se analizó y se declaró equivalente. Cada superviviente se trató con una prueba nueva, y dos de ellos revelaron defectos que se corrigieron en el código:

| Superviviente | Qué revelaba | Respuesta |
| --- | --- | --- |
| F09 | El filtro de sedes de ajuste en `poolCommitment` no estaba probado | Prueba: el pool y el catálogo comprometidos son independientes de las sedes de ajuste |
| K07 | Reloj anterior a la apertura con un reloj sin atestación | Prueba con `attestingRoles: []` |
| X02 | La propuesta daba un motivo engañoso en un expediente saturado | Prueba del motivo `dossier_saturated` |
| X05 | Valor retirado no representable | Prueba: `complete:false` |
| **X06, X08** | **Defecto real (H35-03 residual):** una corrida sin espacio se rechazaba entera y **descartaba su hallazgo**, así que la aprobación sobrevivía | **Corrección:** se omiten candidatos (`skippedCapacity`) y nunca hallazgos; mutante nuevo X09 |
| V05 | Rotación de clave: la misma clave con otro `keyId` | Prueba de restauración rechazada |
| R04 | CAS de versión de cabecera entre expedientes distintos | Prueba: ids globales únicos y contadores exactos |
| **O06** | **Defecto real (O-1 residual):** sin base declarada, el registro no se consultaba | **Corrección:** falla cerrado (`baseline_unverified`) |
| PB06 | El verificador debe no fiarse de la coherencia del congelador | Prueba: un manifiesto incoherente, re-firmado con la clave, no verifica |
| BD10, BD13, BD15 | Transitividad fuera de `src/`, motor sin marcadores, glob con lista | Tres controles negativos nuevos |

Registros de las pasadas: no se versionan, solo el resultado final.

**Límite (H35 O-4):** la campaña solo mata guardas que **existen**. «0 supervivientes» no prueba que no falte otra guarda.

## 6. Validación (Node 24.23.0)

| Comprobación | Resultado |
| --- | --- |
| Unitarias (`node --test tests/unit/*.test.ts`) | **694/694**: 645 de la base, todas conservadas y adaptadas a `async`; 27 en `h36-f4-0` y 22 en `h36-frontera-motor` |
| Worker (`test:admin:worker`, tras `build:no-shorten`) | 5/5 |
| `npm run check` (`astro check` y `tsc --noEmit`) | 0 errores, 0 avisos |
| `build:no-shorten` y `agent-markdown.mjs` | correctos |
| `check:runtime-boundary` / `check:runtime-bundle` | PASS (291 archivos) / PASS (40 archivos) |
| `check:engine-boundary` / `check:engine-bundle` | PASS (87 entradas, 90 módulos) / PASS (324 archivos, 177 marcadores) |
| `types:worker` y `git diff --exit-code worker-configuration.d.ts` | sin diferencias |
| `deploy:dry-run` | correcto; sin triggers (los chunks `cron-check-links` son la ruta HTTP retirada con 410) |
| CLI de catálogo de CI (`audit-catalog`, `plan-format`, `debt-candidates`, `plan-url-normalization`, `verify-url-normalization`, `check-sidecar-migration`, `prepare-p1`) | todos con salida 0 |
| Simulación (`research-simulate --synthetic`) | 32/32 casos, aceptación `passed` |
| Ensayo integral (`research-rehearse --synthetic`) | aceptación `pass`; congelación v4 `ok`, `selection: derived`, `poolBinding: catalog` |
| E2E local (Playwright 1.60 con el Chromium preinstalado vía `executablePath`, configuración temporal fuera del repo) | **104 pasan, 11 omitidas, 11 fallan.** Las 11 son pruebas del mapa: Leaflet se carga de `cdn.jsdelivr.net` y el proxy de este entorno lo rechaza (403, comprobado). El runtime no tiene cambios respecto de `3408fe2`. **CI cubre E2E con red** (§1). |
| Campaña de mutación | 120 / 118 muertos / 2 equivalentes / **0 supervivientes** |
| Sondas H35 originales contra el árbol final | 3/15 (ver §2) |
| **CI oficial** | [47760980532](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47760980532) en `5de7cfd`: **success**, todos los pasos incluidos E2E con red. CI previas: `caff52d` y `f94c01f`, ambas success |

## 7. Garantías simuladas frente a garantías reales

| Garantía | Demostrada aquí | Requiere autoridad real (no existe) |
| --- | --- | --- |
| Rechazo sin efectos persistibles | sí, en memoria, comparando byte a byte | paridad sobre D1 (H37) |
| Vencimiento irreversible | sí, con reloj atestiguado por el rol editor del fixture | **reloj de servidor**; el rol del llamador no es autoridad |
| Integridad en reposo y en la exportación | sí, con HMAC y **clave de fixture pública** | **clave secreta real**, custodia y rotación |
| Detección de retroceso | solo con una referencia externa aportada por el llamador | **referencia de confianza externa** al almacén. Sin ella, un retroceso completo del almacenamiento **no** se detecta, y este informe no afirma lo contrario. |
| Protecciones y retiros | sí, con registro en memoria | **registro persistente autenticado** (0003 cubre solo retiros por hash; faltan protecciones) |
| Concurrencia y atomicidad | sí, con CAS en memoria y confirmaciones intercaladas | transacción D1; la atomicidad de `db.batch` no se observó |
| Roles | rol aportado por el llamador del fixture | identidad autenticada y roles del servidor |
| Selección de evaluación | pool = catálogo elegible − exclusiones autorizadas | sello temporal o baliza para la semilla y el orden de compromiso; custodia de la clave |
| Frontera motor→runtime | grafo de importaciones y marcadores | — (control estático; no detecta código copiado a mano en `src/`) |

## 8. Pendiente y fuera de alcance

- **H37:** adaptador D1 en Miniflare según la especificación, paridad de pruebas y campaña sobre los dos almacenes, reloj de servidor y origen de las protecciones.
- **Después:** adaptador Git de fixtures. F5, la muestra real, el piloto y la publicación siguen en **NO-GO**.
- **O-2** (eco de la base contra la base con la que el motor decidió): sin cambio, asumible mientras `engine` sea de confianza.
- **H-11: abierta.** F4.0 no cierra ninguna puerta. Hace falta una auditoría independiente de F4 antes de F5.

## 9. Sin verificar

- E2E local sin red externa: 11 pruebas del mapa fallan por el proxy del entorno. En CI pasan (§1).
- D1 remota, Cloudflare y producción: no se tocaron.
- El comportamiento de `db.batch` en D1 real.
- Que la lista de denegación de enlaces sea exhaustiva (no lo pretende).
- La fusión real de #65 en GitHub: no se hizo. La integración es local, por avance rápido.
