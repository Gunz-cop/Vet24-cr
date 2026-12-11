# H40 · Implementación local de la continuidad integral F4

**Estado:** implementado en fixture local; **H40.1 (cierre técnico):** CI oficial en Linux aprobada, campaña de mutación con cero supervivientes no equivalentes y riesgos residuales documentados. **Pendiente de revisión independiente (H41).** No cierra H-11, no acepta F4 y no inicia F5. `authorization: not_granted` en toda respuesta del coordinador. 2026-12-07 (H40) · 2026-12-08 (H40.1).

> **Nota H41 (2026-12-10).** La revisión independiente parcial reprodujo dos P1: el despacho único falla si se pierden base y testigo, y la cuarentena falla si no se persisten ni la marca ni la compensación. Los cierres de H39-03 y H39-04 (§3 y §6) quedan **reabiertos**, y las equivalencias BK-04 y CN-03 (§5), refutadas. H42.1 propone la corrección en otra rama, sin revisar todavía: [informe H42.1](../h42/informe-h42-1.md). Estado vigente: [consolidación H41](../h41/consolidacion-h41.md).

**Rama:** `fix/h40-f4-continuidad-invariantes`, creada desde la evidencia H39 `0a2107b482069ec54a9813549a3375312d6fbe87` con el commit documental de `design/h40-continuidad-f4` (`b6ad9de6042772e8de2e2ded04dfb21fb0389471`) incorporado por cherry-pick (`764cafd`). Commit de implementación: `0650e0d`; candidato H40 `c0821cc`. H40.1 añade `cb5cf77` (CI), `c56a7ac`, `82ebaea` y `1efbab1` (regresiones y campaña de mutación) y el commit documental que contiene este informe. El SHA final se comunica aparte (un archivo no puede contener el SHA de su propio commit). La rama está publicada (autorización H40.1, solo esta rama); sin PR, sin fusión, sin despliegue, sin D1 remota.

**Entorno:** Windows 11, Node v24.23.0 (portátil), npm 11.21.3, git 2.54.0.windows.1, Miniflare 5.20260903.0-alpha, Playwright Chromium local.

## 1. R0: línea base H39

`bash docs/admin/auditorias/h40/reproducir-h39.sh` sobre el candidato `9e27e5a` y la evidencia `0a2107b` en worktrees desechables (ya eliminados): **9 tests, 9 pass, 0 fail, 0 skipped, 0 todo**, 125,8 s. Los PASS de S01–S05 y S09 reproducen los defectos; no son cierres H40. Logs conservados fuera del repositorio.

Los 21 archivos de evidencia H39 no cambian: `git diff 0a2107b -- docs/admin/auditorias/h39*` vacío. Tampoco cambian `src/`, `public/`, `migrations/`, `wrangler.toml`, `.github/` ni `worker-configuration.d.ts`.

## 2. Cambios

| Archivo | Cambio |
| --- | --- |
| `scripts/clinics/dossier/continuity.ts` (nuevo) | Unidad de continuidad, testigo en memoria, protocolo de transición, lectura comparada, sobre integral, restauración, coordinación de escrituras (`continuityDatabase`). |
| `scripts/clinics/dossier/migrations/0011_fixture_continuity.sql` (nuevo) | `dossier_continuity`, `dossier_continuity_guard`, `dossier_registry_transitions`, `dossier_documental_restore`. Solo local, fuera de `migrations/`. |
| `core.ts` | `supersedes` generado por el núcleo, binding v2, `assertSingleApproval`, validación semántica del respaldo, códigos de continuidad, dominio `continuity`. |
| `service.ts` | Proyección negada tras restauración documental; los rechazos de continuidad conservan su código (no `commit_outcome_unknown`). |
| `d1.ts` | `d1Registry.set` con CAS + id de transición; D15 por índice de la cabecera; `fullCommitLog`; marca documental; servicio de continuidad. |
| `git-reconciliation.ts` | Solo sobre `ContinuityStore`; asociación desde la fila reservada; derecho de despacho de un uso; negativos pegajosos. |
| `simulated.ts` | Restauración documental marcada. |
| Pruebas | `tests/unit/h40-continuidad.test.ts` (nuevo; 16 pruebas en H40, 23 tras H40.1: W01, E04, G04, C11, K01, K02, K03). Preparación de fixtures adaptada en `h32`, `h34` y `h38` (oráculos H38 intactos). |
| Documentos | [ADR-F4-004 §11–§12](../../f4/adr-f4-004-continuidad-integral.md), [contrato §8](../../f4/contrato-dossier-store.md), [seguridad-aplicada](../../../seguridad-aplicada.md), [riesgos residuales](riesgos-residuales.md), [encargo H41](encargo-h41.md). |
| H40.1 | `.github/workflows/ci.yml`: solo se añade la rama a `on.push.branches`. `docs/admin/auditorias/h40/mutacion.mjs` (campaña), `mutacion-parcial/` (resultados parciales y controles), `mutacion-resultado.json`. Sin cambios de código de producción del fixture en H40.1: ningún defecto nuevo demostrado; las supervivencias eran huecos de prueba (§5). |

Correcciones durante la integración, ya incluidas: (1) un CAS final perdido no se registra como negativo, porque puede deberse solo a una generación vencida (lo detectó H38 «concurrent executors»); (2) la asociación testigo↔intención se crea después de que la reserva aplica, de modo que una reserva fallida no deja asociación (H38 «journal event failure») y una fila ausente con asociación bloquea siempre, como exige la tabla de diario; (3) una lectura que ve el almacén un paso por delante solo se reintenta si el testigo se movió (carrera entre dos instancias, C10).

## 3. Matriz de invariantes

| Hallazgo | Invariante | Prueba H40 (oráculo invertido) | Resultado |
| --- | --- | --- | --- |
| H39-01 P1 (S01) | Una aprobación sustituida no revive por clear, rechazo de B ni restauración; dos aprobaciones efectivas fallan cerradas | E01, E02-E03 | pass |
| H39-02 P1 (S02) | Respaldo integral vigente preserva retiros propios y 0003; antiguo, ajeno, documental o parcial se rechaza antes de efectos; la restauración documental no proyecta | C02-C03, C04, E01 | pass |
| H39-03 P1 (S03) | Un único `stageRef` por fixture aunque se pierda o restaure el diario o cambie el UUID | C05, C06 | pass |
| H39-04 P1 (S04) | Compensación fallida tras divergencia: negativo en el testigo, sin `verified` tras ABA | G01 | pass |
| H39-05 P2 (S05) | Base distinta con el mismo blob, testigo Git perdido u objetos perdidos: cuarentena pegajosa; `tip_only` inicial sigue incierto | G02-G03 | pass |
| H39-06 P2 (S09) | Reemplazos concurrentes = un orden serial; 0003 intacta; respuesta perdida resuelta por id de transición | R01, R02 | pass |
| H39-07 P3 (S08) | D15 detecta metadata incoherente; el mutante falla | M01 + mutación (§5) | pass / D15, D15-R, D15-I muertos |
| Continuidad | Génesis solo explícita; dos instancias; testigo ausente o pendiente; >1024 confirmaciones; guarda, paso único, identidad y reexportación independientes; base y testigo perdidos a la vez | C01, C07, C08, C09-C10, W01, K01, C11 | pass |
| Privacidad | Testigo y respuestas sin valores privados | P01 | pass |

Lo que S06 y S07 garantizan se conserva en las suites existentes (H31–H38), que siguen pasando con las mismas aserciones (§4).

## 4. Ejecuciones (todas locales)

| Comando | Resultado |
| --- | --- |
| `node --test tests/unit/h40-continuidad.test.ts` | 16 / 16 pass, 286,5 s (H40); 23 / 23 pass tras H40.1 (`1efbab1`) |
| `npm test` (`tests/unit/*.test.ts`) | 773 tests, 711 pass, **62 fail**, 0 skipped, 0 cancelled, 727,9 s |
| `npm run test:dossier:d1` | 100 tests, 98 pass, 2 fail (subconjunto de los 62) |
| `npm run build:no-shorten`, `agent-markdown.mjs` | OK (127 mirrors) |
| `check:engine-boundary` / `check:engine-bundle` | PASS (87 entradas, 90 módulos) / PASS (324 archivos, 183 marcadores) |
| `check:runtime-boundary` / `check:runtime-bundle` | PASS (301 archivos) / PASS (40 archivos) |
| `types:worker` + `git diff --exit-code -- worker-configuration.d.ts` | sin diferencia de contenido |
| `npm run check` | 0 errores, 0 advertencias (292 archivos) |
| `npm run test:admin:worker` | 5 / 5 pass |
| `npm run deploy:dry-run` | OK, `--dry-run: exiting now` (no despliega) |
| `npm run test:e2e` | 126: 112 pass, 11 skipped, 3 fail; al repetir los 3, 2 pasan y AR3 sigue fallando con `ECONNRESET` del servidor de preview local |

**Los 62 fallos de `npm test` son del entorno Windows, no de H40.** 59 están en archivos que H40 no toca; ejecutados en un worktree desechable de la base `0a2107b`, fallan exactamente los mismos 59 nombres (comparación textual idéntica): `EPERM` al crear symlinks, rutas `C:\C:\`, certificado TLS y `bash`. Los 3 restantes son H38 (`interruption after intent…`, `interruption after Git…`, `reopens persisted Miniflare…`): `reopenLocalGitFixture` compara la salida de `git rev-parse` (con `/`) con la ruta de Windows (con `\`) y lanza `integrity` antes de llegar al coordinador; en la base fallan igual. Con un ajuste temporal de esa comparación en un worktree desechable (no confirmado; diff abajo), los 3 pasan sobre H40.

~~~diff
-    checked(directory, [...'--show-ref-format']).toString() !==
+    checked(directory, [...'--show-ref-format']).toString().replaceAll('/', String.fromCharCode(92)) !==
~~~

AR3 y la preview en Windows: H40 no cambia `src/` ni `public/`. El fallo local es del servidor de preview de este equipo (`ECONNRESET`). En Linux AR3 pasa (abajo).

### 4.1 CI oficial en Linux (H40.1)

`.github/workflows/ci.yml` solo cambia en `on.push.branches`, donde se añade `fix/h40-f4-continuidad-invariantes`; ningún otro paso, permiso ni disparador cambia. Antes de publicar, el responsable confirmó por la API de Cloudflare que solo existe el disparador de producción sobre `main`, que las compilaciones de ramas no productivas están desactivadas y que `ADMIN_ENABLED=false`.

Run [47990463032](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47990463032) sobre `cb5cf77` (ubuntu-latest, Node 24), trabajo `verify`: **success**.

| Paso | Resultado en Linux |
| --- | --- |
| `npm test` (suite unitaria completa) | 773 / 773 pass |
| `npm run test:dossier:d1` (paridad D1) | 100 / 100 pass, sin omisiones |
| Regresiones H38 que fallaban en Windows por rutas (`interruption after intent…`, `interruption after Git…`, `reopens persisted Miniflare…`) | pass (dentro de `npm test`) |
| `npm run test:admin:worker` | 5 / 5 pass |
| `npm run test:e2e` | 113 pass, 11 skipped, 2 *flaky* que pasan al reintentar (`tier1-features.spec.ts:53` y `tier3-combinations.spec.ts:19`, orden por proximidad geográfica); **AR3 pass** |
| `research-simulate.ts --synthetic` (aceptación sintética) | success |
| `research-rehearse.ts --synthetic` (ensayo integral) | success |
| `check:runtime-boundary`, `check:runtime-bundle`, `check:engine-boundary`, `check:engine-bundle` | success |
| `npm run check`, `types:worker` + `git diff --exit-code`, `deploy:dry-run` | success |

Ningún fallo persiste en Linux: los 62 fallos de Windows (§4) son del entorno. El SHA final, con las 23 pruebas H40, se vuelve a verificar en la CI oficial y se comunica con este informe.

## 5. Campaña de mutación (H40.1)

Ejecutor: [`mutacion.mjs`](mutacion.mjs). Resultado: [`mutacion-resultado.json`](mutacion-resultado.json) (`code: 1efbab1`; Node v24.23.0, Windows). Parciales y controles por partición: [`mutacion-parcial/`](mutacion-parcial/). Reproducción: `node docs/admin/auditorias/h40/mutacion.mjs --plan <worktree>`; `node … <worktree> <parte> <total> <salida.jsonl> [ids]` en worktrees aislados y limpios; `H40_CODE_SHA=<sha> node … --summary docs/admin/auditorias/h40/mutacion-parcial docs/admin/auditorias/h40/mutacion-resultado.json`.

**Método.** Una sustitución literal que debe aplicarse exactamente una vez (si no, `not_applied`). Primero se ejecutan las pruebas testigo de la selección; si sobrevive, la ejecución completa de los archivos de prueba afectados; en D1 con `VET24_DOSSIER_BACKEND=d1`. Cada selección tiene un **control sobre el árbol prístino**, en caché por partición: un mutante muere solo por fallos nuevos respecto de ese control (en Windows, h38 tiene 3 fallos de entorno en el control). El ejecutor se niega a arrancar sobre un worktree sucio. Un primer intento se descartó entero porque sus controles se ejecutaban con el mutante aplicado; sus datos quedaron fuera de la rama y no cuentan para nada.

| | Mutantes | Muertos | Equivalentes | Supervivientes |
| --- | --- | --- | --- | --- |
| H38 reutilizados (sin cambios de archivo ni de pruebas testigo desde `0a2107b`: `BD01`–`BD15`, `check-engine-boundary.mjs`) | 15 | 15 | 0 | 0 |
| H38 reejecutados (archivo cambiado por H40, código atravesado o pruebas testigo cambiadas) | 184 | 181 | 3 (`B08`, `K02`, `D02`) | 0 |
| Nuevos H40 | 70 | 62 | 8 | 0 |
| **Total** | **269** | **258** | **11** | **0** |

Nuevos por familia (muertos/equivalentes): continuidad 15/1, identidad 5/0, respaldo 7/1, restauración 4/2, despacho 6/2, cuarentena 11/0, `supersedes` 7/2, CAS del registro 4/0, D15 3/0.

**D15 reclasificado.** H37 y H38 lo daban por equivalente («con la guarda de versión, un lote confirmado siempre actualiza una cabecera»). H39-07 demostró lo contrario y H40 lo corrige: ahora `D15` (sustitución original de H37), `D15-R` y `D15-I` (`results[0]` en lugar del índice de la cabecera) mueren con `H40 M01`; `FC-01` (sin `fullCommitLog`) muere con `C07`.

**Supervivientes de la primera pasada y su cierre.** 20 mutantes sobrevivieron a las pruebas del commit `82ebaea`. Ninguno demostró un defecto del código: todos eran barreras de defensa en profundidad que ninguna prueba aislaba. Se añadieron pruebas en `1efbab1` y se reejecutaron esos 20 (`reejecucion-*.jsonl`, controles nuevos): 19 muertos y `RS-03` declarado equivalente. Los 234 mutantes muertos en la primera pasada no se repitieron, porque `1efbab1` solo añade aserciones y pruebas. Lo único que cambia de forma es un parámetro opcional del fixture, que por defecto se comporta igual, así que una prueba que fallaba sigue fallando.

| Mutantes | Barrera | Prueba que la aísla |
| --- | --- | --- |
| CN-09, CN-14 | Guarda de secuencia en el lote y su clasificación `continuity_mismatch` | K01: secuencia movida entre `verify` y el lote |
| CN-13 | Comprobación de un único paso tras el lote | K01: escritura cubierta que mueve la fila de continuidad |
| ID-02 | `identity_mismatch` al comparar | K01: otra identidad registrada en la misma secuencia |
| BK-01 | Segunda lectura del testigo al exportar | K01: transición iniciada durante la exportación |
| DC-01, DC-02, DC-03 | Derecho de envío consumido en el testigo | K02: diario rebobinado a `prepared` |
| DC-07 | Resumen de intención de la asociación | K02: intención reescrita en el diario |
| DC-05 | Conflicto de asociación en el testigo | W01 |
| QU-01 | Retorno temprano ante un negativo | G01: el fixture en cuarentena no se arrienda |
| QU-02 | Negativo leído al asentar | K03: negativo concurrente |
| QU-09, R38-05 | Observación del diario como evidencia negativa | K03: marca del testigo fallida y ABA posterior |
| QU-10 | Divergencia en la primera observación | K03: otra punta o recibo sin punta tras el envío |
| QU-11 | Fase de observación abierta | G02-G03 |
| SU-04, SU-05, SU-08 | Binding v2 y replay de `supersedes` | E02-E03: variantes nuevas |

**Equivalencias (11), cada una justificada en el resultado:**
- **B08, K02, D02.** Se heredan de H37/H38 con su misma justificación y se reejecutaron sobre H40.
- **CN-03.** Las filas de guarda o de marca documental solo pueden aparecer por una escritura no coordinada, y esa escritura ya cambia el digest.
- **BK-04.** Un `keyId` ajeno no puede verificar el MAC.
- **RS-03.** Con una transición pendiente, `prepare` devuelve `null` y el resultado es el mismo `reconcile_required`. Depende del contrato del testigo, que admite como máximo una transición pendiente (CN-06).
- **RS-06.** El digest firmado se recalcula con la identidad y la secuencia esperadas.
- **DC-06.** La relectura de la asociación da la misma `integrity`.
- **DC-08.** `journal.get` ya verifica la continuidad en su propio lote.
- **SU-07.** Una decisión no aprobatoria con `supersedes` ya la rechaza el replay, de forma independiente.
- **SU-09.** `planAppend` rechaza antes con `conflicting_approval`.

Si una equivalencia deja de cumplirse, se convierte en hallazgo: H41 debe revisarlas.

## 6. Matriz de cierre de los siete hallazgos H39

| Hallazgo | Corrección | Pruebas | Mutantes que la protegen (todos muertos) | Estado |
| --- | --- | --- | --- | --- |
| H39-01 P1: sustitución y unicidad editorial | `supersedes` del núcleo, binding v2, `assertSingleApproval`, replay del respaldo | E01, E02-E03, E04 | SU-01…SU-05, SU-08 | Cerrado en fixture local |
| H39-02 P1: respaldo y restauración | Sobre integral, testigo, restauración documental sin proyección | C02-C03, C04, W01, E01, K01 | CN-01…CN-14 salvo CN-03 (equivalente), ID-01…05, BK-01…03, RS-01, RS-02, RS-04, RS-05, DM-01…04 | Cerrado en fixture local |
| H39-03 P1: un único `stageRef` | Asociación desde la fila reservada; derecho de envío de un uso en el testigo | C05, C06, K02, C11 | DC-01…05, DC-07 | Cerrado en fixture local |
| H39-04 P1: compensación fallida y ABA | Negativo pegajoso en el testigo antes de compensar | G01, K03 | QU-01, QU-02, QU-09, R38-05 | Cerrado en fixture local |
| H39-05 P2: cuarentena Git | Negativos por base, punta, recibo u objetos perdidos | G02-G03, G04, K03 | QU-03…QU-11 | Cerrado en fixture local; ventana física G04 residual |
| H39-06 P2: registro concurrente | CAS sobre la revisión del registro e id de transición | R01, R02, E04 | RC-01…RC-04 | Cerrado en fixture local |
| H39-07 P3: D15 | Índice de la UPDATE de la cabecera; `fullCommitLog` | M01, C07 | D15, D15-R, D15-I, FC-01 | Cerrado en fixture local |

«Cerrado en fixture local» significa que el oráculo invertido pasa y que la mutación lo confirma. No es una aceptación: el cierre depende de la revisión independiente H41.

## 7. Hallazgos residuales

El detalle de H40.1 está en [riesgos-residuales.md](riesgos-residuales.md). Cubre:
- la información de 0003 dentro y fuera del manifiesto;
- la exclusión de `dossier_audit`;
- las diferencias entre el almacén simulado y D1;
- las garantías del replay de `supersedes`;
- la cobertura exacta de E02, E04, G04 y C08;
- la pérdida simultánea de la base y del testigo;
- el crecimiento del historial de confirmaciones.

Siguen vigentes estos puntos de H40:

1. **El testigo no es una autoridad.** Es memoria del proceso de prueba: no tiene durabilidad, no autentica a quien lo llama y no tiene réplica.
2. **Tamaño del lote.** La restauración integral es un solo lote de D1. No se midió su límite con almacenes grandes.
3. **Cercado y adopción.** Si otro escritor no coordinado coincidiera exactamente en el paso adoptado, la adopción no lo distinguiría.
4. **Ventana física G04.** El efecto Git puede producirse, pero nunca se confirma.
5. **Sin verificar:**
   - D1 remota;
   - un testigo real;
   - AR3 en Windows (sí pasa en Linux).

## 8. Publicación

Solo se publicó la rama `fix/h40-f4-continuidad-invariantes`, con la autorización explícita de H40.1. No se abrió PR ni se fusionó o desplegó nada. Tampoco se modificaron `main`, PR #63, PR #65, producción, Cloudflare, la D1 remota, las fichas ni Linkzip. Los 21 archivos H39 siguen sin cambios: `git diff 0a2107b -- docs/admin/auditorias/h39*` sale vacío.
