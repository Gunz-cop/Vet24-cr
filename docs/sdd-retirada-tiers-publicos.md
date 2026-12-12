# Disponibilidad factual de urgencias por sucursal

Especificación reconstruida v2. Aprobado para implementación por el dueño el 11 de diciembre de 2026, sobre el commit 5b64fcab6e37b7909d2b9c602db1d15eba742bae (SHA-256 31dacf7b945be6cff3c2d2c9c944017faa9aeb8a2ecb3b1819ff84268480d89f), tras la auditoría independiente del 12 de diciembre de 2026 UTC.

La familia de issues #38–#46 contiene el contrato y las enmiendas de auditoría. Esta revisión recompone la especificación a partir de esas decisiones, el plan del motor de fichas y las decisiones del dueño del 11 de diciembre de 2026. El original local al que apuntaba #46 no figura en el historial disponible. La aprobación para implementar corresponde al dueño. [Épica](https://github.com/Gunz-cop/Vet24-cr/issues/38) · [Trazabilidad](https://github.com/Gunz-cop/Vet24-cr/issues/46) · [Plan del motor de fichas](https://github.com/Gunz-cop/Vet24-cr/blob/8e9205879702e516ab789f2719f973dfa2970bb9/docs/plan-implementacion-motor-fichas.md) · [Decisiones del dueño](decisiones-dueno-2026-12-11.md)

## Entradas, persistencia y salidas

La evidencia canónica de modalidad de urgencias reside en `research/emergency-access-evidence.json`. Cada registro se identifica por el slug estable de la sede y contiene modalidad propuesta, estado interno, fuentes, `reviewedAt`, `expiresAt`, `evidenceRefs`, conflictos, revisor y decisión. La interfaz de #43 usa `EvidenceRecord`, `EvidenceStatus`, `EvidenceSource` y `EvidenceConflict`. La evidencia por sede referencia el registro común. La ficha Markdown contiene el dato editorial derivado y publicable. El esquema valida fuente, alcance y fechas de revisión y caducidad por campo, incluidos horario, teléfono y disponibilidad fuera de horario. [Gobernanza](https://github.com/Gunz-cop/Vet24-cr/issues/43)

«¿Esta información cambió?» inicia un reporte privado (#33). Una corrección de la clínica sigue la misma ruta de reporte, propuesta validada (#34), PR al registro canónico y, cuando corresponda, al Markdown derivado, y lectura de la evidencia validada por #39. D1 (#31) conserva reportes privados, auditoría, revisiones y proyecciones operativas, incluidos cierres y cambios temporales. El estado del reporte (recibido, en revisión, resuelto o rechazado) se registra por separado del estado interno de la evidencia. El servidor deriva el estado público y excluye datos sensibles antes de escribir el primer objeto Git.

### Resolver único y precedencia de evidencia

#39 define `resolveEmergencyAccess({ schedule, capabilities, evidence, now }): EmergencyAccess` en `src/lib/emergency-access.ts`. `schedule` usa `ScheduleV1` de `clinic-schema.ts` para el horario aplicable a urgencias. `capabilities` aporta horario físico, presencia nocturna, admisión sin cita y canal. `evidence` aporta estado interno, fuente, fechas, referencias, conflictos y expiración. `now` permite resolver vigencia de forma determinista. El resolver nunca recibe ni lee `emergency_tier`. Centraliza modalidad, estado, etiqueta e instrucción. #32 compone el estado operativo con su salida y #40 consume esa proyección compartida. [Contrato del resolver](https://github.com/Gunz-cop/Vet24-cr/issues/39)

La salida contiene `mode`, `status`, `label`, `instruction`, `source`, `reviewedAt` y `evidenceRefs`. Los modos son `onsite_247`, `after_hours_call`, `mobile_after_hours`, `limited_window`, `regular_hours` y `unknown`. Los únicos estados públicos son `confirmed`, `reported` y `unknown`. Cirugía, internamiento y presencia nocturna son capacidades independientes y requieren respaldo propio. Para `onsite_247` se exige confirmación directa vigente de recepción presencial de urgencias toda la semana, excepciones compatibles, médico presente por la noche, admisión sin cita y canal operativo. El horario ordinario de consulta puede ser distinto. Un horario de 24 horas, `emergencias24h` o una categoría histórica por sí solos son insuficientes para determinar una modalidad.

Aplicar estas reglas en orden para cada afirmación de una sede, campo, servicio y periodo de vigencia.

1. Ignorar las fuentes descartadas o superadas, incluidas las rechazadas, antiguas o sustituidas por una confirmación directa más reciente y vigente para el mismo alcance. Conservar la trazabilidad del descarte. Su reaparición no constituye conflicto ni degrada el estado vigente a `unknown`. Volver a consultar una página no renueva la fecha de su afirmación.
2. Si subsiste una contradicción real entre fuentes aplicables al mismo alcance, si se rechazó la afirmación vigente, si venció su respaldo o si sus datos son inválidos, resolverla como `unknown`. Limitar el efecto al campo, día o servicio afectado. Conservar las referencias y llevar la discrepancia a revisión.
3. Si hay una afirmación pública y trazable con respaldo admisible pero insuficiente para confirmarla, resolver como `reported`. Si falta incluso una afirmación publicable para ese alcance, resolver como `unknown` y ofrecer contacto.
4. Resolver como `confirmed` cuando el respaldo vigente cumple todos los requisitos de su modalidad, con fuente atribuible, `reviewedAt` en formato ISO válido y `evidenceRefs` válidas.

| Estado interno de evidencia | Proyección pública |
| --- | --- |
| `expired`, `conflicted`, `rejected` | `unknown` si el estado afecta a la afirmación aplicable tras descartar las fuentes superadas. |
| `under_review`, `new` | `reported` si hay una afirmación pública trazable con respaldo admisible. En los demás casos, `unknown`. La revisión pendiente impide confirmar esa afirmación. |
| `reported` | `reported` mientras conserve respaldo público admisible. Si aplica la segunda regla o falta una afirmación publicable, `unknown`. |
| `confirmed` | `confirmed` solo si satisface la cuarta regla. Ante evidencia insuficiente, `reported` si procede según la tercera regla. Ante conflicto real, rechazo, vencimiento, datos inválidos o falta de afirmación publicable, `unknown`. |

El texto público de `unknown` es «Disponibilidad de urgencias por confirmar».

**Regresión de Medical Care.** Si reaparece la web heredada que indicaba cierre a las 21:00, se conserva la decisión sustentada por la confirmación directa vigente. Una carencia de evidencia sobre admisión se registra y resuelve para ese atributo. [Resolución del horario, plan L43](https://github.com/Gunz-cop/Vet24-cr/blob/8e9205879702e516ab789f2719f973dfa2970bb9/docs/plan-implementacion-motor-fichas.md#L43) · [Regresión, plan L82](https://github.com/Gunz-cop/Vet24-cr/blob/8e9205879702e516ab789f2719f973dfa2970bb9/docs/plan-implementacion-motor-fichas.md#L82)

**Regresión de Gocha.** Una puerta cerrada y un teléfono nocturno pueden coexistir. Con guardia confirmada, la sede se muestra como 24/7 por llamada con «Llama antes de ir». La recepción presencial conserva su propio horario y la guardia se presenta siempre como acceso por llamada. [Casos históricos, plan L69](https://github.com/Gunz-cop/Vet24-cr/blob/8e9205879702e516ab789f2719f973dfa2970bb9/docs/plan-implementacion-motor-fichas.md#L69) · [Regresión, plan L83](https://github.com/Gunz-cop/Vet24-cr/blob/8e9205879702e516ab789f2719f973dfa2970bb9/docs/plan-implementacion-motor-fichas.md#L83)

## Presentación pública y estado operativo

**Guardia por llamada.** Una sede con `after_hours_call` confirmado cuenta públicamente como 24/7 y siempre muestra «Llama antes de ir». Internamente la guardia por llamada y `onsite_247` son modos distintos. Ambos cuentan como 24/7 en público, y la etiqueta y el canal describen el acceso aplicable. [Decisión del dueño](decisiones-dueno-2026-12-11.md#guardia-por-llamada)

Para `after_hours_call` confirmado, #32 usa como horario base el de la guardia (24 h por el canal de llamada). La sede puede salir `OPEN` de noche aunque la puerta esté cerrada, conforme a la matriz y a los avisos operativos vigentes de la guardia. En `OPEN` aparece en el filtro de abiertas y, cuando la modalidad es compatible con la urgencia, en el SOS. En ambos muestra «Llama antes de ir». El horario de recepción presencial se muestra aparte en la ficha y los datos estructurados, con sus propios intervalos respaldados.

**Retirada de tiers.** Ninguna letra, etiqueta, clave ni valor de tier llega a fichas, tarjetas, filtros, SOS, mapa, listados, textos, SEO, JSON-LD, `ItemList.position`, sitemap o salidas de agentes. `ItemList.position` refleja la posición en el listado público. El SOS se ordena por estado operativo confirmado, compatibilidad de modalidad, distancia, canal y vigencia de la evidencia, en ese orden. El orden, color, icono, posición y `categoriaHorario` quedan excluidos como señales de calidad clínica. [Presentación pública](https://github.com/Gunz-cop/Vet24-cr/issues/40) · [Decisión del dueño](decisiones-dueno-2026-12-11.md#tiers-fuera-de-lo-público)

### Matriz obligatoria de composición de #40

| evidence.status | estado operativo | resultado |
| --- | --- | --- |
| confirmed | OPEN | modalidad factual + estado abierto; mantener instrucción/canal |
| confirmed | UNCONFIRMED | modalidad factual + “confirme antes de acudir”; no afirmar disponibilidad actual |
| confirmed | CLOSED | no presentar como opción actual; mostrar horario/modalidad factual si el contexto lo requiere |
| reported | OPEN | “reportado; confirme” + canal; no opción confirmada |
| reported | UNCONFIRMED | “reportado; confirme” + advertencia; no promoción SOS |
| reported | CLOSED | no opción actual; conservar reporte solo como contexto trazable |
| unknown | OPEN | “Disponibilidad de urgencias por confirmar”; nunca promover ni afirmar 24/7 |
| unknown | UNCONFIRMED | “Disponibilidad de urgencias por confirmar”; contacto y horario base solamente |
| unknown | CLOSED | no opción actual; no convertir unknown en “no atiende” |

#32 es propietario de la proyección viva única. Aplica cierre vigente por override, override temporal vigente, horario base confirmado y `UNCONFIRMED` por falta de snapshot vivo, en ese orden. Una respuesta fallida o un snapshot con más de 60 segundos de antigüedad deja la disponibilidad actual sin confirmar y conserva dirección y contacto. Un cierre conocido sigue siendo cierre durante su vigencia. El cliente actualiza al cargar, recuperar foco y cada 30 segundos mientras está visible. El calendario usa hora de Costa Rica y contempla excepciones por fecha, intervalos partidos, citas y días desconocidos. El estado vivo nunca modifica la evidencia de #39 ni convierte `reported` o `unknown` en `confirmed`. [Estado operativo](https://github.com/Gunz-cop/Vet24-cr/issues/32) · [Matriz normativa](https://github.com/Gunz-cop/Vet24-cr/issues/40)

Ficha, tarjetas, mapa y popup, filtros, SOS y listados consumen la proyección de #32. El detalle muestra etiqueta, instrucción, fuente y fecha de revisión cuando estén disponibles, incluida la advertencia de llamada correspondiente. Las salidas estáticas conservan horario habitual, alcance, fecha y contacto. El HTML sin JavaScript permite acceder a esos datos. El catálogo conserva `openNow: null`. Las afirmaciones vigentes en salidas estáticas requieren regeneración al vencer la evidencia o se presentan como históricas y fechadas.

## Inventario de migración

#41 mantiene `research/emergency-access-migration.json` como inventario canónico de migración, con schema versionado y orden estable. Cada entrada contiene `slug`, `legacyTier`, `proposedMode`, `status`, `evidenceRefs`, `reviewedAt`, `reviewer`, `decision` y los siguientes campos de trazabilidad. [Migración](https://github.com/Gunz-cop/Vet24-cr/issues/41)

- `sourceHashMarkdown` registra el SHA-256 de los bytes exactos de `src/content/clinicas/<slug>.md`.
- `sourceHashEvidence` registra el SHA-256 de los bytes exactos del registro canónico de evidencia revisado.
- `evidenceVersion` identifica la versión del registro de evidencia utilizado.
- `hashAlgorithm: SHA-256` declara el algoritmo.

El cálculo conserva los bytes originales, incluidos los saltos de línea. Si cambia la ficha o la evidencia, aunque cambie solo una, el validador invalida la entrada y exige una nueva revisión. El inventario conserva un registro por slug, detecta fichas faltantes, duplicadas, pendientes o estados imposibles y genera un reporte reproducible e idempotente. El build público se bloquea ante un intento de proyectar el legado sin una decisión válida. La revisión del inventario se registra en su PR y la evidencia se mantiene en el registro de #43.

Tier B requiere revisión individual y nota de decisión auditable, sin conversión automática en lote. Se evalúan guardia por llamada, atención móvil, ventana limitada o modalidad desconocida según la evidencia de la sede. Ante contradicción o ausencia de evidencia en la migración se registra `unknown` para revisión y se bloquea la promoción positiva. Las reglas para el resto del legado constan en el [contexto administrativo](tiers-emergencia.md).

## Secuencia y criterios de aceptación

1. #46 versiona el SDD, el contexto administrativo y la auditoría, con commit y SHA-256 exactos. La integración de la PR documental precede a #45 y #39–#44. La auditoría de cada revisión nueva es independiente y la fecha de aprobación corresponde al dueño. [Versionado](https://github.com/Gunz-cop/Vet24-cr/issues/46)
2. #45, en una segunda PR, integra el gate P0 con #36. Su baseline `research/emergency-access-public-baseline.json` registra `path`, `locator`, `consumerKind`, `classification`, `sha256`, `sourceCommit`, `ownerIssue` y `transitionPolicy`. Los pares permitidos son `public_runtime`, `public_copy` o `public_contract` con `remove` o `replace_with_emergency_access`, `admin_legacy` con `retain_admin_only` y `rejection_fixture` con `exclude_from_public_bundle`. Cada entrada identifica al responsable y al issue que elimina o reemplaza el uso. El baseline se genera contra el commit que implementa el gate y queda enlazado desde este. El gate compara con el merge-base, admite solo la deuda heredada exacta y falla ante un uso nuevo, incluido un cambio de localizador o huella fuera de la transición revisada. Escanea fuentes, consumidores indirectos, contratos, respuestas y artefactos públicos. Falla ante usos nuevos de `emergency_tier`, `data-tier`, Tier A/B/C/D, «Emergencia Parcial», «Clasificación Operativa», «nivel de emergencia», «las mejores clínicas» o afirmaciones equivalentes de ranking. [Congelamiento](https://github.com/Gunz-cop/Vet24-cr/issues/45)
3. #27 conserva el motor de horario y usa capacidades factuales para validar 24/7. #40 depende de #27, #32, #39 y #45. #41 coordina con #28, #29 y la evidencia de #43. #42 depende de #39 y #45 y publica `schemaVersion: "2"` con `emergencyAccess` y sus campos, sin objetos mixtos. El cambio es coordinado en contenido, Markdown y HTTP para agentes, catálogo JSON, OpenAPI, espejos `/md/…` y cualquier export de `AgentClinic`. [Agentes](https://github.com/Gunz-cop/Vet24-cr/issues/42)
4. #44 valida #36, #39–#43 y el gate #45 sobre el mismo commit, mediante un comando reproducible integrado en CI y con `npm run check`, `npm run test:unit`, E2E y `npm run build:no-shorten`. Comprueba código, `dist/` y respuestas HTTP reales de rutas y endpoints, transiciones del resolver y de las nueve combinaciones, intentos de confirmar desde el navegador, fixtures de migración (Tier A, las cuatro modalidades candidatas de Tier B, Tier C respaldado y Tier D) y regresiones de horario. Incluye ranking encubierto, teclado, foco, nombres accesibles, orden de lectura y alternativa textual en mapa y popup. Registra herramienta y versión, ruta, fixture y resultado con criterios WCAG 2.2 AA aplicables, incluidos 4.5:1 para texto normal y 3:1 para texto grande y componentes gráficos relevantes. Prueba una ruta HTML estática real sin JavaScript y preserva contacto, horarios, navegación a Waze y Maps y reportes. [Pruebas](https://github.com/Gunz-cop/Vet24-cr/issues/44)
5. El mantenedor asignado a #38 verifica el grafo, las pruebas de #44 en la misma revisión, la trazabilidad de #46 y el uso del contrato único por #39, #40, #42 y #44. Ante un fallo se detiene el lote. El rollback conserva contacto, disponibilidad por confirmar y avisos D1 vigentes, con el contrato factual y sin restaurar tiers. Las referencias administrativas y fixtures de rechazo quedan fuera de Astro, agentes, SEO, sitemap, endpoints y `dist/`. [Cierre de la épica](https://github.com/Gunz-cop/Vet24-cr/issues/38)
