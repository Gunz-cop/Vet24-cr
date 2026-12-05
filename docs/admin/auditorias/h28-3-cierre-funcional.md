# H28.3 — Cierre técnico funcional de la remediación H27

- **Rama:** `feat/h29-h31-aceleracion-codex`, desde `21945d802a3cff3419f5ef60a1846b7bcef895ce` (PR #63, CI #206).
- **Alcance:** revisión de las correcciones A27-01…A27-09 y H28.2f frente al [informe original](https://github.com/Gunz-cop/Vet24-cr/blob/84377ea3ef7ea84bde2f7ecbb269e43c3caadf77/docs/admin/auditorias/h27-revision-independiente.md) (SHA `84377ea…`), regresiones adicionales y corrección de defectos reproducibles en el alcance sintético. No se repite la auditoría de seguridad H26.
- **Quién revisa:** el implementador. **Este documento no es una auditoría independiente** y no cierra ningún hallazgo por sí mismo.
- Sin red real, sin producción, sin D1 remota, sin cambios de catálogo, sin grants reales.

## Resultado

| ID | Original | Estado tras H28.3 | Cierre |
| --- | --- | --- | --- |
| A27-01 | P2 social retirado reaparece por alias | Corregido en H28.2a; **frontera ampliada y corregida aquí** (parámetros de seguimiento y fragmentos) | Pendiente revisión independiente |
| A27-02 | P2 web retirada reaparece por `www`/barra | Corregido en H28.2a; **frontera ampliada y corregida aquí** (punto final de host, fragmento) | Pendiente revisión independiente |
| A27-03 | P3 identidad y mayúsculas | Corregido en H28.2a; regresión completa con espacios | Pendiente revisión independiente |
| A27-04 | P2 contradicción propia propuesta igualmente | Corregido en H28.2b; regresión convertida desde el contraejemplo original | Pendiente revisión independiente |
| A27-05 | P2 cooldown por hostname literal | Corregido en H28.2d; regresión convertida | Pendiente revisión independiente |
| A27-06 | P2 presupuesto/espaciado/duplicados | Corregido en H28.2d/f; **hallazgo nuevo H28.3-02** sobre ejecutabilidad del plan | Pendiente revisión independiente |
| A27-07 | P3 transporte que ignora la cancelación | Corregido en H28.2d; regresión convertida con tiempo simulado | Pendiente revisión independiente |
| A27-08 | P3 gate no congela semántica | Corregido en H28.2c; **ampliado**: el lote limpio debe declarar `runStatus: null` y cero avisos | Pendiente revisión independiente |
| A27-09 | P3 sin aviso de cruce entre sedes | Corregido en H28.2e; **el aviso no estaba en el contrato público de salida** (H28.3-03), corregido | Pendiente revisión independiente |

Ningún hallazgo se declara cerrado. «Corregido» significa: el contraejemplo original, convertido en regresión, ya afirma la conducta correcta y pasa.

## Hallazgos nuevos de H28.3

Sin P0 ni P1 nuevos. H-11 permanece abierta y fuera de este documento.

| ID | Prioridad | Defecto reproducible | Corrección |
| --- | --- | --- | --- |
| H28.3-01 | P2 | **Un teléfono retirado vuelve a proponerse** (`propose / single_candidate`) si el retiro se registró con una notación más laxa que la canónica: `(506) 2222-3333`, `506 2222-3333`, `00506 2222 3333`, `2222.3333`. La canonicalización estricta devolvía `null`, el valor retirado quedaba como cadena cruda y nunca igualaba al candidato canónico. Idéntico para `telefono2` y `whatsapp`. Un hecho `rejected`/`expired` de la evidencia v2 con ese formato se descartaba por completo. | `fieldRetirementKey` acepta una notación laxa **solo para retiro** (nunca para acuerdo ni para proponer). El código de país solo se separa en números de 11 dígitos, de modo que un móvil `5061-2345` no se confunde con prefijo. Letras (extensiones) y longitudes inválidas no bloquean nada. |
| H28.3-01b | P3 | Perfil social retirado con parámetros de seguimiento (`?ref=`, `?igshid=`, `#about`) no bloqueaba el perfil limpio. Los revisores social, identidad y contactos adicionales no pasaban la clave de retiro y usaban la de comparación. Un host web con punto final (`example.org./a`) o con fragmento tampoco bloqueaba. | La clave de retiro de perfiles ignora consulta y fragmento en rutas con forma de perfil (se conserva `profile.php?id=N`), la web ignora fragmento y punto final, y los tres revisores la reciben. La consulta de una web **sigue distinta** a propósito (`?page_id=` puede cambiar el contenido) y queda documentada y probada. |
| H28.3-02 | P3 | **Un plan admitido no es un plan ejecutable.** El simulador de lote no espacia las solicitudes; el transporte revisado exige un segundo entre intentos del mismo grupo y **rechaza**, no espera. Con tres URL del mismo grupo en el plan, el transporte real admite una y rechaza dos (`host_spacing_required`): planeadas 3, admitidas 1, ejecutadas 1. No hay violación de la política (falla cerrado), pero un runner real que no pace obtendría cobertura silenciosamente menor. | Prueba que fija la divergencia y la consigna. El ensayo H30.1 incorpora un pacer determinista con reloj monotónico y `sleep` inyectados y un libro mayor planeado/admitido/ejecutado. |
| H28.3-03 | P3 | **El estado de corrida interrumpida y los avisos `cross_branch_candidate` no estaban en el contrato público de salida.** `summarizeSyntheticBatch` omitía `runStatus` y `linkWarnings`; un consumidor del informe JSON no podía distinguir un lote interrumpido ni un enlace compartido. El gate no lo congelaba. | `summarizeBatchResult` (nuevo, reutilizable) expone `runStatus` y `linkWarnings` (solo nombres fijos de campo). El gate exige `runStatus === null` y cero avisos en el lote limpio. Cambio aditivo del informe; sin valores ni identificadores. |

### Decisión de diseño pendiente de revisión independiente (no se modifica el comportamiento)

Tras una interrupción irreversible de la corrida, `applyRunAbstention` convierte en `keep / run_interrupted` toda **propuesta** telefónica (`propose`). Los candidatos de redes, web, identidad y contactos adicionales **siguen en `review`** con sus candidatos: son siempre `review` editorial y nunca `propose`, igual que la revisión protegida telefónica que H28.2f decidió conservar. Se dejó probado que ninguna fila contiene `propose` tras el bloqueo y que `runStatus: transport_stalled` figura en todas las filas y en el informe. Un revisor puede preferir retener también esos candidatos; es un cambio local en `applyRunAbstention`.

## Cobertura por frontera solicitada

Archivo: `tests/unit/h28-3-regressions.test.ts` (13 pruebas) y `tests/unit/h27-contraejemplos-regresion.test.ts` (10 pruebas, contraejemplos originales convertidos).

| Frontera | Cobertura |
| --- | --- |
| Equivalencia editorial frente a destino exacto | Retiro laxo solo bloquea; la clave de acuerdo sigue estricta; los candidatos conservan el valor exacto recuperado; `?utm_source` y mayúsculas de ruta siguen distintas. |
| Independencia de identidad | Fuente dependiente invalida toda la decisión; el valor evaluado no actúa de ancla (dirección). |
| Contradicciones parciales | Dos fuentes válidas con teléfonos distintos → `review/conflict`; entidad parcial plausible → veto; página de otra sede no veta. |
| Presupuestos compartidos | Tabla de nueve planes: el presupuesto de plan y el simulador de lote rechazan **los mismos** planes y nunca realizan una llamada tras rechazar. |
| Consistencia del preflight | Misma función `sourcePlanIssues` en preflight y simulador; la prueba de preflight existente cubre grants y bloqueo total. |
| Reloj monotónico | El espaciado ignora el reloj de pared (salto adelante/atrás); un reloj monotónico regresivo se rechaza hasta superar su máximo previo. |
| Expiración de grants | Límite exclusivo, vencimiento durante la resolución DNS antes de abrir el socket, fecha inválida rechazada. **No se revalida tras la respuesta**: un grant que vence durante los ≤5 s de la solicitud no invalida una respuesta ya en curso (límite documentado). |
| Cancelación tardía y transporte no cooperativo | Liquidación dentro de la ventana de drenaje no cierra la corrida; no liquidar la cierra; ninguna llamada posterior; cancelación explícita no cierra una corrida conforme. |
| Ausencia de nuevas propuestas | Ninguna fila `propose` tras el bloqueo; la cobertura cuenta cero. |
| Planeadas / admitidas / ejecutadas | Divergencia fijada en prueba (H28.3-02). |
| Perfiles de marca frente a sucursal | Perfil de marca compartido y alias `m.`/`www`/seguimiento disparan aviso sin cambiar valores; dos perfiles en una página (ambiguo) no generan candidato. |
| Contratos de salida | `runStatus` y `linkWarnings` en el resumen público, sin slugs ni valores. |

## Ejecución

Node 24.22.3. `node --test tests/unit/h28-3-regressions.test.ts tests/unit/h27-contraejemplos-regresion.test.ts`: 23/23. Suite completa y demás comprobaciones: ver [relevo-aceleracion-codex.md](relevo-aceleracion-codex.md).

## Qué falta para el cierre

1. Revisión independiente del diff exacto (no del implementador) de cada A27 y de H28.3-01…03.
2. La decisión de diseño sobre candidatos tras una interrupción.
3. Nada de esto autoriza piloto real, publicación ni escritor; H-11 y #46 siguen abiertos.
