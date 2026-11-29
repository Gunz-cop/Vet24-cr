# Relevo del motor de fichas veterinarias

**Rama compartida** `feat/motor-fichas-verificadas` · 29 de noviembre de 2026

## Objetivo y punto de partida

Implementar el [plan acordado](plan-implementacion-motor-fichas.md) sobre el [diagnóstico de las 112 fichas](investigacion-fuentes-fichas-veterinarias.md). La rama parte del plan `8e92058` y contiene la base de aplicación `8fb73f8`. El usuario pidió trabajar en esta rama y dejarla accesible para otras sesiones.

## Estado inicial

Abierta la implementación. Las áreas de trabajo son los contratos de evidencia, el investigador de sedes, las propuestas del panel, las salidas públicas y el piloto. Antes de retomar, comprobar el historial remoto y el estado de CI. Los hechos históricos sirven para pruebas. La confirmación actual de las clínicas requiere evidencia editorial real.

## Retomar el trabajo

```sh
git fetch origin
git switch feat/motor-fichas-verificadas
git pull --ff-only
git status --short --branch
git log -12 --oneline
npm ci
```

Usar Node 24. Registrar aquí los cambios comprobados, comandos de prueba, pendientes y decisiones que afecten a la siguiente sesión. Mantener las propuestas revisables, los datos privados fuera de Git y los despliegues separados del trabajo de rama.

## Primer bloque comprobado

El endpoint de lectura `GET /api/clinic-overrides/` filtra avisos por sede y vencimiento. `src/lib/live-overrides-client.ts` comparte una lectura por página y conserva un cierre vigente si falla la actualización. `src/lib/clinic-links.ts` unifica enlaces heredados. Se verificaron tres pruebas en `tests/unit/live-clinic-schedule.test.ts`, el inventario de rutas y la generación de tipos del Worker. La integración en tarjetas, filtros, agentes y panel sigue en curso.

## Hito 2 — reconciliación del enrutamiento y continuidad

- La PR [#53](https://github.com/Gunz-cop/Vet24-cr/pull/53) contiene el inventario reproducible de los 112 blobs de fichas (sin sidecars por sede) sobre `8fb73f8`. Sigue pendiente integrar ese incremento; no equivale a la deuda de #28/#29 ni al baseline público de #45.
- La [ejecución CI 46275273879](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46275273879) de #53 completó npm ci y build, pero falló en agent-markdown: la lista esperada de run_worker_first omitía las dos rutas de clinic-overrides añadidas en #51. Este commit sincroniza las dos verificaciones exactas sin ampliar el conjunto real de rutas ni desactivar controles.
- Estado de validación: pendiente de la nueva CI; no se afirma que hayan pasado npm test, check, Worker o Playwright. Revisar el resultado antes de integrar.
- #52 contiene el SDD reconstruido, no aprobado; #46 sigue bloqueando la migración pública de urgencias. Continuar la línea de adquisición independientemente.
- Siguiente tarea acotada: integrar el inventario #53 tras CI, extenderlo con hashes SHA-256 y parser YAML real conforme #28. Después portar selectivamente evidencia v1/v2 de F1 y probar PETS+ por sucursal.
- Política de relevo: actualizar al completar cada incremento verificable, al descubrir un bloqueo y antes de detener la sesión. Registrar commit/PR, pruebas ejecutadas y resultado, cambios no comprobados y una única siguiente tarea. No duplicar historial ni almacenar datos privados.

## Hito 3 — inventario con SHA-256 y estado de CI

- La [CI 46276679990](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46276679990) del commit `7b578d56a5bc976222a53812249619821a807193` terminó con éxito, incluyendo build, agent-markdown, tipos Worker, check, unitarias, simulación de despliegue y Playwright. No se desplegó a producción.
- La PR #53 avanzó a `accd2d81ea60b17c8d635f86a4b9d9c0b6a30d52`: CLI de inventario con modo optativo `--sha256` y prueba automatizada. Preserva el resultado v1 congelado. Con `--sha256`, genera rawSha256 de bytes exactos y recordSha256 con saltos LF, sin eliminar BOM ni espacios. No analiza YAML ni concede deuda. La prueba sintética pasó 1/1 en Node 22.16/Git 2.47.3; las huellas Git de los dos archivos locales probados coinciden con los blobs remotos. [CI #53](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46277051232) pendiente al registrar este hito.
- Ejecutar con checkout y Node 24: `node scripts/clinics/inventory-tree.mjs 8fb73f83eb43d6da19dabae63897abe7d40874a3 --sha256`. Esta sesión no pudo clonar GitHub (DNS del entorno); los hashes SHA-256 reales del catálogo aún no se congelaron. No se editaron fichas.
- Metodología de continuidad: [bitácora técnica #54](https://github.com/Gunz-cop/Vet24-cr/pull/54) con hipótesis de consumo, protocolo de relevo y borrador de LinkedIn. Documento separado del sitio veterinario.

**Siguiente tarea única:** verificar CI y base efectiva de #53, integrar el inventario cuando sea revisado y completar parser YAML estricto conforme a #28 (BOM, duplicados, claves desconocidas, identidad y tipos), sin abrir todavía la adquisición de redes. La deuda requiere su propio contrato y revisión; #46 sigue bloqueando las superficies públicas de urgencias.

## Hito 4 — parser YAML y auditoría semántica

- CI confirmada: [#51, 46277143731](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46277143731), [#53 SHA-256, 46277051232](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46277051232) y [#54 bitácora, 46276825985](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46276825985), todas con resultado success.
- [#53](https://github.com/Gunz-cop/Vet24-cr/pull/53) avanzó a `1f1bf969dea1f8f809a1f63ae07f73cb82cbc14b`, incorporando sin force el HEAD compartido `489863d`. Añadidos `scripts/clinics/clinic-frontmatter.ts`, `scripts/clinics/audit-catalog.ts` y seis pruebas de parser; YAML 2.9.0 declarado explícitamente, con versión ya presente en lockfile. El schema estricto reutiliza clinicSchema; el lector de Astro permanece intacto.
- Detectado en blobs históricos de PETS+ San Antonio y Agromédica el delimitador compacto `---id:`. Se reporta como error estructural; no se reescribe ni se supone una ficha válida. Se comprueban también BOM, UTF-8, claves duplicadas y desconocidas, aliases, tipos, identidad, coordenadas, fechas y URLs. La caja de referencia geográfica exige revisión, no prueba de pertenencia. La auditoría no implementa procedencia ni verificación de hechos.
- `npm run audit:clinics -- HEAD` genera inventario SHA-256, diagnósticos y cobertura únicamente de registros parseables. CI guarda `clinic-audit.json` como artefacto. La auditoría es deliberadamente informativa y no el gate de deuda de #28/#29; no hay bypass de un gate existente. [CI del nuevo head #53](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46277837779): pendiente al registrar. No se han tocado fichas, producción, urgencias ni merges de PR.
- Entorno local sin DNS de GitHub ni dependencias npm del proyecto; validación del nuevo parser mediante CI, sin afirmar pruebas locales no ejecutadas.

**Siguiente tarea única:** leer la CI y el informe de #53, corregir defectos técnicos que aparezcan y clasificar los errores de legado. Luego preparar el contrato de deuda estricto (#28/#29), con hashes, vencimiento y comparación contra merge-base. No incorporar todavía adquisición o cambios de disponibilidad pública. #46 continúa bloqueante.

### Hito 4.1 — resultado parcial y robustez del inventario

- CI del parser `1f1bf96`: npm ci, build, agent-markdown, tipos Worker, check, unitarias, auditoría real y simulación de despliegue aprobados. Playwright aún en ejecución al comprobar. Artefacto `clinic-audit` (ID 15316936609) disponible en [run 46277837779](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46277837779); logs completos aún no descargables, recuentos semánticos pendientes de lectura.
- Defecto identificado en revisión: el hash normalizado usaba TextDecoder fatal antes de que el parser pudiera diagnosticar UTF-8 inválido; un blob malformado abortaba todo el inventario. Corregido en #53, commit `75d70ccc66f8b642ff410981f64b0d117d52d967`: normalización CR/LF a nivel de bytes, conserva BOM y bytes inválidos, y fixture adicional. Pendiente CI de este nuevo head.
- Siguiente tarea: consultar CI del head `75d70cc`, descargar o leer resumen de clinic-audit, clasificar las incidencias y continuar con el gate de deuda. No mezclar informe de legado con aprobación de fichas nuevas. No merge ni despliegue.

## Hito 5 — auditoría aprobada y piloto de correcciones

- [CI 46278076875](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46278076875) del head `75d70cc`: success, 142 unitarias aprobadas, cero fallos. [Artefacto](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46278076875/artifacts/15317210666): 112 fichas, 86 parseables, 26 bloqueos, 46 incidencias (17 BOM, 9 delimitadores, 20 URLs). No extrapolar cobertura de las 86 al catálogo completo.
- Por indicación del mantenedor se realizó un piloto editorial manual de tres casos. Informe sanitizado: [piloto-correcciones.md](https://github.com/Gunz-cop/Vet24-cr/blob/feat/motor-fichas-inventario-base/docs/auditorias/motor-fichas/piloto-correcciones.md). Medical Care: 9/12 afirmaciones concordantes mediante investigación externa, 3 abstenciones; 12/12 preservadas en propuesta al considerar correcciones históricas (no redescubrimiento ni verificación vigente). Drs. Chacón: 6/7 elementos ya registrados; contacto secundario comercial localizado, su alcance nocturno y procedencia de ubicación pendientes. Atlantic Vet: 0/1 antes, 1/1 en propuesta de teléfono; fuentes contradictorias, sin llamada ni confirmación directa.
- [PR #55](https://github.com/Gunz-cop/Vet24-cr/pull/55), borrador independiente: teléfono principal Atlantic Vet, phone_verified false; conservar demás campos. Revisar y confirmar antes de integrar. No publicar correspondencia ni contactos de informantes; no se enviaron mensajes.
- #53 avanzó a `199b51e349336b547f1ea606dcfd8ba6405c46e1` con planificador puro `field-review.ts`, cinco pruebas sintéticas y dossier. No es motor autónomo, no persiste ni confirma disponibilidad. Pruebas del nuevo commit pendientes. La decisión anterior protege hechos y los candidatos incompatibles quedan en revisión. No hay merge ni despliegue.
- **Siguiente tarea única:** revisar CI de #53 y #55; completar saneamiento exclusivamente mecánico de los 26 bloqueos con validación de equivalencia del YAML y cuerpo antes/después, sin cambios factuales. Luego diseñar gate de deuda con hash y vencimiento y conectar evidencia por campo a este planificador; mantener #46 como bloqueo de la migración pública. Congelar referencia del piloto y hacer evaluación independiente cuando exista adquisición.


## Hito 6 — CI verde y revisión del plan

- CI confirmada al corte: [#51](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46284621105), [#52](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46274026769), [#53](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46284586778), [#54](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46276825985), [#55](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46284326513), todas success. #53 en `199b51e`: 147 unitarias, cero fallos; 108 E2E aprobadas, 11 omitidas. Las PR siguen abiertas, no hay merge ni despliegue.
- El mantenedor autoriza adaptar plan/arquitectura. Añadida revisión al [plan](plan-implementacion-motor-fichas.md): adquisición, identidad, evidencia y reconciliación independientes de publicación; P0 manual realizado, P1 técnico de seis casos en simulación, P2 editorial de 42, P3 público. No se relaja #46: su nueva versión necesita auditoría independiente y merge antes de #45 y consumidores.
- Estimaciones de ingeniería: P1 30–40%, preparación P2 20–25%, plan completo 20–25%. No son mediciones de tiempo o exactitud; se reestiman por criterios aceptados.
- #53 y #51 divergen por avances documentales del relevo: la comparación de commits mostró que los cambios exclusivos de #51 desde la base común afectan únicamente al relevo. Verificar HEAD actuales antes de sincronizar; no force push ni merge de PR sin revisión.
- **Siguiente tarea única:** preparar saneamiento mecánico de los 26 bloqueos estructurales, demostrar equivalencia de campos efectivos y cuerpo antes/después mediante el lector existente y el estricto, guardar auditoría comparativa y CI. No cambiar datos factuales ni aceptar automáticamente URLs heredadas. Después contrato de evidencia y deuda #28/#29 y CLI de P1.

## Hito 7 — preparación de saneamiento mecánico

- [#53](https://github.com/Gunz-cop/Vet24-cr/pull/53) incorpora `clinic-format.ts`, `plan-format.ts` y siete fixtures. Normaliza exclusivamente BOM inicial y delimitador compacto `---id:`; preserva saltos de línea, resto de bytes y cuerpo. La decisión se bloquea si cambian mapas YAML, valores del schema compartido, identidad o cuerpo efectivo. El oráculo usa el helper de Astro 7.2.10 (internal-helpers 0.11.0), con `frontmatter: 'empty-with-spaces'` y trim como el lector Markdown real. El helper es dependencia interna ya instalada, no se incorpora al Worker.
- Primera CI [46286012697](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46286012697) del commit `d16d8a4`: build pasó, check falló por arrays con tipo implícito en la CLI. Corregido con tipos Inspection explícitos en `be707aee11c712efba1ff09d3dba5e6faafeb8d7`. [CI 46286125027](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46286125027): al registrar, npm ci, build, tipos Worker y check aprobados; unitarias y demás pasos pendientes.
- La simulación lee blobs comprometidos, genera hashes SHA-256 antes/después y diagnósticos por código, imprime rutas candidatas y bloqueadas, y conserva artefacto `clinic-format-plan.json`. Ninguna ficha ha sido editada. La lectura masiva del conector excedió el límite de llamadas; se optó por el ensayo de catálogo en CI.
- El mantenedor ofrece apoyo de otro agente (Claude/Opus). Es útil para revisión independiente del contrato #46 o del contrato de deuda/evidencia, sin editar simultáneamente la rama compartida; no se ha invocado ni delegado automáticamente.
- **Siguiente tarea única:** revisar CI de `be707ae`, leer el informe de simulación y aplicar exclusivamente los cambios aprobados por equivalencia, verificando hashes, en una PR/commit revisable. No normalizar URLs ni hechos. Si hay bloqueos, revisarlos antes de modificar. Volver a auditar el catálogo y mantener #46 bloqueante de las superficies de urgencias.

## Hito 8 — saneamiento mecánico aplicado

- [CI de simulación 46286125027](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46286125027) aprobada: 154 unitarias, 0 fallos. En 112 fichas: lectura estricta antes 86, después 112; 26 normalizaciones aprobadas y ninguna bloqueada. Se detectan ahora 63 incidencias de URLs heredadas, frente a 20 observables antes; no equivalen a 63 fichas ni a 63 enlaces rotos. No se verificaron hechos veterinarios por esta operación.
- [Commit de saneamiento 9c4bf1d](https://github.com/Gunz-cop/Vet24-cr/commit/9c4bf1df05e0acb50a6ce3b6d3e7648eed4eed62) en #53: un solo commit de 26 fichas y [manifiesto](https://github.com/Gunz-cop/Vet24-cr/blob/9c4bf1df05e0acb50a6ce3b6d3e7648eed4eed62/docs/auditorias/motor-fichas/saneamiento-formato.json). Se contrastaron los blobs de origen con el plan y los árboles completos (no truncados); exactamente los 26 paths previstos más el manifiesto cambiaron. Se releen los 26 blobs del commit en base64 y se verifican SHA-256 de los bytes finales contra afterSha256: 26/26, mediante cálculo aislado contrastado con vectores conocidos. Equivalencia de datos y cuerpo probada previamente por el lector de Astro en CI. Solo se removió BOM inicial y/o insertó salto de línea tras delimitador compacto; no se editaron URLs, contactos, coordenadas, horarios, flags ni decisiones editoriales.
- [CI posterior 46286723377](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46286723377): en ejecución al registrar este hito; comprobar auditoría efectiva de 112 parseables, 63 incidencias URL y simulación sin cambios pendientes. No hay merge ni despliegue. El manifiesto registra la revisión sintética de merge usada por CI y el head de origen; no es baseline de deuda ni evidencia factual.
- **Siguiente tarea única:** verificar CI posterior y preparar contrato de deuda exacto según #28/#29, con hash LF, revisión, propietario, creación y expiración máxima de 30 días; comparar contra merge-base para impedir ampliar o prolongar deuda. No registrar exenciones automáticamente, ni confundir URL heredada con enlace roto. El saneamiento de formato no implica cierre de #29. Solicitar revisión independiente de Opus para el contrato si procede; #46 continúa bloqueando la migración de urgencias.

## Hito 9 — deuda exacta y primer lector de evidencia

- [CI de saneamiento 46286723377](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46286723377) terminó success: 154 unitarias, 108 E2E aprobadas, 11 omitidas. Auditoría efectiva: 112/112 parseables, 63 incidencias de URL. Segunda simulación: changes=[], blocked=[]; idempotencia demostrada.
- #53 sincronizada con `c17432e0` sin force (merge de cambios exclusivamente documentales) y núcleo de deuda en `1152d8a`. Incremento CLI `2d963f80ef2b03f58fb1495912283c17ddaac377`: schema estricto según #28 §12.7, comparación contra merge-base explícita, solo eliminación de entradas inmutables, expiración <=30 días, hashes LF y blob exacto sin modificaciones. Clasifica reglas por campo; únicamente formatos URL normalizables son candidatos a exención, nunca errores estructurales, identidad, coordenadas o URLs no normalizables. `npm run audit:debt -- HEAD` es informe de candidatos sin owner/fecha/razón inventados; `npm run validate:clinics -- origin/main HEAD` es gate candidato sin bootstrap ni bypass. **No existe baseline aprobado ni se activó gate obligatorio en CI**; aún no cumple #28 completo. Necesita bootstrap dedicado aprobado y checkout de historia completa al activar.
- [CI 46287602067](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46287602067) success: 161 unitarias, 0 fallos, 108 E2E, 11 omitidas. Informe real: 112 fichas, 34 afectadas, 63 candidatos de formato, 0 errores no eximibles detectados por el conjunto actual de reglas. No equivale a revisión de identidad/procedencia de URL ni aceptación de deuda. Artefacto `clinic-debt-candidates.json`.
- `8d0a81e0b95b471f85b45c42a467c2a5dfde100b` porta lector v1/v2 de F1 sin activar escritor ni flags públicos, añade alcance de sede, procedencia, acceso, reutilización y vigencia opcionales para compatibilidad; `evidence-observations.ts` conecta candidatos escalares no críticos con el planificador. Fuente sin alcance/licencia explícita, futura, expirada, inválida o inaccesible no genera candidatos; dedup por procedencia y valor. Documento de evidencia no concede autoridad, ni confirma urgencias. [CI 46287755066](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46287755066) pendiente de conclusión al registrar.
- `9c446960924c35c2e33eefabb53f0b87c8b45099` endurece metadatos de deuda y conflicto explícito, límites de antigüedad y fecha futura; [CI 46287827487](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46287827487) pendiente de conclusión. `67861200861bab1d48e8f92e0870f846a5c7929e` añade test Git real (bootstrap denegado en gate normal, excepción exacta, cambio CRLF, resolución) y [encargo de revisión independiente](https://github.com/Gunz-cop/Vet24-cr/blob/feat/motor-fichas-inventario-base/docs/auditorias/motor-fichas/encargo-revision-independiente.md). CI de ese head: [46287923270](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46287923270) (in_progress/pendiente).
- El panel/runner actual sigue escribiendo v1; no habilitar v2 hasta completar validación por campo, identidad, privacidad, escritura temporal/atómica y compatibilidad integral. Los valores arbitrarios heredados de F1 son solo lectura y requieren validación antes de cualquier escritura. Falta integrar evidencia al gate, comprobar origen de baseline y reglas adicionales (UUID nuevo, procedencia geográfica, controles Google). #46 sigue bloqueante. Ninguna ficha modificada en este hito ni merges de PR/despliegues.
- **Siguiente tarea única:** verificar CI del HEAD #53 y obtener revisión independiente de los módulos de deuda/evidencia (usar encargo y SHA exacto). Corregir hallazgos; preparar PR dedicada de bootstrap y habilitación CI una vez revisados inventario, 63 candidatos y el contrato de escritura. La línea de identidad/adquisición puede desarrollarse en simulación sin aprobar deuda ni modificar datos. No cerrar #28/#29 todavía.
