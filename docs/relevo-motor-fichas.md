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
