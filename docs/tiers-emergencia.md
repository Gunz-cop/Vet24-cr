# Categorías históricas del catálogo

Documento administrativo para interpretar el inventario heredado en la migración. Las categorías A, B, C y D se conservaron como señales internas de la ficha. Por sí solas carecen de valor probatorio sobre horarios, modalidad o presencia de un veterinario en la sede.

| Valor heredado | Decisión exigida al migrar |
| --- | --- |
| Tier A | Adoptar `onsite_247` solo si hay respaldo vigente para horario de urgencias, presencia nocturna, admisión sin cita, canal operativo y confirmación directa. |
| Tier B | Revisar sede a sede si se trata de llamada, atención móvil, ventana limitada o modalidad desconocida. Registrar una nota de decisión auditable por ficha. |
| Tier C | Adoptar `regular_hours` cuando su fuente respalde el horario ordinario. |
| Tier D | Mantener `unknown` hasta resolver la evidencia. |

El [SDD de disponibilidad](sdd-retirada-tiers-publicos.md#inventario-de-migración) define el inventario, sus huellas y la revisión que corresponde cuando cambia la ficha o la evidencia. Toda letra y señal de tier se limita al contexto administrativo e histórico. La exclusión pública abarca fichas, filtros, SOS, mapa, textos, SEO, JSON-LD, `ItemList.position`, sitemap y agentes. [Inventario y reglas de migración](https://github.com/Gunz-cop/Vet24-cr/issues/41) · [Decisiones del dueño](decisiones-dueno-2026-12-11.md)
