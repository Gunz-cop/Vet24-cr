# H40 · Relevo técnico local — continuidad integral F4

**Fecha:** 2026-12-07. **Estado:** diseño, no implementación. H-11 abierta. authorization: not_granted.

## 1. Punto de partida y límites

Repositorio Gunz-cop/Vet24-cr. Candidato H39: 9e27e5a4c12a6fc8829e34c8510b63d5a1979005. Evidencia H39: 0a2107b482069ec54a9813549a3375312d6fbe87. Rama de evidencia: audit/h39-f4-independent. Rama de este relevo: design/h40-continuidad-f4. Rama futura de implementación: fix/h40-f4-continuidad-invariantes.

El SHA de evidencia es hijo directo del candidato y añade 21 archivos (1037 líneas, sin eliminaciones). El archivo docs/admin/auditorias/h39/sondas.test.mjs tiene blob 4f2146e3335a42ed21f4c4f30a53a78cf2ddd71a. No editar ninguno de los 21 archivos de evidencia. El log H39 evidencia S01–S09: nueve aprobadas, cero fallos, cero omitidas. En los casos de defecto, PASS significa que la anomalía se reprodujo. No es una ejecución H40.

| Elemento | Diseñado | Implementado en H40 | Validado |
|---|---|---|---|
| ADR-F4-004 | Sí, propuesta completa | No | Lectura de fuentes; no pruebas |
| H39-01 a H39-07 | Sí, diseño y criterios | No | Hallazgos reproducidos por H39; no por H40 |
| Script de línea base | Sí, entregado | Solo arnés auxiliar de reproducción | Ejecución integral pendiente |
| Identidad, continuidad, restauración y testigo | Sí, interfaces ilustrativas | No | Pendiente |
| H-11 y autorización | H-11 abierta, not_granted | Sin cambio funcional | No se cierran puertas |

No tocar main, ramas auditadas, fichas, D1 remota, producción, PR, bindings, configuración de Cloudflare, workflows ni publicación. No implementar F5. Leer AGENTS.md, docs/seguridad-aplicada.md, docs/admin/f4/adr-f4-001-nucleo-puro-y-puertos.md, adr-f4-002-persistencia-d1.md, adr-f4-003-reconciliacion-git-d1.md, contrato-dossier-store.md, frontera-publicacion-privada.md (en docs/admin/) y la evidencia H39 completa. El encargo H40 recibido termina en «Una aprobación sustituida no»; se adopta la interpretación conservadora de no resurrección implícita, sin inferir otras condiciones ausentes.

Contratos detallados: [interfaces y transiciones](contratos-propuestos.md).

ADR principal: [ADR-F4-004](../../f4/adr-f4-004-continuidad-integral.md). Este relevo desarrolla el plan de ejecución, no sustituye el ADR.

## 2. Arranque local reproducible

Desde un checkout local, con Node 24, npm, Git con reftable y acceso a dependencias, traer la rama de diseño. No usar un checkout con modificaciones para el trabajo de implementación. No hay que mezclar main ni rebasar el SHA de auditoría.

~~~sh
git fetch origin design/h40-continuidad-f4
git switch --create design/h40-continuidad-f4 --track origin/design/h40-continuidad-f4
bash docs/admin/auditorias/h40/reproducir-h39.sh
~~~

Si la rama local ya existe, inspeccionar su SHA y estado antes de cambiar a ella. El script usa dos worktrees desechables (candidato exacto y evidencia exacta); no modifica ramas ni archivos de H39. Conserva logs fuera del repositorio. Tras nueve PASS y verificar la evidencia original, crear la rama de implementación **desde el SHA H39**, tal como especifica el encargo original, e incorporar el único commit documental de la rama de diseño por cherry-pick (o copiar exactamente los cuatro archivos). Así la historia parte del SHA de evidencia y queda trazable el diseño; alternativamente crear la rama desde el tip documental, descendiente directo de H39, si se acuerda esa variante. No sobrescribir una rama existente.

~~~sh
git switch --create fix/h40-f4-continuidad-invariantes 0a2107b482069ec54a9813549a3375312d6fbe87
git cherry-pick design/h40-continuidad-f4
~~~

Si la rama de diseño ya tiene más de un commit, seleccionar el SHA documental exacto y no usar el nombre móvil como argumento de cherry-pick. Registrar los SHA de ambos worktrees y el resultado. Antes de cualquier push funcional, acordar con el dueño Workers Builds; la CI del SHA base no incluye esta rama de diseño en sus ramas push, pero las integraciones externas pueden reaccionar independientemente. No abrir PR en este relevo.

## 3. Siete correcciones y anclas del código

| ID | Causa en el candidato | Diseño de corrección | Oráculo mínimo nuevo |
|---|---|---|---|
| H39-01 P1 / S01 | core.ts: candidateStates (299), approvedFieldOf (323), planAppend (401), validateExportBody (564) usan reglas distintas. | En decisión aprobatoria incluir sustitución irreversible derivada por el núcleo y revisión/época histórica del registro; un reductor común, binding versionado, validación de replay; conflicto si A sigue efectiva; proyección falla ante incoherencia. | A→retiro A→B→clear A conserva B y A invalidada; respaldo íntegro válido; rechazo B no revive A; nueva aprobación explícita A sí puede pasar guardas. |
| H39-02 P1 / S02 | core.ts planExport (550), d1.ts restoreD1DossierStore (231) autentican solo expediente. | Sobre integral con manifiesto por componente, identidad, secuencia, testigo independiente; 0003 permanente; exportación documental incapaz de reabrir operación; restauración completa y vaciedad total en CAS. | Retirados no reaparecen; respaldo antiguo auténtico, faltante y ajeno bloqueados; último respaldo completo preserva proyección y retiros. |
| H39-03 P1 / S03 | git-reconciliation.ts run (136) y git-journal.ts reserve toman fila ausente por génesis. | Registro testigo de asociación fixture/almacén/UUID, consumo irrevocable antes de stageRef, tombstone independiente del expediente, confirmaciones completas. | Una llamada a stageRef incluso con pérdida de diario, nuevo UUID o más de 1024 confirmaciones; incertidumbre no autoriza reenvío. |
| H39-04 P1 / S04 | git-reconciliation.ts settle (94) ignora error de compensación; git-journal.ts write/advance conserva verified anterior. | Preparar observación de verified en testigo antes de observar Git; registrar negativo antes de compensar; estado pendiente bloquea incluso si falla lote/evento. | Tras fallo de evento y ABA no hay verified ni reenvío; respuesta reconcile_required; no falsificar éxito de compensación. |
| H39-05 P2 / S05 | classify (37) y settle no distinguen pérdida posterior de evidencia de espera inicial. | Bandera histórica monotónica everVerified y evidencia negativa/quarantine; diferenciar base divergente, testigo Git perdido, objetos perdidos de primera ausencia; sticky aunque reaparezcan SHA. | Base distinta mismo blob y pérdida de testigo confirmado bloquean también tras ABA; tip_only inicial sin confirmación sigue incierto. |
| H39-06 P2 / S09 | d1.ts d1Registry.set (184) calcula clear fuera del CAS. | CAS de revisión antecedente y epoch, lote de clear+eventos+manifiesto; retry solo ante no aplicado demostrado, resolver respuesta incierta por transición. | Estado final igual a un orden serial completo, no unión; 0003 intacta; mismo resultado visible con revisión distinta. |
| H39-07 P3 / S08 | d1Storage.commit verifica metadata, pero falta cobertura focalizada del mutante D15. | Conservar guarda de changes; regresión de lote aplicado con metadata incoherente y recuperación por confirmación; mutación temporal solo en tercer worktree. | Original outcome_unknown y committed=true; mutante que omite guarda falla; no repetir lote aplicado. |

Los números de línea son del candidato H39; usar símbolos para navegar si cambian. H39-07 es una brecha de prueba, no evidencia de fallo D1 remoto ni razón para retirar la guarda existente.

## 4. Archivos y responsabilidades previstas

| Archivo/componente | Intervención propuesta |
|---|---|
| scripts/clinics/dossier/core.ts | Reductor puro de decisiones, validación de antecedentes, binding y versión; coherencia de exportación y replay. Sin E/S. |
| scripts/clinics/dossier/ports.ts | Tipos y puerto de continuidad, identidad, manifiesto, fallos cerrados, evidencia de reconciliación; preservar semántica de StorageFault. |
| scripts/clinics/dossier/service.ts | Guarda de continuidad para lecturas y confirmaciones, protocolo de commit y exportación; validación común de restore; impedir bypass por exportación documental. |
| scripts/clinics/dossier/d1.ts | Integración de transacciones, manifiesto y todas las tablas; génesis explícita, apertura y restauración segura; CAS del registro; confirmaciones duraderas. |
| scripts/clinics/dossier/simulated.ts | Paridad de contratos; testigo externo al almacenamiento de prueba, CAS indivisible del fixture. No duplicar reglas. |
| scripts/clinics/dossier/git-journal.ts | Reserva asociada al testigo, consumo monotónico, everVerified y negativos; CAS con generación, versión y epoch; transiciones inciertas. |
| scripts/clinics/dossier/git-reconciliation.ts | Guarda antes de reserve y stageRef, observación precautoria y cuarentena sticky; resultados mínimos y not_granted. |
| scripts/clinics/dossier/migrations/ | Nueva migración privada local propuesta 0011_fixture_continuity.sql; tablas de identidad/manifiesto, transiciones, consumo/negativos y confirmaciones. No aplicar en remoto ni reescribir 0003. |
| Nuevo scripts/clinics/dossier/continuity.ts (nombre propuesto) | Orquestación compartida de manifiesto/puerto y reconciliación; si conviene separar persistencia D1 en otro archivo, conservar núcleo puro. |
| scripts/clinics/private-dossier.ts, editorial-bridge.ts | Revisar fachadas/consumidores para no exponer estado privado ni rutas que eviten la guarda. Cambios mínimos. |
| scripts/clinics/git-fixtures/ | Revisar ligadura de identidad y guardas del puerto; conservar reftable, ausencia de remotos y no-dereferencia. No introducir Git real. |
| src/lib/admin/link-review-store.ts y 0003 | Solo inspeccionar contrato existente y adaptar su uso local mediante wrapper de prueba coordinado; no cambiar runtime/escritor público para H40. |
| tests/helpers/dossier-backend.ts y tests/unit/h36*, h37*, h38* | Preparación de contexto de continuidad, testigo compartido, fallos por sentencia/respuesta. No relajar oráculos existentes; justificar cambios de API en preparación. |
| Nuevos tests/unit/h40-*.test.ts | Pruebas focalizadas y paridad; no reescribir sondas H39. |
| docs/admin/f4/contrato-dossier-store.md y ADR previos | Enmienda normativa solo después de implementar; no afirmar aceptación antes de evidencia. |
| docs/seguridad-aplicada.md | Conforme AGENTS.md, documentar controles nuevos de fixture y lo no verificado; no atribuirlos a producción. |

No se autorizan cambios a public/, datos de clínicas, wrangler.toml, migrations/ raíz, workflows, runtime Worker ni publicación. Cualquier necesidad de ampliar esas fronteras constituye bloqueo, no permiso implícito.

## 5. Orden recomendado y puertas intermedias

1. **R0 línea base.** Ejecutar el script; nueve PASS, hashes, herramientas y logs. Detener implementación si falta una sonda, falla el entorno o los SHA difieren. No corregir el arnés original.
2. **R1 continuidad (H39-02/03 cimientos).** Fijar contratos de identidad y estado, testigo, manifiesto, formatos y fases; implementar pruebas de génesis/reapertura, manipulación y caída por fase. No habilitar coordinador hasta cubrir todas las escrituras. Resolver el límite de lote antes de declarar restauración.
3. **R2 registro y editorial (H39-06/01).** CAS del registro y época global, ruta local 0003 y replay histórico; verificar paridad y carrera aprobación/registro. Aterrizar esquema de decisión sin aceptar metadata del llamador.
4. **R3 respaldo completo e idempotencia (H39-02/03).** Sobre y restauración, confirmaciones no truncadas o índice completo, asociación/consumo independiente del journal; pruebas de pérdida antes/después de efectos y restore cruzado.
5. **R4 compensación y cuarentena (H39-04/05).** Observación precautoria, negativos persistentes, fallos de compensación y ABA; lease y preservación de refs ajenas. El punto R1–R4 es una unidad de integración: nunca liberar un camino de despacho a medias.
6. **R5 cobertura D15 y adversarial (H39-07).** Metadata incoherente, mutación focalizada, cortes y concurrencia; privacidad de objetos sin refs y bundle.
7. **R6 integración.** Ejecutar todas las suites y gates del contrato, comparar con H39, documentar regresiones y omisiones. Entregar SHA candidato exacto y solicitar revisión independiente. No cerrar H-11, aceptar F4 ni iniciar F5 unilateralmente.

## 6. Matriz mínima de pruebas

Crear casos nuevos (los IDs son propuestas, no resultados). Cada prueba de defecto debe fallar sobre el candidato original cuando sea compatible con su API, y pasar en H40; si la API cambia, registrar el equivalente observacional sin modificar H39.

| ID | Estímulo / fallo inyectado | Aserción |
|---|---|---|
| C01 | Alta explícita, reapertura, identidad usada con tablas vacías | Solo génesis nunca usada; no inicialización implícita. |
| C02 | Exportación íntegra vigente y restore en destino vacío | Mismos retiros, expediente, operaciones y confirmaciones; leases anteriores invalidados; no Git durante restore. |
| C03 | Exportación antigua auténtica, misma clave distinta identidad, formato documental 3, componente ausente | Rechazo antes de efectos; sin proyección utilizable ni despacho. |
| C04 | Borrar selectivamente evento propio, 0003, fila del diario, evento de diario, confirmación, cabecera o secuencia | Detectar pérdida o incoherencia; no resellar estado alterado. |
| C05 | stageRef incierto antes de efecto; pérdida del diario; UUID igual y distinto | Contador de llamadas permanece en 1; bloqueo aunque no exista testigo Git positivo. |
| C06 | Efecto Git exitoso, respuesta perdida, pérdida de diario; restore integral vigente | Nunca reenviar; preservar refs; solo reconciliar con evidencia suficiente. |
| C07 | Más de 1024 confirmaciones reales o fixture probado que ejecuta recorte; respuesta antigua perdida; eliminación selectiva | Resolver por versión+sello/ID si hay prueba; miss nunca equivale a no aplicado; medir contador. Si se siembran datos, distinguirlo de 1024 commits físicos. |
| C08 | Corte antes/después de prepare, cada sentencia del lote, pérdida de respuesta D1, verify/finalize fallidos, reinicio | Sin estado parcial útil; pendiente persiste en testigo; comparar ambos digests antes de resolver. |
| C09 | Testigo ausente, inaccesible, atrasado o equivocado; pérdida simultánea | Bloqueo; no autoalta ni sustituto fabricado. |
| C10 | Dos instancias, dos reservas, dos intenciones, lease vencido | A lo sumo un despacho por fixture; no confirma generación vencida. |
| E01 | A→retiro→B→clear; exportar antes y después de clear; rechazar B | A sustituida no revive, B única hasta rechazo; restauración reproduce historial. |
| E02 | A sigue efectiva, intento de aprobar B; hallazgo posterior; A reaprobada explícitamente | Conflicto conservado; invalidación por hallazgo; reaprobación exige guardas y revisión. |
| E03 | Sustitución falsificada, registro histórico ausente, binding inválido, dos aprobaciones incoherentes | Rechazo/fallo cerrado, no elegir por orden. |
| E04 | Carrera de aprobación con retiro propio/0003 y conflicto CAS | Ninguna aprobación retirada ni escritura obsoleta. |
| G01 | verified→ref divergente; falla evento de compensación; ABA | reconcile_required persistente o pendiente precautorio; nunca verified posterior por simple observación. |
| G02 | Base distinta mismo blob, base vuelve | Cuarentena sticky; ref y objetos ajenos intactos. |
| G03 | Testigo Git confirmado desaparece, vuelve o cambia; objetos perdidos | Pérdida observada no se confunde con espera inicial; cuarentena. |
| G04 | tip_only inicial, respuesta perdida, revocación entre última guarda y Git | No duplicar despacho; documentar ventana física inevitable y rechazo de confirmación. |
| R01 | Dos set concurrentes con barrera común, clear y 0003 | Uno de los dos órdenes seriales; nunca unión; 0003 intacta. |
| R02 | Fallo de respuesta en reemplazo, cambio ABA de proyección, carrera con registro externo local | Resolver por ID/versión; no reintento ciego ni pérdida de revisión. |
| M01 | Lote aplicado con changes=0 en respuesta; control normal y mutante D15 | outcome_unknown y consulta positiva; mutante detectado; sin duplicado. |
| P01 | S06 Unicode/saturación; S07 canarios en expediente/registro/objetos sin ref, errores, logs, bundle | Preservar límites de bytes, bloqueo y ausencia de marcadores privados. |
| P02 | H31–H38 paridad, límites, purga, reloj, auditoría, CAS, ausencia de legacy | Sin regresión ni apertura de ruta pública. |

Para C08/G01 usar fallos reales de lote Miniflare además de proxy de metadata; no atribuir fallos inyectados a D1 remoto. Para C05/C06 instrumentar el puerto y distinguir envíos de efectos físicos. Para R01 la barrera debe cubrir la lectura antecedente, no crear un deadlock artificial durante retry. Para E03 reconstruir una entrada con HMAC de fixture auténtico para probar validación semántica, no solo rechazo MAC.

## 7. Verificación final (pendiente)

~~~sh
npm ci
npm run build:no-shorten
node --test tests/unit/h36-f4-0.test.ts tests/unit/h37-f4-1-d1.test.ts tests/unit/h38-git-reconciliation.test.ts
npm run test:dossier:d1
npm run check:engine-boundary
npm run check:engine-bundle
npm run check:runtime-boundary
npm run check:runtime-bundle
npm run types:worker
git diff --exit-code -- worker-configuration.d.ts
npm run check
npm test
npm run test:admin:worker
npm run deploy:dry-run
npm run test:e2e
~~~

Instalar Chromium de Playwright local si hace falta, sin desplegar. Revisar .github/workflows/ci.yml para reproducir también verificaciones de catálogo y frontera. Ejecutar pruebas H40 por sus rutas reales y registrar test totals, duración, omisiones, logs, Node/Git/Miniflare, SHA y estado del árbol. Ejecutar D15 en worktree desechable; conservar mutante, diff mínimo, resultado original vs mutado y limpieza. Verificar git diff entre H39 y H40 sobre cada uno de los 21 archivos de evidencia y que no se tocan fronteras prohibidas. No contabilizar CI verde en otro SHA ni nueve PASS del candidato como cierres de H40.

## 8. Riesgos y cuestiones abiertas

- El testigo en memoria del propietario de fixture sobrevive a reapertura simulada, no a pérdida conjunta ni a proceso real sin custodia independiente. HMAC público no otorga autoridad ni confidencialidad.
- Sin transacción distribuida D1↔testigo↔Git no se garantiza atomicidad física: prioridad al bloqueo ante incertidumbre. Un ejecutor que cruzó la última guarda puede producir efecto tardío; nunca debe recibir una segunda capacidad. ABA no observado es indistinguible.
- La restauración integral puede superar límites de batch/parámetros/tamaño. Decidir estrategia local acotada: rechazar antes de cambios si no cabe o staging privado no operativo con activación atómica probada. Nunca abrir un estado parcial.
- Coordinar 0003 sin modificar escritor real requiere punto de integración explícito de fixture; mutaciones no coordinadas deben bloquear, incluidas carreras entre lectura y commit. No regenerar manifiesto desde tablas dañadas.
- Confirmaciones y tombstones duraderos crecen; retención, purga, compacción demostrable y minimización quedan como diseño pendiente. No borrar datos que prueban consumo/negativos. No afirmar borrado físico.
- Esquema y binding editorial nuevos: definir validación estricta, continuidad histórica y compatibilidad; no migración implícita de formato 3. El comportamiento de clear sin sustitución se mantiene salvo decisión normativa expresa.
- Falta verificación de D1 remota, proveedor Git real, roles autenticados, claves custodiadas, réplicas, respuesta ante incidentes y privacidad semántica. H-11 sigue abierta.
- La propuesta de interfaces es ilustrativa: nombres, SQL y representación exacta se fijarán en local con pruebas; no son código existente.
- Riesgo operacional: Workers Builds puede reaccionar a nuevas ramas. No ejecutar deploy ni cambiar su configuración sin decisión separada. La rama de diseño contiene solo documentos y script.
