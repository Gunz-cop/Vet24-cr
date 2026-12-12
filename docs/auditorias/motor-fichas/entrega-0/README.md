# Entrega 0 · Punto de comparación del motor de fichas

**Corte:** `main` en `eadb53519ac9883243725c792211b7b5bc892505` (merge del PR #77, 12 dic 2026).
**Plan:** `docs/plan-implementacion-motor-fichas.md` (commit `8e92058`, PR #50), tabla «Orden de ejecución» y sección «Entregas 0 y 1».
**Alcance:** solo medición. Este directorio no cambia código del sitio, fichas, base de datos ni despliegues.

## En 5 líneas

1. Las 112 fichas quedan inventariadas con huella SHA-256. Desde el inventario del PR #53 solo cambió `atlantic-vet-guapiles` (PR #77).
2. El lector actual descarta el horario completo de **24 fichas** y otras **19 no tienen horario**: 44 nunca pueden salir «Abierto ahora» (43 + 1 con cita).
3. Viernes 10:00 da **68 abiertas en Inicio y 57 en el filtro**. Se confirman las cifras del diagnóstico previo.
4. De madrugada solo **6 de las 21 fichas con marca 24/7** aparecen abiertas. Las otras 15 nunca aparecen, a ninguna hora.
5. El piloto propuesto tiene 42 sedes según el criterio del plan, con 14 congeladas. Lo confirma el editor.

## Cómo reproducirlo

Node 22+ y `npm ci`, desde la raíz del repo en el commit del corte:

```
node scripts/clinics/inventory-tree.mjs eadb53519ac9883243725c792211b7b5bc892505 --sha256 > inventario-eadb535.json
node scripts/clinics/entrega-0-salidas.ts > salidas-eadb535.json
node scripts/clinics/entrega-0-salidas.ts --csv > salidas-eadb535.csv
node scripts/clinics/entrega-0-piloto.ts > piloto-42-propuesta.json
```

`inventory-tree.mjs` es copia exacta del PR #53 (`3e0d422`). Los otros dos scripts importan el código real del sitio (`src/lib/schedule.ts`, `src/lib/schedule-attr.ts`, `src/lib/clinic-schema.ts`) y el lector de frontmatter de Astro. Las reglas del filtro y del SOS están copiadas de `FiltrosDashboard.astro`, con la referencia en el código.

## Archivos

| Archivo | Qué contiene |
| --- | --- |
| `inventario-eadb535.json` | Ruta, blob de Git, bytes y SHA-256 (crudo y normalizado) de cada ficha. |
| `salidas-eadb535.json` / `.csv` | Por ficha e instante: estado en Inicio, si sale en «Abierto ahora», si es elegible en SOS y el motivo. Totales por instante. |
| `piloto-42-propuesta.json` | Las 42 sedes con grupo, estrato y si están congeladas; las 70 pendientes; fuentes actuales y campos vacíos de las 112. |
| `f1-sobre-main-eadb535.txt` | Salida de `validate:clinics` y `check:no-google-content` de la rama F1 sobre este corte. |

## Totales por instante (hora de Costa Rica, semana sin feriados)

| Instante | Inicio: abiertas | Cerradas | Por confirmar | Filtro «Abierto ahora» | SOS: Tier A/B elegibles | Marca 24/7 abiertas (de 21) |
| --- | --- | --- | --- | --- | --- | --- |
| Vie 11 dic 10:00 | 68 | 0 | 44 | 57 | 8 | 6 |
| Vie 11 dic 12:30 | 67 | 1 | 44 | 57 | 8 | 6 |
| Vie 11 dic 14:00 | 68 | 0 | 44 | 57 | 8 | 6 |
| Vie 11 dic 18:00 | 27 | 41 | 44 | 24 | 8 | 6 |
| Vie 11 dic 21:01 | 8 | 60 | 44 | 7 | 7 | 6 |
| Sáb 12 dic 00:00 | 6 | 58 | 48 | 6 | 6 | 6 |
| Sáb 12 dic 02:00 | 6 | 58 | 48 | 6 | 6 | 6 |
| Dom 13 dic 10:00 | 19 | 0 | 93 | 17 | 8 | 6 |

En SOS todas las abiertas del filtro tienen coordenadas, así que «elegibles en SOS» es igual a la columna del filtro.
Control cruzado: viernes 19:43 da 16 abiertas, la misma cifra que mostraba el contador en vivo el 11 dic.

### Por qué no salen abiertas (viernes 10:00, 44 fichas)

- **24, el lector descarta todo el horario:** un segmento que no entiende (`missing_days` o `unparsed_or_invalid_interval`) invalida la semana entera. 15 de ellas tienen marca 24/7.
- **19, sin horario publicado:** «Horario diurno, consultar disponibilidad», «Consultar horario» o «Horario por confirmar».
- **1, solo con cita ese día.**

### Otros hallazgos de la medición

- **Filtro más estricto que el contador:** a las 10:00 oculta 11 abiertas, 10 por `REVIEW_REQUIRED` y 1 por confianza baja.
- **Domingo:** 49 fichas no declaran el domingo y se muestran «por confirmar», no cerradas.
- **Pausa de mediodía:** a las 12:30 solo una ficha cierra. Casi ningún horario registra la pausa.
- **Cierre explícito perdido:** el atributo `data-schedule` no guarda días cerrados; un «cerrado» declarado se mostraría «por confirmar». En este corte ningún día cae en ese caso.
- **SOS, último recurso inalcanzable:** `renderClosestSOSEmergency` busca una 24/7 declarada como último recurso, pero solo entre tarjetas visibles, y el SOS activa «Abierto ahora», que oculta las no abiertas. Esa rama nunca se ejecuta.
- **Mapa:** el pin rojo «24/7» sale para las 21 fichas con marca, a cualquier hora y sin mirar la verificación. De madrugada el mapa muestra 21 pins rojos y el SOS solo puede recomendar 6.

Las 15 fichas con marca 24/7 que nunca aparecen abiertas: agromedica-escazu, clinica-veterinaria-dra-rojas-el-guarco, clinica-veterinaria-ramirez-heredia, hospital-veterinario-cavallini-tamarindo, ivdsa-santa-ana, ivdsa-tres-rios, la-vete-curridabat, la-vete-escazu, medical-pets-cartago, medical-pets-curridabat, nuske-vet-center-esparza, pets-plus-san-antonio-belen, veterinaria-donde-chiza-27-abril, veterinaria-salvet-24-cartago, veterinaria-villa-mascotas-san-vito.

## Consumidores públicos de la disponibilidad

| Superficie | Archivo | Regla actual |
| --- | --- | --- |
| Contador de Inicio | `FiltrosDashboard.astro` · `updateClinicsStatus` | Cuenta las tarjetas con `evaluateScheduleAttr(data-schedule) === OPEN`. Las 112, sin filtro de confianza. |
| Tarjeta (Inicio, zona, provincia) | `ClinicaCard.astro` | `data-schedule = parseScheduleToRules(horarioTexto)`; insignia Abierto / Cerrado / Horario por confirmar. La marca 24/7 no abre. |
| Filtro «Abierto ahora» | `FiltrosDashboard.astro` · `applyAllFilters` | Abierta y no `confidence low`, no `REVIEW_REQUIRED`, y si tiene marca 24/7 debe tener `emergency_verified`. |
| Filtro «Emergencias 24/7» | `FiltrosDashboard.astro` · `applyAllFilters` | Marca 24/7 y `emergency_verified`, sin `low` ni `REVIEW_REQUIRED`. No mira la hora. |
| SOS | `FiltrosDashboard.astro` · `triggerSOSEmergency`, `renderClosestSOSEmergency` | Activa «Abierto ahora»; recomienda la más cercana; prefiere Tier A/B si el rodeo es ≤ 0,75 km. Tier B cuenta como preferida. |
| Ficha | `clinica/[slug].astro` | Mismo atributo y mismo resolver; «Horario por confirmar · Llamar». Aviso temporal de D1 por `/api/status-override`, solo en la ficha. |
| Mapa | `MapaClinicas.astro` | Pin y etiqueta por `emergencias24h` y `emergency_tier`. No mira la hora. |
| Zona y provincia | `zona/[zona].astro`, `provincia/[provincia].astro` | Reutilizan tarjeta, filtros y mapa. Cartago lista contactos de urgencia si hay marca 24/7, Tier A, categoría 24/7 y teléfono, horario y urgencias verificados. |
| Catálogo, Markdown y JSON-LD | `agent-content.ts`, `agent-markdown.ts`, `getOpeningHoursFromSchedule` | `openNow: null` siempre; publican `horarioTexto`, categoría y banderas. JSON-LD sale vacío si el lector descarta el horario. |

## Piloto propuesto de 42 sedes

Criterio del plan (entrega 5), aplicado sobre este corte. Orden y empates por SHA-256 de `semilla:slug`, semilla `vet24-entrega-0-2026-12-12`.

| Grupo | Sedes | Cómo se eligen |
| --- | --- | --- |
| Riesgo | 21 | Todas las fichas con bandera histórica de urgencias 24 h. |
| Control: categoría B | 5 | Las 5 de Tier B sin bandera 24 h. |
| Control: C/D por provincia | 14 | En cada una de las 7 provincias, la primera por hash con web o redes y la primera sin ellas. |
| Control: horario complejo | 2 | Las 2 primeras por hash entre las C/D restantes con turno partido, cita, cruce de medianoche o lectura descartada. |
| Pendientes | 70 | Fuera del piloto. |

- **Congeladas:** 14 sedes (7 de riesgo y 7 de control, semilla aparte), sin los controles nombrados. No se usan para ajustar reglas.
- **Provincia compuesta:** PETS+ San Antonio figura como «Heredia / Alajuela». Para el muestreo se toma Heredia (Belén) y conserva su único identificador. Cae en el grupo de riesgo, así que no cambia los estratos.
- **Cifras del plan verificadas en este corte:** 112 fichas, 88 sin Facebook ni Instagram, 73 sin web ni redes, 21 con bandera 24 h.

## Casos de control que nombra el plan

| Sede | Para qué | Hoy en `main` |
| --- | --- | --- |
| PETS+ San Antonio (`pets-plus-san-antonio-belen`) | Primera prueba de la entrega 2 | Marca 24/7, Tier A. El lector descarta su horario: «por confirmar» a toda hora. |
| PETS+ Gravilias (`pets-plus-gravilias-desamparados`) | Cero mezcla con San Antonio | Tier B. L-D 8am-10pm, abierta y preferida en SOS hasta las 22:00. |
| Medical Care Heredia (`hospital-vet-medical-care-heredia`) | Regresión: la web vieja de 21:00 no debe volver | «24/7 todos los días», abierta a toda hora. |
| Gocha Santo Domingo (`veterinaria-gocha-santo-domingo`) | Regresión: puerta cerrada y teléfono nocturno | El lector descarta el horario por el texto de urgencias telefónicas: «por confirmar» a toda hora. |

Los cuatro están en el piloto y marcados en `piloto-42-propuesta.json` (campo `control`).

## Código de F1 sobre este corte

Los 8 commits de `feat/motor-fichas-f1` (`5e0425b`…`318892e`) se aplican sin conflictos sobre `eadb535`. Probado en una copia local, sin publicar.

- **Pruebas unitarias:** 221 de 223 pasan. Las 191 de `main` siguen pasando.
- **Las 2 que fallan** corren contra el catálogo real (`clinic-gates.test.ts`, pruebas 5 y 6).
- **Motivo:** `validate:clinics` encuentra 4 errores nuevos y 2 deudas obsoletas, todos en fichas corregidas después de F1: Atlantic Vet (PR #77) y Drs. Chacón (coordenadas y enlaces de navegación por coordenadas). `check:no-google-content` marca los 2 enlaces de Chacón.
- **Deuda de referencia:** 321 incidencias cubiertas por la base de F1 (`coord_source` 111, `derivation_mismatch` 82, `coord_precision` 65, `link_format` 63) y 44 avisos.
- **Formato (PR #53):** 86 fichas legibles por el lector estricto y 26 bloqueos de formato (BOM, delimitadores). Medido sobre `8fb73f8`; entre ese corte y este solo cambiaron dos valores de Atlantic Vet.

## Lo que no cubre esta entrega

- **Avisos temporales de D1:** no se leyeron en esta sesión. Solo afectan el aviso de la ficha, no el contador, el filtro ni el SOS.
- **Comparación con el sitio en vivo:** no fue posible desde este entorno. Se usó el control de las 19:43 contra el contador en vivo del 11 dic.
- **Inventario de deuda de #28/#29 con motivo, responsable y vencimiento:** queda para la entrega 1. Aquí solo se fija el recuento de referencia.
- **Selección del piloto:** es una propuesta reproducible; el plan pide que la confirme el editor antes de ajustar reglas.
