# H30 — Ensayo integral sintético, escala a 112 sedes y congelación de evaluación

- **Rama:** `feat/h29-h31-aceleracion-codex`, sobre H29.
- **Quién revisa:** el implementador. **No es una auditoría independiente.**
- Sin red, DNS, reloj de pared, disco, producción, D1 remota, grants reales ni sitios reales. Todos los identificadores son sintéticos (`scale-NNN`, `gK.example.org`, `freeze-NNN`). **Esto no es un piloto P1 ni autoriza uno.**

## 30.1 Ensayo integral determinista

Módulo: `scripts/clinics/integral-rehearsal.ts` (`runIntegralRehearsal`, `summarizeRehearsal`).

Recorre el camino completo con dependencias inyectadas: validación del plan → grants sintéticos → **transporte revisado real** (grants por URL/destino/procedencia, DNS público solo IPv4, presupuesto y espaciado por grupo de host, reloj monotónico) con resolutor, marcador y reloj inyectados → adquisición con ritmo → reconciliadores → cobertura consolidada (H29.1) → informe público.

- **Reloj virtual:** `createVirtualClock` solo avanza cuando se le ordena; «dormir» solo lo adelanta. El ensayo no espera tiempo real.
- **Ritmo (cierra H28.3-02):** el transporte revisado **rechaza**, no espera, si no ha pasado un segundo en el mismo grupo. El ensayo añade fuera del transporte un *pacer* que espera (en tiempo virtual) hasta que el grupo esté listo y luego llama. Resultado medido: cero rechazos por espaciado o presupuesto.
- **Libro mayor** planeadas / alcanzaron el transporte / admitidas / ejecutadas / no enviadas, más rechazos por código fijo y esperas de ritmo. Invariantes comprobadas: `planeadas = alcanzaron + noEnviadas` y `alcanzaron = ejecutadas + rechazos`.
- **Sin reintentos, redirecciones ni rastreo:** cada URL se llama como máximo una vez; una redirección queda como código `redirect`; un 429 pone en pausa el resto del grupo sin llamada ni reintento.
- **Sin reutilización entre sedes:** los grants están ligados a (URL, sede, procedencia) y el plan rechaza una URL repetida (`duplicate_source_url`), que es la única forma en que dos sedes compartirían una fuente.
- **Determinismo:** `fingerprint` SHA-256 del informe canónico; dos ejecuciones dan el mismo JSON byte a byte, y cualquier cambio de comportamiento cambia la huella. El tiempo de servicio modifica la duración, no las decisiones.
- **Reloj de pared fijo por lote:** `simulateClinicBatch` recibe un `now` por sede; el ensayo usa el mismo instante, de modo que una pausa de 120 s por 429 **no caduca** durante el ensayo (conservador).

## 30.2 Escala a 112 sedes

Generador: `scripts/clinics/synthetic-scale.ts`. 112 sedes, cuatro por grupo de host (28 grupos), dos fuentes por sede ⇒ **224 solicitudes** y **8 por grupo** (justo el tope). Mezcla determinista de fallos (por índice, sin azar): 429, 500, redirección, sobredimensión, documento inválido y fuente de otra sede.

Resultado congelado en `tests/unit/h30-ensayo-escala.test.ts`:

| Medida | Valor |
| --- | --- |
| Planeadas / alcanzaron el transporte / admitidas / ejecutadas / no enviadas | 224 / 167 / 167 / 163 / 57 |
| Rechazos del transporte | `oversized` 4; ninguno por espaciado, presupuesto ni grant |
| Máximo de llamadas por grupo / hueco mínimo entre llamadas del grupo | 8 / 1120 ms (120 ms de servicio + 1000 ms) |
| Esperas de ritmo / duración virtual | 139 / 159 040 ms |
| Códigos de fuente | `available` 140, `rate_limited` 46, `temporary_failure` 24, `redirect` 5, `oversized` 4, `identity_unresolved` 3, `invalid_document` 2 |
| Decisiones sin salida (`missingDecision`) | 0 |

Límites comprobados en frontera (con código fijo y **sin llamada**): 112 sedes ok / 113 `clinic_limit`; 256 solicitudes ok / 257 `request_limit`; 8 por sede ok / 9 `clinic_request_limit`; 8 por grupo ok / 9 `source_host_budget_exceeded`; URL repetida `duplicate_source_url`; plan vacío `empty_plan`. Constantes comprobadas: 5000 ms, 250 ms de drenaje, 262144 bytes, 1 s de espaciado.

**Transporte no cooperativo a escala:** un marcador que nunca liquida en la sede 4 cierra la corrida de forma irreversible: ninguna llamada posterior, ninguna propuesta telefónica, `runStatus: transport_stalled` en el informe y en la cobertura consolidada.

CLI de reproducción: `node scripts/clinics/research-rehearse.ts --synthetic` (también `npm run research:rehearse`). Sale con código ≠ 0 si la corrida queda interrumpida o la verificación de congelación falla. **No se ha añadido a `ci.yml`**; queda como recomendación para la integración.

## 30.3 Congelación de referencias, muestra y huellas (para P2)

Módulo: `scripts/clinics/evaluation-freeze.ts`. **Solo el mecanismo**, aplicado a candidatos sintéticos. Elegir la muestra real exige la definición del propietario de «marca histórica» y una instantánea de catálogo revisada; no se hace aquí.

- **Muestra:** 42 sedes = 21 con marca histórica + 21 controles, elegidas por orden SHA-256(semilla + slug) dentro de cada estrato (determinista, independiente del orden de entrada).
- **Holdout:** 14 sedes (7 por estrato, mínimo 14), **selladas en el sentido de «no se guarda la referencia»**: el manifiesto solo guarda su huella SHA-256 **sin sal**, que detecta alteraciones pero no es secreta (valores de baja entropía se pueden recuperar por fuerza bruta y la huella sirve de oráculo); un holdout real necesita un compromiso con clave (HMAC) fuera del repositorio; las 28 restantes conservan su referencia para desarrollo.
- **Nunca las seis sedes de ajuste** (Medical Care, Drs. Chacón, Atlantic Vet, PETS+ San Antonio, PETS+ Gravilias, Gocha = `pilotSlugs`): se excluyen antes de ordenar, de modo que ni entran ni desplazan la selección; un manifiesto que las contenga falla en `verifyFreeze`.
- **Huellas:** SHA-256 de JSON canónico (claves ordenadas, solo números finitos) ligado al slug; huella del manifiesto sobre selección y entradas. `verifyFreeze` informa solo de conteos y códigos fijos (`reference_drift`, `manifest_altered`, `holdout_unsealed`, `tuning_sede_in_sample`, `holdout_too_small`…), nunca de qué valor cambió.
- **Indicadores reales:** `realPrecision` y `realRecall` son `not_evaluated`; nada calculado aquí es una precisión.

## Qué falta

1. Aplicar la congelación a un catálogo real revisado y decidir la definición de «marca histórica» (propietario).
2. Revisión independiente del diff y de la decisión de diseño de H28.3 sobre candidatos tras interrupción.
3. Ensayo real P1 (no autorizado) para cualquier métrica de precisión.
4. H-11, #46, #45 y #57 siguen abiertos.

## Ejecución

`node --test tests/unit/h30-ensayo-escala.test.ts tests/unit/h30-congelacion.test.ts`: 8 + 6 pruebas. Suite completa y demás comprobaciones: ver [relevo-aceleracion-codex.md](relevo-aceleracion-codex.md).
