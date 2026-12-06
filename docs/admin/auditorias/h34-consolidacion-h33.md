# H34 · Corrección integral de H33 y reconciliación con `main`

Implementador, 2026-12-06. **No es una auditoría independiente.** No se fusionó ni se desplegó nada. No se tocaron `main`, la rama de #63, fichas, producción, Cloudflare, D1 remota ni Linkzip, y no hubo adquisiciones reales. **H-11 sigue abierta.**

## 1. Referencias y SHA

| Qué | SHA |
| --- | --- |
| Candidato auditado (#63) | `972fc95c01e577108c6211aa1906fa07fa15cff6` |
| `main` (incluye #64) | `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4` |
| Auditoría H33 | `535aeedf89bdf0e441eeea62572e07716ce9372a` |
| **Integración** (merge de `main`, commit propio y revisable) | `2359dd1` |
| Evidencia H33 copiada sin cambios | `49c9814` |
| Correcciones H33-01…H33-08 | `b83492c` |
| Campaña de mutación y regresiones de supervivientes | `119fac1` (último SHA de código) |
| **SHA final** | el commit de este informe (solo documentación sobre `119fac1`); ver §6 |

Ramas: `fix/h34-consolidacion-h33` (de trabajo) y `claude/h34-consolidacion-h33-zgcica` (espejo exigido por el entorno). Borrador #65 hacia `feat/motor-fichas-integracion-p1` **solo para obtener CI**: la rama no dispara el workflow por sí sola. No fusionar.

## 2. Bloque 1 — integración

1. **Línea base reproducida.** En 972fc95, los 8 contraejemplos de H33 pasan: 8/8, los defectos existen.
2. **Merge, no rebase** (`2359dd1`), sin reaplicar el parche de H33, que solo se usó como referencia. Conflictos y resolución:

| Archivo | Resolución |
| --- | --- |
| `src/lib/admin/api.ts` | `proposal()` y `retryOperation()` del lado de la rama: 410 `LEGACY_PROPOSALS_RETIRED`, sin leer el cuerpo ni tocar D1 o GitHub. Se quitan las importaciones de `proposalStatements` y `retryProposalStatements`. |
| `src/lib/admin/reservation.ts` | Versión de `main`, intacta. Reportes PATCH y avisos siguen usando la reserva. |
| `src/lib/turnstile.ts` | Temporizador con `redirect: "manual"`. La prueba es la **unión** de ambos lados: +2 pruebas frente a la resolución de H33. |
| `tests/unit/proposal-runner.test.ts` | Lado de la rama: pruebas de retiro. |
| `tests/integration/admin-worker.test.mjs` | Bloque de la rama más las pruebas de `main` desde «The same for report PATCH and for overrides». Se omiten las aserciones de `main` sobre `POST /clinic-proposals/` → 202: ese camino responde 410 en el candidato. |
| `docs/seguridad-aplicada.md` | Unión, sin las líneas obsoletas de `main` sobre el cron. |
| `wrangler.toml`, `src/worker.ts` | Sin `[triggers]` ni `scheduled`. |

3. **Garantías de #64 conservadas:** `reservation.ts` y sus pruebas, la identidad solo por JWT, los límites de `report-incorrect` y Turnstile con `hostname`, tiempo máximo y `redirect: "manual"`. La prueba «orden en los manejadores» (`admin-reservation-keys.test.ts`) afirma ahora que los manejadores retirados no llaman a `reserveRequest(`, `replayFirst(`, `verifyGithubSource(` ni `request.json(`. También afirma que `api.ts` ya no importa `proposalStatements` ni `retryProposalStatements`.
4. **Cron y `scheduled` de `main`.** `main` define `crons = ["* * * * *"]`, y su `scheduled()` solo llama a `runProposalRunner`, que solo lee y escribe `clinic_proposals` y llama a la API de GitHub. Ninguna otra función depende de ellos: `/api/cron-check-links` es una ruta HTTP retirada (410), no un cron. En el candidato, `runProposalRunner` es un stub inerte; pruebas: «retired writer never reads env or calls fetch» y «Worker does not import or schedule the legacy writer and cron is removed». **Consecuencia:** fusionar el candidato retiraría el cron de `main`.
5. **Provincias:** fuente única `src/lib/provinces.ts`. `PROVINCES` en `scripts/clinics/field-values.ts` y `MIRROR_PROVINCES` en `src/lib/agent-markdown.ts` derivan de `publishedProvinces`. Prueba: «H34 provincias: una sola fuente…» y el mutante P01.
6. **Inventario de pruebas.** Recuentos de `node --test`:

| Árbol | Unitarias | Worker |
| --- | --- | --- |
| `main` c482c8d | 191 | 4 |
| 972fc95 | 575 | 4 |
| Integración experimental de H33 | 619 | 5 |
| Merge `2359dd1` | 621 (+2 de la unión de Turnstile frente a 619) | 5 |
| Final `119fac1` | **645** (+23 en `h34-correcciones`, +1 en `clinic-acquisition`) | 5 |

Unión por nombre, contando suites (`main` ∪ 972fc95 frente a la cabeza): **faltan 9 nombres, todos de `main`, y todos justificados.**

   - Siete son pruebas del ejecutor legacy en `main`: «la migración del runner…», «el claim usa CAS…», «la propuesta HTTP conserva idempotencia…», «status 429», «status 503», «runProposalRunner aplica 0002…» y «scheduled delega el trabajo al runner…». Prueban código que el candidato retiró antes de 972fc95; tampoco estaban en 972fc95. Las sustituyen las 5 pruebas de retiro.
   - Dos se renombraron en la rama **antes** de 972fc95, y `main` no las tocó desde la base común `d48cef6`:
     - «nueva ficha usa capacidades triestado y bloquea unknown» pasó a «borrador de nueva ficha conserva capacidades triestado sin envío».
     - «run_worker_first cubre solo las familias HTML contractuales» pasó a «…las familias HTML y API contractuales».
   - Ninguna prueba de 972fc95 desaparece.

## 3. Bloque 2 — matriz de cierre de los hallazgos

«Antes» es la ejecución de `h33-contraejemplos.test.ts` con `PR63=<worktree de 972fc95>`. «Después» es la misma prueba sobre la cabeza, más las regresiones de `tests/unit/h34-correcciones.test.ts`.

| Hallazgo | Prioridad | Antes | Corrección | Después | Estado |
| --- | --- | --- | --- | --- | --- |
| H33-01 · línea base no ligada a los bytes | P1 | pasa (defecto) | `editorial-baseline.ts` deriva los valores vigentes de los bytes del snapshot: comprueba el SHA del blob, inspecciona la ficha y exige el mismo slug. En un expediente ligado, la ingesta exige `verification {source, baseline}`, una base por cada campo con candidato o hallazgo, y la igualdad exacta o canónica con los bytes. Una aprobación vigente igual al valor actual exige `protected:true`. Errores: `baseline_unverified` y `baseline_mismatch`. | falla (`baseline_unverified`); regresiones con bytes auténticos | **Cerrado** |
| H33-02a · retiro sin candidato invisible | P2 | pasa | Nueva entrada de expediente `finding {field, reason, values}` (`retired_link`, `retired_value`, `shortener_review_required`). `editorFindings()` solo es accesible al editor. Cobertura esquema 2 con el resultado `negativeFindings` y sus motivos; dejan de contarse como abstención `other`. | falla | **Cerrado** |
| H33-02b · aprobación sobrevive a evidencia negativa | P1 | pasa | `candidateStates()`: un hallazgo **posterior** sobre un valor equivalente del **mismo campo** pasa la aprobación a `invalidated`. El historial y las revocaciones quedan intactos; una nueva decisión humana puede reaprobar. `proposeLinkChange` devuelve `blocked: approval_invalidated`. | falla | **Cerrado** |
| H33-03 · reloj envenenado | P2 | pasa | El reloj solo avanza al **terminar con éxito** una operación. Los permisos y la validación se comprueban antes del reloj y de `live()`. Un vencimiento observado es irreversible (`expiredSeen`), sin mover el reloj. | falla | **Cerrado** |
| H33-04 · muestra escogida a mano verifica | P1 | pasa | Manifiesto v3 (los v1 y v2 se rechazan): separación de dominios para semilla, pool, ranking, referencia, referencia pública y manifiesto; compromiso del pool (slug y estrato de los elegibles); `committedPool` opcional en la congelación. `verifyFreeze(..., evidence {seed, pool})` **re-deriva** la selección. Sin evidencia: `selection_unverified`; con ella, `seed_mismatch`, `pool_mismatch` o `selection_mismatch`. Clave de exactamente 32 bytes con al menos 16 valores de byte distintos. Salida `selection: derived/unverified` y `entropy: 'not_demonstrated'`; `seedSource: 'caller_supplied_unverified'`. | falla (`invalid_key`; con clave válida, `pool_mismatch` o `selection_mismatch`) | **Cerrado en lo verificable.** La integridad criptográfica no se presenta como honestidad de la selección: la entropía de la semilla y el compromiso **previo** del pool necesitan un proceso y una custodia externos (ver §7). |
| H33-05 · puerta de enlaces solo sintáctica | P2 | pasa | `link-semantic-gate.ts`, aplicado por campo en la entrada del expediente. Rechaza mensajería, documentos y archivos, mapas, otra plataforma, publicaciones (no perfiles), teléfonos y correos en la ruta, y marcadores privados. | falla (0 de 6 aceptados) | **Cerrado como filtro.** Es una lista de denegación, no una prueba semántica: la revisión humana sigue siendo la puerta obligatoria; hay una prueba de que una URL aceptada sigue exigiendo decisión. |
| H33-06 · nodo híbrido entre sedes | P3 | (no tenía contraejemplo ejecutable) | Abstención (`identity_unresolved`, `targetPhoneConcern: unresolved`) cuando otro nodo del mismo documento resuelve a **otra** sede del catálogo y comparte teléfono, perfil social, contacto extra o un punto cercano. No se inventan atributos de catálogo. | regresión y control multisede en ambos órdenes | **Delimitado.** Solo detecta lo que el propio documento contradice. |
| H33-07 · retiro de horario sin normalizar | P3 | pasa | `normalizedDay` (vía `daySchema`) en ambos lados de la comparación. | falla (`retired_value`) | **Cerrado** |
| H33-08 · revisión de horario aplicada sobre otra base | P2 | pasa | `ScheduleReview.baselineDigest`, un sha256 con dominio de la base normalizada. `previewAcceptedCandidates` rechaza con `baseline_mismatch` si el digest no coincide o si el `current` del día o de la excepción difiere. | falla (`baseline_mismatch`) | **Cerrado** |
| H33-09 · huecos de prueba | P3 | M07, M11 y M15 sobreviven; M08 sin evaluar | Pruebas M07 (cobertura de una corrida interrumpida con candidato web), M11 (ingesta interrumpida sin escrituras) y M15 (vector conocido de las etiquetas de dominio). | M07, M11, M15 y M15b muertos | **Cerrado.** M08: su definición no se conserva en H33 (solo «el patrón no aplicó»), así que no es reproducible; se declara **no aplicable**. La campaña H34 lo sustituye exigiendo que cada mutante aplique exactamente una vez. |

Los contraejemplos de H33 se conservan **sin cambios** como evidencia histórica en `docs/admin/auditorias/h33-contraejemplos.test.ts`. Ahora fallan 8/8: H33-01, 02a y 02b con `baseline_unverified`, porque no aportan bytes; H33-04 con `invalid_key`, porque usa una clave `fill(7)`; el resto, por aserción.

**Cambios en pruebas existentes** (justificados por las correcciones):

- `h31-fixture`: la base coincide con los bytes (teléfono, provincia y ubicación).
- Las ingestas ligadas pasan `clinicBytes`.
- `h32-identidad`: `invalid_clock` pasa a `dossier_expired`, porque el permiso y el vencimiento ahora preceden al reloj.
- `h29-schedule`: la vista previa usa la base protegida.
- `h30-congelacion`: evidencia `{seed, pool}` y claves derivadas no degeneradas.
- `clinic-acquisition` y `synthetic-simulation`: el nodo B lleva sus propias señales; nueva prueba de abstención por señal duplicada.

## 4. Campaña de mutación H34

Se ejecuta con `node docs/admin/auditorias/h34-mutacion.mjs <worktree> --full-on-survivor`:

- 59 sustituciones literales; cada una debe aplicar **exactamente una vez** o la campaña falla.
- Cada mutante corre sus pruebas objetivo; si sobrevive, se reintenta contra la suite unitaria completa.
- Los mutantes cubren:
  - H33-01: B01–B09.
  - H33-02b: I01–I07.
  - H33-02a: C01–C02.
  - H33-03: K01–K05.
  - H33-04: F01–F11.
  - H33-05: S01–S12.
  - H33-06: H01–H04.
  - H33-07 y 08: SC01–SC04.
  - M07, M11, M15 y M15b.
  - Provincias: P01.

| Pasada | Muertos | Equivalentes | Supervivientes |
| --- | --- | --- | --- |
| 1 (`b83492c`) | 49 | — | 10: B06, B07, B08, B09, I04, C02, F11, S02, S09, SC04 |
| 2 (`119fac1`) | **58** | **1** (B08) | **0** |

Las pruebas añadidas en `119fac1` corresponden a los supervivientes de la primera pasada:

- B06: bytes auténticos de otra sede bajo el slug del snapshot.
- B07: la longitud también se compara.
- B09: ingesta directa sin verificación, o con una verificación no plana.
- I04: el hallazgo debe ser del mismo campo.
- C02: un acortador vigente es un hallazgo con su propio motivo.
- F11: el compromiso incluye el estrato.
- S02: correo en la ruta.
- S09: marcador privado.
- SC04: `current` de una excepción manipulado.

**B08 es equivalente.** Quitar `if(!declared||!actual)return false` no cambia el resultado: `canonicalFieldValue` devuelve `null` para un valor vacío o en blanco, y `''.split(',')` no produce dos coordenadas. La guarda se mantiene por claridad.

El resultado JSON (`h34-mutacion-resultado.json`) se escribe en el worktree de la campaña; no se versiona.

## 5. Bloque 3 — validación

| Comprobación | Node 24.22.3 | Node 22.23.5 |
| --- | --- | --- |
| Unitarias | **645/645** | **645/645** |
| Worker (`test:admin:worker`) | 5/5 | 5/5 |
| E2E (Playwright, Chromium) | **115 pasan**, 0 fallos | — |
| `npm run check` | 0 errores (48 avisos informativos) | — |
| `build:no-shorten` y `agent-markdown.mjs` | correctos | — |
| `check:runtime-boundary` y `check:runtime-bundle` | PASS | — |
| `types:worker` y `git diff --exit-code worker-configuration.d.ts` | sin diferencia | — |
| `deploy:dry-run` | correcto | — |
| `audit-catalog`, `plan-format`, `debt-candidates`, `plan-url-normalization`, `verify-url-normalization`, `check-sidecar-migration`, `prepare-p1` | correctos | — |
| Aceptación sintética (`research-simulate --synthetic`) | correcta | **byte a byte idéntica** a Node 24 |
| Ensayo integral (`research-rehearse --synthetic`; congelación verificada con `selection: derived`) | correcto | **idéntico** a Node 24 |
| Campaña de mutación | 0 supervivientes no equivalentes | — |

**Node 22 frente a Node 24.** No hay diferencias funcionales: los mismos 645 resultados y las mismas salidas sintéticas. Las únicas diferencias son de entorno:

- `node --test` usa el reporter TAP en Node 22 sin TTY y `spec` en Node 24 (cosmético).
- E2E local necesitó dos ajustes que **no se versionan**:
  - Ejecutar `astro preview` sin las variables de agente (`CLAUDECODE`, `AI_AGENT`). Con ellas, Astro 7 lo lanza en segundo plano y el `webServer` de Playwright lo da por terminado.
  - Lanzar la Chromium preinstalada (1243), porque la versión fijada del proyecto busca `chromium_headless_shell-1223`.

  El CI no tiene ninguno de los dos problemas.

## 6. CI oficial

Workflow «Stack verification» sobre el borrador #65:

| SHA | Ejecución | Resultado |
| --- | --- | --- |
| `119fac1` (último código) | [47613530316](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47613530316), Node 24 | **success**: unitarias 645/645, Worker 5/5, E2E 115 pasan (11 omitidas), build, frontera, tipos, CLI de catálogo, simulación, ensayo y dry-run correctos |

Al subir este informe, el workflow se ejecuta de nuevo sobre el SHA final (solo documentación); su resultado se informa en el borrador #65.

## 7. Riesgos residuales

1. **Selección de la muestra (H33-04):** el verificador demuestra que el manifiesto corresponde a `(semilla, pool)`, no que la semilla fuera impredecible ni que el pool se comprometiera **antes** de conocerla. Hace falta un proceso con sello temporal o tercero, y una clave custodiada fuera del repositorio. Hoy la semilla es `caller_supplied_unverified`.
2. **Filtro semántico de enlaces (H33-05):** es una lista de denegación; un perfil personal o de otro negocio con URL «limpia» pasa. Lo cubre solo la revisión humana (H-11 #2).
3. **Abstención por nodo híbrido (H33-06):** puede perder candidatos legítimos cuando varias sedes comparten de verdad una central telefónica o un perfil. Se prefiere la abstención al cruce. Sin catálogo con señales secundarias, no se puede hacer mejor.
4. **Expediente:**
   - El almacén sigue simulado y su hash de integridad no lleva clave (v2).
   - `expiredSeen` vive en memoria; la irreversibilidad entre reinicios depende de que `serialize` y `purge` traten el expediente como vencido (lo hacen) y de un reloj real.
   - Los hallazgos guardan valores retirados en el expediente privado.
5. **Línea base:** la verificación cubre los 11 campos de ficha. Los horarios se ligan por digest en la revisión, no en la ingesta del expediente, que hoy no ingiere horarios.
6. **Cron:** fusionar el candidato a `main` retira el cron de un minuto. Es el efecto buscado (H-11 #10), pero no se ha observado en Cloudflare.
7. **Inventario legacy:** las filas de `clinic_proposals` en D1 real siguen sin inventariar ni decidir.

## 8. Puertas H-11 (11)

| # | Puerta | Estado tras H34 |
| --- | --- | --- |
| 1 | Marcadores privados en cada superficie | Cubierta en simulación; la puerta de enlaces ya es semántica por campo (lista de denegación, con marcadores privados). Faltan sidecar, reintento y datos históricos. |
| 2 | Revisión independiente de autoridad y semántica | **Pendiente.** |
| 3 | Revocación integrada, CAS/lease | **Parcial.** La invalidación por evidencia negativa posterior está hecha en simulación; falta integrarla con D1, Git y CAS. |
| 4 | Migración, retención, roles, exposición | **Parcial.** Reloj corregido (H33-03); hash sin clave, roles y almacenamiento reales pendientes. |
| 5 | No publicar P1 real antes de completar H-11 | **Respetada.** |
| 6 | Vía legacy cerrada | **Cerrada en el candidato integrado** (también tras traer `main`). `main` la mantiene hasta fusionar; falta el inventario de filas legacy. |
| 7 | Outbox privado distinto de `clinic_proposals` | Solo simulación local. |
| 8 | Gate de publicación sobre base y head | **No implementado.** Su precondición H33-01 (base ligada a bytes) ya se cumple. |
| 9 | Ejecutor aislado con Git mínimo | **No implementado.** |
| 10 | Sin cron de producción con ruta alternativa | **Cumplida en el candidato integrado.** `main` conserva `* * * * *` hasta fusionar. |
| 11 | Auditoría independiente del camino completo | **Pendiente.** H34 la hace el implementador. |

**Ninguna puerta se cierra con H34. H-11 sigue abierta.**

## 9. Inventario de funcionalidad pendiente (actualizado)

1. Adquisición real: horarios ambiguos reales, ritmo y cortesía reales, consentimiento y atribución de fuentes.
2. Muestra de evaluación real:
   - definición de «marca histórica» y snapshot revisado;
   - **proceso de compromiso previo del pool y de la semilla** (nuevo, a raíz de H33-04);
   - clave de 32 bytes custodiada fuera del repositorio.
3. Expediente privado real: tabla D1 privada (migración nueva, no aplicada), retención y respaldos, roles reales, cifrado, hash con clave y persistencia de `expiredSeen`.
4. Adaptador Git: objetos → ref → PR borrador con acceso mínimo, reconciliación D1↔Git, CAS/lease y revocación integrada, **incluida la invalidación por hallazgos** (H33-02b).
5. Gate de publicación sobre base y head actuales. El puente sigue devolviendo `authorization: 'not_granted'`.
6. Ejecutor de salida aislado y verificación de privacidad antes de cualquier POST a Git.
7. Permiso `publish_links` asignado; outbox, aprobación y diario aplicados en remoto (migraciones 0003–0008, hoy solo simulación).
8. Inventario y decisión humana sobre las filas legacy de `clinic_proposals`.
9. Proyección de sidecar y migración de datos históricos.
10. Ubicación confirmada (`clinic_confirmed`, `operator_pin`): requiere un humano.
11. Evaluación real: `verifiedFacts` y la precisión y el recobrado siguen `not_evaluated`.
12. ~~Correcciones H33-01…H33-09~~: hechas en H34, salvo los límites explícitos de H33-04, 05 y 06.
13. Ingesta de horarios en el expediente con la misma verificación de base (hoy solo existe la revisión ligada por digest).

## 10. Recomendación para F4 y F5

**F4 — Infraestructura sin datos reales: empezar, con alcance cerrado.** Las precondiciones de código que H33 ponía (base ligada a bytes, invalidación, reloj, selección re-derivable) están cubiertas y mutadas. Propuesta concreta, en una rama nueva desde el SHA final de H34:

1. Implementar el almacén del expediente sobre **D1 local o Miniflare** con una migración nueva no aplicada en remoto, detrás de la misma interfaz `DossierStore`:
   - hash de integridad con clave (HMAC, clave de fixture);
   - `expiredSeen` persistido;
   - retención y purga.
2. Ejecutar **las mismas pruebas H31–H34 y la campaña `h34-mutacion.mjs`** contra los dos almacenes, simulado y D1. Criterio de salida: paridad 100 % y 0 supervivientes.
3. Adaptador Git contra un **repositorio de fixtures desechable**, nunca Vet24 real, con CAS/lease y una revocación que incluya la invalidación por hallazgos.
4. Entregarlo a una auditoría independiente antes de F5.

Fuera de F4: claves reales, D1 remota, publicaciones, adquisiciones reales.

**F5 — Gate y ejecutor: no empezar código todavía.** Primero hacen falta tres decisiones del dueño:

- quién ostenta `publish_links`;
- dónde se custodian la clave de congelación y la de integridad;
- el proceso de compromiso previo de pool y semilla.

Además, hace falta la revisión independiente de H-11 #2. Con eso, F5 debe empezar por un ADR del gate sobre base y head y del ejecutor aislado, revisado de forma independiente. El código del gate, en modo inactivo, viene después. Ninguna fase habilita por sí sola adquisiciones ni publicación reales.
