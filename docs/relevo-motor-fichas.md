# Relevo del motor de fichas veterinarias

**Rama compartida** `feat/motor-fichas-verificadas` · 29 de noviembre de 2026

## Objetivo y punto de partida

Implementar el [plan acordado](plan-implementacion-motor-fichas.md) sobre el [diagnóstico de las 112 fichas](investigacion-fuentes-fichas-veterinarias.md). La rama parte del plan `8e92058` y contiene la base de aplicación `8fb73f8`. El usuario pidió trabajar en esta rama y dejarla accesible para otras sesiones.

## Estado inicial

Abierta la implementación. Las áreas de trabajo son los contratos de evidencia, el investigador de sedes, las propuestas del panel, las salidas públicas y el piloto. Antes de retomar, comprobar el historial remoto y el estado de CI. Los hechos históricos sirven para pruebas. La confirmación actual de las clínicas requiere evidencia editorial real.

## Retomar el trabajo

```sh
git fetch origin
git switch feat/motor-fichas-verificadas
git pull --ff-only
git status --short --branch
git log -12 --oneline
npm ci
```

Usar Node 24. Registrar aquí los cambios comprobados, comandos de prueba, pendientes y decisiones que afecten a la siguiente sesión. Mantener las propuestas revisables, los datos privados fuera de Git y los despliegues separados del trabajo de rama.

## Primer bloque comprobado

El endpoint de lectura `GET /api/clinic-overrides/` filtra avisos por sede y vencimiento. `src/lib/live-overrides-client.ts` comparte una lectura por página y conserva un cierre vigente si falla la actualización. `src/lib/clinic-links.ts` unifica enlaces heredados. Se verificaron tres pruebas en `tests/unit/live-clinic-schedule.test.ts`, el inventario de rutas y la generación de tipos del Worker. La integración en tarjetas, filtros, agentes y panel sigue en curso.

## Hito 2 — reconciliación del enrutamiento y continuidad

- La PR [#53](https://github.com/Gunz-cop/Vet24-cr/pull/53) contiene el inventario reproducible de los 112 blobs de fichas (sin sidecars por sede) sobre `8fb73f8`. Sigue pendiente integrar ese incremento; no equivale a la deuda de #28/#29 ni al baseline público de #45.
- La [ejecución CI 46275273879](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46275273879) de #53 completó npm ci y build, pero falló en agent-markdown: la lista esperada de run_worker_first omitía las dos rutas de clinic-overrides añadidas en #51. Este commit sincroniza las dos verificaciones exactas sin ampliar el conjunto real de rutas ni desactivar controles.
- Estado de validación: pendiente de la nueva CI; no se afirma que hayan pasado npm test, check, Worker o Playwright. Revisar el resultado antes de integrar.
- #52 contiene el SDD reconstruido, no aprobado; #46 sigue bloqueando la migración pública de urgencias. Continuar la línea de adquisición independientemente.
- Siguiente tarea acotada: integrar el inventario #53 tras CI, extenderlo con hashes SHA-256 y parser YAML real conforme #28. Después portar selectivamente evidencia v1/v2 de F1 y probar PETS+ por sucursal.
- Política de relevo: actualizar al completar cada incremento verificable, al descubrir un bloqueo y antes de detener la sesión. Registrar commit/PR, pruebas ejecutadas y resultado, cambios no comprobados y una única siguiente tarea. No duplicar historial ni almacenar datos privados.
