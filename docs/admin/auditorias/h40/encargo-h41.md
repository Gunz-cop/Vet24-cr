# H41 · Encargo focalizado: auditoría independiente de H40 (continuidad integral F4)

**Para:** auditor independiente (no quien implementó H40).
**Candidato:** el SHA final de `fix/h40-f4-continuidad-invariantes` comunicado con este encargo (un archivo no puede contener el SHA de su propio commit). Evidencia de partida: [implementacion-h40.md](implementacion-h40.md), [mutacion-resultado.json](mutacion-resultado.json), [ADR-F4-004](../../f4/adr-f4-004-continuidad-integral.md) §11–§12, [contrato §8](../../f4/contrato-dossier-store.md).

**Límites:** solo infraestructura local y fixtures (Miniflare, repositorios Git temporales, testigo en memoria). No modificar `main`, las ramas auditadas, PR #63, PR #65, producción, Cloudflare, la D1 remota, las fichas ni Linkzip. No fusionar ni desplegar. H-11 sigue abierta; toda respuesta del coordinador debe llevar `authorization: not_granted`. No iniciar F5.

## 1. Qué verificar (por orden de riesgo)

1. **Cierre de H39-01..07 contra las sondas originales.** Reejecutar `docs/admin/auditorias/h40/reproducir-h39.sh` contra la base H39 (deben reproducir) y escribir, sin mirar las pruebas H40, una sonda invertida propia por hallazgo contra el candidato. Cualquier sonda que reproduzca el defecto sobre el candidato es un hallazgo P1.
2. **Protocolo de transición (`continuity.ts`).** Intentar: una escritura de un componente cubierto que no pase por `transition`; una lectura proyectada sin la consulta de estado en el mismo lote; un lote sin respuesta cuyo estado quede ni igual ni un paso por delante; dos instancias con el mismo testigo y lecturas cruzadas. Revisar en particular el cercado/adopción de `settle` (residual §6.6 del informe) y el reintento acotado de `stable`.
3. **Sobre integral y restauración.** Falsificar con la clave pública de fixture: misma secuencia con otro contenido, manifiesto incoherente, componente ausente, columnas de más o de menos, base no vacía, otra identidad, sobre antiguo, sobre con transición pendiente. Todo debe rechazarse sin efecto sobre la base ni sobre el testigo.
4. **Despacho único y cuarentena (`git-reconciliation.ts`).** Buscar cualquier camino en que `stageRef` se llame dos veces para una fixture (diario perdido, restaurado, UUID nuevo, pérdida total de base y testigo — C11) o en que un negativo del testigo se borre o se ignore.
5. **Sustitución (`supersedes`).** Ver el residual §6 del informe: el replay no consulta la revisión histórica del registro. Construir, con la clave de fixture, un respaldo cuya sustitución no estuviera justificada por un retiro y valorar el impacto real (unicidad y no-reviviscencia deben mantenerse igualmente).
6. **CAS del registro.** Reproducir la carrera S09 con barreras distintas (antes de la lectura, entre lectura y lote, respuesta perdida) y comprobar que nunca hay unión ni duplicado.
7. **Campaña de mutación.** Reproducir con `node docs/admin/auditorias/h40/mutacion.mjs` (ver cabecera) en worktrees aislados; revisar cada equivalencia declarada y añadir al menos cinco mutantes propios sobre `continuity.ts` y `git-reconciliation.ts`.
8. **Residuales documentados.** Confirmar o refutar cada punto de §6 del informe (0003 fuera del manifiesto, auditoría excluida, almacén simulado, crecimiento del historial, pérdida simultánea de base y testigo).

## 2. Entregables

- Dictamen por hallazgo H39-01..07: cerrado / no cerrado / cerrado con reservas, con la sonda que lo sustenta.
- Lista de hallazgos nuevos (P1–P3) con reproducción mínima local.
- Veredicto sobre la campaña de mutación (equivalencias aceptadas o rechazadas).
- Recomendación explícita sobre si F4 puede considerarse aceptado como fixture y qué condiciones quedan para F5 (sin autorizarlo).

Sin push salvo la rama de evidencia que el dueño autorice; sin PR; sin despliegue.
