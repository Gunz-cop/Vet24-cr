# Auditoría posterior a H28.3–H31 (hallazgos y estado)

**Quién:** el implementador lanzó cinco revisiones de solo lectura con subagentes (núcleo del motor; código nuevo H29–H31; panel y Worker; sitio público y datos; pruebas, CI y documentación) sobre `bf48d26`. **No es una auditoría independiente** y no sustituye la revisión de H27–H31. Nada se ejecutó contra red real, producción ni D1 remota; las reproducciones usan Miniflare local, fixtures sintéticos o las fichas del repositorio en lectura.

**Niveles de verificación.** *Reproducido por el subagente*: lo ejecutó. *Verificado por mí*: yo mismo leí el código que lo causa. *Estático*: solo inspección. Solo lo marcado «verificado por mí» lo comprobé en persona; el resto es lo que informó cada revisión.

**Regla aplicada.** Lo que está en código nuevo de esta rama (`scripts/clinics/`) se corrigió con regresión. Lo que es código de runtime, panel, sitio público o fichas **no se tocó** (restricciones del encargo: sin cambios en fichas ni producción; diff de la rama limitado al motor). Esos hallazgos quedan para ramas aparte.

## P0

Ninguno.

## P1 (fuera del alcance de esta rama; requieren decisión del dueño)

Ninguno afecta al motor de fichas ni a H28.3–H31. Los cuatro primeros son del panel y del sitio ya existentes. No se detuvo ningún incremento porque ninguno está en el camino del código nuevo.

| ID | Hallazgo | Verificación | Estado |
| --- | --- | --- | --- |
| AUD-ADM-01 | Un aviso del panel sin cierre (solo mensaje o `schedule`) se guarda con `is_temporarily_closed=1`, sin caducidad y saltándose el tope de 7 días; los endpoints públicos lo publican como «Cerrado temporalmente». Causa: `src/lib/admin/api.ts` guarda `active` en `is_temporarily_closed` y nunca persiste `body.temporarilyClosed` | Reproducido por el subagente (Miniflare); **verificado por mí** en el código y en los consumidores (`public-overrides.ts`, `clinic-overrides-batch.ts`) | **Abierto.** Corrección propuesta: persistir `body.temporarilyClosed`; añadir aserciones al test de `admin-worker` |
| AUD-SITE-01 | Las tarjetas muestran «Abierto ahora» las 24 h a clínicas con `emergencias24h` cuyo texto horario no es 24/7 (15 fichas, p. ej. `medical-pets-cartago`) | Reproducido; la rama `is247 → isOpen=true` **verificada por mí** en `FiltrosDashboard.astro` | **Abierto** |
| AUD-SITE-02 | Con turno partido la tarjeta dice «Cerrado ahora» durante la segunda franja (`break` en la primera regla del día; p. ej. `veterinaria-palmares-palmares`) | Reproducido; el `break` **verificado por mí** | **Abierto** |
| AUD-SITE-03 | `pets-plus-san-antonio-belen` tiene `provincia: "Heredia / Alajuela"`: queda fuera de `/provincia/heredia/`, de su Markdown y de la API; `audit:clinics` no lo marca | Reproducido; el valor **verificado por mí** | **Abierto.** No se modificó la ficha (restricción) |
| AUD-SITE-04 | 15 de 42 fichas del lote `2026-06-09` tienen teléfonos con patrón repetitivo (`2666-3333`, `2666-4444`…) y flags `*_verified: true` | Patrón reproducido; **no se pudo comprobar si son falsos**; dos ejemplos **verificados por mí** | **Abierto.** Sugerido: pasar el lote a revisión hasta una llamada real |

## P2

| ID | Hallazgo | Estado |
| --- | --- | --- |
| AUD-NEW-01 | Restaurar un snapshot del expediente con contadores atrasados provocaba colisión de ids y pérdida silenciosa de datos; la doc decía que se rechazaba | **Corregido** (valida contadores ≥ 0 y ≥ ids emitidos; `open`/`append` fallan cerrados ante colisión) + `AUD-01` |
| AUD-NEW-02 | `ingestEngineCandidates` ignoraba `runStatus` e ingería candidatos de una corrida interrumpida | **Corregido** (no añade nada; `interrupted: true` en el resumen) + `AUD-02` |
| AUD-NEW-03 | El «holdout sellado» usa SHA-256 sin sal: es oráculo y reversible por fuerza bruta | **Documentado** (comentario y `h30`); un holdout real necesita HMAC con clave fuera del repo. No se implementa sin definir la clave |
| AUD-NEW-04 | El desbordamiento de medianoche se perdía si otra fuente describía el día siguiente o si este era `unknown` explícito | **Corregido** (`partial_day`, sin candidato de día completo) + `AUD-03` |
| AUD-NEW-05 | Ubicación: agrupación dependiente del orden; un punto fuera del territorio se descartaba y ocultaba la contradicción | **Corregido** (orden determinista; punto exterior junto a uno interior = `conflict`) + `AUD-04`, `AUD-05` |
| AUD-ADM-02 | Fallback a la cabecera `Cf-Access-Authenticated-User-Email` como identidad; sin prueba | **Abierto** (latente) |
| AUD-ADM-03 | Reserva de idempotencia en estado 102 sin caducidad; reserva fuera del `try` | **Abierto** (estático) |
| AUD-QA-01 | El POST de `/api/report-incorrect` no tiene pruebas | **Abierto** |
| AUD-QA-02 | La prueba de «Turnstile no sigue redirecciones» es vacua (la mutación `follow` pasa 15/15) | **Abierto** |
| AUD-QA-03 | 11 pruebas E2E `test.fixme` (formulario de reporte) sin motivo documentado; el E2E nº 53 pasa vacuamente si no hay tarjetas | **Abierto** |
| AUD-QA-04 | Pasos de CI sin fallo real (`audit-catalog`, `debt-candidates`, `plan-format`, etc.); `check:runtime-bundle` y `research:rehearse` no están en CI; `engines` (`>=22.12`) no cubre el type-stripping por defecto | **Abierto** |
| AUD-SITE-05 | Texto horario no estándar: 24 de 112 fichas sin estado abierto/cerrado ni `openingHoursSpecification`; un día no declarado se muestra «Cerrado ahora» en cliente y «por confirmar» en servidor; las excepciones rompen la ida y vuelta de `serializeSchedule` | **Abierto** |
| AUD-SITE-06 | Metadatos de listados con «24 horas»/«24/7 verificadas» contra la regla de `metaDescription.ts`; JSON-LD con imagen de stock y `priceRange` genéricos; el formulario de reporte muestra éxito si la red falla | **Abierto** |

## P3 (resumen)

- **Motor (reproducido):** el lote puede abortar entero ante un id de fuente no válido (AUD-ENG-01); sin cancelación ni plazo global (AUD-ENG-02); `Retry-After` sin tope (AUD-ENG-03); un `tel:` ilegible se ignora y se propone el primer teléfono (AUD-ENG-04, sigue siendo `propose` para un editor); teléfono actual en notación laxa genera `propose` del mismo número (AUD-ENG-05, hoy teórico); rutas de producto de Facebook/Instagram aceptadas como perfiles (AUD-ENG-06, `review`); `clinicPageHref` trata `httpvet.cr` como URL absoluta, WhatsApp con teléfono de otra sede no se veta, clave de retiro social distinta en rutas no de perfil (AUD-ENG-07). **Sin P0/P1/P2 en el núcleo**; fuzz de 3 M combinaciones sin excepciones.
- **Código nuevo (pendiente):** ingesta no idempotente (documentado en el código: una llamada por corrida) y `sourceRef:'multi'` con 2+ fuentes (la mayúscula del id se normaliza); roles y retención de palabra, `serialize()` sin actor; `manifestFingerprint` sin clave; retiro de provincia en notación compuesta (`Limón, Costa Rica`) no bloquea; lun 22–02 + mar 0–24 se rechaza como inválido; una sola observación `other_branch` bloquea los 7 días; `rehearsalPlanIssues` no avisa de un URL sin `behavior`; los campos de identidad con línea base nunca cuentan como `candidates`; la caja territorial incluye puntos de Nicaragua y Panamá.
  - **Corregido en esta pasada:** `verifyFreeze` contaba dos veces una deriva en entradas de desarrollo; las frases «sin temporizadores reales» y «≈55 m» sobreafirmaban (ahora: «sin reloj de pared»; «≈55 m por eje, hasta ≈78 m en diagonal»).
- **Panel/Worker:** `report-incorrect` devuelve `err.message`, lleva un correo personal por defecto, registra el cuerpo con el contacto si falta el binding de correo y acepta reportes vacíos; `.gitignore` sin `.dev.vars`; `identity()` devuelve `"unknown"`; `fail()` sin `X-Request-Id`; módulo inerte de aprobación permite autoaprobación (no conectado); `wrangler.toml [vars]` pisan los del panel al desplegar.
- **Pruebas/CI/docs:** `runtime-boundary.test.ts` depende de `process.cwd()`; `miniflare` no declarado; acciones sin fijar a SHA; 10 enlaces rotos en `docs/`; README es la plantilla de Astro.
  - **Corregido:** `seguridad-aplicada.md` listaba el cron ya retirado como «sin verificar».
- **Sitio:** filtro del sitemap sin ancla; JSON-LD sin escapar `<`; coordenadas de baja precisión; datos incoherentes en pocas fichas; `estado` sin efecto en la publicación; reloj local del navegador; ids duplicados.

## Qué NO cubre

No se revisó producción, Cloudflare remoto, D1 remota ni GitHub. Los hallazgos «estático» no se ejecutaron. No se reprodujo `npm test` completo dentro de las revisiones; lo ejecuté yo (ver el relevo).

## Pruebas añadidas

`tests/unit/auditoria-regresiones.test.ts` (5): `AUD-01` contadores del expediente, `AUD-02` ingesta interrumpida, `AUD-03` desbordamiento de medianoche, `AUD-04` orden de la ubicación, `AUD-05` punto fuera del territorio.
