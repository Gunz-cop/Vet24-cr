# Vet24CR · Decisiones

Una línea por decisión: fecha, qué se decidió, quién lo aprobó.

- 2026-12-11 · El plan de Astra (PR #50) vuelve a ser la fuente de verdad; lo visual queda en pausa. · Gonzalo
- 2026-12-11 · Claude lleva el rumbo y la auditoría; Codex y Claude Code implementan; ChatGPT solo como segunda opinión. · Gonzalo
- 2026-12-11 · Se quita a mano el teléfono equivocado de Atlantic Vet sin esperar al motor (PR #77); se mantiene como caso de prueba. · Gonzalo

## 2026-12-11 (20:46 CR) — Guardia por llamada cuenta como 24/7
- Decisión de Gonzalo: una veterinaria con guardia que responde por teléfono y llega o abre cuenta como 24/7 ("Para mí eso es 24/7").
- Cómo se aplica: sale en el botón SOS y en el filtro de abiertas, con la indicación pública "Llama antes de ir", porque la puerta puede estar cerrada hasta que llegue la persona de guardia.
- Distinción interna: 24/7 con personal en el lugar vs 24/7 por guardia telefónica. Ambas son 24/7; solo cambia la indicación.
- Afecta: caso Gocha, entrega 4, PR #52.

## 2026-12-11 (20:46 CR) — Fuera los tiers del sitio público
- Decisión de Gonzalo: los tiers (A, B, C) dejan de mostrarse. Motivos (sus palabras): confunden a la gente, "emergencia parcial" no tiene sentido, no están explicados, y "se presta para calificar veterinarias".
- Cómo se aplica: ningún tier en fichas, filtros, botón SOS, mapa ni textos SEO. El motor decide con hechos concretos (horario de hoy, 24/7 confirmado, guardia por llamada, fecha de la última confirmación), no con una letra.
- Coincide con el cambio 2 pedido a PR #52 (resolvedor único sin tiers). También explica el bug VEHASA, donde el orden por tier pesa más que estar abierta.

## 2026-12-11 (20:48 CR) — Piloto de 42 confirmado
- Gonzalo confirmó el piloto de la entrega 0: 21 veterinarias con marca 24 h y 21 de control (incluye PETS+ San Antonio, Gravilias, Medical Care y Gocha); 14 quedan fuera como reserva. Detalle en PR #78.

## 2026-12-11 (21:22 CR) — SDD de disponibilidad aprobado para implementación
- Gonzalo aprobó ("Lo apruebo") el SDD docs/sdd-retirada-tiers-publicos.md en el commit 5b64fca (SHA-256 31dacf7b945be6cff3c2d2c9c944017faa9aeb8a2ecb3b1819ff84268480d89f), PR #52 en c511d83, tras mi auditoría independiente.
- Siguiente: marcar aprobado con fecha, fusionar PR #52 (Gonzalo), enlazar #38–#45, cerrar #46, empezar entrega 1.

## 2026-12-11 (22:09 CR) — Teléfonos y web también exigen evidencia
- El plan de Astra pedía retener en revisión solo redes y horario con evidencia incompleta. Codex agregó web y teléfonos (telefono1, telefono2, whatsapp) en PR #79.
- Gonzalo decidió conservarlo ("Sí, teléfonos también"). Motivo: caso Atlantic Vet. Borrar un dato no se retiene.

## 2026-12-11 (22:17 CR) — Codex fusiona a main
- Gonzalo decidió que Codex suba a main ("Codex sube a main"); también carga ramas en el laboratorio.
- Cómo se aplica: los prompts dicen que Codex fusiona solo después de que Gonzalo le pase el visto bueno de mi auditoría. main se publica solo en Cloudflare al fusionar.

## 2026-12-12 (00:23 CR) — Claude Code también puede fusionar a main
- Gonzalo dio paso a que Claude Code trabaje y fusione a main mientras Codex descansa ("Claude Code tiene la posibilidad de aplicar en main").
- Cómo se aplica: igual que con Codex, Claude Code fusiona solo después del visto bueno de la auditoría de Claude.
