# H40 · Implementación local de la continuidad integral F4

**Estado:** implementado en fixture local, **pendiente de revisión independiente**. No cierra H-11, no acepta F4 y no inicia F5. `authorization: not_granted` en toda respuesta del coordinador. 2026-12-07.

**Rama:** `fix/h40-f4-continuidad-invariantes`, creada desde la evidencia H39 `0a2107b482069ec54a9813549a3375312d6fbe87` con el commit documental de `design/h40-continuidad-f4` (`b6ad9de6042772e8de2e2ded04dfb21fb0389471`) incorporado por cherry-pick (`764cafd`). Commit de implementación: `0650e0d`. El SHA candidato es el commit que contiene este informe (se comunica aparte, porque un archivo no puede contener el SHA de su propio commit). Sin push, sin PR, sin despliegue, sin D1 remota.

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
| Pruebas | `tests/unit/h40-continuidad.test.ts` (nuevo, 16 pruebas). Preparación de fixtures adaptada en `h32`, `h34` y `h38` (oráculos H38 intactos). |
| Documentos | [ADR-F4-004 §11](../../f4/adr-f4-004-continuidad-integral.md), [contrato §8](../../f4/contrato-dossier-store.md), [seguridad-aplicada](../../../seguridad-aplicada.md). |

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
| H39-07 P3 (S08) | D15 detecta metadata incoherente; el mutante falla | M01 + mutación (§5) | pass / mutantes muertos |
| Continuidad | Génesis solo explícita; dos instancias; testigo ausente o pendiente; >1024 confirmaciones | C01, C07, C08, C09-C10 | pass |
| Privacidad | Testigo y respuestas sin valores privados | P01 | pass |

Lo que S06 y S07 garantizan se conserva en las suites existentes (H31–H38), que siguen pasando con las mismas aserciones (§4).

## 4. Ejecuciones (todas locales)

| Comando | Resultado |
| --- | --- |
| `node --test tests/unit/h40-continuidad.test.ts` | 16 / 16 pass, 286,5 s |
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

AR3 y la preview: H40 no cambia `src/` ni `public/`; queda **sin verificar** en este equipo. CI (Linux) no se ejecutó: la rama no está publicada.

## 5. R5: mutación D15 (worktree desechable, eliminado)

| Variante | `H40 M01` |
| --- | --- |
| Original (`0650e0d`) | pass |
| Mutante 1: se omite `Number(headUpdate?.meta?.changes)!==1` | **fail** (`Missing expected rejection`) |
| Mutante 2: `results[0]` en lugar de `results[headIndex]` | **fail** (`Missing expected rejection`) |

~~~diff
-   if(results.length!==stmts.length||results.some(r=>!r.success)||Number(headUpdate?.meta?.changes)!==1)throw new StorageFault('outcome_unknown');
+   if(results.length!==stmts.length||results.some(r=>!r.success))throw new StorageFault('outcome_unknown');
~~~

La sonda S08 original no se modificó.

## 6. Hallazgos residuales (para la revisión independiente)

1. **El testigo no es una autoridad.** Es memoria del proceso de prueba: sin durabilidad, sin autenticación de quien lo llama, sin réplica. La garantía de continuidad vale solo mientras el testigo sea correcto y esté fuera del alcance de quien controla la base.
2. **Fuera de la unidad de continuidad:** `dossier_audit` y `admin_link_review_events` (0003). Su borrado selectivo no se detecta. `sqlite_sequence` tampoco se incluye.
3. **El almacén simulado** (en memoria) no tiene capa de continuidad; solo se marca la restauración documental.
4. **Sustitución (H39-01):** el respaldo valida que `supersedes` nombre aprobaciones propias del mismo campo, pero no vuelve a comprobar que el registro las retiraba en la revisión histórica de la decisión.
5. **Tamaño del lote:** la restauración integral es un solo lote de D1; no se midió el límite con almacenes grandes.
6. **Cercado y adopción:** ante un lote sin respuesta, el estado igual se cerca moviendo la secuencia y el estado un paso por delante se adopta. Si otro escritor no coordinado coincidiera exactamente en ese paso, la adopción no lo distinguiría; cualquier otra divergencia bloquea.
7. **Ventana física G04:** una revocación entre la última guarda D1 y la escritura Git puede coincidir con un efecto Git (heredada de H38); se conserva la evidencia y no se confirma.
8. **Coste:** cada lectura y escritura cubierta lleva la consulta de estado de los doce componentes; su coste crece con el almacén.
9. **Sin verificar:** D1 remota, Workers Builds ante una rama nueva, CI Linux, AR3 en este equipo.
10. **Cobertura parcial de la matriz del relevo:** E02 (invalidación por hallazgo posterior) y E04 (carrera aprobación/retiro con CAS) se apoyan en las pruebas H34/H37 existentes, sin caso H40 propio; C08 inyecta la pérdida de respuesta antes y después de aplicar y el fallo de `finalize`, no un corte en cada sentencia del lote; G04 se apoya en H38. C07 siembra las confirmaciones intermedias (no son 1124 commits físicos).

## 7. Antes de cualquier push

La CI (`.github/workflows/ci.yml`) no incluye `fix/h40-f4-continuidad-invariantes` en sus ramas de push, pero Workers Builds u otras integraciones pueden reaccionar a una rama nueva. No publicar la rama sin comprobarlo con el dueño. No abrir PR en este relevo.
