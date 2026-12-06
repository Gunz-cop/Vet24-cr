# Dictamen predespliegue (2026-12-06)

Rama `fix/public-runtime-audit-priority`, SHA `6454b02`, PR #64 en borrador hacia `main` (`d48cef6`). CI #209 y #210 en verde, comprobados de forma independiente por el propietario. Este documento no despliega, no fusiona y no cambia nada en producción, en D1 remota ni en Cloudflare. Todo lo que se consultó fuera del repositorio fue de solo lectura. La PR #63 no se tocó y H-11 sigue abierta.

## 0. Dictamen

| Decisión | Veredicto | Condición |
| --- | --- | --- |
| **A. Desplegar `6454b02` con el panel apagado** (`ADMIN_ENABLED="false"`, sin cambios en `wrangler.toml`, sin migraciones) | **GO condicionado** | Fusión y despliegue decididos por el propietario; despliegue al 100 % (no gradual); humo de la §2.3 en verde; reversión lista (§2.4). |
| **B. Encender el panel de administración en producción** | **NO-GO hoy** | Cierran los seis requisitos de la §6, en este orden. |

Por qué A es GO. Ninguna versión desplegada puede crear reservas de idempotencia: el panel responde 503 antes de tocar D1, y la D1 de producción no tiene las seis tablas de administración (§1.4). El cron del Worker sale con `CONFIG_MISSING` mientras no existan `GITHUB_*`. Lo que cambia en vivo es código público: tarjetas y filtros, lógica de apertura, `report-incorrect` y Turnstile. El humo público de la §2.3 lo cubre.

Por qué B es NO-GO. Las garantías de la reserva (token, reclamo atómico, `meta.changes`) se probaron sobre SQLite y Miniflare, no sobre D1 real. La verificación del JWT nunca se ejercitó con Access real. Faltan tablas, variables y un destino de Access. Nada de esto bloquea A.

## 1. Cloudflare Access, rutas administrativas, JWT y fail-closed

### 1.1 Aplicación de Access (lectura de la API, 2026-12-06)

| Dato | Valor observado |
| --- | --- |
| Aplicación | «Vet24 administración por rutas», autoalojada, sesión de 24 h |
| Destinos | `vet24cr.com/admin/*`, `vet24cr.com/api/admin/*` |
| Política | «Vet24 administrador», decisión `allow` |
| Etiqueta AUD | presente, 64 caracteres (no se transcribe aquí) |
| Organización de Access | existe, con dominio de autenticación `long-base-d235.cloudflareaccess.com` (el que ya registra `seguridad-aplicada.md`) |
| Otra aplicación en la misma cuenta | «CuidaTuPerroViejo administración»: otro sitio, no se evaluó |

**Huecos.** `vet24cr.com/admin` (sin barra) y `vet24cr.com/api/admin` (sin barra) no son destinos. Llegan al Worker, que hoy responde 503 y, encendido, exigiría el JWT igualmente. Es defensa en profundidad, no una exposición, pero hay que añadir ambos destinos antes de B. No se pudo comprobar qué proveedores de identidad admite la política (`allowed_idps` vacío en la API) ni si el correo permitido coincide con `ADMIN_SUBJECTS`; el valor de `ADMIN_SUBJECTS` solo existe cuando se encienda.

### 1.2 Valores desplegados del Worker `vet24-cr` (API, solo lectura)

`ADMIN_ENABLED='false'`, `ADMIN_ORIGIN='https://vet24cr.com'`, `ACCESS_TEAM_DOMAIN=''`, `ACCESS_AUD=''`, `ADMIN_SUBJECTS=''`. Secretos: `REPORT_IP_SALT`, `TURNSTILE_SECRET_KEY`. No existen `GITHUB_TOKEN`, `GITHUB_REPOSITORY` ni `ADMIN_BASE_COMMIT`. Enlaces: `DB`, `SESSION`, `EMAIL`, `IMAGES`, `ASSETS`. Último despliegue: 2026-11-30, fuente `wrangler`, 100 % a una sola versión (`81d8313d`). Los tres despliegues más recientes fueron de la misma fuente.

### 1.3 Sondas públicas sin credenciales (2026-12-06)

| Petición | Resultado | Lectura |
| --- | --- | --- |
| `GET /admin` | 503 | llega al Worker (hueco de la §1.1); panel apagado |
| `GET /admin/`, `/admin/nueva`, `/api/admin/clinics/`, `/api/admin/operations/` | 302 al inicio de sesión de Access | Access actúa en el borde |
| `POST /api/admin/clinic-proposals/` sin credenciales | 302 | no llega al Worker |
| `GET /api/status-override` | 503 | escritor heredado apagado |

### 1.4 D1 de producción (solo metadatos y consulta de nombres hecha antes de este brief)

Tres tablas: `clinic_overrides`, `reports`, `search_analytics`. Metadato `num_tables` = 3 hoy. Faltan `admin_overrides`, `admin_report_state`, `admin_idempotency`, `admin_rate_buckets`, `override_audit` y `clinic_proposals`. Las migraciones `0001` y `0002` no están aplicadas. `0001` usa `CREATE TABLE IF NOT EXISTS`, así que **no comprueba** que las tablas heredadas `reports` y `clinic_overrides` de producción tengan las columnas que el panel lee (`id`, `clinic_slug`, `clinic_name`, `reason`, `description`, `contact`, `ip_hash`, `created_at`). Eso hay que compararlo antes de B (§6, requisito 1).

**Consecuencia para las consultas A/B de AUD-ADM-01** (`correcciones-prioritarias-runtime.md` §3.1): leen `admin_overrides`, que no existe en producción. El panel nunca estuvo encendido allí, por lo que no puede haber avisos publicados por el defecto original; **no forman parte del despliegue A**. Solo tendrían sentido si algún día se aplicara `0001` y hubiera filas escritas por una versión anterior a `a22d5ad`, y eso no ocurre porque las tablas se crean vacías.

### 1.5 Comportamiento fail-closed (código `src/lib/admin/auth.ts` y pruebas)

| Condición | Respuesta | Evidencia |
| --- | --- | --- |
| Host fuera de `ADMIN_ORIGIN` | 403 | `admin-auth.test.ts` «host y configuración fallan cerrado antes de JWT» |
| Panel apagado, origen vacío, dominio de equipo que no sea un origen `https` limpio (sin ruta ni credenciales), AUD vacío o sin sujetos | 503 `ADMIN_UNAVAILABLE` | mismo test; en vivo, 503 en `/admin` y `/api/status-override` |
| Sin cabecera `Cf-Access-Jwt-Assertion` | 401 | `admin-auth.test.ts` |
| Firma inválida, algoritmo distinto de RS256, emisor ≠ dominio de equipo, audiencia ≠ AUD, falta `iss/aud/exp/nbf/sub`, token vencido, JWKS inalcanzable (3 s) | 401 (cualquier excepción de verificación) | «RS256 real: firma, claims obligatorios, allowlist y caché JWKS sin bypass» |
| JWT válido, `sub` o correo firmado fuera de `ADMIN_SUBJECTS` | 403 | mismo test |
| `Cf-Access-Authenticated-User-Email` falsificada | no concede identidad | `admin-auth.test.ts` (AUD-ADM-02) |
| Ruta ambigua (codificación, `\`, `//`, mayúsculas) | 400 `INVALID_PATH`, **después** de autenticar | «frontera compartida» |
| Método no permitido / sin `Origin`, `X-Vet24-Admin: 1`, `Sec-Fetch-Site: same-origin` / no JSON / más de 64 KiB / JSON inválido | 405 / 403 / 415 / 413 / 422 | «mutaciones: CSRF, JSON exacto, límite real incremental y failclosed» |

Efecto de disponibilidad a conocer: una caída del JWKS de Access deja el panel en 401 para todos (falla cerrado), con caché de 5 min y enfriamiento de 30 s.

**No verificado:** el flujo con Access real. Nunca se envió un JWT emitido por Cloudflare Access a este Worker. En concreto, que los tokens reales incluyan `nbf` (el código lo exige), que `aud` sea la etiqueta de esta aplicación y que `sub` o `email` coincidan con el valor que se ponga en `ADMIN_SUBJECTS`. Se prueba en el §6, requisito 4, con el panel encendido solo para el propietario y sin escrituras.

## 2. Procedimiento de despliegue controlado

### 2.1 Principio: separar «desplegar código» de «encender el panel»

Mientras `ADMIN_ENABLED="false"` en toda versión viva, ninguna versión crea ni toca reservas 102, y la mezcla de versiones durante el despliegue no tiene efecto sobre la idempotencia. Por eso A y B son dos operaciones distintas con una verificación entre ellas, y B nunca se hace con el mismo despliegue que lleva código nuevo.

### 2.2 Qué entra en A

`git diff d48cef6..6454b02 -- src public wrangler.toml migrations package.json` toca 13 archivos de `src` y ninguno de `wrangler.toml`, `migrations`, `public` ni `package.json`. Cambia el Worker público (`report-incorrect`, `turnstile`, `report-guard`), las tarjetas, los filtros, la página de ficha, el resolutor de apertura y las zonas/provincias, y el código de administración, que no se ejecuta.

### 2.3 Procedimiento A (panel apagado)

**Antes de empezar** (el propietario):

1. `git rev-parse origin/main` y CI del SHA a desplegar en verde. Un SHA distinto de `6454b02` exige repetir CI.
2. Anotar la versión actual para la reversión: `81d8313d` (deployments API, 2026-11-30).
3. **Averiguar si fusionar a `main` despliega por sí solo (Workers Builds).** No se pudo comprobar: la API de Builds respondió «Invalid token». Si lo hace, la fusión *es* el despliegue y los pasos 4 a 8 empiezan en el momento de fusionar. Si no, desplegar con `wrangler deploy` desde un árbol limpio en el SHA fusionado.
4. No hay migraciones en A. `wrangler.toml` no cambia, así que las variables simples no cambian.

**Despliegue.**

5. `npm ci && npm run build && npm run deploy:dry-run` (el mismo comando que la CI) y luego `wrangler deploy`. Despliegue al 100 %: no se usa despliegue gradual, así que nunca conviven dos versiones con tráfico dividido por porcentaje. No se asume que las solicitudes en vuelo de la versión anterior terminen en un plazo fijo; en A es irrelevante porque ninguna de las dos versiones puede mutar tablas de administración.
6. Verificar el despliegue: `GET /accounts/{id}/workers/scripts/vet24-cr/deployments` muestra la versión nueva al 100 % y la anterior desaparece.

**Humo (solo lectura, sin escribir datos).** Todo desde fuera, sin credenciales:

| # | Petición | Esperado |
| --- | --- | --- |
| H1 | `GET /` , `/clinica/<slug de una ficha>/`, `/provincia/<provincia>/`, `/zona/<zona>/` | 200 con las cabeceras de seguridad del §3 de `seguridad-aplicada.md` |
| H2 | misma ficha: texto de apertura | coherente con el horario publicado; sin «Abierto ahora» en una ficha 24 h ni en turno partido cerrado |
| H3 | `GET /admin` | 503 |
| H4 | `GET /admin/`, `/admin/nueva`, `/api/admin/clinics/` | 302 a `long-base-d235.cloudflareaccess.com` |
| H5 | `POST /api/admin/clinic-proposals/` sin credenciales | 302 |
| H6 | `GET /api/status-override` | 503 |
| H7 | `POST /api/report-incorrect/` con `Origin` ajeno y sin `Origin` | 403 `FORBIDDEN_ORIGIN` |
| H8 | `POST /api/report-incorrect/` (con barra final; sin ella el Worker responde 308) con `Origin: https://vet24cr.com`, cuerpo válido, sin token de Turnstile | 400 `CAPTCHA` (nunca 503) |
| H9 | `POST /api/report-incorrect/` con cuerpo mayor que el tope declarado | 413 |
| H10 | el número de filas de `reports` antes y después no cambia | solo lectura; no escribir un reporte de prueba |
| H11 | `wrangler tail` durante 5 min: sin `proposal_runner_failed` ni excepciones | cron en `CONFIG_MISSING` es silencioso |

**Reversión de A.** Cualquier fallo de H1 a H9 que no sea de red: `wrangler rollback` a la versión anotada. No hay esquema, así que la reversión es completa. Repetir H1 a H9 sobre la versión restaurada.

### 2.4 Procedimiento B (encender el panel; no autorizado todavía)

Solo cuando los seis requisitos de la §6 estén cerrados, y en este orden:

1. **Congelar mutaciones.** Con el panel apagado no hay mutaciones; es el estado de partida.
2. **Aplicar `0001` y `0002` a la D1 remota** (el propietario; tabla nueva, sin tocar las heredadas). Antes, anotar el marcador de Time Travel. **Time Travel no es una reversión de esta operación:** restaurar a ese marcador revierte *toda* la base (reportes y analítica incluidas) y pierde lo escrito desde entonces. La reversión de las tablas nuevas es retirar solo esas seis (sentencias `DROP TABLE` explícitas, autorizadas aparte), no una restauración.
3. **Poner secretos y variables**, sin escribirlos en el repositorio: `GITHUB_TOKEN` (secreto, `wrangler secret put`), `GITHUB_REPOSITORY`, `ADMIN_BASE_COMMIT` (el commit desplegado), `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ADMIN_SUBJECTS`. Las variables simples del `wrangler.toml` se **sobrescriben en cada despliegue**; los secretos persisten. `ADMIN_BASE_COMMIT` debe actualizarse con cada despliegue del catálogo.
4. **Encender** con un despliegue de solo configuración (`ADMIN_ENABLED="true"`), sobre el mismo código ya verificado en A.
5. **Humo B** con el propietario autenticado: lectura de `/api/admin/clinics/`, una propuesta de prueba sobre una ficha de pruebas acordada, repetición de la misma clave (esperado: `202` con `Idempotency-Replayed`), y comprobar que no queda ninguna fila 102.

**Interruptor de apagado de B.** Nuevo despliegue con `ADMIN_ENABLED="false"` o `wrangler rollback` a la versión de A. Nunca se revierte el código a una versión anterior a `6454b02` con el panel encendido: ese código no tiene la propiedad de las reservas.

### 2.5 Despliegues posteriores con el panel encendido: drenaje

Esperar 120 s **no** garantiza el drenaje: un isolate lento o una llamada a D1 detenida puede terminar una escritura mucho después, y los 120 s son el umbral de reclamo, no una cota de duración. El criterio de «versión anterior drenada» se mide en datos, no en reloj:

1. Apagar el panel con un despliegue de configuración (`ADMIN_ENABLED="false"`) y anotar `T0` con el SQL de la propia D1 (`SELECT datetime('now')`).
2. Criterio de quietud, repetido hasta que se cumpla las dos veces seguidas con 2 minutos de separación y que `T0` sea más antiguo que el tiempo máximo de solicitud observado en `wrangler tail` más el margen que decida el propietario:
   - `SELECT COUNT(*) FROM admin_idempotency WHERE status = 102 AND created_at > datetime('now','-120 seconds');` = 0
   - `SELECT MAX(updated_at) FROM clinic_proposals;`, `SELECT MAX(updated_at) FROM admin_overrides;` y `SELECT MAX(created_at) FROM override_audit;` ≤ `T0`.
   - `wrangler tail` sin solicitudes `/api/admin` con 2xx posteriores a `T0`.
3. Las reservas 102 más antiguas de 120 s que queden son huérfanas; no se editan a mano. Un reintento con la misma clave y la misma carga útil las reclama (solo lo hace el código con propiedad de token).
4. Desplegar el código nuevo al 100 % con el panel aún apagado, comprobar H1 a H9, y encender con otro despliegue de configuración.

Limitación: `admin_idempotency` no tiene `updated_at`, de modo que una reserva finalizada no deja huella de tiempo propia; se cubre con las tablas de entidad y con el registro.

## 3. Riesgo residual del hash de `proposal()`

### 3.1 Mecanismo

`proposal()` calcula `payload_hash` sobre el cuerpo **fusionado**: la ficha publicada, más los campos que envía el cliente, más los campos que deriva el código (`serializeSchedule` y la schema de clínica). La interfaz envía la ficha completa y reutiliza la clave al reintentar; la API acepta cuerpos parciales. El hash cambia solo en dos casos: un campo de la ficha publicada que el cliente **no** envía, y un campo derivado por código. La lectura previa de la repetición (`peek`) ocurre **antes** de comprobar `baseCommit`, el blob de la ficha y GitHub.

### 3.2 Experimento (Miniflare local, `agrovet-don-bosco-quepos`)

Dos builds contra la **misma D1 persistida**: A = `6454b02`; B = `6454b02` con la ficha editada y el texto de «cerrado» del serializador cambiado. GitHub se simuló (el blob que devuelve corresponde al build). Se enviaron tres solicitudes y se repitieron, con la misma clave y los mismos bytes, en cada build.

| Escenario | Original en A | Repetición en A | B tras cambiar `direccion` y el texto de «cerrado» | B tras cambiar además `telefono1` |
| --- | --- | --- | --- | --- |
| S1 interfaz: ficha completa y dirección editada | 202 | 202 `Idempotency-Replayed`, misma operación | 202 `Idempotency-Replayed`, misma operación | 202 `Idempotency-Replayed`, misma operación |
| S2 API: cuerpo parcial (solo dirección) | 202 | 202 `Idempotency-Replayed` | 202 `Idempotency-Replayed` (el campo cambiado lo envía el cliente) | **409 `IDEMPOTENCY_CONFLICT`** |
| S3 interfaz: ficha completa y horario nuevo `schedule_v1` | 202 | 202 `Idempotency-Replayed` | **409 `IDEMPOTENCY_CONFLICT`** (cambió el serializador) | **409 `IDEMPOTENCY_CONFLICT`** |

Operaciones en D1 tras todas las repeticiones: 3 (las tres originales). El `baseCommit` y el blob de la ficha ya no coincidían con el catálogo nuevo; aun así S1 se repitió bien, porque la repetición se sirve antes de esas comprobaciones. Una primera pasada sin persistencia compartida se descartó como error de montaje.

### 3.3 Clasificación

| Dimensión | Valoración |
| --- | --- |
| Integridad de datos | **Baja.** El conflicto es seguro por defecto: no crea una segunda operación, no ejecuta de nuevo, no reemplaza la operación original. |
| Disponibilidad / experiencia | **Media.** Ocurre solo si el catálogo o el serializador cambian entre la solicitud original y su reintento. Quien repite con la interfaz no se ve afectado salvo por un horario (S3). Quien usa cuerpos parciales sí. |
| Probabilidad | Baja a media. Requiere reintento (fallo de red, doble clic) en la ventana posterior a un despliegue. |
| Consecuencia operativa | La operación original sigue su curso en el runner a partir de su `payload_json` guardado. Un usuario que ve un 409 y vuelve a intentarlo con otra clave creará **una segunda propuesta** sobre la misma ficha y no sobre la nueva base. Esto ya está registrado: hay hasta dos propuestas por ficha, y se resuelven en la revisión de la PR. |
| **Veredicto** | **Riesgo residual aceptable para A y para B**, sin cambio de contrato ni migración. |

No verificado: qué hace la interfaz al recibir ese 409 (no se examinó si genera una clave nueva). No se probó contra GitHub real el efecto en el runner de una segunda propuesta sobre una base nueva.

### 3.4 Mitigaciones que no requieren cambiar el contrato

Procedimentales: desplegar cambios de catálogo o de `serializeSchedule` con la ventana de quietud de la §2.5 cuando el panel esté encendido, y no mezclarlos con trabajo de edición en curso. Un cambio de contrato (hash solo sobre lo que envía el cliente) quedaría fuera de este alcance y necesita autorización expresa; no se hace.

## 4. Validar las garantías de D1 real en un entorno aislado

### 4.1 Qué se quiere demostrar

Las tres propiedades que el diseño da por supuestas y que solo se observaron en SQLite: (a) `db.batch` es atómico, aplica en orden y cada sentencia ve las anteriores; (b) `results[i].meta.changes` cuenta las filas modificadas por esa sentencia (cero cuando el predicado falla); (c) la exclusión de reclamos concurrentes entre isolates y ubicaciones distintas. No basta con aceptar «es el comportamiento documentado»: hay que observarlo.

### 4.2 Aislamiento

- Una D1 **nueva** (`vet24-d1-validacion-<fecha>`), sin datos reales; nunca el id de producción. El esquema se crea con `0001` y `0002` del SHA bajo prueba. Las tablas heredadas `reports` y `clinic_overrides` se crean con el esquema leído de producción (solo el esquema, lectura autorizada por el propietario, sin filas).
- Un Worker **de sonda** con otro nombre (`vet24-d1-sonda`), sin rutas en `vet24cr.com`, sin cron, sin `GITHUB_*` ni Turnstile ni correo, y con un secreto aleatorio en cabecera para cualquier petición. Importa el módulo puro `src/lib/admin/reservation.ts` y ejecuta sus sentencias, sin tocar el código de producto.
- Un token de API limitado a esos recursos. Los recursos los crea y los elimina el propietario (o yo con su autorización explícita); este documento no autoriza crearlos.
- Comprobar que la D1 de validación **no** tiene réplicas de lectura activadas, o repetir las pruebas con ellas apagadas (con réplicas, la lectura `peek` podría ver una versión atrasada).

### 4.3 Baterías (cada una se repite al menos 3 veces; las concurrentes, desde ≥ 2 ubicaciones)

| # | Prueba | Resultado exigido |
| --- | --- | --- |
| G1 | Lote `[UPDATE de reclamo, INSERT que viola la clave primaria]` | excepción; el reclamo **no** persiste; la reserva conserva el token anterior |
| G2 | Lote en que la sentencia 2 depende de lo que hizo la 1 (token reclamado) | la sentencia 2 cambia 1 fila |
| G3 | `meta.changes` de `UPDATE` con 0 y con 1 fila; `INSERT … SELECT … WHERE NOT EXISTS`; `INSERT … ON CONFLICT DO NOTHING` | 0 / 1 / 0 o 1 exactos; `applied()` coincide con SQLite |
| G4 | 20 solicitudes simultáneas, misma clave y mismo cuerpo | exactamente una ejecuta (una fila en `clinic_proposals` y una en `override_audit`); el resto, repetición servida (`Idempotency-Replayed`) o 409 `REQUEST_IN_PROGRESS` |
| G5 | 20 `PATCH` de reporte simultáneos, claves distintas, misma revisión esperada | un 200; el resto 409 `CONFLICT` o `REQUEST_SUPERSEDED`; `admin_report_state.revision` = 1; una fila de auditoría |
| G6 | Reserva 102 con más de 120 s y dos reintentos simultáneos; el propietario viejo termina después | un solo ganador; el viejo recibe `REQUEST_SUPERSEDED` y no cambia nada |
| G7 | Tras finalizar, cambiar el estado mutable y repetir la solicitud | respuesta original (repetición servida antes de leer el estado mutable) |
| G8 | Fallo de restricción dentro de un lote | `commit()` clasifica el error y no deja filas 102 sin finalizar |

### 4.4 Criterio y cierre

Todas las baterías en verde, con la salida guardada (SHA, fecha, número de ejecuciones) en `docs/admin/auditorias/`. Cualquier divergencia entre D1 y SQLite convierte el diseño en NO-GO para B hasta corregirlo y repetir. Al terminar, el propietario elimina el Worker y la D1 de la sonda y se anota en el registro. Mientras tanto, la afirmación sobre D1 real queda en «Sin verificar».

## 5. Riesgos residuales

| # | Riesgo | Gravedad para A | Gravedad para B | Estado |
| --- | --- | --- | --- | --- |
| R1 | Garantías de `db.batch` y `meta.changes` sin observar en D1 real | n/a | **Bloqueante** | §4 |
| R2 | JWT de Access real nunca ejercitado (`nbf`, `aud`, `sub`/correo) | n/a | **Bloqueante** | §6, req. 4 |
| R3 | Destinos de Access sin `/admin` y `/api/admin` | n/a | Alto | §6, req. 3 |
| R4 | Tablas de administración ausentes en D1 de producción; esquemas heredados sin comparar | n/a | **Bloqueante** | §6, req. 1 |
| R5 | Mezcla de versiones durante un despliegue con el panel encendido | n/a | Alto; resuelto por diseño en §2.1 y §2.5 | procedimiento |
| R6 | Hash de `proposal()` depende de la ficha publicada y del serializador | Bajo | Medio | aceptado, §3 |
| R7 | Una fusión a `main` puede desplegar sola (Workers Builds); no se pudo verificar | **Medio** | Medio | comprobar antes de fusionar |
| R8 | `workers.dev` y las vistas previas siguen activas (`enabled: true`, `previews_enabled: true`) y comparten el enlace a la D1 de producción. El panel solo responde en los orígenes de `ADMIN_ORIGIN` (403 en cualquier otro), así que esas direcciones no sirven el panel, pero comparten el enlace | Bajo (sin tablas de administración) | Medio: depende del filtro de origen | decisión del propietario (`seguridad-aplicada.md` §7, punto 6) |
| R9 | Hasta dos propuestas por ficha; operaciones huérfanas tras un 409 de hash | Bajo | Medio | aceptado, §3 |
| R10 | `GITHUB_TOKEN`, `GITHUB_REPOSITORY` y `ADMIN_BASE_COMMIT` inexistentes; el runner no hace nada | n/a | Bloqueante hasta fijarlos | §2.4 paso 3 |
| R11 | Cobertura de humo de la interfaz de administración: solo con Access y datos de prueba | n/a | Medio | §2.4 paso 5 |

## 6. Requisitos para B, en orden

1. Comparar, en solo lectura y con autorización, el esquema de `reports` y `clinic_overrides` de producción con el de `0001`; aplicar `0001` y `0002` solo después de la validación D1 (req. 2) y con el marcador de Time Travel anotado.
2. Ejecutar la validación de la §4 y archivar la evidencia.
3. Añadir `vet24cr.com/admin` y `vet24cr.com/api/admin` a los destinos de la aplicación de Access.
4. Poner `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ADMIN_SUBJECTS` y probar el flujo con Access real (solo lectura primero: `GET /api/admin/clinics/`).
5. Configurar `GITHUB_TOKEN` (secreto), `GITHUB_REPOSITORY` y `ADMIN_BASE_COMMIT`; decidir qué hacer con `workers.dev` y las vistas previas (R8).
6. Ensayar la ventana de quietud y el interruptor de apagado de la §2.4 y §2.5 una vez en el entorno aislado.

## 7. Qué quedó sin verificar

- El flujo de JWT con un token real de Access (§1.5).
- Si Workers Builds despliega al fusionar a `main` (la API respondió «Invalid token»).
- El comportamiento de D1 real (§4).
- La interfaz de administración de extremo a extremo con Access encendido.
- Qué hace la interfaz ante `IDEMPOTENCY_CONFLICT` por cambio de hash (§3.3).
- El esquema de las tablas heredadas de producción frente a `0001`.
- Reglas del WAF y Bot Fight Mode, ajustes de la zona que este dictamen no cubre.

## 8. Pasos exactos para desplegar A

1. El propietario autoriza fusionar la PR #64 (o la decisión equivalente). Yo no fusiono.
2. Antes de fusionar: comprobar en el panel de Cloudflare (Workers y Pages → `vet24-cr` → Compilaciones) si hay despliegue automático desde `main` (R7).
3. Con el SHA decidido, confirmar CI en verde y anotar la versión actual `81d8313d`.
4. `npm ci && npm run build && npm run deploy:dry-run`; después `wrangler deploy` al 100 % (o fusión, si hay despliegue automático).
5. Humo H1 a H11. Si algo falla: `wrangler rollback` a `81d8313d` y repetir H1 a H9.
6. Anotar el resultado y la fecha en `docs/seguridad-aplicada.md` (historial).
7. El panel sigue apagado. Cualquier paso de la §2.4 requiere autorización nueva.

## 9. Evidencias de código y de prueba

`npm test` 191/191; `npm run test:admin:worker` 4/4; CI #209 y #210 en verde (SHA `6454b02`); doce de las dieciséis pruebas de claves distintas fallan contra la lógica de `84cca76` y pasan con la de `6454b02`. El experimento del §3 vive fuera del repositorio (no se confirma código ni datos de producción).
