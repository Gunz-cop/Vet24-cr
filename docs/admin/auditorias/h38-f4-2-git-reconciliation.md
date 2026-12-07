# H38 · F4.2 — Git de fixtures y reconciliación D1↔Git

## Dictamen y alcance

La rama `feat/f4-2-git-reconciliation` desciende de `cc1c76d159c56503b37aace8358df866daa91941` de H37. Se verificaron las [CI #222](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47876251797) y [#223](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47878194850). La segunda cubre el SHA de partida exacto.

Las escrituras del adaptador se probaron en repositorios locales desechables, con D1 de Miniflare y datos sintéticos. Toda salida conserva `authorization: 'not_granted'`. H-11 sigue abierta. La [decisión de arquitectura](../f4/adr-f4-003-reconciliacion-git-d1.md) recoge la máquina de estados, el CAS y las garantías de cada almacén.

## Matriz de interrupciones, carreras y recuperación

| Incidente probado | Evidencia física y estado |
| --- | --- |
| Respuesta Git perdida antes del efecto | Los objetos están escritos y se pueden leer con `cat-file`. `fsck --unreachable` los encuentra. Rama y testigo ausentes. Se conserva `reconcile_required` y el siguiente intento observa sin volver a enviar. |
| Respuesta Git perdida después del efecto | Rama y testigo coinciden con el commit. Tras revalidar D1 y los objetos, el diario registra `verified`. Se conserva un solo despacho. |
| Interrupción tras persistir intención antes de los efectos | `prepared` permanece en D1. Otro ejecutor reabre el fixture y revalida antes de continuar. |
| Interrupción tras el efecto antes de persistir resultado | `ref_pending` permanece en D1. Tras vencer el lease, otro ejecutor observa el testigo y confirma la coincidencia. La prueba de reinicio cierra Miniflare y reabre sus archivos persistidos antes de la recuperación. |
| Dos ejecutores simultáneos | El segundo recibe `busy` con el lease activo. El CAS de adquisición incrementa versión y generación. |
| Lease vencido con ejecutor anterior vivo | Se demuestra el efecto tardío cuando el ejecutor ya tenía el checkpoint. Su generación queda sin capacidad de confirmar. El sucesor no despacha y reconcilia por observación. Si se pausa antes de un objeto, una guarda vencida impide seguir escribiendo. |
| Base modificada entre preflight y CAS Git | El `verify` nativo rechaza la transacción. Ninguna de las dos refs se crea. Los objetos pueden quedar sueltos. |
| Ref de destino creada en paralelo o modificada después | La creación condicionada preserva una ref concurrente. Una ref simbólica colgante o una ref descendiente ocupan el nombre y detienen el adaptador antes de escribir objetos. Tras un efecto anterior, un testigo coincidente con una ref divergente o ausente mantiene la cuarentena. El retorno posterior al mismo SHA no borra esa observación. |
| Reintento tras superar 1024 versiones | La prueba siembra versiones de fixture en el registro H37 y confirma una cabecera sellada fuera de la ventana con `d1Storage.commit`. El recorte real deja 1024 registros y `committed` devuelve incertidumbre para la versión antigua. El diario H38 aún resuelve su UUID sin reenviar Git. |
| Revocación tras la última guarda D1 y antes de Git | La rama y el testigo sí se crean. El diario registra `reconcile_required` tras observarlos. El rechazo registrado invalida la aprobación y ningún ejecutor puede avanzar por ese intento. |
| Retiro durante recuperación o justo antes del CAS de confirmación | Se conservan la observación Git y la cuarentena. Una nueva revisión del registro bloquea incluso si la proyección resultante fuera idéntica. |
| Imposibilidad de observar D1 o Git | Se devuelve incertidumbre y se conserva el último checkpoint persistido. Una divergencia ya observada no se borra por falta temporal de acceso. |
| Respuesta D1 perdida al reservar despacho | La fila puede quedar en `ref_pending` aunque Git aún no haya recibido una llamada. Otro ejecutor carece de capacidad de enviar. |
| Fallo del evento D1 dentro del lote | Miniflare revierte la transición de la operación y el intento físico no comienza. |
| Hallazgo por encima de 1 MiB o reserva agotada | Se conserva un bloqueo sellado de capacidad. No hay parche utilizable. La prueba comprueba el tamaño real guardado, el bloqueo de una fila H37 auténtica al borde de 1 MiB y la conservación de la marca en la restauración. |

## Evidencia de privacidad y paridad

Las pruebas siembran contactos de informante, notas, evidencia y marcas privadas de retiro en Miniflare, comprueban que están presentes y después recorren el inventario de Git con `cat-file --batch-all-objects` y `cat-file <tipo> <sha>`. Comprueban los blobs, árboles binarios, el commit con su mensaje y metadatos, la lista de refs y la salida en memoria del planificador de draft. Se compara el blob byte a byte con la proyección del puente editorial, el árbol y el commit con los hashes planificados, y el diff con la única ruta permitida. La ruta de respuesta perdida inspecciona también los objetos inalcanzables. Una contraprueba intenta entregar un marcador dentro de un blob con un SHA válido y comprueba que el inventario sigue idéntico.

## Reproducción

- H38 sobre Git nativo y Miniflare. `node --test tests/unit/h38-git-reconciliation.test.ts`.
- Paridad del expediente. `npm run test:dossier:d1`.
- Campaña. Crear tres worktrees aislados en el mismo SHA, instalar dependencias con `npm ci` o enlazar las dependencias idénticas ya instaladas y ejecutar `node docs/admin/auditorias/h38-mutacion.mjs WORKTREE PARTE 3 RESULTADO.jsonl` con partes 0, 1 y 2. Se puede limitar la ejecución a `h37` o `h38` como último argumento. Una ejecución interrumpida conserva las filas cerradas en JSONL. Restaurar el archivo mutado al SHA de trabajo antes de reanudar un proceso abortado. El runner identifica sustituciones ambiguas, fallos del arnés y falta de pruebas seleccionadas.
- La [evidencia original H37](h37-mutacion-resultado.json) conserva sus 171 mutantes sin cambios. El runner reejecuta los sujetos relacionados con el contrato modificado y los adaptadores y validadores que lo ejercen. Para los mutantes restantes reutiliza la evidencia del SHA de H37. Esos sujetos pertenecen a adquisición, congelación, cobertura, horarios, provincias y controles de frontera sin cambio en su implementación. Las pruebas de frontera base se ejecutan de nuevo y H38 añade una prueba transitiva desde el adaptador.

## Resultado de la campaña

| Universo | Evaluación | Muertos | Equivalentes | Supervivientes no equivalentes |
| --- | --- | ---: | ---: | ---: |
| H37 | 123 reejecutados y 48 reutilizados | 167 | 4 | 0 |
| H38 | 28 mutantes nuevos | 28 | 0 | 0 |
| Total | 199 mutantes | 195 | 4 | 0 |

Los equivalentes son B08, K02, D02 y D15, con las justificaciones de H37 y las sondas focalizadas del mismo invariante. Se reajustaron X07 y X08 a la reserva y bandera de saturación compartidas. Se aisló la aserción de retiro por host de C37-02 del bloqueo conservador de retiros exactos por `href`. La campaña volvió a usar las pruebas concretas que mataban cada mutante y conservó el conjunto de pruebas objetivo como respaldo. Los mutantes H38 incluyen CAS Git, testigo, namespace ocupado, mutación de bytes durante una espera, preflight por objeto, CAS D1, retención de cuarentena y presupuesto del expediente. La [evidencia por mutante](h38-mutacion-resultado.json) conserva el SHA del código H38 y la huella del JSON histórico.

## Validación local

| Comprobación | Resultado |
| --- | --- |
| `npm run check` y TypeScript | Correctos. Astro informó 0 errores y 0 advertencias. |
| Unitarias | 754/754 en la pasada completa. Pasada focalizada H38 de 35/35 sobre el código de reconciliación con control de refs ocupadas. La comprobación posterior del búfer de objetos y tres regresiones relacionadas pasó 4/4. |
| Paridad D1/Miniflare | 100/100 con `npm run test:dossier:d1`. La sonda H37 de retiros por host también pasó después de aislarla del bloqueo por `href`. |
| Build y tipos | `npm run build:no-shorten` completado. `npm run types:worker` conservó `worker-configuration.d.ts`. |
| Cuatro controles de frontera | PASS en fuentes de runtime, bundle de runtime, fuentes del motor y bundle del motor. |
| Worker compilado | 5/5. |
| E2E local | 115 pasan y 11 se omiten. Se reutilizó el servidor compilado en `localhost:4321` con un worker y dos reintentos configurados. Cero reintentos observados. |
| `deploy:dry-run` | Completado con `.env.ci` y salida explícita por dry-run. |
| Aceptación y ensayo integral | 32/32 casos de simulación. Ensayo sintético de 112 sedes, 224 fuentes planeadas, 167 solicitudes alcanzaron el transporte de fixture y 163 se ejecutaron. `pilot: not_authorized`. |

Entorno local con Node 24.22.3, Git 2.56.1 y dependencias instaladas por `npm ci`. Se comprobó que `src/`, `public/`, las migraciones públicas, `wrangler.toml`, los tipos generados y la configuración Astro son idénticos a H37.

## CI oficial y vista previa automática

El único push, de `687c0795d0c3c5b6e679377094903c16d7372757` a la rama de desarrollo, activó la integración preexistente **Workers Builds**. El check de GitHub informa una versión de vista previa de la rama. Se suspendieron pushes adicionales para evitar otra vista previa. No se ejecutaron comandos de despliegue ni se cambió la integración. La CI oficial **Stack verification #224** terminó con dos fallos en `npm test` sobre ese SHA inicial. La prueba H31.2 no incluía el nuevo módulo de composición de fixtures en su inventario y la sonda H38 inyectaba pérdida de evidencia también durante la verificación previa al despacho. Las correcciones locales prueban ambas fronteras. El workflow de la rama incluye el filtro de push H38. El workflow de `main` carece de `workflow_dispatch`. La CI oficial del SHA final queda pendiente bajo las restricciones del encargo. [Activadores de Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/) · [CI #224](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47904472957) · [Checks del push](https://github.com/Gunz-cop/Vet24-cr/commit/687c0795d0c3c5b6e679377094903c16d7372757/checks)

## Riesgos residuales y sin verificar

- Un lease local solo condiciona el diario D1. El efecto Git puede ocurrir tras una revocación o un vencimiento. La reconciliación detecta la discrepancia cuando vuelve a observar ambos sistemas.
- Preservar la evidencia Git evita sobrescribir cambios ajenos. La compensación implementada se limita a retirar la confirmación privada bajo CAS. Reftable prueba creación conjunta bajo la transacción local. Quedan fuera apagones, corrupción, borrado malicioso del testigo y ABA sin observación intermedia.
- El registro SQL presupone escritores de fixture que solo anexan; las revocaciones ejercitadas son rechazos del expediente y retiros en el registro. La migración H38 queda en el directorio privado de scripts, fuera del descubrimiento de Wrangler.
- La observación de Miniflare, los roles de fixture y las pruebas de marcadores tienen alcance local. Quedan fuera D1 remota, Git remoto, escritores autenticados, autenticación de un testigo externo, restauración coordinada y custodia de claves reales.
- H-11 sigue abierta. H38 mantiene la frontera del Worker, las rutas y los controles de publicación de H37.

## Encargo H39 · Revisión independiente

Revisar el SHA exacto de la rama local entregada y cotejarlo con `cc1c76d`. Reproducir por separado la ventana de revocación y el vencimiento de un ejecutor vivo, alterando el orden de lecturas y respuestas Git/D1. Intentar inyectar en el CAS una base con el mismo blob y distinto commit, una ref simbólica, una ref ocupada y una historia con cambios externos que vuelvan al SHA anterior. Confirmar que el diario conserva la incertidumbre durante interrupciones y que su recuperación nunca vuelve a despachar. Repetir la inspección completa de objetos y metadatos con canarios nuevos, incluyendo objetos inalcanzables y las proyecciones de los tres campos. Revisar la clasificación de fallos y el 1 MiB con Unicode, filas auténticas antiguas y exportaciones restauradas. Evaluar los mutantes reutilizados frente a sus dependencias, y revisar los resultados pendientes de CI antes de cualquier dictamen de integración. Mantener el alcance sintético, H-11 abierta y `authorization: 'not_granted'`.
