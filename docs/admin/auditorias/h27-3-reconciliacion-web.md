# H27.3 — Reconciliación del sitio web candidato

Base `30da8f6bca9130bb8fe2e27c2d45347157c7890b`, CI #197 success (429 unitarias, 4 Worker, 110 E2E, 11 omitidas, 16/16 escenarios). Auditoría catálogo: 112 parseables, una incidencia, cero advertencias. Se añade `website-candidate-review.ts`: baseline explícito con URLs retiradas, hosts retirados, decisión protegida y IDs de fuente designados por caller. Se revisa únicamente el URL exacto recuperado sin redirect, permiso public_fact, identidad matched y observación disponible; la URL no sirve como ancla propia para esta decisión. Una página utilizada como fuente no se convierte automáticamente en sitio principal. Reutiliza política de enlaces directos (incluidos acortadores y retiros), conserva el valor original y requiere revisión ante cambio, conflicto o identidad insuficiente. Ninguna salida concede autorización o retiro automático. No se modifica adquisición, ni se añade red, ni se promueve evidencia de urgencias.

## Evaluación

Cinco escenarios adicionales: web nueva, página no designada, host retirado, redirección y autoancla. Se añaden cuatro pruebas puras y una integrada; oráculo compara decisión web exacta. Reporte v4 agrega acciones, motivos y conteos sin URLs. Métricas esperadas, pendientes de CI: 21 escenarios, 23 solicitudes, 22 llamadas simuladas, 15 fuentes objetivo aceptadas, cero falsas coincidencias; cinco revisiones web (tres conservar, dos revisar). Reproducir `node --test tests/unit/website-candidate-review.test.ts tests/unit/clinic-simulation.test.ts` y `npm run research:simulate`. Suite local completa no ejecutada aquí. 

## Límites

La designación es un input del caller, no prueba titularidad ni URL canónica; no se infiere homepage, no se sigue redirect, no se acredita accesibilidad futura. Comparación del valor histórico usa href de presentación, no reescritura. No se interpreta acceso fallido como retiro. Sin modificación de catálogo, main, D1 ni producción. H-11 abierta; piloto real y publicación bloqueados. Siguiente: reconciliación de identidad/dirección sin usar el dato bajo revisión como ancla, en fixtures sintéticos.
