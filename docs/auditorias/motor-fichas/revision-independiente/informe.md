# Revisión técnica independiente: deuda, evidencia v1/v2 y reconciliación por campo

- **Commit auditado:** `67861200861bab1d48e8f92e0870f846a5c7929e` (HEAD de [#53](https://github.com/Gunz-cop/Vet24-cr/pull/53) al revisar). Núcleo de deuda `2d963f8`, lector `8d0a81e` y endurecimiento `9c44696`, todos incluidos.
- **CI del SHA:** [run 46287923270](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46287923270), `verify` success; Workers Builds success.
- **Encargo:** [`encargo-revision-independiente.md`](../encargo-revision-independiente.md). Requisitos contrastados: #28 §3.2, §4, §12.5 y §12.7, además del plan actualizado (P1).
- **Alcance:** solo lectura sobre el commit indicado. No se modificaron la rama compartida, las fichas ni producción, y no hubo merges ni despliegues. Esta auditoría no revisa #46. No cambia ningún control de `docs/seguridad-aplicada.md`, así que ese registro no se actualiza.
- **Fecha:** 2026-11-29.

## 1. Veredicto

| Módulo | Veredicto |
| --- | --- |
| Contrato de deuda (`data-debt.ts`) | **Correcto como función pura, con reservas menores.** Inmutabilidad, vencimiento, blob exacto, ausencia, duplicados y retirada se comportan según §12.7 en Git real (G2–G4, G9 y G10). |
| Gate de deuda operativo (`validate-debt.ts` + CI) | **No operativo. No aprobar.** No está conectado a CI, no tiene vía de bootstrap (G1) y confía en el código de la propia PR (G6 y G7). |
| Clasificación por campo (`debtRuleFor`) | **Aprobado.** Separa bien la URL normalizable de la peligrosa en los contraejemplos probados. El catálogo real da 63 candidatos y 0 bloqueos. |
| Lector v1/v2 (`clinic-evidence.ts`) | **Aprobado solo para lectura en simulación.** No es apto para escritura v2. Tiene fugas de privacidad (E-01 y E-02) y diverge del panel (E-10). |
| Puente de observaciones y reconciliación (`evidence-observations.ts` + `field-review.ts`) | **No apto para P1 tal como está.** Restaura valores rechazados (E-03), propone URLs peligrosas (E-04), confunde equivalentes con cambios (E-05), ignora cierres y pendientes (E-07 y E-13) y propone cambios de identidad con una sola fuente (E-12). |

**Veredicto global:** **cambios requeridos.** El diseño es conservador y la mayoría de las garantías del gate son reales. Aun así, el puente de evidencia incumple criterios explícitos de P1: «cero restauraciones injustificadas» y «propuestas explicables». Además, el gate no puede declararse operativo. Los bloqueadores están en §5.

## 2. Pruebas ejecutadas

| Ejecución | Resultado |
| --- | --- |
| `npm ci` + `npm run test:unit` (Node 22.23.5) | 169/169 pass |
| Pruebas de la feature (`data-debt*`, `debt-catalog`, `clinic-evidence-reader`) | 15/15 pass |
| `node scripts/clinics/debt-candidates.ts HEAD` | 112 fichas, 34 con errores, 63 candidatos (web 24, facebook 21, instagram 18), 0 bloqueos |
| [`contraejemplos.mjs`](contraejemplos.mjs) | 17 casos (D-04 a D-06 y E-01 a E-14). Los 17 reproducen el defecto descrito. |
| [`escenarios-git.mjs`](escenarios-git.mjs) | 11 escenarios en un repositorio Git temporal con el validador copiado dentro, como en el checkout de CI |
| Validador real del panel (`validSidecar`, `api.ts:196-279`), extraído y transpilado | Acepta las dos URL v1 que el lector nuevo rechaza (E-10) |

Para reproducir, desde la raíz y con dependencias instaladas:
`node docs/auditorias/motor-fichas/revision-independiente/contraejemplos.mjs` y `node docs/auditorias/motor-fichas/revision-independiente/escenarios-git.mjs`.

Resultado de los escenarios Git:

| Escenario | Estado | Errores | Valoración |
| --- | --- | --- | --- |
| G1 bootstrap: main sin ledger, PR dedicada lo añade | 1 | `invalid_or_missing_baseline` | Esperado por diseño, pero no existe ninguna vía de aprobación (H-02) |
| G2 ampliación | 1 | `new_or_changed_debt:otra…` | Correcto |
| G3a prórroga de `expiresAt` | 1 | `new_or_changed_debt` | Correcto |
| G3b recreación con `createdAt` y `generatedAt` nuevos | 1 | `baseline_metadata_changed`, `new_or_changed_debt` | Correcto |
| G4 borrar el ledger | 1 | `invalid_or_missing_baseline` | Correcto |
| G5 deuda vencida en una PR que solo toca README | 1 | `expired_or_future_debt`, `unwaived` | Conforme a §12.7; riesgo operativo (H-09) |
| **G6 la PR edita `data-debt.ts` y retira la deuda sin corregir** | **0** | — | **Defecto (H-01)** |
| **G7 la PR relaja el parser y retira la deuda sin corregir** | **0** | — | **Defecto (H-01)** |
| G8 clon superficial | 1 | Excepción de `git rev-parse` | Falla cerrado, sin diagnóstico estructurado (§5, mejoras) |
| G9 CRLF: mismo hash LF, blob distinto | 1 | `changed_or_missing_record`, `unwaived` | Correcto |
| G10 corrección concurrente en main y PR antigua sin tocar la ficha | 0 | — | Correcto |

## 3. Hallazgos

Severidades:
- **Alta:** rompe un requisito normativo o un criterio de P1, o abre un bypass o una fuga.
- **Media:** produce un resultado incorrecto pero conservador, o es una brecha que hay que cerrar antes del paso siguiente.
- **Baja:** endurecimiento.

En la columna «Tipo»:
- **Defecto:** el código hace algo distinto de lo que afirma o exige el requisito.
- **Pendiente declarado:** el encargo o el relevo ya lo reconoce como no hecho.

### 3.1 Deuda y gate

**H-01. Alta. El gate ejecuta el validador de la propia PR. Defecto (diseño).**
- **Dónde:** `scripts/clinics/validate-debt.ts:1-17`; `scripts/clinics/debt-catalog.ts:22-45`; `scripts/clinics/clinic-frontmatter.ts:81-86`.
- **Reproducción:** G6 y G7. Una PR cambia `validateDebt` (o el parser) para que no informe del error, vacía `entries` y deja la ficha sin corregir. El resultado es `status 0`.
- **Por qué importa:** §12.7 exige que el workflow no confíe en el autor ni tenga una vía general para saltar la integridad. Modificar el validador en la misma PR es exactamente esa vía. Además, los registros de la merge-base se clasifican con el código de head, así que un cambio de reglas altera las dos caras de la comparación.
- **Recomendación:**
  1. Añadir `CODEOWNERS` con revisión obligatoria del mantenedor para `scripts/clinics/**`, `src/lib/clinic-*.ts`, `src/lib/clinic-schema.ts`, `docs/admin/data-debt.json` y `.github/workflows/**`. Hoy no hay `CODEOWNERS`.
  2. Ejecutar el gate con el validador de la merge-base: hacer un `git worktree` de `base` y correr su `validate-debt.ts` sobre `head`. Si la PR cambia el validador, ejecutar también el de head y exigir que ambos pasen.
  3. Aplicar protección de rama con el check requerido.

**H-02. Alta. No hay vía de bootstrap: todo PR falla mientras main no tenga ledger. Pendiente declarado, pero bloquea la activación.**
- **Dónde:** `scripts/clinics/data-debt.ts:49-51`.
- **Reproducción:** G1, y también `tests/unit/data-debt-git.test.ts:28,37`.
- **Por qué importa:** si el check se hace obligatorio antes del bootstrap, la PR dedicada solo se puede mergear saltándose el check requerido (override de administrador). Eso equivale al «flag general» que §12.7 prohíbe, aplicado fuera del repositorio.
- **Recomendación:** diseñar el bootstrap como un modo verificable, no como una omisión. Se activa solo cuando:
  - la base no tiene ledger;
  - la PR modifica únicamente `docs/admin/data-debt.json`;
  - `baselineCommit` es la merge-base;
  - cada entrada coincide exactamente con `debt-candidates` en esa base (slug, regla y hash);
  - `createdAt` coincide con `generatedAt`;
  - el resto de errores es 0.

  La aceptación humana queda en `CODEOWNERS`. Añadir pruebas: bootstrap exacto pasa; con una entrada de más falla; con un hash distinto falla; si toca una ficha falla; si toca el validador falla.

**H-03. Alta. El gate no corre en CI. Pendiente declarado.**
- **Dónde:** `.github/workflows/ci.yml:42-48`. Solo ejecuta `debt-candidates`, que es informativo. `actions/checkout@v4` está sin `fetch-depth: 0` (línea 15).
- **Recomendación:** añadir el paso `npm run validate:clinics -- origin/${{ github.base_ref }} HEAD` con `fetch-depth: 0`, y fijar la base en `main`, no en la base apilada de la PR. Para `push` a main, ejecutarlo contra `HEAD^1`.

**H-04. Media. Algunas pruebas pasan por el motivo equivocado (falsos positivos). Defecto de pruebas.**
- `tests/unit/data-debt.test.ts:15`: los casos `{reason:' …'}` y `{createdAt:'2026-11-28T00:00:00Z'}` fallan por el schema (`trim`, y una vigencia de 31 días), no por la detección de cambios. La salida real es `invalid_or_missing_baseline` en ambos casos. Por tanto, «cambiar `createdAt` de una entrada existente» no está probado.
- `tests/unit/data-debt.test.ts:37`: usa los ids `unsafe_url:web`, `duplicate_id` y `bom`, que el catálogo nunca produce. Los reales son `unsafe_or_invalid_url:web`, `duplicate_id:id` y `bom:frontmatter`. Cualquier cadena no eximida da `unwaived`, así que la prueba no protege la taxonomía.
- `tests/unit/data-debt-git.test.ts:28,37,41`: solo comprueba `status≠0`. Un fallo por excepción, por dependencias o por un motivo distinto también pasaría.

**Recomendación:** comprobar el array exacto de `errors` (con `deepEqual`). Probar los cambios de `createdAt` y de `reason` con valores que sigan siendo válidos para el schema. Generar los ids desde `readDebtCatalog` sobre fixtures reales. Incorporar G2, G3a, G3b, G4, G5, G6 (tras H-01) y G10 a la prueba Git.

**H-05. Media. `territory_review` es un error bloqueante y no eximible. Defecto respecto a §3.2.**
- **Dónde:** `scripts/clinics/clinic-frontmatter.ts:76-79` (severidad por omisión `error`) y `scripts/clinics/data-debt.ts:9`.
- **Reproducción:** D-06. Una ficha en Isla del Coco (5.53, −87.05) produce `territory_review:coordinates` con severidad error. No hay deuda ni evidencia que lo resuelva.
- **Por qué importa:** §3.2 define la caja como «alarma de revisión, no prueba de pertenencia ni exclusión de islas». Hoy hay 0 casos en el catálogo, así que el defecto está latente.
- **Recomendación:** convertirlo en warning y exigir la evidencia territorial con su propia regla, o bien aceptar una evidencia `location` revisada como resolución.

**H-06. Baja. JSON con claves duplicadas en el ledger. Defecto.**
- **Dónde:** `scripts/clinics/debt-catalog.ts:52`.
- **Reproducción:** D-05. `JSON.parse` se queda con la última clave repetida, y quien revisa el diff puede leer la primera. En el bootstrap manual esto permite engañar al revisor sobre `expiresAt`.
- **Recomendación:** exigir la forma canónica `JSON.stringify(parsed, null, 2) + '\n' === raw`.

**H-07. Baja. Precisión sub-milisegundo. Defecto.**
- **Dónde:** `scripts/clinics/data-debt.ts:5,18`.
- **Reproducción:** D-04. `expiresAt: …00.0009Z` sobre `createdAt` más 30 días se acepta, porque `Date.parse` trunca. Al comparar con `now`, el error va hacia el lado conservador.
- **Recomendación:** `z.iso.datetime({ precision: 0 })`, o como mucho 3 decimales, en las cuatro fechas.

**H-08. Baja. Texto libre e identidad sin verificar en las entradas.**
- **Dónde:** `scripts/clinics/data-debt.ts:14-16`.
- `reason` admite hasta 500 caracteres de cualquier texto en un repositorio público: saltos de línea, caracteres de control o datos de informantes.
- `owner` solo pasa una regex: no se comprueba que sea el mantenedor y admite `--`.
- No se comprueba que `reviewRef` exista.
- **Recomendación:** limitar `reason` a una sola línea sin dígitos telefónicos y verificar `owner` y `reviewRef` en el modo bootstrap de H-02.

**H-09. Media. Caducidad en cascada. Conforme a §12.7; riesgo operativo.**
- **Reproducción:** G5.
- Los 63 candidatos solo admiten 30 días sin prórroga. Si al vencer no se han corregido, toda PR del repositorio falla, incluidas las que no tocan fichas.
- **Recomendación:** antes del bootstrap, planificar las 63 correcciones de formato de URL (son mecánicas y normalizables; ver la clasificación) o elegir `createdAt` justo al empezar el saneamiento. Añadir un aviso programado a los 7 días del vencimiento.

**Correcto (sin hallazgo):**
- Entradas ordenadas y únicas.
- Hash LF más blob exacto y ruta idéntica (G9).
- Ancestro de `baselineCommit` (`validate-debt.ts:12-16`).
- Merge-base única con `--end-of-options`.
- Ledger regular `100644` y lectura desde objetos Git, no desde el árbol de trabajo.
- Corrección concurrente (G10).
- Retirada sin deuda huérfana.
- Sin flags de bypass en la CLI.
- `debt-candidates` no fabrica owner, fechas ni reviewRef.

### 3.2 Lector de evidencia v1/v2

**H-10. Alta. La protección de privacidad de `reference` se puede eludir. Defecto. Bloquea la escritura v2 y cualquier sidecar real versionado.**
- **Dónde:** `src/lib/clinic-evidence.ts:66`.
- **Reproducción:** E-01. Se aceptan `8888-8888`, `506-8888-8888` y `8.8.8.8.8.8.8.8`. La regla `\d{8,}` solo detecta 8 dígitos seguidos, y el formato habitual de Costa Rica lleva guion.
- **Recomendación:** contar los dígitos totales (`(value.match(/\d/g) ?? []).length < 7`) o exigir un formato de id fijo, por ejemplo `^[a-z]+_[A-Za-z0-9]{6,24}$` sin guiones entre dígitos.

**H-11. Alta. Texto libre y valores arbitrarios sin validar en cuanto a privacidad. Defecto, que el encargo pide no presuponer.**
- **Dónde:** `src/lib/clinic-evidence.ts`:
  - `:79` `url`
  - `:86` `note`
  - `:103` `value: z.unknown()`
  - `:121` `values`
  - `:124` `resolution`
  - `:136-137` `matchMethod` y `branchNote`
  - `:148` `action`
- **Reproducción:** E-02. Se acepta un sidecar con `https://wa.me/50688888888`, nombres, correos, una cédula y teléfonos de informantes en `note`, `branchNote`, `action`, `values` y `resolution`.
- **Recomendación:**
  - Separar la frontera publicable y la privada antes de versionar cualquier sidecar.
  - En Git, permitir solo texto en una lista blanca de códigos, o pasar un detector común de PII: dígitos, `@`, el patrón de cédula y `wa.me` o `api.whatsapp.com` con número.
  - Tipar `value` por campo.
  - Las notas libres van a D1 privado.

**H-12. Media. Divergencia con el lector actual del panel. Defecto de compatibilidad.**
- **Dónde:** `src/lib/clinic-evidence.ts:5-12` frente a `src/lib/admin/api.ts:196-210`.
- **Reproducción:** E-10. `https://8.8.8.8/x` y `https://a.example/a b` pasan `validSidecar` y el lector nuevo los rechaza. Al sustituir el lector, esos sidecars v1 pasarían a mostrarse como «unavailable».
- Hoy hay 0 sidecars versionados, así que no tiene impacto inmediato.
- Además, un sidecar v2 versionado sería invisible para el panel y bloquearía `propose` en esa ficha (`api.ts:839`).
- **Recomendación:**
  - Decidir de forma explícita si el lector es más estricto, y documentarlo.
  - Añadir una prueba de equivalencia sobre fixtures v1 con los dos validadores.
  - Mientras dure la migración, un check de CI que rechace `research/clinics/*.json` v2.

**H-13. Media. Ubicación sin rango y 0,0 aceptado. Defecto respecto a §3.2.**
- **Dónde:** `src/lib/clinic-evidence.ts:70-74,115`.
- **Reproducción:** E-09. Se aceptan `{lat:0,lng:0}` y `{lat:999,lng:-999}`. La regla solo aplica cuando `field === 'location'` coincide exactamente, así que `location.lat` admite cualquier valor.
- Por ahora `location` no está en la lista blanca del puente.
- **Recomendación:** rangos y rechazo de 0,0 iguales a los del parser. Prohibir subrutas `location.*`.

**H-14. Baja. Referencias internas y coherencia temporal sin validar. Defecto.**
- **Dónde:** `src/lib/clinic-evidence.ts:111-112,150-169`.
- **Reproducción:** E-11. Se aceptan:
  - un `supersedes` y un `decisionId` que no apuntan a nada;
  - un `fact.observedAt` posterior a `evidence.observedAt`;
  - un `publishedAt` posterior a `consultedAt`.
- E-14: los valores no tienen límite de tamaño, ni tampoco los arrays.
- **Recomendación:**
  - Integridad referencial de `supersedes` frente a los `decisionId`.
  - `fact.observedAt ≤ evidence.observedAt`.
  - Límites de longitud y cardinalidad.

**Correcto:**
- Objetos estrictos en todos los niveles, así que los campos desconocidos se rechazan.
- Referencias v1 dentro de rango.
- Fuentes v2 inexistentes o duplicadas rechazadas.
- Una sede cruzada con `scope: branch` se rechaza.
- `confirmed` exige una fuente que no sea legado.
- `externalRefs` apunta al mismo slug.
- El slug se compara con el de la ficha.

### 3.3 Puente de observaciones y reconciliación por campo

**H-15. Alta. Un valor rechazado reaparece como propuesta. Incumple el criterio de P1 «cero restauraciones injustificadas».**
- **Dónde:** `scripts/clinics/evidence-observations.ts:17-21,41-49` y `scripts/clinics/field-review.ts:29-31`.
- **Reproducción:** E-03. Un hecho `rejected` con `2222-0000` y otro `reported` con el mismo valor desde otra fuente producen `action: propose` con ese valor.
- `retiredValues` solo llega del llamador: `reviewEvidenceField` no lo deriva de los hechos `rejected` o `expired` del propio sidecar.
- **Recomendación:** en `reviewEvidenceField`, `retiredValues = union(input.retiredValues, facts.filter(rejected).value)`. Que un `reported` no pueda reabrirlo; solo un `direct_reviewed` lleva a `review`.

**H-16. Alta. Se proponen URLs peligrosas y valores sin validar por campo. Defecto.**
- **Dónde:** `scripts/clinics/evidence-observations.ts:25`.
- **Reproducción:** E-04. `web: 'javascript:alert(1)'` da `propose`. Cualquier cadena vale para `telefono1`, `nombre` o `direccion`, sin límite (E-14).
- **Por qué importa:** contradice la separación entre URL normalizable y URL peligrosa que el propio contrato de deuda sí aplica.
- **Recomendación:** validar cada valor candidato con el mismo schema y parser de la ficha (`normalizeClinicLink`, el formato de teléfono, la longitud). Lo inválido debe ser una observación `invalid`, no un candidato.

**H-17. Alta. Se proponen cambios de identidad con una sola fuente «reported». Defecto respecto a §4 («sucursales distintas requieren evidencia»).**
- **Dónde:** `scripts/clinics/evidence-observations.ts:10` y `field-review.ts:42`.
- **Reproducción:** E-12. Con la ficha actual «PETS+ San Antonio», un candidato «PETS+ Gravilias» da `propose`.
- `branchSlug` lo declara el propio documento, y el schema ya fuerza que coincida con el slug (`clinic-evidence.ts:153`). La comprobación de sede de la línea 28 es, por tanto, tautológica: no verifica nada independiente, como el place_id o la dirección.
- **Recomendación:** `nombre`, `direccion`, `zona` y `provincia` deben dar siempre `review` (`protectedDecision` implícito) hasta que exista el componente de identidad de P1. Documentar que `scope: branch` es una afirmación, no una verificación.

**H-18. Media. Valores equivalentes aparecen como cambios. Defecto. Incumple «propuestas explicables» y «conservar 100% de decisiones válidas».**
- **Dónde:** `scripts/clinics/field-review.ts:31,40` (`Set` y `Object.is` sobre cadenas sin normalizar).
- **Reproducción:** E-05.
  - Con la ficha `2222-1234`, el candidato `2222 1234` da `propose`.
  - Con la ficha `clinic.example`, el candidato `https://clinic.example/` (la salida canónica de `normalizeClinicLink`) da `propose`.
  - Los espacios al inicio o al final también cuentan como un cambio.
- **Recomendación:** comparar sobre una forma canónica por campo y conservar el valor original para mostrarlo. Que la equivalencia dé `keep/agrees`.

**H-19. Media. La vigencia se basa en lo que declara el hecho, no en su procedencia. Defecto.**
- **Dónde:** `scripts/clinics/evidence-observations.ts:19,28-30`.
- **Reproducción:** E-06. Una fuente con `consultedAt: 2019-01-01` y `publishedAt: 2018`, combinada con un hecho que declara `observedAt` hace 28 días, se acepta como candidata.
- **Recomendación:** aplicar `maxDays` también a `max(source.consultedAt)` de las fuentes que se usan, y exigir `fact.observedAt ≥ min(source.consultedAt)`.

**H-20. Media. No se tienen en cuenta los cierres, las comprobaciones con discrepancia ni las tareas pendientes. Defecto.**
- **Dónde:** `scripts/clinics/evidence-observations.ts:41-49`.
- **Reproducción:**
  - E-07: `checks[].outcome: closed_permanently` y aun así `propose`.
  - E-13: `pending` de nivel 3 sobre el mismo campo y aun así `propose`.
- **Recomendación:** `closed_*`, `discrepancy` con un código del campo, o `pending` del campo, deben dar `review` con un motivo explícito. Añadir `reason` para esos casos.

**H-21. Media. Un conflicto v1 se convierte en «sin evidencia». Defecto respecto a §4 («contradictorios ⇒ REVIEW_REQUIRED»).**
- **Dónde:** `scripts/clinics/evidence-observations.ts:8,44`.
- **Reproducción:** E-08. Un v1 con un conflicto sobre `telefono1` (con `resolution: ''`) da `keep/no_usable_evidence`. v1 no aporta candidatos (eso está bien), pero su conflicto sí debería forzar `review`.
- **Recomendación:** tratar como `review/conflict` los conflictos v1 con `resolution` vacío o sin decidir. `z.string()` en `clinic-evidence.ts:40` admite la cadena vacía.

**Correcto:**
- v1 nunca genera candidatos.
- Un v2 F1 sin `scope`, `reuse` o `access` no se promueve.
- Las fuentes `legacy`, `unavailable`, `invalid`, `candidate_only` y `brand` no se usan.
- Las fechas futuras se excluyen.
- Las copias de la misma `provenanceId` se deduplican.
- Todo se degrada a `reported`, nunca a `direct_reviewed`.
- El conflicto explícito tiene precedencia.
- Las urgencias quedan fuera de la lista blanca (#46 respetado).

## 4. Pendientes declarados (no cuentan como defecto)

- Bootstrap dedicado y su aprobación manual. Activación obligatoria del gate en CI (H-02 y H-03 indican cómo hacerlo, no que esté mal haberlo dejado pendiente).
- Escritura v2, migración del panel, API y runner, y frontera privada/publicable.
- Componente de identidad por sede, adaptadores de adquisición y CLI de simulación de P1.
- Derivación de flags de verificación y de urgencias (#46).
- Validación de `research/clinics/*.json` en CI (hoy hay 0 sidecars).

## 5. Bloqueadores antes del piloto P1

P1 es una simulación sin escritura en el catálogo, pero exige propuestas explicables y cero restauraciones injustificadas o asignaciones cruzadas de sede.

1. **H-15:** derivar los valores retirados de los hechos `rejected` y `expired`.
2. **H-16:** validar cada candidato con el schema de la ficha; las URLs peligrosas o no normalizables pasan a `invalid`.
3. **H-17:** forzar `review` en los campos de identidad hasta que exista el resolutor de identidad.
4. **H-18:** comparar por forma canónica para no proponer equivalentes.
5. **H-20 y H-21:** cierres, discrepancias, pendientes y conflictos v1 deben dar `review`.
6. **H-10 y H-11**, si P1 versiona sidecars de las seis sedes reales: cerrar la fuga de privacidad antes de commitear evidencia real. Con fixtures sintéticos no bloquean P1, pero sí la escritura v2.
7. **H-04:** reforzar las pruebas que pasan por el motivo equivocado, para que las correcciones anteriores tengan cobertura real.

**Antes de declarar operativo el gate de deuda** (no bloquea P1, sí el cierre de #28 y el bootstrap): H-01, H-02, H-03, H-05 y H-06. Hay que planificar H-09 antes de fijar `createdAt`.

**Mejoras recomendables, sin bloquear:** H-07, H-08, H-12, H-13, H-14 y el diagnóstico estructurado de G8 (con `fetch-depth` incorrecto, la CLI lanza una excepción de Git sin mensaje propio).

## 6. Pruebas de bootstrap propuestas

Para el modo de H-02:
- `bootstrap_exacto`: base sin ledger, PR solo con el ledger igual a los candidatos de la merge-base. Pasa.
- `bootstrap_entrada_extra`, `bootstrap_hash_distinto`, `bootstrap_regla_no_eximible`, `bootstrap_createdAt≠generatedAt`, `bootstrap_baselineCommit≠merge-base`. Fallan.
- `bootstrap_toca_ficha` y `bootstrap_toca_validador`. Fallan.
- `bootstrap_con_ledger_en_base`: hay ledger en la base y la PR lo reemplaza. Falla (`new_or_changed`).
- `bootstrap_json_no_canonico`: claves duplicadas o desordenadas. Falla.

Este informe no aprueba el bootstrap ni cierra issues: decide el mantenedor.
