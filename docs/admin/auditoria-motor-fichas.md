# Auditoría adversarial del motor de fichas — Hito 25

## Mandato

Revisión independiente de solo lectura del SHA exacto que se indique al iniciar la auditoría, en feat/motor-fichas-integracion-p1 (PR #63). No modificar ramas, aplicar migraciones remotas, invocar GitHub con credenciales de escritura, usar D1 real, fusionar o desplegar. Usar clon y fixtures locales. El objetivo es refutar garantías, no confirmar el diseño. La CI verde es evidencia limitada, no aprobación de seguridad.

## Alcance y pruebas

- Leer docs/relevo-motor-fichas.md, docs/admin/frontera-publicacion-privada.md y docs/seguridad-aplicada.md; identificar supuestos, límites y evidencia H-11.
- Inspeccionar el diff completo respecto de main y las llamadas entrantes: src/worker.ts, src/pages/api/admin/[...path].ts, src/lib/admin/api.ts, src/lib/admin/proposal-runner.ts, configuración, cron y cualquier escritor alternativo. El escritor legacy aún no está vinculado a los controles nuevos. Determinar si puede enviar evidencia privada, saltar permisos o modificar Git mediante cualquier ruta/estado/configuración.
- Verificar proyección exacta (solo web/facebook/instagram), YAML/Astro, datos no previstos, URLs maliciosas, aliases, encoding, caché y manifiestos fabricados, árbol/commit/ref/PR divergentes, namespace y observaciones incompletas. Buscar filtraciones incluso en blobs huérfanos, logs, errores, PR y artefactos de CI.
- Revisar roles Access, identidad/actor, aprobación explícita, huella, expiración, revocación, separación de funciones y todos los puntos de revalidación. Intentar acceso por ausencia de registro, roles revocados, datos de aprobación fabricados, referencias desactualizadas y llamadas directas a preflight antiguo.
- Revisar migraciones 0003–0008, integridad D1, CAS, consistencia primaria, reservas inciertas, concurrencia, replay, manipulación del prefijo, pérdida de respuesta, crash y ventanas TOCTOU. Distinguir garantías de un simulador de garantías de un escritor real.
- Verificar que el inspector solo informa estado registrado y no otorga autoridad. Evaluar si se puede alterar una fila verificada sin detección, si falta aislamiento o hay recuperación ambigua. No implementar reanudación automática.
- Ejecutar npm ci, npm run check, npm test, npm run test:admin:worker y E2E locales si es viable; documentar versiones, comandos, resultados, flaky/skip, pruebas faltantes y reproducir hallazgos con casos adversariales locales sin datos reales.

## Entregable

SHA auditado, relación con main, lista de hallazgos priorizada P0/P1/P2/P3, archivo/línea, condición de explotación, impacto, reproducción mínima segura y corrección recomendada. Separar defectos demostrados, riesgos teóricos y bloqueos conocidos; indicar qué no se pudo verificar. Emitir dictamen específico sobre el candidato sintético y otro sobre elegibilidad de piloto real. No declarar H-11 cerrada ni autorizar publicación sin evidencia de ausencia de bypass/filtración y controles de extremo a extremo. No corregir hallazgos durante la auditoría salvo nueva instrucción explícita.
