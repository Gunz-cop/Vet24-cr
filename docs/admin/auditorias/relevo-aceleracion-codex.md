# Relevo — aceleración del motor de fichas (H28.3 → H31)

Quién escribe: el implementador (Claude, sesión de código en la nube). **Nada de esto es una auditoría independiente.** Todo es sintético y local: sin red real, producción, D1 remota, grants reales, sitios veterinarios reales ni piloto P1.

## 1. SHA inicial
`21945d802a3cff3419f5ef60a1846b7bcef895ce` (cabeza de `feat/motor-fichas-integracion-p1`, PR #63 en borrador hacia `feat/motor-fichas-verificadas`). `main` (`d48cef6`) es ancestro.

## 2. SHA final
El SHA completo del último commit va en el informe de entrega y en la cabeza de la rama `feat/h29-h31-aceleracion-codex` (un documento no puede contener el hash de su propio commit). Historial: último commit de la implementación original `24a19b549645a3991fdf58219c549e4295ef7920`; documentación `bf48d26`; E2E `3cbca2a`; y un commit posterior con las correcciones de la auditoría (§9b). Se obtiene con `git rev-parse origin/feat/h29-h31-aceleracion-codex`.

## 3. Rama
`feat/h29-h31-aceleracion-codex`, independiente: no se tocó la rama de integración compartida ni el destino de #63. Se empujó también a `claude/intelligent-hopper-w1gzik` (rama de desarrollo de la sesión) con el mismo contenido.

## 4. Inventario de commits (desde `21945d8`)

| SHA | Contenido |
| --- | --- |
| `cdf4072` | H28.3: fronteras de retiro, contrato público de salida, regresiones A27, informe |
| `1096246` | H29.2 provincia y ubicación explícitas; H29.3 reconciliador de horarios ordinarios |
| `c6bc216` | H29.1 cobertura consolidada versionada; informe H29 |
| `c0e62d5` | H30 ensayo integral, escala 112, congelación de evaluación; informe H30 |
| `24a19b5` | H31 expediente privado simulado, frontera con marcadores, flujo editorial; informe H31 |
| `bf48d26` | Relevo y notas de seguridad/relevo |
| `3cbca2a` | Resultado E2E en el relevo |
| posterior | Correcciones de la auditoría posterior (§9b), `auditoria-regresiones.test.ts`, informe `auditoria-posterior-aceleracion.md` |

## 5. Archivos modificados
38 archivos, +3336/−29 en el último commit de código (`git diff --stat 21945d8..24a19b5`). Código nuevo en `scripts/clinics/`: `consolidated-coverage`, `location-candidate-review`, `schedule-candidate-review`, `integral-rehearsal`, `synthetic-scale`, `synthetic-coverage`, `evaluation-freeze`, `private-dossier`, `editorial-bridge`, `research-rehearse`. Modificados: `field-values`, `acquire-source`, `simulate-clinic`, `branch-identity`, `identity-candidate-review`, `social-candidate-review`, `additional-contact-review`, `evidence-observations`, `clinic-frontmatter`, `synthetic-batch`, `synthetic-p1-acceptance`, `research-simulate`, `package.json` (script `research:rehearse`). Ocho archivos de prueba nuevos y cuatro informes en `docs/admin/auditorias/`. No se modificó ninguna ficha, el catálogo, la caché de Linkzip, `ci.yml`, migraciones ni código de Worker/admin.

## 6. Resumen de arquitectura
Se preserva la cadena adquisición → identidad de sede → observaciones tipadas → reconciliación determinista por campo → candidatos/abstenciones → revisión editorial → autorización → proyección. Cambios: clave de **retiro** más laxa solo para bloquear (nunca para acordar ni proponer); cobertura consolidada versionada (adición, sin tocar el bloque heredado ni el gate P1 congelado); nuevos candidatos de provincia, ubicación y horario ordinario, todos `review`/`keep`, nunca `propose`; ensayo con transporte revisado real y dependencias inyectadas; mecanismo de congelación; expediente privado y puente editorial simulados, sin conexión alguna con runtime.

## 7. Hitos completos / parciales

| Hito | Estado | Notas |
| --- | --- | --- |
| H28.3 | Completo (pendiente revisión independiente) | 23 pruebas; 3 hallazgos nuevos corregidos o documentados |
| H29.1 cobertura consolidada | Completo | Denominadores, abstenciones separadas, invariante; schemaVersion 10 aditiva |
| H29.2 provincia/ubicación | Completo en JSON-LD explícito | Sin extractor de HTML libre |
| H29.3 horarios | **Parcial**: reconciliador y pruebas completos, **sin extractor** ni integración en `simulateClinic`; entrada = observaciones tipificadas |
| H30.1 ensayo | Completo | Determinista, libro mayor, ritmo virtual |
| H30.2 escala 112 | Completo | 224 solicitudes, límites en frontera |
| H30.3 congelación | **Parcial**: mecanismo completo; **no** aplicada al catálogo real (falta la definición de «marca histórica» y snapshot revisado) |
| H31.1/31.2/31.3 | Completo en simulación | H-11 **no** cerrada |

## 8. Decisiones
- Retiro laxo solo bloquea; la comparación y la propuesta siguen estrictas.
- Tras una interrupción del transporte, solo se retienen propuestas telefónicas; los candidatos de enlace siguen en `review` (pendiente de decisión independiente; cambio local en `applyRunAbstention`).
- El ensayo fija el reloj de pared por lote: las pausas de 429 no caducan durante el ensayo (conservador).
- Provincia nunca es ancla de identidad; la ubicación solo se acepta de `GeoCoordinates` tipado y host no Google; fuente única `official_site`.
- El reconciliador de horarios ignora ventanas acotadas y observaciones ≥180 días; no deriva urgencias (#46).
- El expediente simulado es un módulo aislado: ningún archivo de runtime, build o CI lo importa (prueba de grafo).

## 9. Hallazgos P0–P3
Sin P0 ni P1 nuevos.

| ID | Prio | Hallazgo | Estado |
| --- | --- | --- | --- |
| H28.3-01 | P2 | Teléfonos retirados en notación laxa se volvían a proponer | Corregido + regresión |
| H28.3-01b | P3 | Retiro de perfiles/webs con seguimiento, fragmento o punto final no bloqueaba | Corregido + regresión |
| H28.3-02 | P3 | Plan admitido no es plan ejecutable: el transporte rechaza en vez de esperar el espaciado | Documentado; el ensayo H30 incorpora ritmo |
| H28.3-03 | P3 | `runStatus`/`linkWarnings` fuera del contrato público | Corregido |
| H29-01 | P3 (hallado durante el desarrollo, en código nuevo) | `Date.toISOString` lanzaba `RangeError` ante fechas imposibles (`2026-13-01`) en observaciones de horario | Corregido en este incremento (hallado por la prueba) |
| H29-02 | P3 (hallado durante el desarrollo, en código nuevo) | Un intervalo `22:00–00:00` se descartaba y un cruce vacío marcaba el día siguiente como parcial | Corregido (hallado por la prueba) |
| E2E-env | Info | `npm run preview` se demoniza en este entorno y Playwright lo toma como «salida temprana» | Ver §10 |

## 9b. Auditoría posterior (implementador, no independiente)
Cinco revisiones de solo lectura sobre `bf48d26`. Detalle, niveles de verificación y estado: [auditoria-posterior-aceleracion.md](auditoria-posterior-aceleracion.md).
- **P0:** ninguno. **P1:** ninguno en el motor ni en H28.3–H31; **cinco P1 en código y datos preexistentes** fuera del alcance (panel de avisos que publica «cerrado temporalmente» sin cierre; tarjetas «Abierto ahora» para 15 fichas con `emergencias24h` y horario no 24/7; «Cerrado ahora» con turno partido; PETS+ San Antonio fuera de Heredia; teléfonos de apariencia inventada marcados como verificados). **No se tocaron** (código de runtime y fichas).
- **Corregidos en esta rama (código nuevo):** colisión de ids al restaurar el expediente (AUD-NEW-01); ingesta de una corrida interrumpida (AUD-NEW-02); desbordamiento de medianoche oculto (AUD-NEW-04); agrupación de ubicación dependiente del orden y punto exterior descartado (AUD-NEW-05); deriva contada dos veces en `verifyFreeze`; frases que sobreafirmaban (holdout «sellado», «temporizadores», «55 m»); línea obsoleta del cron en `seguridad-aplicada.md`. Cinco pruebas de regresión.
- **Documentado, sin corregir:** holdout con hash sin sal (necesita HMAC y clave fuera del repo, decisión del dueño); el resto de P2/P3.

## 10. Evidencia reproducible
Node 24 (`/opt/node24/bin`). Comandos y resultados exactos de esta sesión (ejecutados por mí, sobre el árbol en `24a19b5`; `check`, `test`, `research-simulate`, `research-rehearse` y `check-runtime-boundary` se repitieron tras las correcciones de la auditoría, ver la fila `npm test` y la nota al final de esta tabla):

| Comando | Resultado |
| --- | --- |
| `npm ci` | exit 0 |
| `npm run build:no-shorten` | exit 0 |
| `node scripts/verification/agent-markdown.mjs` | `OK (127 mirrors)` |
| `npm run types:worker` + `git diff --exit-code -- worker-configuration.d.ts` | exit 0 / sin diferencias |
| `npm run check` | 0 errores, 0 avisos |
| `npm test` | **557/557** en `24a19b5` (476 de referencia + 81 nuevas); **562/562** tras las correcciones de la auditoría (+5 de `auditoria-regresiones`) |
| `npm run test:admin:worker` | 4/4 |
| `audit-catalog HEAD` | 112 fichas, 112 analizadas, 1 error, 0 avisos |
| `plan-format`, `debt-candidates` (112, 1 afectada, 1 candidata, 0 bloqueantes), `plan-url-normalization`, `verify-url-normalization` (33 registros, 62 URL, `errors: []`), `check-sidecar-migration HEAD` (0 comprobados, 0 problemas), `prepare-p1 HEAD` | exit 0 |
| `node scripts/clinics/research-simulate.ts --synthetic` | exit 0; `schemaVersion 10`; 32/32 casos; aceptación `passed`; contactos adicionales, lote y `consolidated` en `pass` |
| `node scripts/clinics/research-rehearse.ts --synthetic` | exit 0 |
| `node scripts/admin/check-runtime-boundary.mjs` / `npm run check:runtime-bundle` | PASS (279 archivos) / PASS (40, bundle) |
| `npm run deploy:dry-run` | exit 0 |

Tras las correcciones: `npm run check` 0 errores y 0 avisos; `research-simulate` y `research-rehearse` exit 0; `check-runtime-boundary` PASS (279 archivos). El resto de la tabla (`build`, `agent-markdown`, `types:worker`, `audit-catalog`, `deploy:dry-run`…) no se repitió tras ese commit: solo cambiaron `scripts/clinics/`, un test y documentación, sin tocar `src/`, `public/` ni el contenido. **E2E (Playwright):** ver §11. Reproducir las pruebas nuevas: `node --test tests/unit/h28-3-regressions.test.ts tests/unit/h27-contraejemplos-regresion.test.ts tests/unit/h29-*.test.ts tests/unit/h30-*.test.ts tests/unit/h31-*.test.ts`.

## 11. Resultados exactos de pruebas
- **Ejecutado por mí:** todo lo anterior.
- **E2E (tres ejecuciones, en este orden):**
  1. `npm run test:e2e -- --trace off` → `Error: Process from config.webServer exited early` (exit 1): en este contenedor `astro preview` se lanza como demonio y regresa de inmediato. No es un fallo de pruebas.
  2. Con el servidor ya en marcha → 94 fallos, todos por la misma causa de entorno: falta el binario `chromium_headless_shell-1223` de Playwright (no se ejecutó `playwright install`, que el entorno no permite reinstalar).
  3. Con un archivo de configuración **fuera del repositorio** (en el *scratchpad*, `pw.config.ts`) que apunta al Chromium preinstalado (`/opt/pw-browsers/chromium`) y reutiliza el servidor de vista previa: **110 pasadas, 11 omitidas, 0 fallos, exit 0** (1,2 min), sobre el árbol en `bf48d26`. Las 11 omisiones son `test.fixme` ya presentes en los specs (tier1 #21–25, tier2 #46–50, tier4 #58), no del entorno.
  **No equivale a la ejecución de CI** (que usa `CI=1`, un trabajador, dos reintentos, `playwright install` y la configuración del repositorio), así que el resultado de CI para el SHA final sigue pendiente. No se modificó `playwright.config.ts` ni ningún spec.
- **CI:** no ejecutada para el SHA final (no consulté el resultado de CI de GitHub; solo lo que corrí localmente). La referencia de CI #206 es la del SHA inicial.
- **Inspección estática:** el JSON-LD de `src/pages/clinica/[slug].astro` no se ejecutó en Node; las pruebas de frontera cubren los renderizadores de `src/lib` (catálogo JSON, espejo Markdown, meta descripción).
- **No ejecutado:** pruebas contra red, D1 remota, GitHub, producción.

## 12. Compatibilidad
Cambios aditivos de informe (`schemaVersion` 10 con `consolidated`; `runStatus` y `linkWarnings` en el resumen del lote). El bloque `batch.coverage` y el gate de aceptación P1 no cambian de contrato salvo la exigencia adicional `runStatus === null` y cero avisos en el lote limpio. `SourceIdentity.region` y el campo `provincia` en candidatos de identidad son opcionales. Sin cambios en esquemas de ficha, evidencia, D1 ni API.

## 13. Riesgos residuales
Sin revisión independiente de H27–H31; cinco P1 preexistentes en el panel y el sitio público sin corregir (§9b); sin extractor de horarios; congelación no aplicada al catálogo real; el plan admitido depende de un *pacer* que solo existe en el ensayo (un runner real necesitaría el suyo); cooldowns que no caducan dentro de un lote; `verify-url-normalization` informa `remainingErrors: 1` ya presente antes (Gocha, diferido a #61); el único error de `audit-catalog` es previo.

## 14. Estado de H-11, #46 y #57
- **H-11 abierta.** Inventario de 11 puertas en [h31](h31-preparacion-frontera-privada.md): 3 cubiertas o cumplidas (marcadores en simulación, sin P1 real, sin cron), 4 parciales (revocación integrada, retención y roles reales, vía legacy, outbox) y 4 pendientes (revisión independiente, gate de publicación, ejecutor aislado, auditoría final).
- **#46** (retirada de niveles públicos; urgencias) y **#45** (línea base `emergency_tier`) y **#57** (gate de deuda): no se implementaron ni activaron; el horario ordinario declara `emergencyAccess: not_derived`.

## 15. Próximos pasos
1. Revisión independiente del diff exacto `21945d8..SHA`.
2. Decidir la retención de candidatos tras interrupción.
3. Definir «marca histórica», fijar snapshot y aplicar `freezeEvaluationSet`.
4. Decidir si el expediente pasa a una migración D1 privada (no aplicada aquí) y diseñar el gate de publicación y el ejecutor aislado.
5. Extractor de horarios con pruebas sintéticas; pacer reutilizable fuera del ensayo.
6. Añadir `research-rehearse` a CI si se desea.

## 16. Veredicto de preparación para integración
**Apto para revisión de integración, no para activación.** El código es aditivo, sintético y está aislado (grafo de importaciones comprobado), con suite completa en verde en este entorno. Bloqueantes antes de fusionar o usar: (a) CI propia del SHA final, incluida E2E con la configuración real de CI; (b) revisión independiente de H27–H31; (b2) decidir qué hacer con los P1 preexistentes de §9b (no son de esta rama, pero afectan a datos públicos); (c) ninguna de las puertas H-11 pendientes se resuelve con este trabajo. No fusionar a `main` ni al destino de #63 sin esas condiciones.
