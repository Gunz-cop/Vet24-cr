# H27.6 — Consolidación de aceptación P1 sintética

Base `c54170678b165c49d286df335ffcd955f0cb9bac`, CI #200 success (445 unitarias, 4 Worker, 109 E2E iniciales + una flaky resuelta, 11 omitidas, 26/26 escenarios, lote de seis sedes aprobado). Referencias normativas: `docs/plan-implementacion-motor-fichas.md`, revisión de secuencia del 29 de noviembre; `docs/auditorias/motor-fichas/preflight-p1.md`. Se conserva la separación entre desarrollo sintético, piloto real de seis sedes, piloto editorial de 42 y salida pública.

## Contrato ejecutable

`synthetic-p1-acceptance.ts` fija explícitamente 26 nombres agrupados por contacto, adquisición, identidad de sede, redes, web e identidad por campo. Exige inventario completo sin duplicados, siete checks individuales, seis checks del lote, denominadores de adquisición del corte (29 solicitudes, 28 llamadas, 20 aceptadas objetivo, cero falsos matches y cero desconocidas aceptadas) y siete campos de cobertura del lote. No se deriva el inventario esperado de las salidas del motor. Los cambios intencionales de escenarios requieren revisión de este contrato. El gate complementa, no reemplaza, los oráculos exactos de los fixtures. CLI v7 incluye `acceptance`; un fallo da exit no cero. No autentica un informe externo ni acredita referencia real; es una verificación in-process sobre informes sintéticos minimizados.

## Alcance por campo

| Campo | Capacidad evaluada |
| --- | --- |
| telefono1 | Candidato de contacto ordinario, sin rol de urgencias |
| web, facebook, instagram | Candidato editorial, no publicación |
| nombre, zona, direccion | Revisión protegida, sin modificación automática |
| telefono2, whatsapp, provincia, location, schedule_v1 | No evaluados por el flujo integral de adquisición/reconciliación actual |
| Urgencias | Bloqueadas; contrato separado #46 |

Los objetivos del plan (recuperar >=90% de hechos respaldados y evaluables, preservar 100% de decisiones válidas salvo reemplazo respaldado y cero errores críticos) no se declaran satisfechos mediante fixtures de ajuste. `realPilot.recoveryRate` y `validDecisionPreservationRate` permanecen null. El piloto real exige referencia y anclas independientes, grants revisados, entorno privado comprobado, cierre H-11 y aprobación humana explícita. La salida pública exige además escritor real revisado, aprobación editorial, aceptación de superficies y #46 para urgencias. No se modifica preflight ni se emiten grants.

## Reproducción y límites

Cinco pruebas nuevas, incluyendo eliminación/duplicación/sustitución de escenarios, checks faltantes, falsas coincidencias, solicitudes inesperadas, decisiones de campo ausentes y no autorización. Ejecutar `node --test tests/unit/synthetic-p1-acceptance.test.ts` y `npm run research:simulate`. CI propia pendiente, suite local no ejecutada aquí. El gate es código versionado modificable, no un control independiente de confianza; no se ha ensayado red o persistencia operativa. Sin cambios en catálogo, main, D1 ni producción. H-11 y #46 abiertos. Siguiente: revisión independiente focalizada de capacidades H27 (no otra auditoría integral de seguridad), preparar protocolo privado, y cubrir campos ordinarios adicionales de manera sintética mientras las puertas reales estén cerradas.
