# H29 — Cobertura funcional del motor de fichas

- **Rama:** `feat/h29-h31-aceleracion-codex`, sobre H28.3 (desde `21945d802a3cff3419f5ef60a1846b7bcef895ce`, PR #63).
- **Quién revisa:** el implementador. **No es una auditoría independiente** y no cierra ningún hallazgo.
- Todo es sintético y local: sin red real, sin producción, sin D1 remota, sin grants reales, sin cambios de catálogo ni de fichas.
- **Qué mide y qué no:** cuántas decisiones planificadas produjeron un *candidato para un editor*. **No** mide si el candidato es verdadero. No hay hechos verificados ni precisión real: `verifiedFacts` y `realPrecision` se emiten como `not_evaluated` (nunca `0` ni una tasa). Un candidato no es un hecho confirmado; el reconciliador nunca autoriza.

## 29.1 Cobertura consolidada

Módulo: `scripts/clinics/consolidated-coverage.ts` (`consolidateCoverage`). Informe versionado (`schemaVersion: 1`, `scope: candidate_only`), **aditivo**: `research-simulate.ts` pasa a `schemaVersion: 10` y añade el bloque `consolidated`; el bloque `batch.coverage` heredado y el gate de aceptación P1 congelado no se tocan.

Denominadores explícitos por campo:

| Contador | Significado |
| --- | --- |
| `universe` | Ranuras de decisión en alcance (sedes, días de semana o fechas, según `unit`) |
| `planned` / `notPlanned` | Con línea base de confianza suministrada / sin ella. La ausencia **nunca** es un valor vacío |
| `missingDecision` | Planificado pero sin decisión: **defecto**, no una abstención |
| `outcomes.candidates` | Al menos un candidato para el editor (excluye lo siguiente) |
| `outcomes.agreements` | La fuente repite el valor actual: corroboración, **no** recuperación |
| `outcomes.conflicts` | Candidatos en desacuerdo; ninguno preferido |
| `outcomes.protectedDecisions` | Candidato que difiere de una decisión humana protegida |
| `outcomes.abstentions` | Ningún candidato, con motivo (`abstentionReasons`, vocabulario fijo + `other`) |
| `proposals` | Solo `telefono1` puede ser `propose`; cualquier otro campo debe dar 0 |
| `candidateRate` / `abstentionRate` | `{numerator, denominator, ratio}`; `ratio` es `null` si nada estaba planificado. **No es precisión** |

Invariante comprobada en ejecución (`coverage_invariant`): `planned = missingDecision + Σ outcomes` y `planned + notPlanned = universe`. Las abstenciones no suman a `candidates`. Una corrida interrumpida (`transport_stalled`) convierte las propuestas telefónicas en `run_interrupted` y queda visible en `runStatus`. El informe contiene solo nombres fijos, códigos fijos y enteros: sin slugs, valores, URL, hosts ni identificadores, y un motivo desconocido se cuenta como `other` sin repetirse.

Las filas `horario` (unidad: día de semana, siete por sede) y `horarioExcepciones` (unidad: fecha) conservan su propio denominador y quedan fuera de `clinicFieldTotals`.

## 29.2 Provincia y ubicación

- **Provincia** (`provincia`): `addressRegion` explícito del nodo de dirección de una entidad de sede resuelta; coincidencia exacta (sin acentos ni mayúsculas) con las siete provincias de `zones.ts`; nunca se infiere de la zona, el teléfono o el dominio y **nunca es ancla de identidad**. Decisión protegida como el resto de la identidad (`keep`/`review`, nunca `propose`). El valor compuesto heredado se conserva tal cual.
- **Ubicación** (`ubicacion`): solo un nodo `GeoCoordinates` tipado de una entidad única, con permiso `public_fact` y un host que no sea de Google; números finitos en rango, redondeados a 6 decimales, nunca `(0,0)`. Caja de revisión territorial de Costa Rica (`lat 8–11.3`, `lng −86 a −82.5`); fuera de ella → `out_of_territory`, sin candidato. Tolerancia de comparación `0.0005°` por eje (≈55 m; hasta ≈78 m en diagonal): acuerdo, conflicto y retiro. La fuente solo puede ser `official_site`; `clinic_confirmed` y `operator_pin` requieren un humano y no se producen. No hay datos de Google Maps ni de GBP como fuente almacenable. Cada diferencia es `review`.

## 29.3 Horarios ordinarios

Módulo: `scripts/clinics/schedule-candidate-review.ts`. **Solo horario ordinario** (`schedule_v1`); la disponibilidad de urgencias pertenece a la issue #46 y el módulo emite la constante `emergencyAccess: 'not_derived'`: un 24/7 comercial no implica atención de emergencia presencial. Entrada: observaciones tipificadas (no hay extractor de HTML todavía; ver «Límites»).

Semántica preservada: día omitido o `unknown` ≠ cerrado; `closed` y `appointment` exigen declaración explícita; turnos partidos se conservan y se fusionan solo si son contiguos (el solapamiento es inválido, no se fusiona); un cruce de medianoche abre el día siguiente y un día mencionado solo como desbordamiento es `partial_day`, no una afirmación; una excepción afecta a una fecha y caduca sin tocar la semana habitual; la fecha civil es de Costa Rica (UTC−6, sin horario de verano; 05:59Z sigue siendo el día anterior); una ventana acotada no es la semana habitual; observaciones obsoletas (≥180 días), futuras, de otra zona horaria o con identidad no resuelta no aportan nada y una fuente no resuelta invalida toda la decisión. Conflictos, días protegidos y valores retirados se conservan. `previewAcceptedCandidates` solo aplica, por elección explícita, candidatos únicos `schedule_review_required` y valida con el esquema real; no es una publicación.

## Matriz por campo

| Campo | Capacidad actual | Decisiones posibles | Límites | Pruebas | Cobertura sintética (esc. H29.1) | Puertas pendientes |
| --- | --- | --- | --- | --- | --- | --- |
| `telefono1` | JSON-LD `telephone`; única propuesta posible | keep / review / propose | Veto por contradicción de la sede; sin propuesta tras interrupción | clinic-simulation, h27-contraejemplos, h28-3 | 4 plan.: 1 acuerdo, 3 abstenciones | H-11; revisión independiente |
| `telefono2` | `ContactPoint` en línea, rol cerrado | keep / review | Sin ancla telefónica; sin roles genéricos ni de emergencia | synthetic-additional-contacts, h28-3 | 3 plan.: 1 candidato, 2 abst. | #46 (urgencias fuera) |
| `whatsapp` | Ídem | keep / review | Ídem | Ídem | 3 plan.: 1 candidato, 2 abst. | Ídem |
| `web` | URL de sede | keep / review | Retiro por clave de bloque (sin `www`, fragmento, punto final); consulta distinta | website-review, h28-3 | 3 plan.: 1 acuerdo, 2 abst. | H-11 |
| `facebook` / `instagram` | `sameAs` | keep / review | Aviso `cross_branch_candidate`; perfil ambiguo sin candidato | social-candidate-review, h28-3 | 3 plan.: 1 candidato, 2 abst. c/u | H-11 |
| `nombre`/`zona`/`direccion` | JSON-LD | keep / review (protegido) | El valor evaluado no actúa de ancla | identity-candidate-review | 3 plan.: 1 acuerdo, 2 abst. c/u | H-11 |
| `provincia` | `addressRegion` exacto | keep / review (protegido) | Nunca ancla; nombres exactos | h29-region-location | 3 plan.: 1 protegida, 2 abst. | H-11 |
| `ubicacion` | `GeoCoordinates` tipado | keep / review | Solo `official_site`; sin Google; caja territorial; ≈55 m | h29-region-location | 3 plan.: 1 candidato, 2 abst. | Humano para `clinic_confirmed`/`operator_pin` |
| `horario` | Observaciones tipificadas (7 ranuras/sede) | keep / review | Solo ordinario; `emergencyAccess: not_derived` | h29-schedule | 14 plan.: 2 candidatos, 12 abst. | #46; extractor real |
| `horarioExcepciones` | Ídem, por fecha | keep / review | Presupuesto de 60 excepciones; fechas pasadas ignoradas | h29-schedule | 0 en el escenario | #46 |

Escenario: cuatro sedes sintéticas (coincidente, otra sede, 429, solo teléfono) con oráculo derivado a mano en `scripts/clinics/synthetic-coverage.ts`; se reproduce con `node scripts/clinics/research-simulate.ts --synthetic` (`consolidated.pass`).

## Límites declarados

1. **No hay extractor de horarios ni de provincia/ubicación fuera de JSON-LD:** el horario entra como observación tipificada y no se lee de HTML libre.
2. La cobertura es de *candidatos*, no de verdad; la precisión real sigue sin evaluarse hasta un P1 real autorizado (fuera de alcance).
3. La nota de diseño de H28.3 (candidatos tras interrupción) sigue pendiente de revisión independiente.
4. H-11, #46, #45 y #57 siguen abiertos y no se implementan aquí.

## Ejecución

`node --test tests/unit/h29-consolidated-coverage.test.ts tests/unit/h29-schedule.test.ts tests/unit/h29-region-location.test.ts`: 8 + 8 + 7 pruebas. Suite completa y demás comprobaciones: ver [relevo-aceleracion-codex.md](relevo-aceleracion-codex.md).
