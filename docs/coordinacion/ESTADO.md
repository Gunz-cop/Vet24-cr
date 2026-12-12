# Vet24CR · Estado

> Toda sesión, de cualquier agente, empieza leyendo este archivo y termina actualizándolo. Si no se actualizó, la sesión no terminó.

**Actualizado:** 2026-12-12 00:30 (CR) · **Por:** Claude Code, por encargo del arquitecto principal (Claude) · **main:** `a935c40`

## Objetivo
Un motor fiable: que las 112 fichas reales den datos correctos (horario, contacto, urgencias) y una sola decisión de disponibilidad en todo el sitio. Lo visual está en pausa.

## Fuente de verdad
- Plan de Astra: `docs/plan-implementacion-motor-fichas.md`, copiado sin cambios del commit 8e92058 (PR #50). Es la fuente de verdad y se sigue su orden de entregas.
- SDD de disponibilidad: `docs/sdd-retirada-tiers-publicos.md`, aprobado y en main desde `8e1c4e8` (PR #52).
- Toda desviación del plan requiere el sí de Gonzalo y va en `DECISIONES.md`.

## Roles
- **Gonzalo:** decide y aprueba.
- **Claude:** rumbo, encargos y auditoría independiente.
- **Codex / Claude Code:** implementan encargos concretos. Fusionan a main solo con el visto bueno de la auditoría de Claude.
- **ChatGPT:** segunda opinión puntual, sin sesión fija.
- Quien implementa no se audita a sí mismo.

## Entregas del plan
| # | Entrega | Estado |
|---|---|---|
| 0 | Punto de comparación (112 fichas) | **Hecha**: PR #78 en main (`a935c40`), solo docs, datos y scripts de medición |
| 1 | Lector de fichas y evidencia | **Hecha**: PR #79 en main (`153bfb3`), HTML público idéntico |
| 2 | Webs, redes y horarios por sede | Pendiente; la parte de horario arregla 24 fichas |
| 3 | Corrección y publicación por panel | Parcial; no hace falta para la 4 |
| 4 | Una sola disponibilidad en todo el sitio | Desbloqueada: #46 cerrado con el PR #52 |
| 5 | Piloto de 42 sedes reales | Pendiente; el piloto ya está confirmado |

## Ahora
1. Issue #45: candado de CI que congela los usos públicos de tiers (PR #82).
2. Entrega 2, parte de horario.

## Siguiente
Entrega 4 (una sola disponibilidad, sin tiers públicos) → entrega 5 (piloto de 42).

## Pendientes anotados
- Dos scripts del panel de administración (`nueva.astro` y `editor-evidence-source`) salen en los archivos públicos del sitio (`dist/client/_astro/`) y leen `emergency_tier`. Quedan congelados por el candado; falta decidir dónde deben vivir.
- La portada publica en sus datos estructurados (JSON-LD) «Lista de las mejores clínicas veterinarias…». Es lenguaje de ranking que el SDD saca del sitio. Queda congelado por el candado de tiers (#45) y se quita con #40.

## Casos de prueba obligatorios
Medical Care (fuente vieja 9–21 vs 24/7) · Gocha (guardia telefónica ≠ puerta abierta) · PETS+ San Antonio vs Gravilias · Drs. Chacón (línea de urgencias sin confirmar) · Atlantic Vet (teléfono equivocado).

## Medición de referencia (entrega 0, main `eadb535`)
Viernes 10:00: 68 abiertas en Inicio, 57 en «Abierto ahora», 44 por confirmar de 112. De madrugada, 6 de las 21 fichas con marca 24/7.

## Laboratorio
`laboratorio.vet24cr.com` sirve para probar el motor con las 112 fichas reales y compararlo con producción, no para diseño. Se construye con la marca `IS_LAB` (PR #80). El panel editorial del laboratorio es la base para la entrega 3, que se conversa antes de programarla.

## Límites
main se publica sola en Cloudflare al fusionar, así que nada se fusiona sin la auditoría de Claude. No se tocan credenciales ni la base remota. Nada fuera del plan sin el sí de Gonzalo.

## Bitácora de sesiones
- **2026-12-11** · Se reconduce el proyecto al plan de Astra. PR #77 fusionado (quita el teléfono equivocado de Atlantic Vet). Arrancan la entrega 0 y la revisión de #52.
- **2026-12-11/12 (cierre 23:57 CR)** · PR #52 (SDD de disponibilidad) aprobado y fusionado; #46 cerrado. Entrega 1 (PR #79) en producción, HTML público idéntico. Laboratorio arreglado (PR #80: `IS_LAB`, redirección 302, blob LF, UTF-8), main `1b48924`.
- **2026-12-12 (00:30 CR)** · Claude Code actualiza el PR #78 contra main y lo marca listo; sube este archivo, `DECISIONES.md`, la bitácora del artículo y el plan de Astra; abre el candado de tiers (#45). Nada de esto cambia el sitio público.
