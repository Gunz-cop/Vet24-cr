# H27 — Revisión adversarial funcional independiente (H27.1–H27.6)

| Dato | Valor |
| --- | --- |
| Repositorio | `Gunz-cop/Vet24-cr`, PR #63, rama compartida `feat/motor-fichas-integracion-p1` (no modificada) |
| SHA auditado | `8986821857a2c82c49e2c3e7bf33337c49fb2300` (CI #201) |
| Base de comparación H26.5 | `c18246aea1bf106153798a809a920c7bc788ddef` (26 archivos, +1021/−28) |
| Encargo | `docs/admin/auditorias/encargo-revision-h27.md` en `de82235063b380469ed2e3e9e437990d59a29235` (solo lectura de instrucciones) |
| Rama del informe | `claude/fervent-galileo-eb6te9`, creada sobre el SHA auditado; añade solo este informe y `tests/audit/h27-contraejemplos.test.ts` |
| Fuera de alcance | H28.1, auditoría integral de seguridad H26 (sin regresiones demostradas), red real, producción, D1, catálogo |

## Resumen

| Prioridad | Conteo | IDs |
| --- | --- | --- |
| P0 | 0 | — |
| P1 | 0 nuevos | H-11 sigue abierta (bloqueo conocido, no reabierto ni cerrado aquí) |
| P2 | 5 | A27-01, A27-02, A27-04, A27-05, A27-06 |
| P3 | 4 | A27-03, A27-07, A27-08, A27-09 |

No se encontró ningún camino por el que el motor publique, escriba, autorice o convierta un candidato en hecho confirmado. Todas las salidas siguen en `keep`/`review`/`propose` en memoria, `candidate_only` para enlaces e identidad, y el gate declara `realPilot` y `publication` como `not_authorized`. Los defectos son de **corrección de la decisión** (retiros que reaparecen como «nuevos», contradicciones que se pierden, cooldown/presupuesto eludibles), justo el tipo de resultado «aparentemente correcto» que la suite actual no ve.

**Dictamen**

- **Desarrollo sintético: GO condicionado.** El motor puede seguir evolucionando con fixtures sintéticos. Antes de declarar cerrado H27 conviene corregir A27-01, A27-02 y A27-04 y añadir sus contraejemplos al inventario del gate (A27-08).
- **Piloto real P1 (seis sedes): NO-GO.** Requiere cerrar H-11 y las puertas operativas declaradas en `realPilot.required` (referencia y anclas independientes, grants privados, entorno privado verificado, aprobación del operador). Además, A27-05, A27-06 y A27-07 afectan directamente al comportamiento frente a servidores reales y deben resolverse antes de cualquier transporte vivo. CI en verde no es evidencia para este dictamen.

## Evidencia ejecutada

Entorno: contenedor aislado, **Node v22.23.5** (no había Node 24; CI usa 24). `npm ci` limpio sobre el SHA auditado en un worktree desacoplado.

| Comando | Resultado |
| --- | --- |
| `npm run check` | exit 0 — astro check 0 errores, 0 warnings, 42 hints; `tsc --noEmit` ok |
| `npm test` | 450/450 pass, 0 fail (coincide con CI #201) |
| `node scripts/clinics/research-simulate.ts --synthetic` | exit 0; 26/26 casos, `batch.pass=true`, `acceptance.status=passed`; métricas 29 solicitudes / 28 llamadas / 20 objetivo aceptadas / 0 falsos matches |
| `node --test tests/audit/h27-contraejemplos.test.ts` | 10/10 pass (cada prueba **afirma el defecto** junto a un control) |

No ejecutado localmente: `test:admin:worker` (4/4) y E2E (110 + 11 omitidas). Se toman de CI #201 como referencia, no como evidencia propia. Ningún cambio en esos ámbitos entre la base y el SHA auditado salvo la línea de impresión en `ci.yml`.

`npm run research:simulate` antepone el banner de npm a stdout; para obtener JSON válido hay que invocar `node` directamente (como hace CI). Es solo una nota de reproducción.

## Hallazgos

Las referencias son al SHA auditado. Los contraejemplos están en `tests/audit/h27-contraejemplos.test.ts`, fuera del glob de CI (`tests/unit/*.test.ts`) a propósito: al corregir cada defecto, su prueba debe fallar y reescribirse como regresión.

### A27-01 (P2) — Un perfil social retirado reaparece como candidato «nuevo» cambiando `www`, `m.` o la barra final

- **Dónde:** `scripts/clinics/social-candidate-review.ts:22-38` → `canonicalFieldValue` (`scripts/clinics/field-values.ts:14-21`) → `normalizeClinicLink` (`src/lib/clinic-links.ts:4-29`), que solo pasa `http`→`https`. No quita `www.`/`m.`, la barra final ni normaliza mayúsculas del handle. `planFieldReview` compara retirados con `Set.has` exacto (`field-review.ts:31-33`).
- **Contraejemplo:** baseline `facebook:{current:'', retiredValues:['https://facebook.com/audit-vet-a'], protectedDecision:true}`. La página de la sede declara `sameAs:['https://www.facebook.com/audit-vet-a']`, `.../audit-vet-a/` o `https://m.facebook.com/audit-vet-a`. El resultado es `review / protected_decision` (o `profile_review_required` sin protección) con el retirado como único candidato, sin rastro de retiro. Control: con la grafía exacta se obtiene `keep / retired_value`.
- **Impacto:** el editor ve un perfil retirado como un descubrimiento nuevo. Es la clase «restaura un valor retirado» que pide el encargo. Efecto colateral: un valor vigente idéntico salvo `www` da `review` en lugar de `agrees` (ruido), y `sameAs` con dos alias del mismo perfil se descarta entero (`acquire-source.ts:84`, «exactamente uno por campo»).
- **Corrección mínima:** una clave de comparación por perfil (host ∈ {facebook.com, www., m.} → uno; sin barra final; handle en minúsculas; `profile.php?id=` intacto) usada solo para igualdad y retiro, conservando bytes originales en la salida. Si el valor coincide con un retirado por clave, `retired_value`.

### A27-02 (P2) — Una web retirada reaparece como candidata si difiere en barra final o `www`

- **Dónde:** `website-candidate-review.ts:29-51` delega en `evaluateClinicLink` (`src/lib/clinic-link-review.ts`), que compara `retiredHrefs` por `URL.href` exacto. `retiredHosts` sí ignora `www` (`hostKey`); `retiredHrefs` no.
- **Contraejemplo:** solicitud designada `https://audit.example.org/sede-a`, `retiredHrefs:['https://audit.example.org/sede-a/']` o `['https://www.audit.example.org/sede-a']`. El resultado es `review / website_review_required / [url]`. Control: con `retiredHrefs:[url]` exacto da `keep / retired_value`.
- **Impacto:** igual que A27-01 para `web`. La política de href exacto procede de H26.5d. El defecto nuevo es que H27.3 la reutiliza como reconciliador de retiro sin equivalencia, y el motivo de salida oculta el retiro.
- **Corrección mínima:** en `reconcileWebsite`, comparar contra retirados con clave equivalente (host sin `www`, ruta sin barra final) y, si coincide, `retired_value`/`hold`. Sin cambiar el href exacto usado como clave Linkzip.

### A27-04 (P2) — Las contradicciones sobre la propia sede se descartan como abstención y el teléfono se propone igual

- **Dónde:** `acquire-source.ts:153-159` filtra a entidades `matched` y descarta en silencio las que mencionan la sede sin anclas suficientes. `acquire-source.ts:159` convierte «dos entidades coincidentes» en `identity_unresolved` para la fuente entera. `simulate-clinic.ts:46-55` ignora toda fuente no `available`, así que su contenido contradictorio no llega a `reviewEvidenceField`.
- **Contraejemplo (a), mismo documento:** `@graph` con la entidad completa de A (`2222-3333`) y una entidad parcial de A (`name` + `addressLocality` de A, `2222-4444`). El resultado es `propose / single_candidate / ['2222-3333']`.
- **Contraejemplo (b), dos fuentes:** `s1` acepta A con `2222-3333`; `s2` contiene dos entidades completas de A con `2222-3333` y `2222-4444` → `s2` queda `identity_unresolved` → resultado `propose / single_candidate`. Control: si `s2` trae solo la entidad con `2222-4444`, se obtiene `review / conflict`.
- **Impacto:** la única salida accionable del flujo (`propose` en `telefono1`) puede nacer de un conjunto de fuentes que contiene evidencia contraria sobre la misma sede. La métrica sintética cuenta `s2` como «objetivo retenida», no como contradicción. Ningún escenario del inventario lo cubre (`mixed_branch_graph` solo mezcla otra sede).
- **Corrección mínima:** propagar una señal `target_contradiction` desde adquisición cuando una fuente menciona el target (cualquier ancla del target, sin anclas de otra sede) con un contacto distinto, o cuando hay más de una entidad coincidente. En reconciliación, bajar `propose` a `review/conflict` si cualquier fuente del lote para esa sede tiene esa señal. Añadir ambos escenarios al inventario.

### A27-05 (P2) — El cooldown usa el hostname literal: `www.` del mismo sitio no queda diferido

- **Dónde:** `host-cooldowns.ts:18-20` (`hostname.toLowerCase().replace(/\.$/,'')`).
- **Contraejemplo:** lote de dos sedes. A consulta `https://audit.example.org/a` → 429 `Retry-After: 600`. B consulta `https://www.audit.example.org/b` en el mismo instante y recibe llamada (`available`). Control: `https://audit.example.org/b` sí queda diferida sin llamada.
- **Impacto:** en el piloto real se ignoraría un 429 del mismo servidor. Lo mismo ocurre con otros alias (subdominios de una misma plataforma). Contradice la garantía de H27.5 «misma infraestructura diferida».
- **Corrección mínima:** clave de cooldown = host sin `www.`, o una clave de infraestructura explícita por solicitud (`hostGroup`) asignada por el plan revisado, con preferencia por la segunda.

### A27-06 (P2, piloto real) — Presupuesto solo global: sin tope por host, sin espaciado y sin deduplicar URL entre sedes

- **Dónde:** `simulate-clinic-batch.ts:6,53-70`; `acquire-source.ts:179-205`.
- **Contraejemplo:** 32 sedes × 8 solicitudes, todas en `one.example.org`, con la misma URL `/sedes` repetida en cada sede y el mismo `now`. `simulateClinicBatch` acepta el plan y realiza **256 llamadas al mismo host**, 32 de ellas a la misma URL.
- **Impacto:** el único freno es reactivo (tras un 429/5xx). Para el piloto real no hay intervalo mínimo por host, tope por host ni caché/deduplicación, y el reloj fijo por sede impide expresar espaciado. En sintético no causa decisiones erróneas.
- **Corrección mínima:** `maxRequestsPerHost` en el preflight del lote, rechazo o reutilización de la misma URL entre sedes dentro de un lote, e intervalo mínimo por host aplicado por el runner real (no por el reloj sintético).

### A27-03 (P3) — Identidad: mayúsculas eluden el retiro y generan revisiones espurias

- **Dónde:** `field-values.ts:31-35` canoniza identidad con NFC + espacios, sensible a mayúsculas. `branch-identity.ts:21-22` compara con NFKC + minúsculas.
- **Contraejemplo:** `direccion:{current:'Calle A', retiredValues:['Calle Vieja A']}`. Si la página dice `CALLE VIEJA A`, el resultado es `review / protected_decision / ['CALLE VIEJA A']`, sin `retired_value`. Si la página dice `CALLE A`, la fuente queda `matched` por dirección, pero la reconciliación da `review / protected_decision` en lugar de `agrees`.
- **Impacto:** acotado, porque identidad es siempre `review`, pero el editor pierde la marca de retiro y recibe ruido.
- **Corrección:** usar la misma clave de comparación (NFKC + minúsculas + espacios) para igualdad y retiro, y conservar bytes en la salida.

### A27-07 (P3) — Un transporte que ignora `AbortSignal` produce llamadas solapadas tras el timeout

- **Dónde:** `acquire-source.ts:105-118`. `Promise.race` libera la espera a los 5 s, pero la promesa del transporte sigue viva.
- **Contraejemplo:** dos URLs en hosts distintos y un transporte que espera 7 s sin observar la señal. El resultado es `temporary_failure` ×2 con **2 llamadas en vuelo simultáneas** (el lote se anuncia secuencial). En el mismo host lo evita el cooldown de 15 min.
- **Impacto:** el contrato ya exige al transporte cancelar en el socket (comentario `acquire-source.ts:8-10`), pero ningún test de contrato lo verifica y el contador `transportCalls` no distingue llamadas activas. Relevante solo para el transporte real.
- **Corrección:** test de conformidad obligatorio para cualquier transporte real (cancela, respeta `maxBytes`, rechaza redirect) y, en el lote, no iniciar la siguiente solicitud hasta que la anterior se haya resuelto o rechazado tras abortar (con tope).

### A27-08 (P3) — El gate P1 congela nombres y conteos de adquisición, no la decisión de cada caso requerido

- **Dónde:** `synthetic-p1-acceptance.ts:31-58`.
- **Contraejemplo:** sobre el informe real, cambiar `retired_contact` a `phoneAction:'propose'` (y ajustar `metrics.phone`) o poner `socialReviews`/`identityReviews` con todo en `keep` → `evaluateSyntheticP1(...).status === 'passed'`.
- **Impacto:** un cambio coordinado de fixture + oráculo que debilite un caso requerido (p. ej. que deje de proteger un retiro) pasa el gate «congelado». El oráculo individual vive en el mismo archivo editable. H27.6 lo reconoce de forma genérica («código versionado modificable»), pero la congelación no cubre la semántica. Además, `truth` es una etiqueta de autor: `falseMatch=0` mide coherencia con los fixtures, no precisión. Esto queda confirmado: la suite no mide precisión real, y `recoveryRate`/`validDecisionPreservationRate` son `null`.
- **Corrección:** congelar en el gate, por nombre de caso, la tupla mínima `{phoneAction, phoneReason, social/web/identity action+reason}` y los totales de `metrics.phone/socialReviews/websiteReviews/identityReviews`.

### A27-09 (P3) — Sin control de cruce entre sedes para perfiles sociales

- **Dónde:** `social-candidate-review.ts`, `simulate-clinic-batch.ts`. El catálogo no tiene anclas sociales y el lote no compara candidatos entre sedes.
- **Contraejemplo:** en un lote, la página de A lista el Facebook vigente de B. A recibe `review / profile_review_required / [fbB]`, B `keep / agrees`, `coverage.facebook.identityUnresolved=0`. Control: el teléfono de B en la página de A sí se retiene (`identity_unresolved`) gracias al catálogo.
- **Impacto:** es una revisión, no una publicación, pero el candidato llega sin aviso de que pertenece a otra sede del mismo lote.
- **Corrección:** en el lote, marcar `cross_branch_candidate` cuando un candidato social/web de una sede coincide con el valor vigente o candidato de otra.

## Áreas revisadas sin defecto demostrado

- **Identidad independiente por sucursal:** la URL solicitada de otra sede da `mismatch` antes de mirar contenido. Las anclas compartidas (teléfono de marca, nombre) no bastan. El campo en revisión se retira del ancla en teléfono (`evidence-observations.ts:70-77`), web/social (`branchUrl`) e identidad (`identityAnchorKey`). `bySource` es local a cada sede, así que no hay fuga de candidatos entre sedes del lote: los contraejemplos de lote solo cruzan valores vía contenido de páginas (A27-09).
- **Abstenciones:** `candidate_only`, redirect, 429/5xx, `no_entity` y la página de marca sin ruta no producen hechos. Una sede sin solicitudes queda en `no_usable_evidence` y se cuenta en el denominador.
- **Cooldown:** secuencia y regresión de reloj rechazadas. La liberación ocurre al instante exacto de `retryAt`. `Retry-After` inválido aplica 15 min por defecto. El único fallo es la clave de host (A27-05).
- **Privacidad del informe:** `summarizeSyntheticSimulation`/`summarizeSyntheticBatch` exportan solo nombres de caso, códigos y conteos. La prueba A27-OK busca marcadores, teléfonos, dominios, perfiles, nombres, direcciones y slugs en la salida CLI completa y no encuentra ninguno. No existe aún un resumen para ejecuciones reales: su minimización queda **sin verificar**.
- **Gate:** `realPilot.status` y `publication.status` constantes `not_authorized`, tasas `null`. El gate no concede autorización.
- **Campos no evaluados:** `telefono2`, `whatsapp`, `provincia`, `location` y `schedule_v1` no se extraen (`entities()` solo produce `telephone`→`telefono1`). Las urgencias siguen bloqueadas (#46). Coincide con la tabla de H27.6.

## Limitaciones

- La evidencia es inspección y ejecución local sobre el SHA auditado con Node 22, no 24. No se ejecutaron el Worker ni la E2E.
- No se probó ningún transporte real ni conformidad DNS/IP/streaming. Ese contrato queda **sin verificar** por diseño del encargo.
- La severidad asume que `review`/`propose` siguen requiriendo editor. Si un futuro escritor consumiera `propose` automáticamente, A27-04 subiría a P1.
- No se revisó H28.1 ni se repitió H26. No se detectaron regresiones de controles H26 en los archivos cambiados.

## Cambios mínimos recomendados (sin aplicar: el encargo prohíbe corregir código compartido)

1. Clave de equivalencia única por campo para igualdad y retiro (social, web, identidad), con bytes originales intactos en la salida (A27-01/02/03).
2. Señal de contradicción del target propagada desde adquisición a reconciliación, que baje `propose` a `review/conflict` (A27-04).
3. Clave de cooldown por infraestructura y tope por host / deduplicación de URL en el preflight del lote (A27-05/06).
4. Test de conformidad del transporte real antes de cualquier piloto (A27-07).
5. Congelar decisiones por caso en el gate e incorporar los contraejemplos de este informe al inventario (A27-08/09).

H-11 permanece abierta. Este informe no autoriza piloto, red, grants ni publicación.
