# H26.5 — Revisión focalizada de cierre (implementador)

Candidato comprobado: `8c3f43b8e85d219a0a3ed4668ab97f54f0fcc720`, PR #63, CI [#194](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46536947474), job 142265284841. Base de comparación: `8b8f7ecdb643042292884f063b2aa9d05a4d584a` (auditoría H26.4 aportada por mantenedor). Siete commits, 36 paths modificados. Revisión de código remoto y logs, no auditoría independiente ni nueva ejecución local.

## Evidencia focalizada

CI #194: 422/422 unitarias, 4/4 Worker, 109 E2E iniciales, 1 flaky resuelta, 11 omitidas. Los 30 tests nuevos respecto de CI #187 constan aprobados por nombre en logs. Build, check, gates y dry-run completos. CI #190 y #193 fallaron por fixture y tipos de fixture respectivamente, corregidos sin relajar código funcional.

| Hallazgo | Resultado de revisión | Evidencia y límites |
| --- | --- | --- |
| H26.4-01 | Remediación validada en simulación | Cuatro tests SQL de lease/decisión vencidos y regresión. Inspector compara diario y exactitud editorial en batch primario, exige lease, aprobación y recibo simultáneamente activos según SQL. Observación, no garantía posterior a lectura. |
| H26.4-02 | Remediación validada en fronteras examinadas | Ocho tests de contrato, lector, CLI y procedencia. Parser de bytes detecta claves decodificadas duplicadas; alias exacto y único; build valida antes de loader. Cache SHA Git a280282ab90a622541d5ae2542b3a1f5b3a6d8b7 coincide con base auditada; 43 asociaciones intactas. No acredita alias remoto. |
| H26.4-03 | Remediación validada bajo política de snapshot exacto | Seis tests: expiración, resolución vigente, revocación, reemplazo, retiro, aislamiento y diagnóstico. Indicador histórico ligado al CAS y digest exact-rows:v2. Cambiar snapshot no arrastra automáticamente el hallazgo; retiro explícito sí. |
| H26.4-04 | Remediación validada para hosts conocidos | Seis tests: revisión, diagnóstico, persistencia, proyección, outbox y CLI. Lista explícita de 12 hosts con subdominios. No resuelve acortadores desconocidos ni redirecciones personalizadas. |
| H26.4-05 | Contención validada; P1/H-11 abiertos | Seis tests del gate de árbol Git; inventario recursivo no truncado del candidato confirma cero entradas research/. No impide push anterior a CI, otras rutas ni cambios del gate. |
| H26.4-06 | Limitación aceptada solo en simulación | Lock cooperante local, rename no transaccional con proveedor, no fsync del directorio. Conciliación manual previa a eventual reintento. No se autoriza mantenimiento real. |

## Reservas

La vigencia editorial en el diagnóstico preliminar sigue usando la hora de aplicación, aunque la observación incluye el reloj SQL y reserva/confirmación/inspector comprueban vigencia SQL. Una lectura preliminar con reloj atrasado podría dar ready_for_editor mientras el CAS posterior falla; no es autorización de escritura. Mantener esta distinción y uniformar antes de dar al diagnóstico carácter operativo. No confundir el alcance exacto del snapshot con retiro global. La lista de acortadores requiere verificación efectiva de destino cuando exista adquisición real. No se verificaron estado desplegado, historia de exposición, secretos, permisos ni protección de ramas. No se reabre ciclo de auditorías integrales ni se emite dictamen independiente.

## Dictamen y siguiente incremento

GO para desarrollo funcional exclusivamente sintético. NO-GO para datos privados reales, adquisición real del piloto, escritor Git, publicación, merge a main o producción. H-11 sigue abierta. No se modificaron fichas, caché, migraciones o runtime del escritor legacy en H26.5.

Siguiente H27.1: ampliar evaluación reproducible de adquisición e identidad por sede y reconciliación por campo, a partir de `scripts/clinics/research-simulate.ts`, `simulate-clinic.ts` y `branch-identity.ts`. Priorizar medición de abstenciones, falsos matches por sede y resultados deterministas de los seis casos P1, con fixtures sintéticos y salida de códigos agregados; no inventar referencia real ni conectar red. Revisar primero la cobertura existente para evitar duplicar casos. Mantener gates #46 y H-11. La siguiente revisión independiente, si se solicita, será focalizada en H26.5 y guardará informe en rama separada.
