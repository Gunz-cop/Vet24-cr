# H28.2c — Contrato semántico congelado y regresiones H27

Base `00f1c9eafaa8361235b1ef7997ecaf041d0f29d6`, CI #204 success: 463 unitarias, 4 Worker, 109 E2E + una intermitente resuelta, 11 omitidas; 26 escenarios H27, 7 adicionales y lote aprobados. Remediación candidata A27-08 (P3), [informe independiente](https://github.com/Gunz-cop/Vet24-cr/blob/84377ea3ef7ea84bde2f7ecbb269e43c3caadf77/docs/admin/auditorias/h27-revision-independiente.md).

## Cambios

Se añaden seis escenarios obligatorios al inventario: A27-01 alias social retirado y deduplicado, A27-02 alias web retirado, A27-03 retiro de identidad con otra capitalización, A27-04 contradicción parcial dentro del documento, contradicción en segunda fuente con dos nodos y afirmación parcial no resuelta. El oráculo compara también las señales cerradas `targetPhoneConcern` por fuente, sin exportar teléfonos descartados.

El gate contiene una tabla de decisiones escritas explícitamente, independiente de los fixtures y de sus oráculos: acción, motivo y número de candidatos de teléfono y cada campo evaluado, conteo de candidatos sociales, señales de preocupación por fuente; totales de decisiones por grupo y semántica de las seis filas del lote. Un caso que declare checks verdaderos pero cambie su significado, incluso intercambiando decisiones con otro caso para mantener totales, falla. Los grupos de cobertura contabilizan decisiones semánticamente conformes. El informe individual pasa a schema 6; aceptación a schema 2; CLI agregada a schema 9. No se imprimen valores privados, URLs ni números rechazados. Se mantiene H28.1 separado.

## Métricas esperadas (pendientes de CI)

32 escenarios individuales, 37 solicitudes, 36 llamadas, 26 fuentes target aceptadas, 4 target retenidas, 2 de otras sucursales retenidas y 5 desconocidas retenidas; cero aceptaciones falsas o desconocidas. Teléfono keep 25 / propose 2 / review 5; 11 sin evidencia utilizable. Social keep 3 / review 3; web keep 4 / review 2; identidad keep 4 / review 4. Lote H27 sin cambios. Tres pruebas nuevas: mutaciones adversariales de semántica y totales, desaparición de señales y decisiones de campo, y seis regresiones exactas con comprobación de privacidad. Reproducir `node --test tests/unit/synthetic-p1-acceptance.test.ts tests/unit/clinic-simulation.test.ts` y `node scripts/clinics/research-simulate.ts --synthetic`.

## Límites y siguiente paso

El gate congela semántica mínima y denominadores, no cada byte de los fixtures; los valores exactos se siguen verificando en el oráculo de cada escenario. No protege frente a cambios coordinados del propio gate y los fixtures; eso requiere revisión independiente del diff. No mide precisión real ni autoriza operación. CI propia pendiente; no ejecuté suite local. A27-01/02/03/04 ya superaron CI previa; cierre independiente pendiente. H28.2d aborda A27-05/06/07; H28.2e A27-09. H-11 abierta, piloto real y publicación NO-GO; sin cambios en main, D1, catálogo o producción.
