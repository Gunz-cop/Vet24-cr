# Correcciones prioritarias del sitio y el panel existentes

Rama `fix/public-runtime-audit-priority`, creada desde `main`. Informe de origen: [auditoría posterior a H28.3–H31](https://github.com/Gunz-cop/Vet24-cr/blob/b26821e9507d29d21ebe621ce196103169ccfe95/docs/admin/auditorias/auditoria-posterior-aceleracion.md), que pertenece a otra rama; no se incorporó nada de H29–H31.

**Quién escribe:** el implementador. No es una auditoría independiente. Nada se desplegó, no se tocó D1 remota, ni `main`, ni la rama de #63, ni datos reales (ninguna ficha), ni el escritor legacy. H-11 sigue abierta. No se implementó #46, #45 ni #57.

## 1. SHA inicial y final

- **Inicial / base:** `d48cef6c1709fca1c75314962f48ee2971ff7bd7`. `main` no había avanzado al empezar (`origin/main` = ese SHA).
- **Final:** el SHA completo del último commit de la rama va en el mensaje de entrega y en la cabeza de `origin/fix/public-runtime-audit-priority` (un documento no puede contener el hash de su propio commit): `git rev-parse origin/fix/public-runtime-audit-priority`. Diff exacto: `git diff d48cef6..<SHA final>`.

## 2. Commits

| Commit | Contenido |
| --- | --- |
| `a22d5ad` | AUD-ADM-01: aviso activo ≠ cierre temporal |
| `4caac12` | AUD-SITE-01/02: un solo resolutor de apertura |
| `d645d05` | AUD-SITE-03/04: provincia canónica verificable e inventario de teléfonos (solo lectura) |
| `d248de6` | AUD-ADM-02: identidad solo por JWT (commit de seguridad separado) |
| `d95481c` | AUD-ADM-03: reservas de idempotencia abandonadas (commit de seguridad separado) |
| `8b30133` | `report-incorrect` y Turnstile (commit de seguridad separado) |
| `f31ca48` | Prueba E2E 59 determinista, documento y registro de seguridad |
| `84cca76` | AUD-ADM-03, parte 2: propiedad efectiva de la reserva de idempotencia (escrituras y finalización) y regresiones de concurrencia |
| siguiente | AUD-ADM-03, parte 3: una reserva solo finaliza con éxito si su propia mutación ocurrió (claves distintas sobre la misma entidad), replay antes del estado mutable y análisis de coexistencia de versiones |

## 3. Hallazgos y estado

| ID | Estado | Resumen |
| --- | --- | --- |
| AUD-ADM-01 (P1) | **Corregido** | El panel guardaba `active` en `is_temporarily_closed` y en la auditoría |
| AUD-SITE-01 (P1) | **Corregido** | `data-247` (`emergencias24h`) ya no convierte una tarjeta en «Abierto ahora» |
| AUD-SITE-02 (P1) | **Corregido** | El `break` en la primera regla del día cerraba el turno partido en la segunda franja |
| AUD-SITE-03 (P1) | **Reproducido; dato sin tocar** | `provincia: "Heredia / Alajuela"`; parche propuesto sin aplicar; prueba que detecta provincias no canónicas |
| AUD-SITE-04 (P1) | **Inventario entregado** | Sin sustituir ni declarar falso ningún número |
| AUD-ADM-02 (P2) | **Corregido** | Cabecera `Cf-Access-Authenticated-User-Email` aceptada como identidad |
| AUD-ADM-03 (P2) | **Corregido** (tres partes) | Reserva 102 sin caducidad bloqueaba la clave para siempre; la recuperación por tiempo permitía que el original, aún vivo, compitiera con el reintento; y con claves distintas la solicitud perdedora registraba un éxito que su mutación no produjo (§4) |
| report-incorrect (P2/P3) | **Corregido en parte** | Ver §8; el destinatario por defecto y los reportes vacíos quedan para el propietario |
| Turnstile (P2) | **Corregido** | `redirect: "manual"`; la prueba previa no detectaba la mutación |

### 3.1 AUD-ADM-01 — cierre temporal falso

**Causa** (`src/lib/admin/api.ts`, `saveOverride`): `active` («hay algún aviso vigente») se usaba como valor de `is_temporarily_closed` en el `INSERT` y el `UPDATE`, y como `temporarilyClosed` en el registro de auditoría. El campo `temporarilyClosed` del cuerpo nunca se persistía. Un aviso solo informativo o solo de horario se publicaba como «Clínica cerrada temporalmente», sin caducidad y sin pasar por el tope de siete días (que solo se valida con `temporarilyClosed: true`).

**Corrección:** `closed = body.temporarilyClosed === true` se persiste en `is_temporarily_closed` y en `after.temporarilyClosed`; `active` queda solo para la columna `active`. La validación (caducidad obligatoria y máximo de siete días para cierres) no cambió.

**Regresión** (`tests/integration/admin-worker.test.mjs`, Miniflare contra el Worker compilado; **falla con el código original**: `is_temporarily_closed` 1 en lugar de 0): aviso informativo; aviso solo de horario; cierre sin caducidad / pasado / más de 7 días (422 y fila intacta); cierre legítimo; repetición idempotente (`Idempotency-Replayed`, sin segunda escritura); revisión obsoleta (409 y fila intacta); paso de cierre a aviso; cierre vencido (no se publica); retirada; auditoría `before/after` por revisión; coherencia entre D1, la API pública (`/api/status-override`) y la fila.

**Registros históricos incorrectos: cómo detectarlos y reconciliarlos (no se hizo nada en D1).** La auditoría histórica **no es fiable**: también registraba `Boolean(active)`. Desde la corrección, una fila con cierre legítimo siempre tiene `expires_at` en los siete días siguientes a su escritura. Consultas de solo lectura, a ejecutar por el propietario contra D1 (por ejemplo con `wrangler d1 execute --remote --command "…"`), nunca como migración automática:

```sql
-- A) Seguro de señalar: un cierre vigente sin caducidad no pudo crearse con la validación.
SELECT clinic_slug, revision, override_status_text, updated_by, updated_at
FROM admin_overrides
WHERE active = 1 AND is_temporarily_closed = 1 AND expires_at IS NULL;

-- B) Candidatos a revisar a mano: cierre con caducidad cuyo texto no habla de cierre,
--    o con horario cargado y sin cierre declarado por la persona editora.
SELECT clinic_slug, revision, override_status_text, expires_at, updated_by, updated_at
FROM admin_overrides
WHERE active = 1 AND is_temporarily_closed = 1 AND expires_at IS NOT NULL;
```

Reconciliación propuesta: (1) el propietario revisa cada fila de A con quien la editó; (2) para las confirmadas como erróneas, **volver a guardar el aviso desde el panel** con `temporarilyClosed: false` (genera revisión y auditoría nuevas; no se edita la fila a mano); (3) la lista B se contrasta con la persona editora; las filas con caducidad vencida ya no se publican. No hay forma de distinguir en B un cierre legítimo de un aviso que tuviera caducidad cargada sin preguntar a quien lo guardó.

### 3.2 AUD-SITE-01/02 — apertura en el directorio y la ficha

**Causas:** (a) `ClinicaCard` pasa `emergencias24h` como `data-247` y `FiltrosDashboard` hacía `isOpen = true` para toda tarjeta con ese atributo, ignorando el horario publicado (15 fichas con `emergencias24h` cuyo texto no es 24/7; p. ej. `medical-pets-cartago`: «24/7 — Diurno L-S 9am-6pm»). (b) El dashboard hacía `break` en la primera regla que coincidía con el día, así que en `1:7-12,1:13.5-18` a las 14:00 devolvía «Cerrado ahora». (c) Había **tres** resolutores distintos (servidor, directorio, ficha), y el de la ficha usaba el reloj local del navegador.

**Corrección:** `src/lib/schedule-attr.ts` (sin dependencias, para no cargar `zod` en el navegador) es el único resolutor del atributo `data-schedule`. `evaluateSchedule` del servidor delega en él; el directorio y la ficha lo importan. Reglas: día sin reglas = «por confirmar» (no «cerrado»); turno partido abierto en cualquiera de sus intervalos y cerrado solo en la pausa; cruce de medianoche abre el día siguiente; atributo malformado o solapado invalida todo; la hora es siempre de Costa Rica (UTC-6, sin horario de verano) con independencia de la zona del navegador. La bandera de emergencias no interviene: `parseScheduleToRules` ya la ignoraba y los llamadores dejaron de pasarla. `data-247` sigue existiendo solo como **servicio declarado** (filtro 24/7 y etiqueta).

**Flujo SOS:** antes una clínica con `data-247` siempre contaba como abierta. Ahora solo cuenta si su horario publicado lo confirma; si ninguna lo está, se muestra como último recurso la más cercana que **declara** urgencias con horario sin confirmar, rotulada «Declara urgencias; horario sin confirmar: llama antes de ir». No se afirma atención presencial permanente.

**Pruebas:**
- `tests/unit/schedule-attr.test.ts` (6): turno partido (minutos exactos), cruce de medianoche, día omitido, atributos inválidos, hora de Costa Rica con `TZ` = UTC, Tokio, Kiritimati y Los Ángeles, la bandera de emergencias no abre, y **equivalencia con el evaluador anterior** (copia de referencia en la prueba) sobre el catálogo real y 400 atributos aleatorios, 7 días × cada 15 minutos (> 50 000 comparaciones).
- `tests/e2e/dashboard-open-state.spec.ts` (5, Playwright con reloj fijo y navegador en `Asia/Tokyo`): turno partido en los límites, día omitido, emergencias declaradas sin horario, filtro «Abierto ahora», y la ficha coincide con el directorio. **Los 4 del directorio fallan con el código original** (por ejemplo `Received: "Cerrado ahora"` a las 15:30 en turno partido y `data-is-open="true"` para `emergencias24h`).
- `tests/e2e/tier4-workloads.spec.ts` escenario 59 («Abierto ahora» + «Escazú»): dependía del reloj real y de que `emergencias24h` contara como abierto; las dos clínicas de Escazú publican textos que el analizador no entiende, así que ya no aparecen como abiertas. Se fijó la hora (lunes 10:00 de Costa Rica) y se cambió la búsqueda a «Guápiles» (varias clínicas verificadas abiertas a esa hora). **Es un cambio de prueba justificado por el cambio de comportamiento, no una relajación**: el escenario (buscar, filtrar, abrir la ficha, volver) se conserva.

**Cobertura que no se amplió (límites declarados):**
- Excepciones por fecha y cierres temporales por aviso **no** llegan al directorio: nunca llegaron (el directorio no consulta D1 y el atributo es `''` cuando hay excepciones, lo que da «por confirmar»). La ficha sí muestra el aviso del panel junto al estado. No se añadió una consulta por tarjeta.
- 24 de 112 fichas tienen textos horarios que el analizador no entiende (p. ej. «L-D 8am-6pm | Emergencias 24/7 por llamada») y quedan «Horario por confirmar»: antes se afirmaba «Abierto ahora» para 15 de ellas; ahora se dice la verdad. Ampliar el analizador o poblar `schedule_v1` es un cambio de datos o del analizador, pendiente (AUD-SITE-05 del informe de origen).
- El atributo es con pérdida: un día `cerrado` explícito se lee como «por confirmar», no «cerrado».

### 3.3 AUD-SITE-03 — PETS+ San Antonio

**Reproducido sobre el build** (`dist/`): la ficha `pets-plus-san-antonio-belen` (`provincia: "Heredia / Alajuela"`) no aparece en ninguna página `/provincia/*/`, ni en `/md/provincia/heredia.md`; sí aparece en `api/catalog.json` con `provinciaSlug: "heredia-alajuela"`, y su página no enlaza a ninguna provincia. Es la **única** de 112 con provincia no canónica.

**No se editó la ficha.** Verificable: la propia dirección dice «San Antonio de Belén, Heredia» y Belén es un cantón de la provincia de Heredia. Cambio recomendado, **sin aplicar**: [`propuestas-datos/pets-plus-provincia.patch`](propuestas-datos/pets-plus-provincia.patch) (`provincia: "Heredia"`; `git apply --check` correcto). Requiere autorización del propietario. **No se introdujo ninguna normalización** que asigne una clínica a una provincia por heurística: `isCanonicalProvince` exige el nombre exacto.

**Pruebas** (`tests/unit/provinces.test.ts`, 3): nombres exactos válidos; compuestos, mayúsculas, acentos distintos y texto extra no son canónicos; una ficha sintética compuesta se detecta; y el catálogo real solo puede tener la excepción documentada (falla si aparece una nueva **o** si se corrige la actual, para recordar borrar la excepción). La lista de provincias pasó a `src/lib/provinces.ts` (sin dependencias) y `zones.ts` la reexporta: el contrato público no cambia.

### 3.4 AUD-SITE-04 — teléfonos de apariencia repetitiva (solo lectura)

Inventario: [`propuestas-datos/inventario-telefonos.json`](propuestas-datos/inventario-telefonos.json), generado por `node scripts/verification/phone-pattern-inventory.mjs` (solo lectura; **no incluye los números**, solo la clase de patrón y los metadatos de verificación). Definición de patrón (más amplia que la del informe de origen): últimos 4 dígitos iguales (`tail_one_digit_x4`), par repetido (`tail_pair_repeated`), mitades iguales, secuencia 1234/4321; además se marca el teléfono compartido entre fichas.

| Medida | Resultado |
| --- | --- |
| Fichas con patrón | 33 de 112 (12 comparten teléfono con otra ficha) |
| Lote `2026-06-09` «Búsqueda web - directorio local» | 24 de 42 con patrón; **42 de 42** con `phone_verified: true` |
| Resto del catálogo | 9 de 70 con patrón |
| Procedencia de las 42 fichas señaladas (patrón o teléfono compartido) | 24 `2026-06-09` directorio local (`VERIFIED`); 4 del mismo origen en `REVIEW_REQUIRED` y sin verificar; 4 «Auditoría telefónica» o «Llamada directa de auditoría de prueba»; 2 con URL de fuente; 8 sin fuente |

**Interpretación y límites.** Un patrón repetitivo es un motivo de revisión, no una prueba de falsedad (hay negocios con números fáciles de recordar), y no se llamó a ninguna clínica. Lo que sí es un hecho verificable: las 42 fichas del lote declaran el teléfono como verificado con la única procedencia «Búsqueda web - directorio local», sin enlace ni evidencia enlazable. **Propuesta editorial:** (1) revisar primero las 12 con teléfono compartido y las 24 con patrón del lote `2026-06-09`; (2) para cada una, buscar una fuente pública enlazable (sitio propio, red social, directorio con URL) o una llamada de verificación autorizada por el propietario; (3) hasta tener esa fuente, el propietario decide si baja `phone_verified` y `record_status` (esto cambia lo que se publica, por eso no se hizo); (4) las 8 sin fuente deben conseguirla. Esto se alinea con el flujo de evidencia que ya existe en el motor de fichas; no requiere código nuevo.

## 4. Seguridad adicional (commits separados)

- **AUD-ADM-02** (`d248de6`): con un JWT válido sin claim `email`, `Cf-Access-Authenticated-User-Email` se aceptaba como identidad y podía igualar la lista de permitidos (reproducido por el subagente con Miniflare; verificado por mí leyendo `auth.ts`). Ahora la identidad sale solo del JWT firmado. Los sujetos por `sub` (service tokens) siguen funcionando; no se rebajó ningún control. **La regresión falla con el código anterior** (403 esperado, 200 recibido) y pasa después.
- **AUD-ADM-03** — dos partes.
  - *Parte 1 (`d95481c`)*: una reserva `102` no caducaba; si el isolate moría antes de la escritura final, la misma clave devolvía `REQUEST_IN_PROGRESS` para siempre. Se añadió la recuperación de una reserva de más de 120 s con el mismo payload.
  - *Parte 2 — la carrera de la parte 1*: el tiempo no es propiedad. La solicitud original puede seguir viva pasados los 120 s (un isolate lento, una espera larga de D1) y competir con el reintento que tomó la reserva. La toma solo actualizaba `created_at`, así que **no había un dueño**: el original seguía escribiendo y cerrando la reserva. **Reproducido** (script fuera del repo, SQLite real): en la ruta de reintento de propuesta el efecto se aplicó dos veces para una misma clave (el lote tardío del original cambió `[1, 0]` filas y la respuesta guardada podía ser la del original, no la del nuevo dueño). El alta de override y de propuesta solo se salvaban de forma incidental por índices únicos (`override_audit(clinic_slug, revision)`, `clinic_proposals(subject, idempotency_key)`), con un lote que lanzaba y una respuesta engañosa (503/409).
  - *Corrección* (`src/lib/admin/reservation.ts`, módulo puro sin importaciones del Worker, de modo que el SQL exacto se prueba contra SQLite real; sin cambios de esquema ni migración): cada reserva lleva un **token privado** en `response_json` mientras el estado es `102` (nunca se devuelve a un cliente). La toma lo **reemplaza de forma atómica** (`UPDATE … WHERE response_json = <token observado> AND created_at <= now-120 s`), de modo que solo un reintento gana y el titular anterior deja de serlo en ese instante. **Todas las escrituras de la operación y la finalización** llevan en la misma sentencia (y por tanto en el mismo lote atómico) la condición «el token sigue siendo el mío»: alta/actualización de `admin_overrides`, fila de auditoría, marca de baja de un override inexistente, alta y reintento de `clinic_proposals`, upsert de `admin_report_state` y el `UPDATE` final de `admin_idempotency`. Quien perdió la propiedad no cambia nada, llegue por donde llegue. `settle()` devuelve la respuesta ya guardada por el nuevo dueño (`Idempotency-Replayed`) o, si este aún trabaja, `409 REQUEST_SUPERSEDED` con `Retry-After`. `api.ts` ya no contiene SQL de reserva ni de estas escrituras.
  - Un reintento que llega con la reserva viva (<120 s) sigue recibiendo `REQUEST_IN_PROGRESS`; con otro payload, `IDEMPOTENCY_CONFLICT`; si el titular termina entre la lectura y la toma, el reintento recibe su respuesta, nunca una segunda ejecución. Las reservas abandonadas con el formato anterior (sin token) también se recuperan.
  - *Parte 3 — claves distintas sobre la misma entidad* (reproducido por el revisor y por mí sobre SQLite). Tener la reserva no basta: la solicitud B, con su propia clave y su propia reserva, puede perder la carrera sobre la entidad (misma revisión de reporte, misma operación fallida, misma revisión de override). Su mutación cambia 0 filas, pero la sentencia final comprobaba solo que «existe la revisión esperada» o «el actor coincide», y eso lo satisfacía la escritura de A. Resultado reproducido: `reportStatements` → `[0, 1]` y `retryProposalStatements` → `[0, 1]` (la finalización de `retryProposalStatements` ni siquiera tenía condición); el manejador veía `every(changed)` falso, llamaba a `settle()`, esta encontraba la clave ya finalizada y **reproducía el éxito falso** como si fuera de B. En los overrides el éxito falso lo evitaba, de forma incidental y con un 503 engañoso, el índice único de `override_audit`/clave primaria.
  - *Invariante* (`src/lib/admin/reservation.ts`): ninguna reserva finaliza con éxito si su propia operación no hizo la mutación correspondiente. Cada lote de entidad empieza con un **reclamo**, una sola sentencia que cambia el token de la reserva solo si (a) el llamante sigue siendo el dueño y (b) la precondición de la entidad se cumple en ese mismo instante: revisión esperada de override, ausencia del override al crear o dar de baja, reporte existente y con la revisión esperada, operación `failed` **y `retryable = 1`**. Toda escritura posterior y la finalización exigen el token reclamado, de modo que el reclamo es el testigo de que la mutación es de esta solicitud y no de otra. El alta de propuesta usa como testigo la fila de su `operation_id`, que es nuevo y único. `applied()` solo da por aplicado un lote si la primera y la última sentencias cambiaron exactamente una fila; `commit()` es la única función que ejecuta un lote y decide: aplicado, rechazado (se guarda y se reproduce el 409 de esa clave), reproducción de la respuesta del nuevo dueño, o `REQUEST_SUPERSEDED`. Un lote que lanza se revierte entero.
  - *Los cinco constructores*: `overrideStatements` (la auditoría y el estado final exigen el token reclamado y el `event_id` de esta operación; un 409 limpio sustituye al 503 por colisión de índice), `removeMissingOverrideStatements` (el éxito afirmado es «no existe ningún override», verificado por el reclamo: una baja que perdió contra una alta concurrente se rechaza en lugar de declarar éxito; el marcador de auditoría sigue deduplicado por `(slug, 0)`, y dos bajas con claves distintas son ambas un éxito legítimo), `proposalStatements`, `retryProposalStatements` (predicado `status = 'failed' AND retryable = 1` también en la escritura: la comprobación previa del manejador era una carrera, y un fallo permanente podía resucitarse) y `reportStatements`. Observación sin cambio: dos altas de propuesta con claves distintas sobre la misma ficha crean dos operaciones; no hay exclusión por ficha y no se añadió, porque es un cambio de contrato fuera de alcance.
  - *Replay antes de consultar estado mutable*: `retryOperation` leía el estado de la operación **antes** de reservar, así que repetir la clave de un reintento ya exitoso devolvía 409 «no recuperable» (la operación ya estaba en `pending`) en lugar de la respuesta guardada; `proposal()` consultaba commit base, ficha, GitHub y bloqueo de blob antes de la reserva, y `saveOverride` validaba la caducidad contra el reloj antes de ella. Ahora la reserva (`retryOperation`) o una lectura sin efectos (`peek`, en `proposal()` y `saveOverride`) precede a todo eso. En `proposal()` el hash sigue siendo el del cuerpo ya fusionado, como siempre, para que las claves guardadas por una versión anterior coincidan; los errores transitorios de GitHub siguen sin guardarse bajo la clave.
  - *Coexistencia de versiones durante el despliegue*: no hay migración ni cambio de esquema, de modo que no hay orden de despliegue entre D1 y el Worker, y el retroceso es seguro. La única novedad en datos es el token dentro de `response_json` mientras el estado es 102 (la versión anterior lo lee como un 102 con un JSON de «en progreso», igual que antes) y respuestas finalizadas idénticas a las de siempre. Riesgos de la ventana mixta, que **no se pueden eliminar desde el código nuevo**: (1) una solicitud de la versión anterior no comprueba ningún token, así que, si una reserva lleva más de 120 s y un reintento de la versión anterior la retoma por tiempo, el titular nuevo sigue siendo dueño y ambos pueden ejecutar (el comportamiento anterior a la parte 2); (2) una solicitud de la versión anterior con otra clave puede competir con una nueva sobre la entidad: sus escrituras siguen siendo CAS (`WHERE revision = ?`, `status = 'failed'`), de modo que solo una gana, pero su finalización conserva el defecto de la parte 3 y puede registrar un éxito falso bajo su propia clave; (3) las filas finalizadas por una versión anterior con ese defecto conservan su respuesta guardada hasta que caduque (siete días). Lo que **sí** garantiza la versión nueva en esa ventana (probado en `admin-reservation-keys.test.ts`): si una versión anterior finaliza una reserva que la nueva había retomado, la nueva no aplica nada y reproduce la respuesta guardada; el hash de idempotencia sigue calculándose sobre el mismo cuerpo con la misma función que en la versión anterior (revisado en el código; la prueba estática solo fija el orden fusión → hash en `proposal()`); y `REQUEST_SUPERSEDED` es un código nuevo que ningún código del repositorio interpreta (no hay cliente que lo maneje) y que se trata como un 409 genérico. Mitigación operativa propuesta, no ejecutada: desplegar fuera de una ventana de edición activa o esperar 120 s tras completar el despliegue antes de dar por cerrada la ventana mixta.
  - Límite declarado: la reserva en `saveOverride` sigue fuera del `try`, de modo que un fallo de D1 al reservar sigue produciendo un 500 genérico. No hay latido ni renovación de la reserva: una solicitud legítimamente más lenta que 120 s no duplica efectos, pero verá `REQUEST_SUPERSEDED` o la respuesta del reintento. Se asume el comportamiento documentado de D1 (`db.batch` es una transacción: si una sentencia lanza, se revierte el lote entero; `meta.changes` cuenta las filas de cada sentencia); solo se probó en SQLite local (`node:sqlite` y Miniflare), no contra D1 real.
- **`report-incorrect` y Turnstile** (`8b30133`):
  - El `catch` final devolvía `err.message` y `err.code` al cliente: ahora `{"error":"INTERNAL_ERROR"}` y el detalle va solo al registro.
  - Sin binding de correo se registraba el cuerpo completo (contacto y token de Turnstile): ahora solo un aviso fijo.
  - El asunto del correo se limpia de CR/LF y otros caracteres de control (`singleLine`).
  - El cuerpo se lee con tope de 20 000 bytes antes de analizarlo (`readBoundedJson`; 413 con `Content-Length` excesivo o inválido, y corte del lector cuando no hay `Content-Length`).
  - `siteverify` usa `redirect: "manual"`: un 3xx falla cerrado. La prueba anterior («no sigue redirecciones») no detectaba la mutación `follow`; la nueva sí comprueba la opción y que un 307 da `unavailable`.
  - **Pruebas:** `report-guard.test.ts` (`singleLine`, `readBoundedJson` con cuerpo fragmentado, y la comprobación estática de que `request.json()` ya no se usa), `turnstile.test.ts`. Sin prueba de integración del `POST` completo (el módulo importa `cloudflare:workers`).
- **No tocado, decisión del propietario:** el destinatario por defecto del correo es una dirección personal en el código (`REPORTS_TO_EMAIL`/`TO_EMAIL` la reemplazan; quitarla dejaría sin correo a producción si esas variables no existen); los reportes con los tres campos vacíos se siguen aceptando (cambiar eso es un cambio de contrato con la interfaz); `clinic_slug` sigue siendo texto libre; el límite de 3 reportes por IP sigue sin ser atómico.
- **Configuración y validación de Turnstile:** sin cambios de configuración. Falla cerrado sin secreto, comprueba `hostname`, usa tiempo máximo y ahora no sigue redirecciones. No se verificó contra siteverify real.

## 5. Validación (Node 24, ejecutada por mí sobre el árbol final)

| Paso | Resultado |
| --- | --- |
| `npm ci` | exit 0 |
| `npm run build:no-shorten` | exit 0 |
| `node scripts/verification/agent-markdown.mjs` | OK (127 espejos) |
| `npm run types:worker` + `git diff --exit-code -- worker-configuration.d.ts` | exit 0 / sin diferencias |
| `npm run check` | 0 errores, 0 avisos |
| `npm test` | **191/191** (`main` en `d48cef6`: 145/145, medido en un árbol de trabajo aparte; +46 nuevas, 33 de ellas de concurrencia de reservas: 17 de propiedad y 16 de claves distintas) |
| `npm run test:admin:worker` | **4/4** (3 originales + 1 nueva de avisos, que cubre el cierre falso, la idempotencia, la recuperación 102 y las solicitudes concurrentes con la misma clave) |
| `npm run deploy:dry-run` | exit 0 |
| `node scripts/admin/check-runtime-boundary.mjs` | PASS (207 archivos) |
| Playwright completo (config de repositorio vía configuración fuera del repo, ver abajo) | **115 aprobadas, 11 omitidas (`test.fixme` ya existentes), 0 fallos** |

**Playwright:** el contenedor no trae el binario `chromium_headless_shell` que espera Playwright 1.60 y `npm run preview` se demoniza (Playwright lo toma como «salida temprana»). Se ejecutó con una configuración **fuera del repositorio** que reutiliza la del repositorio, apunta al Chromium preinstalado (`/opt/pw-browsers/chromium`) y reutiliza el servidor ya levantado. **No equivale al CI** (`CI=1`, un trabajador, dos reintentos, `playwright install`, configuración del repositorio). La primera ejecución completa dio 1 fallo (escenario 59, ver §3.2) y se corrigió; la segunda, 0.
- **CI de GitHub:** el resultado de cada SHA se consulta en la PR #64; un documento no puede contener el resultado de la ejecución de su propio commit. **No ejecutado:** nada contra Cloudflare, D1 remota ni producción.

## 6. Pruebas añadidas y su comportamiento con el código original

| Prueba | Con el código original |
| --- | --- |
| `admin-worker.test.mjs` — avisos del panel (cierre/informativo/horario/caducidad/CAS/idempotencia/auditoría/retirada/recuperación 102) | **Falla** (`is_temporarily_closed` 1 en un aviso informativo); la parte 102 falla (409) sin la recuperación |
| `schedule-attr.test.ts` (6) | El módulo no existía; la equivalencia con el evaluador anterior demuestra que no hay regresión del servidor |
| `dashboard-open-state.spec.ts` (5) | **4 de 5 fallan** con el dashboard original |
| `provinces.test.ts` (3) | Detecta la ficha PETS+ (excepción documentada) |
| `admin-auth.test.ts` — cabecera no concede identidad | **Falla** (200 en lugar de 403) |
| `report-guard.test.ts` / `turnstile.test.ts` | `redirect` y límites nuevos |
| `admin-reservation.test.ts` (17; SQL real sobre `node:sqlite`, entrelazados deterministas) | Con la lógica anterior (toma solo por tiempo, escrituras y finalización sin token) **12 de 17 fallan**: original tardío tras la toma (alta, actualización, auditoría, estado final), reintento de propuesta con doble efecto, alta de propuesta, PATCH de reporte, baja, toma entrelazada de dos reintentos, titular que termina entre lectura y toma, y token fuera de las respuestas. Las 5 restantes (umbrales de 120 s, finish condicionado, recuperación del formato anterior, prueba estática de `api.ts`) describen comportamiento que la lógica anterior ya cumplía o que la prueba estática detecta por el código |
| `admin-reservation-keys.test.ts` (16; claves distintas, mismo SQL real) | Contra los constructores y el criterio de éxito de `84cca76`, **12 de 16 fallan**: reporte (creación y actualización, mismo y otro actor, reporte inexistente), reintento de propuesta (dos claves y `retryable`), override existente e inexistente (503/violación de clave en lugar de 409 limpio), baja contra alta concurrente, e invariante de N claves. Las 4 restantes (alta de propuesta con testigo propio, replay sin estado mutable, orden de los manejadores, finalización por la versión anterior) describen comportamiento que ya se cumplía o dependen del código actual |
| `admin-worker.test.mjs` — replay de la clave de una propuesta tras cambiar GitHub, dos reintentos / dos PATCH / dos PUT con claves distintas a la vez, reintento tardío sobre un fallo permanente | **Falla** con `84cca76` en la primera aserción nueva (replay de la propuesta: 409 en lugar de 202); las carreras con claves distintas son de planificación no determinista en Miniflare, el caso determinista está en la prueba unitaria |
| `admin-worker.test.mjs` — cinco solicitudes en paralelo con la misma clave, y cinco reintentos compitiendo por una reserva abandonada | **No fallan con el código anterior**: la inserción única y la toma atómica por tiempo ya garantizaban una sola ejecución cuando el original está muerto. Son regresión de extremo a extremo (una revisión, una fila de auditoría, sin token en las respuestas). El caso que distingue (original vivo tras la toma) no se puede pausar a través de HTTP y se prueba a nivel de SQL |

## 7. Cambios de datos pendientes (no hechos)

1. `pets-plus-san-antonio-belen.md`: `provincia: "Heredia"` (parche en `propuestas-datos/`; al aplicarlo hay que borrar la excepción de `tests/unit/provinces.test.ts`).
2. Lote de teléfonos (§3.4): decisión editorial por ficha.
3. Textos horarios que el analizador no entiende (24 de 112): poblar `schedule_v1` o ampliar el analizador.
4. Filas históricas de `admin_overrides` (§3.1): detección y reconciliación manual.

## 7b. Cierre predespliegue

El dictamen GO/NO-GO, el procedimiento de despliegue y drenaje, la clasificación del hash de `proposal()` y la validación de D1 real están en [dictamen-predespliegue.md](dictamen-predespliegue.md).

## 8. Recomendaciones de integración

- Fusionar en este orden o por commits separados: `a22d5ad` (panel) y los tres de seguridad son independientes del sitio; `4caac12` toca tres componentes y un módulo de `src/lib` y es el de mayor superficie visible.
- Antes de desplegar: CI de GitHub con la configuración real; revisión del escenario 59 por quien mantiene los E2E; comprobar en producción que Access envía el JWT con `email` para las cuentas de personas (el cambio de identidad depende de ello; los service tokens se autorizan por `sub`) y que el correo del propietario sigue en `ADMIN_SUBJECTS`.
- Ejecutar las consultas A/B de §3.1 en D1 **antes** o justo después de desplegar, para limpiar avisos ya publicados por error. (Actualización 2026-12-06: la D1 de producción no tiene `admin_overrides` y el panel nunca estuvo encendido allí; las consultas no aplican al despliegue con el panel apagado. Ver [dictamen-predespliegue.md](dictamen-predespliegue.md) §1.4.)
- No se tocó nada de H29–H31, #63, #46, #45, #57 ni H-11.
- Pendiente del informe de origen y no abordado aquí: AUD-SITE-05/06 (textos horarios, metadatos «24 horas», JSON-LD, formulario de reporte que muestra éxito si falla la red), AUD-QA-01/03/04 (pruebas del `POST` de reportes, `test.fixme`, pasos de CI informativos) y el resto de P3.
