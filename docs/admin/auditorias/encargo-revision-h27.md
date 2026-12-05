# Encargo independiente — H27.1–H27.6 (funcional)

Repositorio `Gunz-cop/Vet24-cr`, rama `feat/motor-fichas-integracion-p1`, PR #63. Corte inmutable a revisar: `8986821857a2c82c49e2c3e7bf33337c49fb2300` (CI #201, run 46761778724). Base anterior H26.5: `c18246aea1bf106153798a809a920c7bc788ddef`. No auditar HEAD mutable ni incluir H28.1. Trabajar en rama separada, sin modificar rama compartida, main, D1, producción o datos reales. No fusionar ni activar red. H-11 permanece abierta.

## Objetivo

Revisión adversarial funcional focalizada, no repetición integral de H26. Examinar adquisición acotada, identidad independiente, reconciliación por campo, estados de abstención, retiros, contradicciones, aislamiento multisedes, cooldown, presupuestos, reporte minimizado y contrato congelado. Identificar casos en los que un resultado aparentemente correcto supera el oráculo pero cruza sede, restaura un valor retirado o usa el dato bajo revisión como ancla propia. Verificar que la suite no mide precisión real y que el gate no concede autorización. Revisar expresamente campos no evaluados y límites del transporte inyectado. Reproducir contraejemplos con fixtures exclusivamente sintéticos y reloj fijo. Ejecutar `npm run check`, `npm test`, `npm run research:simulate` en Node 24 si entorno lo permite; distinguir evidencia ejecutada de inspección. No conceder permisos ni consultar sitios de clínicas.

## Entrega

Informe en `docs/admin/auditorias/h27-revision-independiente.md` dentro de rama propia, SHA auditado y SHA de informe, conteos P0–P3, contraejemplos reproducibles, alcance/limitaciones y dictamen GO/NO-GO separado para desarrollo sintético y P1 real. El segundo requiere cerrar H-11 y puertas operativas; no aprobarlo por CI. No corregir código compartido en esta auditoría. Señalar cambios mínimos recomendados y evitar duplicar hallazgos conocidos H26.4 salvo evidencia de regresión.
