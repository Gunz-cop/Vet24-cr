# H33 — Auditoría adversarial independiente del motor Vet24CR

**Objeto:** PR #63, rama `feat/motor-fichas-integracion-p1`, SHA `972fc95c01e577108c6211aa1906fa07fa15cff6` (CI #208).
**Contraste:** `main` en `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4` (PR #64 desplegada).
**Modo:** solo lectura sobre el remoto. Nada se modificó en PR #63, main, producción, fichas, Cloudflare, D1 remota ni Linkzip. No hubo adquisiciones reales ni cierre de H-11. Todo se ejecutó en copias locales (worktrees) y los contraejemplos viven fuera del árbol auditado.

> Este documento es **untracked**: no se ha confirmado ni subido. Los hallazgos son del estado de `972fc95`; ninguno se ha corregido.

## 1. Resumen ejecutivo y veredicto

| Eje | Resultado |
| --- | --- |
| P0 | **Ninguno.** No hay escritura remota, publicación ni fuga de dato privado alcanzable desde el código de la rama. |
| P1 | **3** (H33-01, H33-02b, H33-04). Ninguno es explotable hoy porque la autorización es `not_granted` y el ejecutor no existe; **los tres bloquean cualquier operación real**. |
| P2 | **4** (H33-02a, H33-03, H33-05, H33-08). |
| P3 | **3** (H33-06, H33-07, H33-09). |
| Línea base | 575/575 pruebas unitarias en Node 22.23.5; CLIs terminan con código 0; resultados deterministas bajo distintos `TZ`. |
| Fusión con main | Fusión de prueba resuelta localmente: 619/619 pruebas, `npm run check` 0 errores, build correcto, pruebas del worker 5/5, frontera PASS. Parche en el anexo. |

**Veredicto: GO condicionado para seguir el desarrollo funcional en simulación; NO-GO para el piloto real, para cualquier adquisición real y para cerrar H-11.**

Condiciones del GO: (1) corregir los tres P1 antes de conectar D1 privada o el adaptador Git (F1 del plan); (2) integrar main con la resolución descrita en §9 antes de abrir más trabajo funcional sobre la rama; (3) invertir los contraejemplos del anexo a pruebas de regresión a medida que se corrijan.

El diseño está sano en lo estructural: la identidad de sede, la inmutabilidad del expediente, la proyección de bytes de solo enlaces y la abstención ante evidencia insuficiente resistieron los ataques nuevos (§4). Los defectos están en **las costuras** entre componentes: qué base se compara, qué evidencia negativa llega al expediente y qué verifica realmente el manifiesto.

## 2. Alcance, método y entorno

Lectura previa: `AGENTS.md`, `docs/seguridad-aplicada.md`, `docs/relevo-motor-fichas.md` e informes H28.3–H32 (en especial `h32-consolidacion-aceleracion.md` y la tabla de 11 puertas de `h31-preparacion-frontera-privada.md`).

Métodos:

- Contraejemplos dirigidos por eje (identidad, expediente, reconciliación, abstención, privacidad, manifiesto, cobertura).
- Fuzz con modelo: 4 000 iteraciones sobre el reconciliador de horarios (determinismo, no mutación de entrada, abstención) y 18 000 operaciones sobre la máquina de estados del expediente (300 ejecuciones × 60 pasos, con restauraciones). **0 violaciones** en ambos.
- Mutación: 20 mutantes manuales sobre guardas de seguridad (ver H33-09).
- Fusión de prueba con main en un worktree aparte.
- Determinismo bajo varias zonas horarias.

Entorno: Node 22.23.5 local (CI usa Node 24 en ubuntu-24.04: **sin verificar** que ambos coinciden en todos los casos de borde de `Intl`/fechas).

## 3. Hallazgos

Clasificación: **D** = defecto real del motor actual · **S** = limitación deliberada de la simulación · **R** = requisito de una futura operación real.

> Numeración: H33-01 a H33-09 son los hallazgos con prueba reproducible incluida. Durante el trabajo se usaron etiquetas internas más largas; las que no llegaron a tener contraejemplo reproducible se han descartado, no se han degradado a «posibles».

### H33-01 · P1 · D — La línea base del motor no está ligada a los bytes del snapshot

`simulateClinic` recibe `currentWeb`/`currentPhone`/… como datos del llamador, y `editorialSnapshot` solo viaja como metadato. Nada comprueba que el valor «vigente» declarado coincide con el de los bytes del snapshot que luego proyecta `projectReviewedLinkPatch`.

- **Base obsoleta:** si el llamador dice que el valor vigente ya es el candidato, el motor responde `agrees` aunque los bytes tengan otro valor. La discrepancia real desaparece.
- **Base vacía:** con `current:''` y `protectedDecision:false`, el motor ignora el valor real y su protección. Un editor aprueba, `proposeLinkChange` devuelve `ready_for_authorization` y la proyección **reemplaza el valor real** sin que nadie lo comparara.

Evidencia: prueba `H33-01`. **Corrección:** derivar la línea base de los bytes del snapshot dentro del puente (no del llamador) o sellar un `baselineDigest` en el snapshot y rechazar la corrida si no coincide; las protecciones deben venir de las decisiones del propio expediente.

### H33-02 · evidencia negativa que no llega al expediente

**H33-02a · P2 · D.** Un retiro/revisión sin candidato (`reason:'retired_link'`, `candidates:[]`) no produce entrada en el expediente (`skippedNoCandidate`), y la cobertura consolidada lo cuenta como abstención `other` porque `retired_link` no está en el vocabulario fijo de motivos. El editor nunca ve que el motor encontró un enlace retirado, y las métricas lo esconden en «otro».
Evidencia: `H33-02a`. **Corrección:** registrar los hallazgos negativos como `observation` tipada y añadir el motivo al vocabulario de cobertura.

**H33-02b · P1 · D.** Una aprobación vigente sobrevive a una corrida posterior que marca ese mismo valor como retirado (`retired_value`). `proposeLinkChange` sigue devolviendo `ready_for_authorization`. No hay invalidación por evidencia negativa.
Evidencia: `H33-02b`. **Corrección:** al ingerir evidencia negativa sobre un valor con decisión `approve`, marcar la decisión como obsoleta (el motor no decide, pero sí invalida) y exigir en `proposeLinkChange` ausencia de hallazgo posterior contradictorio.

### H33-03 · P2 · D — El reloj monótono del almacén se envenena

`open` y `append`/`read` avanzan el reloj monótono (`stamp`) **antes** de validar slug, rol o argumentos. Una operación rechazada (rol sin permiso, slug inválido, lectura de un viewer) con fecha futura deja el almacén en `invalid_clock` para las operaciones legítimas posteriores.
Evidencia: `H33-03` (cuatro variantes: append de viewer, apertura inválida, lectura de viewer). Efecto: degradación de servicio por un actor de menor privilegio, y un reloj que ya no refleja operaciones aceptadas. **Corrección:** validar primero y confirmar el avance del reloj solo al éxito.

### H33-04 · P1 · D (R en operación real) — `verifyFreeze` no verifica la selección

`verifyFreeze(manifest, pool, key)` no recibe la semilla ni deriva la selección. Un manifiesto con una muestra **escogida a mano** (21 sedes «fáciles» por estrato) pero con la misma huella de semilla verifica como `ok:true` contra el catálogo completo. Además `validKey` solo exige `byteLength ≥ 32`: claves de ceros o de 64 bytes iguales se aceptan.
Evidencia: `H33-04`. El HMAC protege la **integridad** del manifiesto, no la **honestidad** de la selección: es el eje donde el holdout puede contaminarse sin que nada falle. **Corrección:** compromiso del pool (digest) fijado antes de revelar la semilla; `verifyFreeze` re-deriva la selección; rechazar claves degeneradas y exigir longitud exacta.

### H33-05 · P2 · D (R) — La puerta de enlaces del expediente es solo sintáctica

`linkValueAllowed` combina `parsedClinicReviewHref`, `isKnownShortenerHref` y una expresión de marcadores privados. Aceptan como candidato `web`: `wa.me/<teléfono>`, `t.me/<usuario>`, documentos de Google Docs y archivos de Drive, fichas de Google Maps y rutas con nombre propio y dígitos de teléfono (`/contacto/maria-perez-88881111`), además de perfiles personales. Las URLs con parámetros o fragmento sí se rechazan; los acortadores también.
Evidencia: `H33-05` (6 de 6 aceptadas). La proyección posterior no lo corrige («los bytes existentes no se recertifican»). **Corrección:** lista de denegación semántica por host/ruta y lista positiva por campo; en operación real, es la puerta H-11 #2 (revisión humana de semántica), que sigue pendiente.

### H33-06 · P3 · S — Nodo híbrido: no hay verificación cruzada de atributos secundarios

Un nodo JSON-LD cuya dirección, nombre y URL resuelven a la sede objetivo pero cuyo teléfono, `sameAs` y `geo` pertenecen a otra sede resuelve `matched` y ofrece **todos** esos atributos como candidatos, incluida una propuesta de teléfono (`propose`, la única acción de ese tipo). El catálogo solo contiene teléfono, dirección y URL de sede, por lo que no hay con qué detectar el cruce de `sameAs`/`geo`.
Mitigación existente: el teléfono nunca es publicable (`publishable:false`) y todo pasa por editor. Se verificó que las páginas multi-sede (grafos A+B/B+A, orden indiferente) y las URL cruzadas **sí** se resuelven bien. Es una limitación asumible hoy; en operación real exige catálogo con señales secundarias o una regla de consistencia.

### H33-07 · P3 · D — Valor de horario retirado sin normalizar no bloquea su equivalente normalizado

`decide()` compara con `isDeepStrictEqual` el día normalizado contra `retiredDays` tal como lo guardó el editor. Un retiro escrito con dos tramos contiguos desordenados (`[720-1020, 480-720]`) no bloquea el valor equivalente normalizado (`[480-1020]`): se **vuelve a proponer lo retirado** (`schedule_review_required`). Evidencia: `H33-07`. **Corrección:** normalizar con `daySchema` ambos lados.

### H33-08 · P2 · D — `previewAcceptedCandidates` aplica una revisión contra otra línea base

La vista previa no compara el `current` de la decisión con la base recibida. Una revisión calculada sobre un lunes `unknown` se aplica sin aviso sobre una base donde un editor ya fijó el lunes como `closed`, y lo sobrescribe en la vista previa. Evidencia: `H33-08`. Es el mismo patrón que H33-01 en el eje de horarios. **Corrección:** rechazar (o marcar obsoleta) cuando `d.current` difiere de la base.

### H33-09 · P3 · D — Huecos de prueba revelados por mutación

20 mutantes manuales sobre guardas de seguridad. Veredictos:

| Resultado | Mutantes |
| --- | --- |
| Muertos con subconjuntos de pruebas | M01–M05, M09, M10, M12–M14, M16–M20 (15) |
| Muerto con la suite completa | M06 (`AUD-05`, punto fuera del territorio contradice a uno dentro) |
| **Sobrevive a la suite completa** | **M07** — sustituir en `consolidateCoverage` el reemplazo `run_interrupted` por identidad. Puede ser redundante con la abstención de corrida de `simulateClinicBatch`, pero entonces el código sobra; si no lo es, falta la prueba. |
| Sin evaluar | M08 (el patrón no aplicó al ejecutarlo; es probablemente un mutante equivalente) |
| **Sobrevive a la suite completa** | **M11** — eliminar en la ingesta (`private-dossier.ts`) el cortocircuito `if(interrupted)return {appended:0,skippedNotAllowed:0};`. Ninguna prueba exige que una corrida interrumpida no escriba nada en el expediente; o la guarda es redundante o falta la prueba. |
| **Sobrevive a la suite completa** | **M15** — cambiar la etiqueta de separación de dominio del HMAC del manifiesto (`vet24:freeze:manifest:v2`) por la de la referencia. La propiedad «los compromisos de dominios distintos no son intercambiables» no está probada. Es relevante porque H33-04 ya muestra que la verificación del manifiesto es débil. |

Tres de los 20 mutantes sobreviven a las 575 pruebas (M07, M11, M15) y uno no se evaluó (M08). **Corrección:** pruebas para los tres comportamientos (cobertura de corrida interrumpida, ingesta nula tras interrupción, separación de dominio del HMAC) o retirar el código redundante.

## 4. Invariantes verificadas sin hallazgo

- **Identidad de sede:** páginas multi-sede, orden de grafo, URL cruzada de otra sede y página de otra sede → `identity_unresolved` y abstención de todos los campos.
- **Vínculo expediente–archivo:** un blob de otra sede bajo un snapshot con otro slug se bloquea (`invalid_source`); la proyección exige `blobSha` y ruta derivada del slug.
- **Inmutabilidad:** el fuzz de 18 000 operaciones (con restauración estricta) no halló mutación de entradas ni decisiones ya escritas, ni estados incoherentes.
- **Determinismo y no mutación** del reconciliador de horarios (4 000 iteraciones, 0 fallos) y entre zonas horarias.
- **Abstención** ante evidencia insuficiente, contradictoria o interrumpida (el reemplazo por `run_interrupted` queda cubierto en el lote; ver H33-09 sobre cobertura).
- **Valores no canónicos** de redes y teléfonos: se canonicalizan en la adquisición; la ingesta no se rompe (hipótesis de aborto refutada).
- **Proyección de enlaces:** solo bytes de campos `web/facebook/instagram`, `authorization:'not_granted'`, comprobación contra el parser de Astro.
- **Sin escritores heredados ni efectos externos** en la rama: escritor legacy retirado e inerte; sin `scheduled` ni cron en `wrangler.toml` de la rama; la frontera de importaciones pasa.

## 5. Distinción defecto / simulación / operación real

| Tema | Clase |
| --- | --- |
| H33-01, H33-02a/b, H33-03, H33-07, H33-08 | **D** — defectos del motor actual, corregibles sin infraestructura nueva. |
| H33-04, H33-05 | **D** hoy, y además **R**: en operación real hacen falta custodia externa de clave, definición de «marca histórica» y revisión humana semántica. |
| H33-06 | **S** — la simulación asume que un nodo emparejado es una sola sede. |
| Hash de integridad del almacén sin clave (v2), reloj de pared fijo por lote, ritmo virtual | **S** — deliberadas; en operación real: **R** (hash con clave/firma, reloj real, ritmo cortés real). |
| Almacenamiento, respaldos, roles reales, protocolo de exposición | **R** — no existen. |

## 6. Inventario exacto de funcionalidad pendiente

1. **Adquisición real:** política para horarios ambiguos reales, ritmo y cortesía reales, consentimiento/atribución de fuentes.
2. **Muestra de evaluación real:** definición de «marca histórica», snapshot revisado, selección aprobada y clave gestionada fuera del repositorio (H33-04).
3. **Expediente privado real:** tabla D1 privada (migración nueva, no aplicada), retención/respaldos, roles reales, cifrado y hash con clave.
4. **Adaptador Git:** objetos → ref → PR borrador con acceso mínimo; reconciliación D1↔Git; CAS/lease; revocación integrada.
5. **Gate de publicación** sobre base y head actuales (el puente deja `authorization:'not_granted'`).
6. **Ejecutor de salida aislado** y verificación de privacidad antes de cualquier POST a Git.
7. **Permiso `publish_links`** asignado y outbox/aprobación/diario aplicados en remoto (migraciones 0003–0008, hoy solo simulación).
8. **Inventario y decisión humana** de las filas de propuestas legacy en D1.
9. **Proyección de sidecar** (bloqueada por `check-sidecar-migration`) y migración de datos históricos.
10. **Ubicación confirmada:** `clinic_confirmed` y `operator_pin` requieren un humano; el motor solo puede decir `official_site`.
11. **Evaluación real:** `verifiedFacts` y precisión/recobrado están `not_evaluated`.
12. **Correcciones de este informe:** H33-01 a H33-09.
13. **Consolidar la lista de provincias:** `PROVINCES` en `field-values.ts` es la tercera copia; main añadió `src/lib/provinces.ts`.
14. **Ramas ajenas abiertas:** #45, #46 y #57, y los P1 del sitio/panel, siguen en sus decisiones.

## 7. Estado actualizado de las puertas H-11

| # | Puerta | Estado tras H33 |
| --- | --- | --- |
| 1 | Marcadores privados en cada superficie | **Cubierta en simulación**, con la salvedad de H33-05: la puerta de enlaces es sintáctica. Siguen faltando sidecar, reintento y datos históricos. |
| 2 | Revisión independiente de autoridad y semántica | **Pendiente**, reforzada por H33-05 y H33-06. |
| 3 | Revocación integrada, CAS/lease | **Parcial.** H33-02b añade el caso «evidencia negativa posterior» que hoy no invalida aprobaciones. |
| 4 | Migración, retención, roles, exposición | **Parcial.** H33-03 y el hash sin clave son deudas a cerrar antes de almacenamiento real. |
| 5 | No publicar P1 real antes de completar H-11 | **Respetada.** |
| 6 | Vía legacy cerrada | **Escritor retirado e inerte en la rama.** Inventario de filas legacy pendiente. En main sigue vivo hasta fusionar. |
| 7 | Outbox privado distinto de `clinic_proposals` | **Solo simulación local.** |
| 8 | Gate de publicación sobre base y head | **No implementado.** H33-01 es precondición. |
| 9 | Ejecutor aislado con Git mínimo | **No implementado.** |
| 10 | Sin cron de producción con ruta alternativa | **Cumplida en la rama.** Main conserva `* * * * *`, `scheduled` y el runner legacy: se cumple al fusionar con la resolución de §9. |
| 11 | Auditoría independiente del camino completo | **Pendiente.** Este informe cubre el camino simulado, no el real, y no la cierra. |

H-11 sigue **abierta**; ninguna puerta se ha cerrado.

## 8. Hoja de ruta hacia un piloto real controlado

- **F0 — Integrar main.** Fusionar con la resolución de §9; registrar en `docs/seguridad-aplicada.md` el estado resultante (cron retirado, escritor legacy retirado).
- **F1 — P1.** H33-01, H33-02b, H33-04, cada uno con su contraejemplo invertido como prueba de regresión.
- **F2 — P2/P3.** H33-02a, 03, 05, 06, 07, 08, 09; actualizar vocabulario de cobertura.
- **F3 — Cierre de pruebas.** Matar M07, M11 y M15 y repetir la campaña de mutación completa sobre las guardas, exigiendo 0 supervivientes no equivalentes.
- **F4 — Infraestructura sin datos reales.** D1 privada y adaptador Git en un entorno de pruebas con fixtures; revocación y CAS integrados.
- **F5 — Gate y ejecutor.** Gate de publicación, ejecutor aislado, `publish_links`, y revisión independiente de H-11 #2 y #11.
- **F6 — Piloto controlado.** Los seis slugs del piloto (excluidos de la muestra de evaluación), con adquisición acotada, aprobación humana por campo, publicación manual en PR borrador y reversión ensayada. Precondición: clave y selección de la muestra real custodiadas fuera del repositorio.

Ninguna fase habilita por sí sola adquisiciones reales: cada una requiere decisión humana explícita.

## 9. Estrategia para incorporar las correcciones de main sin perder garantías

Contenido de #64 en main: AUD-ADM-01 (aviso activo frente a cierre temporal), AUD-ADM-02 (identidad desde JWT firmado), AUD-ADM-03 (reserva de idempotencia en `reservation.ts`), `provinces.ts`, `schedule-attr.ts` y endurecimiento de Turnstile.

Resultado de la fusión de prueba (worktree local, sin tocar remotos):

| Archivo | Resolución |
| --- | --- |
| `api.ts` | Lado de la rama (escritor legacy retirado). |
| `turnstile.ts` y su prueba | Lado de main. |
| `proposal-runner.test.ts` | Lado de la rama. |
| Prueba de integración | Bloque de la rama + pruebas de main desde «The same for report PATCH and for overrides». |
| Documentación | Unión de ambas. |
| `wrangler.toml` | Lado de la rama (sin cron). |
| Pruebas ajustadas | `admin-reservation-keys` («orden en los manejadores») ahora afirma `LEGACY_PROPOSALS_RETIRED`; `h29-region-location` lee `src/lib/provinces.ts`. |

Resultado: **619/619**, `npm run check` 0 errores, build correcto, worker 5/5, frontera PASS, ejecución en seco correcta. El parche de resolución (3 399 líneas) está en el anexo.

Reglas para no perder garantías ni cobertura:

1. **Fusión, no rebase**, en un único commit de resolución revisable, para conservar el SHA auditado.
2. **Mantener `reservation.ts` y sus pruebas:** reportes PATCH y *overrides* siguen usando la reserva aunque el escritor legacy desaparezca.
3. **Comparar inventarios de pruebas** antes/después (nombres de test de main ∪ rama deben seguir presentes) como puerta de la fusión; la unión resultante debe reproducir 619.
4. **Cerrar la duplicación de provincias** en la misma fusión (`PROVINCES` → `src/lib/provinces.ts`).
5. **`docs/seguridad-aplicada.md` en el mismo cambio** que retire cron y escritor legacy (regla de `AGENTS.md`).
6. Ejecutar de nuevo la suite de contraejemplos de este informe tras la fusión: debe seguir pasando (los defectos siguen), y pasar a fallar cuando se corrijan.

## 10. Sin verificar

- Equivalencia entre Node 22.23.5 (local) y Node 24 (CI) en todos los bordes de fecha/`Intl`.
- Comportamiento real de D1 remota, Cloudflare y Linkzip (no se tocaron).
- M08 (el patrón no aplicó al ejecutarlo; no se repitió).
- Resolución de `sameAs`/`geo` de nodos híbridos con un catálogo más rico que el sintético.
- Que la muestra real de evaluación pueda construirse con las definiciones actuales de «marca histórica».
- Cualquier ruta de código fuera de `scripts/clinics`, `src/lib` y `src/pages/api` que no se hubiera inspeccionado línea a línea.

## 11. Anexo de reproducción

Archivos en esta carpeta: `h33-contraejemplos.test.ts` (8 pruebas: H33-01, 02a, 02b, 03, 04, 05, 07, 08). **Cada prueba afirma el comportamiento defectuoso**: pasa mientras el defecto existe y debe invertirse cuando se corrija.

```bash
git worktree add --detach /ruta/pr63 972fc95c01e577108c6211aa1906fa07fa15cff6
ln -s /ruta/node_modules /ruta/pr63/node_modules      # o npm ci
PR63=/ruta/pr63 node --test docs/admin/auditorias/h33-contraejemplos.test.ts
# esperado: 8 pruebas, 8 pasan
```

Línea base: `cd /ruta/pr63 && node --test tests/unit/*.test.ts` → 575/575.
Parche de la fusión de prueba: `h33-merge-resolution-vs-972fc95.patch`.
